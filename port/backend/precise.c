#include "precise.h"
#include <stdlib.h>
#define SLOTS 65536
static struct { const void *address; uint32_t word; Precise position; } *slots; /* NULL: off */
void precise_enable(int on)
{
    if (!on) { free(slots); slots = NULL; }
    else if (!slots) slots = calloc(SLOTS, sizeof(*slots)); /* without memory, whole pixels */
}
static unsigned slot(const void *address) { return (unsigned)((uintptr_t)address / 4) % SLOTS; }
void precise_store(const void *address, uint32_t word, Precise position)
{
    unsigned i = slot(address);
    if (!slots) return;
    slots[i].address = address; slots[i].word = word; slots[i].position = position;
}
Precise precise_find(const void *address, uint32_t word)
{
    unsigned i = slot(address);
    if (slots && slots[i].address == address && slots[i].word == word) return slots[i].position;
    return (Precise){0, 0, 0};
}
