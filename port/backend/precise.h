#ifndef PORT_PRECISE_H
#define PORT_PRECISE_H
#include <stdint.h>
/* Screen positions before the GTE cuts them to whole pixels (AD-9), for a Renderer that can use them. The GTE notes each
 * SXY word where the game stores it, usually the packet itself; the vertex of a packet is found again by its address and
 * its value. Only the image depends on it: nothing here is part of the game state. */
typedef struct { float x, y, z; } Precise; /* x and y in pixels, floor() of them is the word; z 0: none */
void precise_enable(int on);
void precise_store(const void *address, uint32_t word, Precise position);
Precise precise_find(const void *address, uint32_t word);
#endif
