/* What the Shell's evolution guide shows (story 12.1). The layout is read by evolutionGuide in port/web/dev/index.html. */
#ifndef DW1_GUIDE_H
#define DW1_GUIDE_H
#include <stdint.h>

#define GUIDE_FORMS 6
/* Bits of GuideForm.points: the four points of calculateRequirementScore. */
enum { GUIDE_STATS = 1, GUIDE_WEIGHT = 2, GUIDE_CARE = 4, GUIDE_EXTRA = 8 };

typedef struct {
    int32_t id, points;
    /* EVOLUTION_REQS of the form; -1 is no requirement. HP and MP are the game's tenths. */
    int32_t digimon, hp, mp, offense, defense, speed, brains, care, weight, discipline, happiness, battles, techs, flags;
    char name[20], from_name[20]; /* Shift JIS */
} GuideForm;

typedef struct {
    int32_t present, type, level, hours, next /* -1: none now */, count;
    uint32_t raised[2]; /* bit N: the player has raised Digimon N */
    /* The partner now. highest is the stat a Rookie form asks for: 0 HP, 1 MP, 2 offense, ... 5 brains. */
    int32_t hp, mp, offense, defense, speed, brains, care, weight, discipline, happiness, battles, techs, highest;
    char next_name[20];
    GuideForm forms[GUIDE_FORMS];
} Guide;
_Static_assert(sizeof(GuideForm) == 104 && sizeof(Guide) == 728, "layout read by the Shell");

/* Fills the guide from the game's memory without writing it. Nothing is read when present is 0. */
void guide_read(Guide *guide, int present);
#endif
