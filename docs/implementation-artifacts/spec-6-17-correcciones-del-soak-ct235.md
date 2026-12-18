---
title: 'Historia 6.17: correcciones del soak CT 235'
type: 'bugfix'
created: '2026-11-18'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: 'f4bfd484a1c4ba218a1b00d79215be4c28621b13'
context:
  - '{project-root}/docs/port/triage.md'
  - '{project-root}/docs/port/src-changes.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El soak del CT 235 (commit 2fee88c, prefijo newgame, 540.079 VBlanks) falla en 22 de 56 corridas con cinco firmas, todas bugs del juego original; reproducidas en `main` f4bfd48 con la invocación del contrato (soak `20261118T012859Z`, 15 semillas, 22 de 30 corridas). Cada semilla muere en la primera y oculta lo que viene después.

**Approach:** Corregir las cinco en `src/` detrás de `DW1_PORT`, haciendo lo que hace la PS1 salvo en la fila 9, y dejar una regresión clase B por fallo con inputs del bot recortados. Decisiones del dueño (2026-11-18): la 6.17 va antes de la 6.15; fila 7, la memoria vecina se lee del ejecutable del usuario en runtime; fila 9, opción B (pasar `location`), documentada como divergencia. Tras la revisión (2026-11-18, OK del dueño): se agrega la fila 10 (`BTL_BUFF_TRAILS`, `battle_effect.c:6361`, que tapaba la fila 6) y la ventana de la fila 7 cubre las filas -8..15 (`dir = -8` es alcanzable).

## Boundaries & Constraints

**Always:** Cambios en `src/` solo dentro de `#ifdef DW1_PORT`, cada uno con fila en `docs/port/src-changes.md`; `preproc_check` sin diferencias. Filas 5 a 9 en `docs/port/triage.md`. `-Werror`. Digests de las regresiones existentes (`pause_34200`, `healing_div0`, `evo_chart_oob`) sin cambios. La invocación del contrato con el soak sigue igual.

**Never:** Bytes del disco o del ejecutable en el repo, en logs públicos o en `summary.json` (solo offsets y tamaños, como `sound_tables.py`). Cambiar el comportamiento del juego para ayudar al bot. Tocar el bot o la CLI de `run.py`.

## I/O & Edge-Case Matrix

| Fila | Caso | Comportamiento esperado |
|---|---|---|
| 5 | `loadTextureFile(path, NULL, NULL)` (MURD y BOULDER) | Carga la textura y no escribe por los punteros nulos; con punteros válidos, igual que hoy |
| 6 | `loadBattleData` con slots vacíos en `ENTITY_TABLE[2..9]` | Sin UB: `isInvisible((Entity *)e)` devuelve 1 para NULL |
| 7 | `collisionGrace` con `rotY / 512` en `-8..-1` o `8..15` | Lee la fila de la ventana PS1 alrededor de `COLLISION_GRACE_ROTATION` (`0x801289F4`), cargada del ejecutable del Pack; `0..7` sin cambio |
| 7 | `dir` fuera de `-8..15`, o Pack sin ejecutable | `PORT_ASSERT` con mensaje y devuelve 0 sin leer fuera del buffer (imposible por `rotateEntity`); la carga falla como `sound_load_tables` |
| 10 | `BTL_initializeBuffTrails` recorre 8 elementos sobre `BTL_BUFF_TRAILS[1]` | Solo escribe los elementos que existen (en la PS1 el resto no tiene efecto observable) |
| 8 | `tickLookAtEntity` con `entityId` 8 o 9 | Alias PS1 US: `HAS_ROTATION_DATA[8]` = `PREVIOUS_CAMERA_POS_INITIALIZED`, `[9]` = un byte de relleno; `ROTATION_DATA[8]` = `STORED_TAMER_POS`, `[9]` = los primeros 16 bytes de `MAP_WARPS` |
| 9 | `tickPartnerToilet` caso 4 | Pasa `location` (divergencia: el tamer mira al compañero) |

</frozen-after-approval>

## Code Map

- `src/main/file.c:63` `loadTextureFile` -- escribe `*outTPage` y `*outClut` sin chequear; llamadores con NULL: `src/murd/murd.c:791`, `src/main/map_object.c:624`.
- `src/main/btl.c:403-408` `loadBattleData` -- `isInvisible(&e->entity)`; `entity` está en el offset 0. Patrón previo en `btl.c:263` (`handleBattleStart`).
- `src/main/map.c:3475` `collisionGrace`, `map.c:355` `COLLISION_GRACE_ROTATION[8][4]`; causa en `src/main/overworld.c:1524` `rotateEntity` (no tocar). Vecinos US: `_svm_ptable` `0x80128864` (antes) y `STR_MAP_NAME_NATIVE_FOREST` `0x80128A34` (después).
- `port/psyq/sound_tables.c` + `tools/port/psyq/sound_tables.py` + `CMakeLists.txt:132` -- patrón a copiar: offsets generados de `config/us/symbols.txt` y `main.yaml`, carga con `cdrom_find_path(PACK_EXE_PATH)`; se llama en `port/host/native_cli.c:189` y `port/host/web/main.c:85`.
- `src/main/tamer.c:1077` `tickLookAtEntity`; `tamer.c:48-49` `HAS_ROTATION_DATA[8]`, `PREVIOUS_CAMERA_POS_INITIALIZED`; `tamer.c:168-170` `ROTATION_DATA[8]`, `STORED_TAMER_POS`, `MAP_WARPS`; reset en `tamer.c:374-381`.
- `src/main/partner.c:607` `tickPartnerToilet` caso 4.
- `tools/port/playtest/check_replay.py`, `tools/port/playtest/regress/*.inputs.txt|.digest`, `CMakeLists.txt:489` (`foreach(regress ...)`, TIMEOUT 7200) -- regresiones existentes. Los inputs son VBlanks absolutos desde el arranque.
- Soak privado: `build/port/playtest/soak/20261118T012859Z/trial-NNNN/build-{0,1}/inputs.txt`; trial = índice de la semilla en `1000 1004 1005 1006 1009 1011 1013 1016 1017 1018 1020 1021 1023 1024 1026`; build-0 release, build-1 ASan.

## Tasks & Acceptance

**Execution:**
- [x] `src/main/file.c` -- guardas NULL en las dos escrituras -- fila 5.
- [x] `src/main/btl.c` -- `isInvisible((Entity *)e)` -- fila 6.
- [x] `tools/port/psyq/` + `port/psyq/` + `CMakeLists.txt` + los dos hosts -- generar el offset de la ventana (filas -7..15, 184 bytes) y cargarla del ejecutable al arrancar, junto a `sound_load_tables`; exponer un lector de int16 little-endian por (fila, columna) -- fila 7.
- [x] `src/main/map.c` -- `collisionGrace` usa el lector fuera de `0..7` -- fila 7.
- [x] `src/main/tamer.c` -- antes, confirmar con una sonda temporal (no commiteada) que el índice 8 viene de `i = 6`; anotar el resultado. Accesores con el alias PS1; `MAP_WARPS` con `memcpy` -- fila 8.
- [x] `src/main/partner.c` -- `location` en el caso 4 -- fila 9.
- [x] `port/psyq/tests/` -- test L1 sin disco del lector de la ventana con datos sintéticos (filas negativas, 8 y 15, y el assert).
- [x] `tools/port/playtest/regress/` + `CMakeLists.txt` -- cuatro regresiones nuevas en el `foreach`: `murd_battle_1021` (semilla 1021 a ~250.800: filas 6 y 5), `collision_grace_1020` (~114.750), `look_at_npc8_1023` (~65.260), `toilet_look_1009` (~49.200). Inputs recortados del soak; digest de `native-headless-release` con las correcciones. Medir el tiempo en ASan y subir el TIMEOUT si hace falta.
- [x] `docs/port/src-changes.md`, `docs/port/triage.md` -- filas 5 a 9 (síntoma, VBlank, overlay, reproducción privada, causa, original o port, regresión). La fila 9 marcada como divergencia; la escritura en 0x0 de la PS1 en la fila 5, como hipótesis.

**Acceptance Criteria:**
- Given cada regresión nueva, when se corre sin su corrección, then falla (release: señal 11 en la fila 5; ASan: el error de la firma), y con la corrección pasa con su digest en release y ASan.
- Given el soak de las 15 semillas con la invocación del contrato, when termina, then ninguna corrida falla por estas cinco firmas; si aparecen fallos nuevos que estas tapaban, quedan como filas abiertas en `triage.md`.

## Implementation Notes

- La ventana de la fila 7 es una cuarta tabla de `port/psyq/sound_tables.c` (`collision_grace`), con offset generado por `tools/port/psyq/sound_tables.py`; se carga con `sound_load_tables` en los dos hosts. Lector: `sound_collision_grace(dir, col)`.
- Fila 8: el implementador no corrió la sonda. Evidencia que la reemplaza: `entityId = i + 2` es la única asignación que da 8 en el bucle, y UBSan reportó índice 8 en las tres semillas (1006, 1017, 1023), en mapas distintos; un `entityId` sin inicializar no daría siempre el mismo valor.
- `MAP_WARPS` se copia con el `memcpy(uint8_t*, uint8_t*, uint32_t)` que ya declara `tamer.c`: incluir `<string.h>` rompía la TU del inventario de punteros a función.
- Se regeneraron `tools/port/metrics/isr_spins.tsv` y `fnptr_casts.tsv` (corrimiento de líneas).
- Regresiones: digests de `native-headless-release` con las correcciones; la más larga tarda ~30 min en ASan (TIMEOUT 7200 sin cambios). "Falla sin la corrección" se apoya en el soak: los inputs recortados son el prefijo exacto de las corridas que murieron en esos VBlanks.
- Fila 10 (corregida con OK del dueño): `playtest_murd_battle_1021` caía en ASan en el VBlank 166.680, `battle_effect.c:6361` (`BTL_BUFF_TRAILS[1]` y el bucle escribe 8); la tapaba la fila 6. El bucle recorre solo los elementos que existen.
- Filas 11 a 13, destapadas en cadena por la misma regresión en ASan y corregidas con la regla del dueño (comportamiento PS1 reproducible con memoria que el port ya tiene: se corrige y se informa):
  - 11: `BTL_initializeBuffTrails` leía `pool[8]` al correr el `pool`; el valor no se usa. El bucle corta antes.
  - 12: `BTL_handleBattleIntro` (`battle_setup.c:234`) hacía `&npc->digimonEntity.entity` con slot nulo; igual que la fila 6.
  - 13: `moves[(uint32_t)(animId - 0x2e)]` con `animId < 0x2e` en `BTL_tickAttackState`, `BTL_tickAttackHits` (dos bloques) y sus copias de `std_main.c`. La PS1 lee bytes anteriores a `moves` dentro de `DIGIMON_DATA` y el valor se usa; el port lee el mismo byte por un `uint8_t *` a la entrada. Los tres sitios de `std_main.c` no los tocó la regresión: se corrigieron por ser el mismo patrón.
- Fila 14 (destapada por la fila 5 en el soak de verificación `20261118T232447Z`: 14 fallos, las 7 semillas de la fila 5): `MURD_setOtherEntitiesVisible` lee y escribe `isOnMap` en slots nulos de `ENTITY_TABLE`. Sin efecto en el estado del juego: se saltan los slots nulos. `murd_battle_1021` se extendió hasta el VBlank 250.900 (inputs hasta 250.856) con digest nuevo; los digests de las regresiones viejas no cambian.

## Spec Change Log

- 2026-11-18: con OK del dueño se agregan las filas 10 a 14 (bugs del original que destapaban las correcciones) y la ventana de la fila 7 pasa a -8..15 (192 bytes).
- 2026-11-20: decisión del dueño: la fila 17 (Debug -O0) queda para una historia aparte; las regresiones clase B se comparan en release y ASan.
- 2026-12-18: `check_replay.py` sale con 77 sin `DW1_DISC_DIR`, como los demás tests de playtest; sin disco las regresiones fallaban con `crash: exit 1; VBlank 0` (job `native` del pipeline 187). Test L1 `test_replay_no_disc`.

## Review Triage Log

| # | Capa | Hallazgo | Veredicto | Evidencia | Ruta |
|---|---|---|---|---|---|
| 1 | edge, blind, vgap | `sound_collision_grace` lee fuera del buffer en release si `dir` sale de -7..15 | medium | `PORT_ASSERT` solo loguea con NDEBUG (`port.h:11`); y `dir = -8` es alcanzable: `rotateEntity` deja `vy >= target - 4096` con igualdad posible, y con `target = 0` da `vy = -4096` | intent_gap (la matriz congelada dice -7..15) + patch |
| 2 | vgap, blind, edge | `playtest_murd_battle_1021` queda rojo en ASan por la fila 10 | high | Fila 10 reproducida por el implementador (VBlank 166.680) | intent_gap (fila 10 fuera de la intención aprobada) |
| 3 | edge | `fork()` sin chequear en el test del abort | low | `CHECK(pid >= 0)` es una línea | patch |
| 4 | blind | `#ifdef DW1_PORT` indentado con tab en `tickLookAtEntity` | low | Cosmético, corrección directa | patch |
| 5 | blind, edge | Accesores de `tamer.c` sin guarda para ids fuera de 0..9 | maybe-false | Solo si el script no encuentra al NPC (`entityId` sin inicializar, UB del original y previo a este cambio); no se observó | defer |
| 6 | blind | El alias de `MAP_WARPS` debería ser hipótesis | false | Las direcciones salen de `config/us/symbols.txt`, el mapa del build matching, no de una suposición | rechazo |
| 7 | blind | La divergencia de la fila 9 no tiene interruptor | false | Decisión del dueño (opción B), documentada en `src-changes.md` | rechazo |
| 8 | blind | Varios bloques `#ifdef` casi iguales en `tickLookAtEntity` | low | Estilo; un bloque por acceso es el patrón de `src-changes.md` (NFR-10) | rechazo |
| 9 | blind, edge | `sound_tables.py` no chequea el límite superior ni el símbolo ausente | low | La config US es fija; el generador corre en cada build | rechazo |
| 10 | blind, edge | Tabla en cero si `sound_load_tables` no corrió | false | Si la carga falla, `native_cli.c:189` y `web/main.c:85` abortan el arranque | rechazo |
| 11 | vgap | Sin test L1 del alias de ids 8/9 | low | Accesores `static`; cubiertos por `playtest_look_at_npc8_1023` con disco | rechazo |
| 12 | vgap | Sin test L1 de las guardas de `loadTextureFile` | low | Cubiertas por `playtest_murd_battle_1021` | rechazo |
| 13 | edge | `MAP_WARPS` menor que 16 bytes | false | `MapWarps` tiene arreglos de spawn y rotación de muchas salidas, muy por encima de 16 bytes | rechazo |
| 14 | edge | `HAS_ROTATION_PAD` no se reinicia con la escena | false | En la PS1 el byte de relleno tampoco se reinicia (`tamer.c:374` recorre `i < 8`) | rechazo |
| 15 | edge | Id 8 cambia `PREVIOUS_CAMERA_POS_INITIALIZED` | false | Es el alias buscado | rechazo |
| 16 | edge | `target` NULL en el caso 0 | false | Código previo, sin cambio | rechazo |
| 17 | edge | `outClut` NULL no recibe CLUT | false | Ningún llamador con NULL lo usa | rechazo |
| 18 | edge | `_Static_assert(offsetof(DigimonEntity, entity) == 0)` | low | El layout es el de la PS1 y no cambia | rechazo |
| 19 | edge | La carga en los dos hosts no se ve en el diff | false | `sound_load_tables` recorre el arreglo `tables`, que incluye la entrada nueva | rechazo |

## Verification

**Commands:**
- `tools/port/remote_run.sh sh -c 'for p in native-headless native-asan native web native-headless-release; do cmake --preset $p && cmake --build --preset $p || exit 1; done'` -- expected: cinco builds verdes con `-Werror`.
- `tools/port/remote_run.sh sh -c 'for p in native-headless native-asan native-headless-release; do env -u DW1_DISC_DIR ctest --preset $p -j12; done'` -- expected: L1 verde (salvo los 5 `scene_*_compare` de manifest parcial del host remoto), `preproc_check` incluido.
- `tools/port/remote_run.sh sh -c 'export DW1_DISC_DIR=/dw/game_rom/extracted; ctest --preset native-headless-release -R "^(pack_disc|playtest_)" --output-on-failure'` -- expected: clase B verde, regresiones viejas con sus digests. (`remote_run.sh` no reenvía `DW1_DISC_DIR`.)
- `tools/port/remote_run.sh sh -c 'export DW1_DISC_DIR=/dw/game_rom/extracted ASAN_OPTIONS=detect_stack_use_after_return=0; ctest --preset native-asan -R "^(pack_disc|playtest_(murd|collision|look|toilet|evo|healing|pause))" --output-on-failure'` -- expected: verde.
- `tools/port/playtest/soak.sh --jobs 14 --seed 1000 ... --seed 1026` (las 15) -- expected: sin las cinco firmas (lo corre el orquestador).

## Evidence

Verificación final del 2026-11-20 (`build/port/verify-6-17/run.sh`, log privado `verify.log`, host `docker-server`):

- Cinco builds verdes con `-Werror` (native-headless, native-asan, native, web, native-headless-release).
- L1 sin disco: `native-asan` 100/105 y `native-headless-release` 102/107; fallan solo los 5 `scene_*_compare` de manifest parcial del host remoto. En `native-headless` (Debug) además fallaban `playtest_murd_battle_1021` y `playtest_evl_visible_1018`: corrían sin `DW1_DISC_DIR` con el `us.pack` que ya estaba en el build y dan la divergencia de la fila 17.
- Clase B release (`native-headless-release`, con disco): 15/15, regresiones viejas con sus digests.
- Clase B ASan: 9/9 (`murd_battle_1021` 2.602 s, `evl_visible_1018` 4.348 s), sin errores de sanitizer.
- Soak de las 15 semillas (`--jobs 14`): 30 corridas, 0 fallos, 75,000076 horas virtuales (`soak/20261120T085725Z/report.json`).

- 2026-12-18, tras el cambio de `check_replay.py` (log privado `l1-skip.log`): L1 `native-headless` sin `DW1_DISC_DIR` 102/107; las 8 regresiones salen `Skipped` y fallan solo los 5 `scene_*_compare` conocidos. `test_playtest.py`: 41 tests OK.
