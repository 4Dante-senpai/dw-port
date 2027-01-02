#ifndef DW1_WEB_PACE_H
#define DW1_WEB_PACE_H
/* Wall pacing of the game thread at a blocking VSync, with the Shell's pause (AD-8, FR-15). */
void web_pace(void);
/* Live input only: holds each VBlank until its wall time, so the input it latches is the latest one. */
void web_pace_vblank(void);
/* The game waits for the disc in a live session: those VBlanks take no wall time. */
int web_pace_loading(void);
void web_pace_hold(void);
/* The VBlank count jumps (a save state was loaded). */
void web_pace_restart(void);
void *web_control_address(void);
/* Wall clock factor asked for by the Shell, 1 by default and while a finisher charges (AD-8, FR-18). Game thread only. */
unsigned web_pace_speed(void);
/* present_gl.c: the state brings the drawing hooks and the VRAM of the session that saved it. */
void web_renderer_reload(void);
/* present_gl.c: shows the frame at its first VBlank, before the wait; the next plat_present only paces. */
void web_present_early(void);
#endif
