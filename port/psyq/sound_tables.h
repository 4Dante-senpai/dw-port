#ifndef DW1_SOUND_TABLES_H
#define DW1_SOUND_TABLES_H
#include <stddef.h>
#include <stdint.h>
int sound_load_tables(char *err, size_t errlen);
const void *sound_table(const char *name, size_t *size);
/* Synthetic fixtures may supply table data without a user disc. */
int sound_set_table(const char *name, const void *data, size_t size);
uint16_t sound_reverb_start(unsigned mode);
uint16_t sound_reverb_param(unsigned mode, unsigned index);
uint16_t sound_pitch(unsigned index);
/* COLLISION_GRACE_ROTATION[dir][col] with the PS1 neighbours for dir in -8..15. */
int16_t sound_collision_grace(int dir, unsigned col);
#define SOUND_PITCH_COUNT 200
#endif
