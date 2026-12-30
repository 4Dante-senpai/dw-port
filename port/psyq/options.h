/* Game options: changes to the game that the player may turn on (docs/port/game-options.md). One bit each, all
 * off by default. The value belongs to the game's state: it only changes at a VBlank, together with the pad, so
 * recordings, save states and sessions carry it. Defined in scene.c. */
#ifndef PORT_OPTIONS_H
#define PORT_OPTIONS_H
#include <stdint.h>
#define PORT_OPTION_SHORT_FADES 1u
#define PORT_OPTIONS_ALL 1u
extern uint32_t port_options;
#endif
