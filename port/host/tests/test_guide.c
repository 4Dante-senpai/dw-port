/* L1, no disc: the guide agrees with the game's own functions over many states and writes nothing.
 * Linked with the game objects; the game never starts (--wrap=main). */
#include <dw/combat.h>
#include <dw/entity.h>
#include <dw/evl.h>
#include <dw/map.h>
#include <dw/params.h>
#include <dw/partner.h>
#include <dw/script.h>
#include <dw/world_object.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../guide.h"

int8_t calculateRequirementScore(int32_t current, int8_t target, int8_t isMaxCM, int8_t isMaxBattles,
                                 int8_t currentBest);
int16_t getFreshEvolutionTarget(int32_t currentDigimon);
void STD_initializeFinisherChargeup(int16_t tech);
void STD_removeFinisherChargeup(void);
int16_t getInTrainingEvolutionTarget(int32_t currentDigimon);
int16_t getRookieEvolutionTarget(int32_t currentDigimon);
int16_t getChampionEvolutionTarget(int32_t currentDigimon);

#define CHECK(c) do { if (!(c)) { fprintf(stderr, "test_guide:%d: %s (type %d)\n", __LINE__, #c, (int)type); exit(1); } } while (0)

static unsigned seed = 12;
static int roll(int n) { seed = seed * 1103515245u + 12345u; return (int)((seed >> 16) % (unsigned)n); }
/* Around a requirement: on it, one or the weight margin away, or anywhere. */
static int near(int edge, int any)
{
    static const int off[] = {-6, -5, -1, 0, 1, 5, 6};
    return edge == -1 || !roll(4) ? roll(any) : edge + off[roll(7)];
}

/* The points of one form of the partner now. */
static int32_t form_points(int i)
{
    Guide guide;
    guide_read(&guide, 1);
    return guide.forms[i].points;
}

/* One input across its border: its bit flips and no other. */
#define FLIPS(bit, met, unmet) do { met; int32_t on = form_points(i); unmet; int32_t off = form_points(i); \
    CHECK(on & (bit)); CHECK((on ^ off) == (bit)); flips++; } while (0)

static int borders(int type)
{
    Stats *stats = &PARTNER_ENTITY.digimonEntity.stats;
    int flips = 0, i = 0;
    PARTNER_ENTITY.digimonEntity.entity.type = type;
    for (int slot = 0; slot < 6; slot++) {
        int target = EVOLUTION_PATHS[type - 1].to[slot];
        if (target == -1) continue;
        const EvoRequirements *r = &EVOLUTION_REQS[target];
        int16_t *own[6] = {&stats->base.hp, &stats->base.mp, &stats->base.off, &stats->base.def, &stats->base.speed,
                           &stats->base.brain};
        const int wanted[6] = {r->hp, r->mp, r->offense, r->defense, r->speed, r->brain};
        for (int k = 0; k < 6; k++) *own[k] = k < 2 ? 9990 : 999;
        PARTNER_PARA.weight = r->weight;
        PARTNER_PARA.careMistakes = r->care;
        FLIPS(GUIDE_WEIGHT, PARTNER_PARA.weight = r->weight + 5, PARTNER_PARA.weight = r->weight + 6);
        FLIPS(GUIDE_WEIGHT, PARTNER_PARA.weight = r->weight - 5, PARTNER_PARA.weight = r->weight - 6);
        PARTNER_PARA.weight = r->weight;
        if (r->care >= 0) {
            FLIPS(GUIDE_CARE, PARTNER_PARA.careMistakes = r->care,
                  PARTNER_PARA.careMistakes = r->care + (r->flags & 0x10 ? 1 : -1));
            PARTNER_PARA.careMistakes = r->care;
        }
        if (DIGIMON_DATA[target].level == 3) {
            for (int k = 0; k < 6; k++) {
                if (wanted[k] != 1) continue;
                for (int other = 0; other < 6; other++) {
                    if (wanted[other] == 1) continue;
                    for (int j = 0; j < 6; j++) *own[j] = 10;
                    FLIPS(GUIDE_STATS, (*own[k] = 500, *own[other] = 10), (*own[k] = 10, *own[other] = 500));
                }
            }
        } else {
            for (int k = 0; k < 6; k++) {
                int scale = k < 2 ? 10 : 1;
                if (wanted[k] <= 0) continue;
                FLIPS(GUIDE_STATS, *own[k] = wanted[k] * scale, *own[k] = wanted[k] * scale - 1);
                *own[k] = k < 2 ? 9990 : 999;
            }
        }
        /* The extra point: nothing meets it, then each alternative alone does. */
#define NONE() (PARTNER_PARA.discipline = r->discipline == -1 ? 100 : r->discipline - 1, \
    PARTNER_PARA.happiness = r->happiness == -1 ? 100 : r->happiness - 1, \
    PARTNER_PARA.battles = r->battles == -1 ? 0 : r->flags & 1 ? r->battles + 1 : r->battles - 1, \
    PARTNER_ENTITY.learnedMoves[0] = PARTNER_ENTITY.learnedMoves[1] = 0)
        if (r->digimon != type) {
            if (r->discipline != -1) FLIPS(GUIDE_EXTRA, (NONE(), PARTNER_PARA.discipline = r->discipline), NONE());
            if (r->happiness != -1) FLIPS(GUIDE_EXTRA, (NONE(), PARTNER_PARA.happiness = r->happiness), NONE());
            if (r->battles > 0 || (r->battles == 0 && r->flags & 1))
                FLIPS(GUIDE_EXTRA, (NONE(), PARTNER_PARA.battles = r->battles), NONE());
            if (r->techs > 0)
                FLIPS(GUIDE_EXTRA,
                      (NONE(), PARTNER_ENTITY.learnedMoves[0] = r->techs >= 32 ? -1 : (1u << r->techs) - 1,
                       PARTNER_ENTITY.learnedMoves[1] = r->techs > 32 ? (1u << (r->techs - 32)) - 1 : 0),
                      NONE());
        }
        i++;
    }
    return flips;
}

void recalculatePPandArena(void);
extern uint8_t CURRENT_SCREEN;
extern char *MAP_NAME_PTR[];

/* Who counts, each one's mark and the prosperity, against recalculatePPandArena. */
static void city(__typeof__(*SCRIPT_STATE_PTR) *script)
{
    City city;
    int type = 0, members = 0;
    for (int id = 3; id < CITY_IDS; id++) {
        type = id;
        memset(script->triggers, 0, sizeof(script->triggers));
        setTrigger(200 + id);
        recalculatePPandArena();
        int counted = readPStat(1) != 0;
        city_read(&city, 1);
        CHECK(counted == (city.names[id][0] != 0));
        CHECK(!counted || !memcmp(city.names[id], DIGIMON_DATA[id].name, 20));
        CHECK(city.recruited[0] == (counted && id < 32 ? 1u << id : 0));
        CHECK(city.recruited[1] == (counted && id >= 32 ? 1u << (id - 32) : 0));
        CHECK(city.prosperity == readPStat(1));
        members += counted;
    }
    CHECK(members == 50);
    for (int n = 0; n < 2000; n++) {
        for (size_t i = 0; i < sizeof(script->triggers); i++) script->triggers[i] = roll(256);
        recalculatePPandArena();
        CURRENT_SCREEN = roll(255);
        __typeof__(*script) before = *script;
        city_read(&city, 1);
        CHECK(!memcmp(&before, script, sizeof(before)));
        CHECK(city.present && city.prosperity == readPStat(1));
        for (int id = 3; id < CITY_IDS; id++)
            CHECK((city.recruited[id / 32] >> id % 32 & 1) == (city.names[id][0] && isTriggerSet(200 + id)));
        CHECK(city.area == MAP_ENTRIES[CURRENT_SCREEN].loadingName);
        CHECK(!strcmp(city.area_name, MAP_NAME_PTR[city.area]));
    }
    CURRENT_SCREEN = 255; /* past MAP_ENTRIES */
    city_read(&city, 1);
    CHECK(city.present && city.area == -1 && !city.area_name[0]);
    city_read(&city, 0);
    CHECK(!city.present && !city.prosperity && city.area == -1 && !city.names[3][0]);
}

int __wrap_main(void);
int __wrap_main(void)
{
    static __typeof__(*SCRIPT_STATE_PTR) script;
    SCRIPT_STATE_PTR = &script;
    city(&script);
    int checked = 0, chosen = 0, type = 0;
    for (type = 1; type < 63; type++) {
        int level = DIGIMON_DATA[type].level;
        if (level < 1 || level > 4) continue;
        for (int n = 0; n < 2000; n++) {
            int first = EVOLUTION_PATHS[type - 1].to[roll(6)];
            const EvoRequirements *reqs = &EVOLUTION_REQS[first == -1 ? 3 + roll(60) : first];
            Stats *stats = &PARTNER_ENTITY.digimonEntity.stats;
            PARTNER_ENTITY.digimonEntity.entity.type = type;
            stats->base.hp = near(reqs->hp, 1000) * 10 + roll(10);
            stats->base.mp = near(reqs->mp, 1000) * 10 + roll(10);
            stats->base.off = near(reqs->offense, 1000);
            stats->base.def = near(reqs->defense, 1000);
            stats->base.speed = near(reqs->speed, 1000);
            stats->base.brain = near(reqs->brain, 1000);
            if (!roll(8)) stats->base.off = stats->base.brain = stats->base.hp / 10; /* ties for the highest */
            PARTNER_PARA.careMistakes = near(reqs->care, 20);
            PARTNER_PARA.weight = near(reqs->weight, 99);
            PARTNER_PARA.discipline = near(reqs->discipline, 101);
            PARTNER_PARA.happiness = near(reqs->happiness, 201);
            PARTNER_PARA.battles = near(reqs->battles, 100);
            PARTNER_PARA.evoTimer = roll(2) ? 95 + roll(3) : roll(400);
            for (int i = 0; i < 2; i++) PARTNER_ENTITY.learnedMoves[i] = roll(1 << 16) & (roll(2) ? -1 : 0xff);
            for (size_t i = 0; i < sizeof(script.triggers); i++) script.triggers[i] = roll(256);

            PartnerEntity entity = PARTNER_ENTITY;
            PartnerPara para = PARTNER_PARA;
            __typeof__(script) triggers = script;
            Guide guide;
            guide_read(&guide, 1);
            CHECK(!memcmp(&entity, &PARTNER_ENTITY, sizeof(entity)) && !memcmp(&para, &PARTNER_PARA, sizeof(para)) &&
                  !memcmp(&triggers, &script, sizeof(script)));
            CHECK(guide.present && guide.type == type && guide.level == level);
            for (int id = 1; id < 64; id++)
                CHECK((guide.raised[id / 32] >> id % 32 & 1) == (script.triggers[(0x200 + id) / 8] >> (0x200 + id) % 8 & 1));
            for (int i = 0; level > 1 && i < guide.count; i++) {
                const GuideForm *form = &guide.forms[i];
                const EvoRequirements *r = &EVOLUTION_REQS[form->id];
                static const char none[20];
                CHECK(form->digimon == r->digimon && form->hp == r->hp && form->mp == r->mp && form->offense == r->offense &&
                      form->defense == r->defense && form->speed == r->speed && form->brains == r->brain &&
                      form->care == r->care && form->weight == r->weight && form->discipline == r->discipline &&
                      form->happiness == r->happiness && form->battles == r->battles && form->techs == r->techs &&
                      form->flags == r->flags);
                CHECK(!memcmp(form->name, DIGIMON_DATA[form->id].name, 20));
                CHECK(!memcmp(form->from_name, r->digimon == -1 ? none : DIGIMON_DATA[r->digimon].name, 20));
            }
            int count = 0;
            for (int i = 0; i < 6; i++) count += EVOLUTION_PATHS[type - 1].to[i] != -1;
            CHECK(guide.count == count);
            if (level > 1)
                for (int i = 0; i < guide.count; i++) {
                    int id = guide.forms[i].id, flags = EVOLUTION_REQS[id].flags;
                    CHECK(__builtin_popcount(guide.forms[i].points) ==
                          calculateRequirementScore(type, id, (flags & 0x10) >> 4, flags & 1, -1));
                    checked++;
                }
            int next = !count ? -1 : level == 2 ? getInTrainingEvolutionTarget(type) :
                level == 3 ? getRookieEvolutionTarget(type) : level == 4 ? getChampionEvolutionTarget(type) : -2;
            if (level == 1) {
                next = getFreshEvolutionTarget(type); /* writes evoTimer: last, on a state already compared */
                CHECK(count == 1);
            }
            CHECK(guide.next == next);
            chosen += next >= 0;
        }
    }
    CHECK(checked > 100000 && chosen > 1000);
    int flips = 0;
    for (type = 1; type < 63; type++)
        if (DIGIMON_DATA[type].level >= 2 && DIGIMON_DATA[type].level <= 4) flips += borders(type);
    CHECK(flips > 500);
    Guide guide;
    PARTNER_ENTITY.digimonEntity.entity.type = 3;
    guide_read(&guide, 0);
    CHECK(!guide.present && !guide.count);
    /* The battle's own functions: x1 only while the charge bar is up. */
    static CombatData combat;
    COMBAT_DATA_PTR = &combat;
    combat.player.hoveredCommand[0] = 1;
    initializeWorldObjects();
    CHECK(!finisher_charging());
    STD_initializeFinisherChargeup(0x3a);
    CHECK(finisher_charging());
    STD_removeFinisherChargeup();
    CHECK(!finisher_charging());
    printf("test_guide: %d forms, %d next forms, %d borders\n", checked, chosen, flips);
    return 0;
}
