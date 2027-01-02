/* The partner's possible evolutions, from the game's own tables and selection functions, and who has joined the city.
 * It only reads. */
#include <dw/entity.h>
#include <dw/evl.h>
#include <dw/map.h>
#include <dw/params.h>
#include <dw/partner.h>
#include <dw/script.h>
#include <dw/world_object.h>
#include "guide.h"

int16_t getInTrainingEvolutionTarget(int32_t currentDigimon);
int16_t getRookieEvolutionTarget(int32_t currentDigimon);
int16_t getChampionEvolutionTarget(int32_t currentDigimon);
int32_t hasDigimonRaised(int32_t digimonId);
int8_t getNumMasteredMoves(void);
extern uint8_t CURRENT_SCREEN;
extern char *MAP_NAME_PTR[];

#define NUM_PATHS (int32_t)(sizeof(EVOLUTION_PATHS) / sizeof(EVOLUTION_PATHS[0]))

/* calculateRequirementScore without its already-raised adjustment, one bit per point (test_guide.c compares them). */
static int32_t points(const Guide *guide, int32_t target)
{
    const EvoRequirements *reqs = &EVOLUTION_REQS[target];
    const int32_t stats[6] = {guide->hp / 10, guide->mp / 10, guide->offense, guide->defense, guide->speed, guide->brains};
    const int32_t wanted[6] = {reqs->hp, reqs->mp, reqs->offense, reqs->defense, reqs->speed, reqs->brain};
    int32_t met = 0, all = 1;
    for (int i = 0; i < 6; i++) all &= stats[i] >= wanted[i];
    if (DIGIMON_DATA[target].level == 3 ? wanted[guide->highest] == 1 : all) met |= GUIDE_STATS;
    if (reqs->weight - 5 <= guide->weight && guide->weight <= reqs->weight + 5) met |= GUIDE_WEIGHT;
    if (reqs->flags & 0x10 ? guide->care <= reqs->care : guide->care >= reqs->care) met |= GUIDE_CARE;
    if ((reqs->digimon != -1 && guide->type == reqs->digimon) ||
        (reqs->discipline != -1 && guide->discipline >= reqs->discipline) ||
        (reqs->happiness != -1 && guide->happiness >= reqs->happiness) ||
        (reqs->battles != -1 && (reqs->flags & 1 ? guide->battles <= reqs->battles : guide->battles >= reqs->battles)) ||
        (reqs->techs != -1 && guide->techs >= reqs->techs))
        met |= GUIDE_EXTRA;
    return met;
}

static void name(char *out, int32_t type)
{
    if (type >= 0 && type < NUM_DIGIMON) __builtin_memcpy(out, DIGIMON_DATA[type].name, 20);
}

void guide_read(Guide *guide, int present)
{
    __builtin_memset(guide, 0, sizeof(*guide));
    guide->next = -1;
    if (!present) return;
    int32_t type = PARTNER_ENTITY.digimonEntity.entity.type;
    if (type <= 0 || type >= NUM_PARTNER_DIGIMON) return;
    const Stats *stats = &PARTNER_ENTITY.digimonEntity.stats;
    guide->present = 1;
    guide->type = type;
    guide->level = DIGIMON_DATA[type].level;
    guide->hours = PARTNER_PARA.evoTimer;
    guide->hp = stats->base.hp;
    guide->mp = stats->base.mp;
    guide->offense = stats->base.off;
    guide->defense = stats->base.def;
    guide->speed = stats->base.speed;
    guide->brains = stats->base.brain;
    guide->care = PARTNER_PARA.careMistakes;
    guide->weight = PARTNER_PARA.weight;
    guide->discipline = PARTNER_PARA.discipline;
    guide->happiness = PARTNER_PARA.happiness;
    guide->battles = PARTNER_PARA.battles;
    guide->techs = getNumMasteredMoves();
    const int32_t values[6] = {guide->hp / 10, guide->mp / 10, guide->offense, guide->defense, guide->speed, guide->brains};
    for (int i = 1; i < 6; i++)
        if (values[i] >= values[guide->highest]) guide->highest = i; /* the last of a tie wins, as in the game */
    for (int32_t id = 1; id < 64; id++)
        if (hasDigimonRaised(id)) guide->raised[id / 32] |= 1u << id % 32;

    if (guide->level > 4 || type > NUM_PATHS) return;
    for (int i = 0; i < GUIDE_FORMS; i++) {
        int32_t target = EVOLUTION_PATHS[type - 1].to[i];
        if (target == -1) continue;
        const EvoRequirements *reqs = &EVOLUTION_REQS[target];
        GuideForm *form = &guide->forms[guide->count++];
        form->id = target;
        name(form->name, target);
        if (guide->level == 1) { /* no requirements; getFreshEvolutionTarget writes the game's evoTimer */
            guide->next = target;
            continue;
        }
        form->points = points(guide, target);
        form->digimon = reqs->digimon;
        form->hp = reqs->hp;
        form->mp = reqs->mp;
        form->offense = reqs->offense;
        form->defense = reqs->defense;
        form->speed = reqs->speed;
        form->brains = reqs->brain;
        form->care = reqs->care;
        form->weight = reqs->weight;
        form->discipline = reqs->discipline;
        form->happiness = reqs->happiness;
        form->battles = reqs->battles;
        form->techs = reqs->techs;
        form->flags = reqs->flags;
        name(form->from_name, reqs->digimon);
    }
    if (!guide->count) return;
    if (guide->level == 2) guide->next = getInTrainingEvolutionTarget(type);
    else if (guide->level == 3) guide->next = getRookieEvolutionTarget(type);
    else if (guide->level == 4) guide->next = getChampionEvolutionTarget(type);
    name(guide->next_name, guide->next);
}

void city_read(City *city, int present)
{
    __builtin_memset(city, 0, sizeof(*city));
    city->area = -1;
    if (!present) return;
    city->present = 1;
    city->prosperity = readPStat(1);
    for (int32_t id = 3; id < CITY_IDS; id++) {
        if (DIGIMON_DATA[id].level < 3) continue;
        name(city->names[id], id);
        if (isTriggerSet(200 + id)) city->recruited[id / 32] |= 1u << id % 32;
    }
    int32_t screen = CURRENT_SCREEN;
    if (screen >= 255) return; /* MAP_ENTRIES */
    int32_t area = MAP_ENTRIES[screen].loadingName;
    if (area < 0 || area >= 70) return; /* MAP_NAME_PTR */
    city->area = area;
    __builtin_strncpy(city->area_name, MAP_NAME_PTR[area], sizeof(city->area_name) - 1);
}

int finisher_charging(void)
{
    /* The charge bar of BTL, STD and VS: each adds this object for the 80 ticks of the charge and nothing else uses it. */
    for (int i = 0; i < NUM_WORLD_OBJECTS; i++)
        if (WORLD_OBJECTS[i].objectId == 0x19a) return 1;
    return 0;
}
