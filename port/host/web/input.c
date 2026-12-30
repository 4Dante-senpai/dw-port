/* Live input on the web (the native twin is port/host/sdl/input.c). The Shell samples keyboard and
 * gamepads on the main thread and publishes the wire-order button mask; the game thread latches
 * it once per VBlank, so a sample reaches PadRead at the first VBlank after it was written. */
#include "input.h"
#include <emscripten.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <errno.h>
#include "../plat.h"
#include "pace.h"
#include "state.h"
#include "../../psyq/clock.h"
#include "../../psyq/crt.h"
#include "../../psyq/options.h"
#include "../../psyq/playtest.h"

extern void port_pad_latch(uint16_t wire);
extern void port_pad_latch_always(uint16_t wire);
extern uint32_t port_pad_value(void);

/* u32 words shared with the Shell (inputControls in port/web/dev/index.html uses these indices):
 * mask and sample number (main thread: mask first, then the number), then the number, VBlank and
 * PadRead value of the last latch (game thread), and the game options (main thread). */
enum { MASK, SEQ, LATCHED_SEQ, LATCHED_VBLANK, PAD_VALUE, OPTIONS, WORDS };
static _Atomic uint32_t block[WORDS];
EMSCRIPTEN_KEEPALIVE void *web_input_address(void) { return block; }
typedef struct { uint32_t vblank; uint16_t mask; int64_t options; /* -1: unchanged */ } ReplayEvent;
static ReplayEvent *events;
static size_t event_count, next_event;
static int replay, replay_absolute;
void web_input_replay_absolute(void) { replay_absolute = 1; }
static uint16_t replay_mask;
int web_input_live(void) { return !replay && !web_state_replaying() && !port_capture_active(); }
static int read_events(const char *path)
{
    FILE *file = fopen(path, "r");
    if (!file) return -1;
    char line[128], k[64], mask[64], options[64], extra, *end;
    int failed = 0;
    while (fgets(line, sizeof(line), file)) {
        int fields = sscanf(line, "%63s %63s %63s %c", k, mask, options, &extra);
        if (fields != 2 && fields != 3) { failed = 1; break; }
        int64_t changed = fields == 3 ? strtoll(options, &end, 16) : -1;
        if (fields == 3 && (*end || changed < 0 || changed > PORT_OPTIONS_ALL)) { failed = 1; break; }
        errno = 0;
        unsigned long vblank = strtoul(k, &end, 10);
        if (errno || k[0] < '0' || k[0] > '9' || *end || vblank > UINT32_MAX ||
            (event_count && vblank <= events[event_count-1].vblank)) { failed = 1; break; }
        errno = 0;
        unsigned long value = strtoul(mask, &end, 16);
        if (errno || mask[0] == '-' || mask[0] == '+' || *end || value > UINT16_MAX) { failed = 1; break; }
        ReplayEvent *next = realloc(events, (event_count + 1) * sizeof(*events));
        if (!next) { failed = 1; break; }
        events = next;
        events[event_count++] = (ReplayEvent){vblank, value, changed};
    }
    failed |= ferror(file) != 0;
    failed |= fclose(file) != 0;
    return failed ? -1 : 0;
}
int web_input_replay(const char *path)
{
    replay = !read_events(path);
    return replay ? 0 : -1;
}
/* The inputs of a loaded state. A replay goes on with its own file, from the start: the next VBlank catches up. */
void web_input_load(const char *path)
{
    next_event = 0; replay_mask = 0;
    if (replay) return;
    event_count = 0;
    if (read_events(path)) { fprintf(stderr, "savestate: cannot read its inputs\n"); exit(1); }
}
void plat_input_vblank(void)
{
    if (!(replay && replay_absolute) && !port_playtest_started()) return;
    if (replay || web_state_replaying()) {
        uint32_t now = replay_absolute ? clock_vblanks() : port_playtest_vblank();
        while (next_event < event_count && events[next_event].vblank <= now) {
            if (events[next_event].options >= 0) port_options = (uint32_t)events[next_event].options;
            replay_mask = events[next_event++].mask;
        }
        if (replay_absolute) port_pad_latch(replay_mask); /* scenes compared with the reference emulator */
        else port_pad_latch_always(replay_mask);
        web_state_vblank();
        return;
    }
    /* Scene captures take no live input, as in native-headless. */
    if (port_capture_active()) return;
    web_pace_vblank();
    uint32_t seq = atomic_load(&block[SEQ]);
    port_options = atomic_load(&block[OPTIONS]) & PORT_OPTIONS_ALL;
    port_pad_latch_always((uint16_t)atomic_load(&block[MASK]));
    web_state_vblank();
    atomic_store(&block[PAD_VALUE], port_pad_value());
    atomic_store(&block[LATCHED_VBLANK], clock_vblanks());
    atomic_store(&block[LATCHED_SEQ], seq);
}
