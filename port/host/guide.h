/* What the Shell's guide shows: evolutions (story 12.1) and the Digimon of the city (story 12.2). The layouts are read by
 * evolutionGuide and cityList in port/web/dev/index.html. */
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

#define CITY_IDS 59 /* recalculatePPandArena counts the ids 3 to 58 of level 3 or more */
typedef struct {
    int32_t present, prosperity, area /* the screen's index in MAP_NAME_PTR, -1: none */;
    uint32_t recruited[2]; /* bit N: Digimon N is in the city */
    char area_name[48]; /* Shift JIS */
    char names[CITY_IDS][20]; /* Shift JIS; empty: not a recruit */
} City;
_Static_assert(sizeof(City) == 1248, "layout read by the Shell");

void city_read(City *city, int present);

/* A player is charging a finisher with L1/R1, in any of the three battle overlays. */
int finisher_charging(void);
#endif
