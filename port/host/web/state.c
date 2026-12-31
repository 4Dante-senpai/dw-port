/* Save states for the Shell (saveStates in port/web/dev/index.html). The game thread keeps a recent copy of its
 * state, taken in the main loop; the Shell stores that copy with the inputs recorded since then. To load, the Shell
 * fills web_state_buffer and asks for it: the game restarts from the copy and replays the inputs without pacing or
 * sound up to the VBlank of the save (docs/port/save-states.md). */
#include "state.h"
#include <emscripten.h>
#include <emscripten/threading.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include "../../psyq/playtest.h"
#include "../../psyq/port.h"
#include "../../psyq/savestate.h"
#include "audio.h"
#include "input.h"
#include "pace.h"
#include "partner.h"

#define COPY_VBLANKS 300 /* 5 s: what a load in the main loop has to replay at most */

/* u32 words shared with the Shell, which uses these indices: copies taken so far, VBlank, address and size of the
 * last one, the game's VBlank (its inputs are already recorded), load request, and VBlank to replay up to. */
enum { COPIES, BASE_VBLANK, BASE_ADDRESS, SIZE, VBLANK, LOAD, UNTIL, WORDS };
static _Atomic uint32_t words[WORDS];
static void *copies[2], *loading;
static uint32_t loading_size;
EMSCRIPTEN_KEEPALIVE void *web_state_address(void) { return words; }
/* The Shell only offers states of this very build, so the size never changes while the page lives. */
EMSCRIPTEN_KEEPALIVE void *web_state_buffer(uint32_t size)
{
    if (!loading) loading = malloc(loading_size = size);
    return loading;
}
void web_state_vblank(void) { atomic_store(&words[VBLANK], port_playtest_vblank()); }
int web_state_replaying(void) { return port_playtest_vblank() < atomic_load(&words[UNTIL]); }
int plat_state_pending(void) { return atomic_load(&words[LOAD]) != 0; }
void plat_state_point(void)
{
    web_partner_present();
    uint32_t loaded = atomic_exchange(&words[LOAD], 0);
    if (loaded) {
        if (!loading || loading_size != port_state_size()) { fprintf(stderr, "savestate: wrong size\n"); exit(1); }
        port_state_get(loading);
        web_audio_bind();
        web_renderer_reload();
        web_input_load("state.txt");
        web_pace_restart();
        web_state_vblank();
    }
    if (!port_state_size()) return; /* this page keeps no states */
    /* A load needs its own copy at once: the last one belongs to the run it abandoned. */
    uint32_t now = port_playtest_vblank(), taken = atomic_load(&words[COPIES]);
    if (!loaded && taken && now - atomic_load(&words[BASE_VBLANK]) < COPY_VBLANKS) return;
    /* Alternate buffers: the Shell reads the last copy while the next one is written. */
    void **copy = &copies[taken & 1];
    if (!*copy) *copy = malloc(port_state_size());
    PORT_ASSERT(*copy);
    if (!*copy) return;
    port_state_put(*copy);
    atomic_store(&words[SIZE], port_state_size());
    atomic_store(&words[BASE_ADDRESS], (uint32_t)(uintptr_t)*copy);
    atomic_store(&words[BASE_VBLANK], now);
    atomic_store(&words[COPIES], taken + 1);
    /* Not at the request: the abandoned run could still record an input. Nor before this copy: the Shell would take
     * the last one of that run for the current game. */
    if (loaded) MAIN_THREAD_EM_ASM({ Module.states.loaded(); });
}
