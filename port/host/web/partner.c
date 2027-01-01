/* What the Shell's partner panel and guide show (partnerPanel, evolutionGuide and cityList in port/web/dev/index.html). It only reads: the main thread copies
 * the fields while the game runs, so nothing here can change the game's state. */
#include <dw/clock.h>
#include <dw/entity.h>
#include <dw/params.h>
#include <dw/partner.h>
#include <emscripten.h>
#include <stdatomic.h>
#include "../../psyq/playtest.h"
#include "../guide.h"
#include "partner.h"

#define MOVIE 7 /* MOV_REL */

/* The frame loop runs with a partner; the title, its menus, the VS mode and every movie come after a movie overlay
 * loads and before the loop starts again (src/main/main.c). */
static _Atomic int present;
void web_partner_present(void) { atomic_store(&present, 1); }
void plat_overlay(unsigned overlay) { if (overlay == MOVIE) atomic_store(&present, 0); }

/* int32 values in the order of FIELDS in the Shell, the species name and the name the player gave (Shift JIS). */
static struct {
    int32_t present, hungry, energy, energy_cap, tiredness, weight, discipline, happiness, care_mistakes, virus;
    char species[20], name[20];
    int32_t hp, hp_max, mp, mp_max, offense, defense, speed, brains, age, lives, battles, techniques;
} view;
_Static_assert(sizeof(view) == 128, "layout read by the Shell");
EMSCRIPTEN_KEEPALIVE void *web_partner(void)
{
    int32_t type = PARTNER_ENTITY.digimonEntity.entity.type;
    view.present = atomic_load(&present) && type >= 0 && type < NUM_PARTNER_DIGIMON;
    if (!view.present) return &view;
    view.hungry = (PARTNER_PARA.condition & CONDITION_HUNGRY) != 0;
    view.energy = PARTNER_PARA.energyLevel;
    view.energy_cap = RAISE_DATA[type].energyCap;
    view.tiredness = PARTNER_PARA.tiredness;
    view.weight = PARTNER_PARA.weight;
    view.discipline = PARTNER_PARA.discipline;
    view.happiness = PARTNER_PARA.happiness;
    view.care_mistakes = PARTNER_PARA.careMistakes;
    view.virus = PARTNER_PARA.virusBar;
    const Stats *stats = &PARTNER_ENTITY.digimonEntity.stats;
    view.hp = stats->current.currentHP;
    view.hp_max = stats->base.hp;
    view.mp = stats->current.currentMP;
    view.mp_max = stats->base.mp;
    view.offense = stats->base.off;
    view.defense = stats->base.def;
    view.speed = stats->base.speed;
    view.brains = stats->base.brain;
    view.age = PARTNER_PARA.age;
    view.lives = PARTNER_ENTITY.lives;
    view.battles = PARTNER_PARA.battles;
    view.techniques = __builtin_popcount(PARTNER_ENTITY.learnedMoves[0]) + __builtin_popcount(PARTNER_ENTITY.learnedMoves[1]);
    __builtin_memcpy(view.species, DIGIMON_DATA[type].name, sizeof(view.species));
    __builtin_memcpy(view.name, PARTNER_ENTITY.name, sizeof(view.name));
    return &view;
}
EMSCRIPTEN_KEEPALIVE void *web_guide(void)
{
    static Guide guide;
    guide_read(&guide, atomic_load(&present));
    return &guide;
}
EMSCRIPTEN_KEEPALIVE void *web_city(void)
{
    static City city;
    city_read(&city, atomic_load(&present));
    return &city;
}
/* Minutes played, as the game counts them, for the save slots. */
EMSCRIPTEN_KEEPALIVE int web_playtime(void) { return PLAYTIME_HOURS * 60 + PLAYTIME_MINUTES; }
