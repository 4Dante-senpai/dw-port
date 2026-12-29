#ifndef DW1_WEB_PACE_H
#define DW1_WEB_PACE_H
/* Wall pacing of the game thread at a blocking VSync, with the Shell's pause (AD-8, FR-15). */
void web_pace(void);
void web_pace_hold(void);
/* The VBlank count jumps (a save state was loaded). */
void web_pace_restart(void);
void *web_control_address(void);
/* Wall clock factor asked for by the Shell, 1 by default (AD-8, FR-18). */
unsigned web_pace_speed(void);
/* present_gl.c: the state brings the drawing hooks and the VRAM of the session that saved it. */
void web_renderer_reload(void);
#endif
