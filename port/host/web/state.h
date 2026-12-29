#ifndef PORT_WEB_STATE_H
#define PORT_WEB_STATE_H
void web_state_vblank(void);   /* the inputs of this VBlank are recorded */
int web_state_replaying(void); /* a loaded state still catches up with its save: no pacing, sound or live input */
#endif
