/* Wall pacing of the game thread at each VSync that presents a frame (the native model, port/host/sdl/video.c),
 * plus the Shell's pause: the game thread is held inside VSync, so no VBlank is dispatched. */
#include "pace.h"
#include <emscripten.h>
#include <emscripten/threading.h>
#include <stdatomic.h>
#include <stdio.h>
#include "../../psyq/clock.h"
#include "../../psyq/crt.h"
#include "../../psyq/savestate.h"
#include "../../psyq/playtest.h"
#include "input.h"
#include "../guide.h"
#include "state.h"

/* i32 words shared with the Shell (pauseControls in port/web/dev/index.html uses these indices):
 * pause (main thread: 1 = hold at the next VSync), held (1 while the game thread waits), VBlanks
 * since the anchor, resynchronizations, pauses taken, and stall (main thread, tests only:
 * milliseconds the next frame takes on the wall, to exercise the late path), speed (main thread), and the
 * frames paced at normal speed, the VBlanks they took, the VBlanks they were late by (NFR-2),
 * and the VBlanks spent waiting for the disc, which take no wall time. */
enum { PAUSE, HELD, VBLANKS, RESYNCHRONIZATIONS, PAUSES, STALL, SPEED, FRAMES, LATE, PACED, LOADING, WORDS };
static _Atomic uint32_t control[WORDS];
static uint64_t deadline, remainder;
static uint32_t anchor_vblank, last_vblank;
static uint64_t arrival; /* when the game reached arrival_vblank, before holding it */
static uint32_t arrival_vblank;
static int anchored;
static unsigned previous_speed = 1;
EMSCRIPTEN_KEEPALIVE void *web_control_address(void) { return control; }
unsigned web_pace_speed(void)
{
    unsigned speed = atomic_load(&control[SPEED]);
    /* The presses of a finisher's charge count per game frame: faster than x1 nobody can fill the bar. */
    return speed > 1 && !finisher_charging() ? speed : 1;
}
static uint64_t now_ns(void) { return (uint64_t)(emscripten_get_now() * 1e6); }
void web_pace_hold(void)
{
    atomic_store(&control[HELD], 1);
    atomic_fetch_add(&control[PAUSES], 1);
    while (atomic_load(&control[PAUSE]))
        emscripten_futex_wait((void *)&control[PAUSE], 1, __builtin_inf());
    atomic_store(&control[HELD], 0);
    /* The paused wall time is not owed: restart the deadline instead of resynchronizing. */
    deadline = now_ns();
    remainder = 0;
}
/* After a load the VBlank count jumps: anchor again at the next frame. */
void web_pace_restart(void) { anchored = 0; remainder = 0; }
extern int port_cd_blocking(void); /* libcd.c */
int web_pace_loading(void) { return anchored && web_input_live() && port_cd_blocking(); }
static void wait_until(uint64_t until)
{
    uint64_t now;
    while ((now = now_ns()) < until && !atomic_load(&control[PAUSE]))
        emscripten_futex_wait((void *)&control[PAUSE], 0, (until - now) / 1e6);
}
void web_pace_vblank(void)
{
    if (!anchored) return;
    web_present_early();
    uint32_t vblank = clock_vblanks();
    if (web_pace_loading()) {
        /* What the read takes for real is not owed either. */
        last_vblank = vblank; anchor_vblank++;
        deadline = now_ns(); remainder = 0;
        atomic_fetch_add(&control[LOADING], 1);
        return;
    }
    arrival = now_ns(); arrival_vblank = vblank;
    wait_until(deadline + (remainder + (uint64_t)(vblank - last_vblank) * CLOCK_VBLANK_NUM * 1000000000ull) /
               CLOCK_VBLANK_DEN / web_pace_speed());
}
void web_pace(void)
{
    if (port_state_pending()) port_state_restart();
    if (web_state_replaying()) {
        web_pace_restart();
        if (atomic_load(&control[PAUSE])) web_pace_hold();
        return;
    }
    if (port_capture_active()) return;
    uint32_t stall = atomic_exchange(&control[STALL], 0);
    for (double until = emscripten_get_now() + stall, left; stall && (left = until - emscripten_get_now()) > 0;)
        emscripten_futex_wait((void *)&control[STALL], 0, left);
    uint32_t vblank = clock_vblanks();
    uint64_t now = arrival && arrival_vblank == vblank ? arrival : now_ns();
    unsigned speed = web_pace_speed();
    if (!anchored) {
        anchored = 1;
        anchor_vblank = last_vblank = vblank;
        deadline = now;
    } else {
        uint32_t took = vblank - last_vblank;
        remainder += (uint64_t)took * CLOCK_VBLANK_NUM * 1000000000ull;
        last_vblank = vblank;
        deadline += remainder / CLOCK_VBLANK_DEN / speed; remainder %= CLOCK_VBLANK_DEN;
        if (speed == 1 && previous_speed == 1) {
            atomic_fetch_add(&control[FRAMES], 1);
            atomic_fetch_add(&control[PACED], took);
            if (now > deadline) atomic_fetch_add(&control[LATE], 1 + (uint32_t)((now - deadline) * CLOCK_VBLANK_DEN / 1000000000ull / CLOCK_VBLANK_NUM));
        }
        if (now > deadline && now - deadline > 4ull * CLOCK_VBLANK_NUM * 1000000000ull / CLOCK_VBLANK_DEN) {
            /* Fast forward asks for more than some machines give: running late is expected there. */
            if (speed == 1 && previous_speed == 1) {
                atomic_fetch_add(&control[RESYNCHRONIZATIONS], 1);
                fprintf(stderr, "dw1: pacing resynchronization vblank=%u playtest=%u late_ns=%llu\n",
                        vblank - anchor_vblank, port_playtest_vblank(), (unsigned long long)(now - deadline));
            }
            deadline = now;
            remainder = 0;
        }
    }
    previous_speed = speed;
    atomic_store(&control[VBLANKS], vblank - anchor_vblank);
    wait_until(deadline);
    if (atomic_load(&control[PAUSE])) web_pace_hold();
    if (port_state_pending()) port_state_restart();
}
