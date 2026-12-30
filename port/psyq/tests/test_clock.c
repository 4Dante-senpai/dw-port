/* L1: virtual clock, VSync semantics and root counters (AD-8). */
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

#include "../clock.h"
#include "../psyq.h"
extern void port_pad_latch(uint16_t buttons);
extern int port_pad_latch_applies(void);
extern void port_pad_latch_always(uint16_t wire);
extern uint32_t port_pad_value(void);

static int failures;
static unsigned vsync_returns;
void port_vsync_return(void) { vsync_returns++; }
#define CHECK(cond)                                                                        \
	do {                                                                                   \
		if (!(cond)) {                                                                     \
			printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);                         \
			failures++;                                                                    \
		}                                                                                  \
	} while (0)

static void reset(void)
{
	psyq_libapi_reset();
	clock_reset();
	psyq_libetc_reset();
	ResetCallback();
}

/* Runs fn in a child process; returns whether it aborted. */
static int aborts(void (*fn)(void))
{
	pid_t pid = fork();
	if (pid < 0) {
		perror("fork");
		exit(2);
	}
	if (pid == 0) {
		freopen("/dev/null", "w", stderr);
		setrlimit(RLIMIT_CORE, &(struct rlimit){ 0, 0 }); /* expected abort: no core dump */
		fn();
		_exit(0);
	}
	int status;
	waitpid(pid, &status, 0);
	return WIFSIGNALED(status) && WTERMSIG(status) == SIGABRT;
}

static void no_drift(void)
{
	reset();
	/* Redux's measured period, independently expressed in CPU cycles. */
	uint64_t ten_min = 600ull * CLOCK_HZ;
	uint32_t expected = ten_min / 564398u;
	clock_advance(ten_min);
	CHECK(clock_vblanks() == expected);
	CHECK(clock_vblank_cycle(expected) == (uint64_t)expected * 564398u);
	CHECK(clock_vblank_cycle(expected) <= ten_min && clock_vblank_cycle(expected + 1) > ten_min);
	CHECK(Vcount == (int)expected);
	CHECK(clock_vblank_cycle(UINT32_MAX) == (uint64_t)UINT32_MAX * 564398u);
	CHECK(clock_lines(24ull * 3600 * CLOCK_HZ) ==
	      24ull * 3600 * CLOCK_HZ * CLOCK_LINES_PER_FRAME / 564398u);
}

static void vsync_semantics(void)
{
	reset();
	clock_advance(clock_vblank_cycle(1) / 2); /* mid frame 1 */
	CHECK(VSync(-1) == 0);
	VSync(0);
	/* The pending VBlank is dispatched nine cycles into the counter-check
     * branch. That already-taken branch repeats the 19-cycle timeout block,
     * then returns through the 22-cycle check/epilogue and 60-cycle tail. */
    CHECK(Vcount == 1 && clock_now() == clock_vblank_cycle(1) + CLOCK_VBLANK_NOPAD_CPU_CYCLES + 9 + 19 + 22 + 60);
	VSync(0);
	CHECK(Vcount == 2);
	/* VSync(3): 3 VBlanks after the last return (VBlank 2), called right away. */
	VSync(3);
	CHECK(Vcount == 5);
	/* Called late (after VBlank 7): VSync(2) waits only for the next VBlank. */
	clock_advance(clock_vblank_cycle(7) - clock_now() + 10);
	VSync(2);
	CHECK(Vcount == 8);
	/* VSync(1) counts lines since the last return and does not wait. */
	uint32_t v = clock_vblanks();
	clock_advance(clock_vblank_cycle(1) / 2);
	int lines = VSync(1);
	CHECK(lines >= 130 && lines <= 132);
	CHECK(clock_vblanks() == v);
	CHECK(VSync(-1) == Vcount);
}

static volatile int flag;
static void set_flag(void) { flag = 1; }

static void polling_terminates(void)
{
	reset();
	flag = 0;
	VSyncCallback(set_flag);
	int polls = 0;
	while (!flag && polls < 100000) {
		VSync(-1);
		polls++;
	}
	CHECK(flag && polls < 100000);
	CHECK(Vcount == 1);
	CHECK(VSyncCallback(NULL) == (int)(uintptr_t)set_flag); /* returns the previous callback */
}

static int rcnt_hits;
static uint64_t rcnt_last;
static void on_rcnt2(void)
{
	rcnt_hits++;
	rcnt_last = clock_now();
}

static void root_counter(void)
{
	reset();
	rcnt_hits = 0;
	InterruptCallback(6, on_rcnt2);
	CHECK(SetRCnt(RCntCNT2, 1000, RCntMdINTR) == 1);
	uint64_t t0 = clock_now() - CLOCK_RCNT2_RETURN_CPU_CYCLES; /* mode write */
	clock_advance(8 * 1000 * 10);
	CHECK(rcnt_hits == 10);
	CHECK(rcnt_last == t0 + 8 * 1000 * 10);
	/* Each PsyQ call costs CLOCK_PSYQ_ENTRY_CYCLES before it reads the counter. */
	CHECK(GetRCnt(RCntCNT2) == CLOCK_PSYQ_ENTRY_CYCLES / 8);
	clock_advance(8 * 250);
	CHECK(GetRCnt(RCntCNT2) == 2 * CLOCK_PSYQ_ENTRY_CYCLES / 8 + 250);
	CHECK(SetRCnt(0xF2000003u, 10, 0) == 0);
	/* Polling a counter value terminates too. */
	ResetRCnt(RCntCNT2);
	while (GetRCnt(RCntCNT2) < 500) {
	}
	CHECK(GetRCnt(RCntCNT2) >= 500);
}

/* Trace of dispatched events, hashed (FNV-1a). */
static uint64_t trace_hash;
static void trace(uint64_t cycle, int kind, void *arg)
{
	(void)arg;
	uint64_t v[2] = { cycle, (uint64_t)(int64_t)kind };
	const unsigned char *b = (const unsigned char *)v;
	for (size_t i = 0; i < sizeof v; i++)
		trace_hash = (trace_hash ^ b[i]) * 1099511628211ull;
}

/* Full trace of a run, compared byte for byte. */
#define TRACE_MAX 4096
static uint64_t trace_buf[TRACE_MAX][2];
static int trace_len;
static void record(uint64_t cycle, int kind, void *arg)
{
	trace(cycle, kind, arg);
	if (trace_len < TRACE_MAX) {
		trace_buf[trace_len][0] = cycle;
		trace_buf[trace_len][1] = (uint64_t)(int64_t)kind;
		trace_len++;
	}
}

static uint64_t scenario(void)
{
	reset();
	trace_hash = 1469598103934665603ull;
	trace_len = 0;
	clock_set_trace(record);
	InterruptCallback(6, on_rcnt2);
	SetRCnt(RCntCNT2, 4410, RCntMdINTR);
	VSyncCallback(set_flag);
	for (int i = 0; i < 120; i++)
		VSync(i % 3);
	clock_set_trace(NULL);
	return trace_hash;
}

static void deterministic(void)
{
	static uint64_t first[TRACE_MAX][2];
	uint64_t a = scenario();
	int len = trace_len;
	memcpy(first, trace_buf, sizeof first);
	uint64_t b = scenario();
	CHECK(a == b && len == trace_len && len > 100);
	CHECK(memcmp(first, trace_buf, sizeof first) == 0);
	/* Same trace from a fresh process. */
	int fds[2];
	CHECK(pipe(fds) == 0);
	pid_t pid = fork();
	if (pid == 0) {
		scenario();
		write(fds[1], trace_buf, sizeof trace_buf);
		_exit(0);
	}
	static uint64_t child[TRACE_MAX][2];
	size_t got = 0;
	while (got < sizeof child) {
		ssize_t n = read(fds[0], (char *)child + got, sizeof child - got);
		if (n <= 0)
			break;
		got += (size_t)n;
	}
	waitpid(pid, NULL, 0);
	CHECK(got == sizeof child && memcmp(first, child, sizeof first) == 0);
}

static int order[8], order_len;
static void mark(void *arg) { order[order_len++] = (int)(intptr_t)arg; }
static void mark_vblank(void) { order[order_len++] = 100; }

static void same_cycle_order(void)
{
	reset();
	order_len = 0;
	clock_set_vblank_handler(mark_vblank);
	uint64_t vb = clock_vblank_cycle(1);
	clock_schedule(vb - clock_now(), mark, (void *)1); /* due exactly at the VBlank */
	clock_schedule(vb - clock_now(), mark, (void *)2);
	clock_schedule(10, mark, (void *)3);
	clock_schedule(10, mark, (void *)4);
	clock_advance(vb);
	/* same cycle: scheduling order; at the VBlank cycle: the VBlank first */
	CHECK(order_len == 5 && order[0] == 3 && order[1] == 4 && order[2] == 100 && order[3] == 1 &&
	      order[4] == 2);
}

static void cancel_ids(void)
{
	reset();
	order_len = 0;
	int a = clock_schedule(5, mark, (void *)1);
	clock_advance(10); /* a fires, its slot is free */
	int b = clock_schedule(5, mark, (void *)2);
	clock_cancel(a); /* stale id: must not cancel b */
	clock_advance(10);
	CHECK(order_len == 2 && order[1] == 2 && a != b);
	int c = clock_schedule(5, mark, (void *)3);
	clock_cancel(c);
	clock_advance(10);
	CHECK(order_len == 2);
}

/* Queries can leave a cached empty queue, a device minimum or a VBlank.
 * Exercise every mutation after a query, including slot reuse inside a callback. */
static void replace_event(void *arg)
{
	mark(arg);
	clock_schedule(0, mark, (void *)7);
}
static void queue_mutations(void)
{
	clock_reset();
	order_len = 0;
	clock_advance(1); /* query the empty device queue */
	int later = clock_schedule(100, mark, (void *)1);
	clock_advance(1); /* query the later minimum */
	int earlier = clock_schedule(10, mark, (void *)2);
	clock_advance(1);
	clock_cancel(earlier);
	clock_advance(20);
	CHECK(order_len == 0);
	clock_schedule(10, mark, (void *)6); /* earlier than the cached later minimum */
	clock_advance(10);
	CHECK(order_len == 1 && order[0] == 6);
	clock_cancel(later);
	order_len = 0;
	clock_advance(1); /* cache empty again */
	clock_schedule(10, replace_event, (void *)3);
	clock_advance(10);
	CHECK(order_len == 2 && order[0] == 3 && order[1] == 7);
	clock_schedule(20, mark, (void *)5);
	clock_advance(1);
	clock_reset(); /* discard a previously cached pending event */
	clock_advance(50);
	CHECK(order_len == 2);
	clock_schedule(1, mark, (void *)4);
	clock_advance(1);
	CHECK(order_len == 3 && order[2] == 4);
}

static uint64_t inside, after;
static void calls_psyq(void)
{
	GetRCnt(RCntCNT2); /* a PsyQ call inside a handler advances time */
	inside = clock_now();
}

static void delay_counter(void *arg)
{
	clock_advance((uintptr_t)arg); /* interrupts stay masked during this event */
}

static void late_root_counter(void)
{
	reset();
	rcnt_hits = 0;
	InterruptCallback(6, on_rcnt2);
	SetRCnt(RCntCNT2, 1000, RCntMdINTR);
	uint64_t origin = clock_now() - CLOCK_RCNT2_RETURN_CPU_CYCLES;
	/* Cross three targets while masked, including a partial /8 tick. One
	 * pending IRQ is delivered; the next target retains its original phase. */
	clock_schedule(7990 - CLOCK_RCNT2_RETURN_CPU_CYCLES, delay_counter, (void *)(uintptr_t)17013);
	clock_advance(7990 - CLOCK_RCNT2_RETURN_CPU_CYCLES);
	clock_advance(0);
	CHECK(rcnt_hits == 1 && rcnt_last == origin + 25003);
	CHECK(GetRCnt(RCntCNT2) == (1003 + CLOCK_PSYQ_ENTRY_CYCLES) / 8);
	clock_advance(origin + 32000 - clock_now() - 1);
	CHECK(rcnt_hits == 1);
	clock_advance(1);
	CHECK(rcnt_hits == 2 && rcnt_last == origin + 32000);
}

static void handler_calls_psyq(void)
{
	reset();
	InterruptCallback(6, calls_psyq);
	SetRCnt(RCntCNT2, 1, RCntMdINTR); /* 8-cycle period, shorter than one PsyQ call */
	uint64_t t0 = clock_now();
	clock_advance(1000);
	after = clock_now();
	CHECK(after >= inside && inside > t0); /* never backwards, no runaway recursion */
	InterruptCallback(6, NULL);
	SetRCnt(RCntCNT2, 1000, 0); /* no IRQ: no events */
	uint64_t t1 = clock_now();
	clock_advance(100000);
	CHECK(clock_now() == t1 + 100000);
	CHECK(GetRCnt(RCntCNT2) == (long)(((100000 + CLOCK_PSYQ_ENTRY_CYCLES) / 8) & 0xFFFF));
}

static void vsync_from_trap(void) { VSync(0); }

static void wait_in_handler(void)
{
	reset();
	VSyncCallback(vsync_from_trap); /* a blocking wait from the VBlank trap */
	clock_advance(clock_vblank_cycle(2));
}

static void handler_wait_aborts(void)
{
	CHECK(aborts(wait_in_handler));
}

static int slot2_calls;
static void slot2(void) { slot2_calls++; }

static void reset_callback_once(void)
{
	psyq_libapi_reset();
	clock_reset();
	psyq_libetc_reset();
	CHECK(ResetCallback() != 0); /* first call starts the interrupt environment */
	VSyncCallbacks(2, slot2);
	slot2_calls = 0;
	CHECK(ResetCallback() == 0); /* later calls change nothing */
	VSync(0);
	CHECK(slot2_calls == 1);
}

static void target_zero(void)
{
	reset();
	rcnt_hits = 0;
	InterruptCallback(6, on_rcnt2);
	SetRCnt(RCntCNT2, 0, RCntMdINTR);
	clock_advance(8 * 0x10000 - CLOCK_RCNT2_RETURN_CPU_CYCLES - 1);
	CHECK(rcnt_hits == 0);
	clock_advance(1);
	CHECK(rcnt_hits == 1);
	/* ResetRCnt while armed restarts the period. */
	clock_advance(8 * 0x8000);
	ResetRCnt(RCntCNT2);
	clock_advance(8 * 0x10000 - 1);
	CHECK(rcnt_hits == 1);
	clock_advance(1);
	CHECK(rcnt_hits == 2);
}

static void *other_thread(void *arg)
{
	(void)arg;
	clock_advance(1);
	return NULL;
}

static void owner_thread(void)
{
	pid_t pid = fork();
	if (pid < 0) {
		perror("fork");
		exit(2);
	}
	if (pid == 0) {
		freopen("/dev/null", "w", stderr);
		setrlimit(RLIMIT_CORE, &(struct rlimit){ 0, 0 }); /* expected abort: no core dump */
		reset();
		clock_advance(1); /* this thread owns the clock */
		pthread_t t;
		pthread_create(&t, NULL, other_thread, NULL);
		pthread_join(t, NULL);
		_exit(0);
	}
	int status;
	waitpid(pid, &status, 0);
	CHECK(WIFSIGNALED(status) && WTERMSIG(status) == SIGABRT);
}

static void cost_callback(void *arg)
{
	(void)arg;
	clock_psyq_entry();
}
static void cost_accounting(void)
{
	reset();
	uint64_t before[CLOCK_COST_COUNT], after[CLOCK_COST_COUNT];
	clock_cost_snapshot(before);
	clock_schedule(10, cost_callback, NULL);
	clock_advance_cost(1000, CLOCK_COST_CD);
	clock_cost_snapshot(after);
	CHECK(after[CLOCK_COST_CD] - before[CLOCK_COST_CD] == 1000 - CLOCK_PSYQ_ENTRY_CYCLES);
	CHECK(after[CLOCK_COST_PSYQ] - before[CLOCK_COST_PSYQ] == CLOCK_PSYQ_ENTRY_CYCLES);
	uint64_t sum = 0;
	for (unsigned i = 0; i < CLOCK_COST_COUNT; i++) sum += after[i];
	CHECK(sum == clock_now());
	/* The same IRQ interrupts a CPU loop rather than a drive deadline:
	 * all 1000 cycles of foreground work must still execute. */
	uint64_t start = clock_now();
	clock_schedule(10, cost_callback, NULL);
	clock_advance_cost(1000, CLOCK_COST_CPU);
	CHECK(clock_now() == start + 1064);
	clock_reset();
	clock_cost_snapshot(after);
	for (unsigned i = 0; i < CLOCK_COST_COUNT; i++) CHECK(after[i] == 0);
}

static void first_vsync_origin(void)
{
	reset();
	vsync_returns = 0;
	uint64_t before = clock_now();
	VSync(-1);
	CHECK(vsync_returns == 1 && clock_now() - before == 82);
	VSync(1);
	CHECK(vsync_returns == 2);
	VSync(0);
	CHECK(vsync_returns == 3);
}

static int pad_applied, pad_always;
static void pad_observer(void)
{
	pad_applied = port_pad_latch_applies();
	if (pad_always) port_pad_latch_always(0x4000);
	else port_pad_latch(0x4000);
}
static void sound_callback(void) { clock_advance_cost(6403, CLOCK_COST_CPU); }
static void sound_irq(void *arg) { (void)arg; psyq_raise_irq(6); }
static void pad_irq_publication(void)
{
	/* OpenBIOS checks VBlank once, before the PsyQ timer callback. A
	 * VBlank first seen inside that callback gets ACKed without a pad poll.
	 * After trapIntr's last I_STAT loop read, VBlank enters BIOS again and
	 * publishes the new packet even while the old exception is returning. */
	const unsigned offsets[] = {1000, 2000, 8830};
	for (unsigned i = 0; i < sizeof offsets / sizeof offsets[0]; i++) for (pad_always = 0; pad_always < 2; pad_always++) {
		int missed = i == 1 && !pad_always; /* a player's input never waits for the next poll */
		reset();
		PadInit(0);
		port_pad_latch(0);
		InterruptCallback(6, sound_callback);
		psyq_irq_cpu_cost(6, 1230, 2394, 230);
		clock_set_vblank_observer(pad_observer);
		uint64_t vb = clock_vblank_cycle(clock_vblanks() + 1);
		clock_schedule(vb - clock_now() - offsets[i], sound_irq, NULL);
		clock_advance(vb - clock_now() + 20000);
		CHECK(pad_applied == (i != 1));
		CHECK(port_pad_value() == (missed ? 0u : 0x40u));
		CHECK(PadRead(0) == (missed ? 0u : 0x40u));
		clock_advance(clock_vblank_cycle(clock_vblanks() + 1) - clock_now());
		CHECK(PadRead(0) == 0x40u);
		clock_set_vblank_observer(NULL);
	}
}

static uint64_t branch_seen[2], branch_epoch[2];
static void branch_event(void *arg)
{
    unsigned index = (uintptr_t)arg;
    branch_seen[index] = clock_now();
    branch_epoch[index] = clock_poll_boundary();
    if (!index) clock_advance_cost(30, CLOCK_COST_CPU);
}
static void polling_branch_dispatch(void)
{
    clock_reset();
    clock_schedule(10, branch_event, (void *)0);
    clock_schedule(20, branch_event, (void *)1);
    clock_poll_branch(15);
    CHECK(branch_seen[0] == 15 && branch_seen[1] == 45);
    CHECK(branch_epoch[0] == 15 && branch_epoch[1] == 15);
    CHECK(clock_now() == 45 && clock_poll_boundary() == 0);
    clock_poll_branch(7);
    CHECK(clock_now() == 52);
}

int main(void)
{
    queue_mutations();
    polling_branch_dispatch();
	pad_irq_publication();
	first_vsync_origin();
	cost_accounting();
	no_drift();
	vsync_semantics();
	polling_terminates();
	root_counter();
	late_root_counter();
	deterministic();
	same_cycle_order();
	cancel_ids();
	handler_calls_psyq();
	handler_wait_aborts();
	reset_callback_once();
	target_zero();
	owner_thread();
	printf("test_clock: %s\n", failures ? "FAIL" : "OK");
	return failures != 0;
}
