#ifndef PORT_SAVESTATE_H
#define PORT_SAVESTATE_H

#include <stddef.h>

/*
 * Save states (story 9.3, docs/port/save-states.md). The game's own C stack cannot be copied in WASM, so a
 * state is taken only where it holds nothing: between two frames of the main loop (src/main/main.c). There
 * the whole state is static memory: the ranges written by tools/port/savestate/ranges.py, plus the fields
 * the runtime modules hand to port_state_visit.
 */
typedef void (*PortStateVisit)(void *data, size_t size);

typedef struct {
	const char *ranges;   /* output of ranges.py for this very binary */
	const char *save;     /* file to write at the first point at or after save_vblank */
	unsigned long save_vblank;
	const char *load;     /* file to restore before the first frame */
} PortStateConfig;

int port_state_prepare(const PortStateConfig *config); /* 0, or -1 with a message on stderr */
/* Bytes of a state, and the copy itself; only at a safe point. 0 without ranges. */
size_t port_state_size(void);
void port_state_put(void *buffer);
void port_state_get(const void *buffer);

int port_state_pending(void); /* a load is waiting: main skips its start-up */
void port_state_point(void);  /* the main loop is between two frames */

/* Abandons the frame in progress and starts the game's main again, which finds a load pending (crt.c). Only from
 * the game thread, outside event handlers. Weak for the libetc tests, which link no runtime. */
_Noreturn void port_state_restart(void) __attribute__((weak));

/* Optional host hooks: a load waiting in the host, and the safe point. */
int plat_state_pending(void) __attribute__((weak));
void plat_state_point(void) __attribute__((weak));

/* Fields of the modules left out of the ranges. */
void port_crt_state(PortStateVisit visit);
void port_playtest_state(PortStateVisit visit);
void port_scene_state(PortStateVisit visit);
void port_card_state(PortStateVisit visit);

void port_overlay_alias_drop(void); /* libcd.c */

#endif
