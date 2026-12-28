---
title: 'Historia 6.16: bot con objetivos'
type: 'feature'
created: '2026-12-28'
status: 'done'
baseline_commit: '8b82d3897eadcdbb59e2874875943cfebb514a55'
route: 'dispatch'
review_loop_iteration: 0
context:
  - '{project-root}/docs/port/playtest.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El bot del soak genera inputs al azar sin leer el juego. Casi nunca sale de File City, y fuera de lo que ya recorren las grabaciones de `regress/` no busca combates, menús, NPCs ni mapas nuevos.

**Approach:** Plan aprobado por el dueño el 2026-11-17: un bot que decide con el canal de estado (6.12) en lockstep y alterna seis modos (`random`, `explore`, `battle`, `menus`, `care`, `npc`). El primer build juega con el bot y graba los inputs; los demás builds reproducen esa grabación y se comparan digests como hoy.

## Boundaries & Constraints

**Always:**
- Modo inicial `MODES[seed % 6]`, en el orden de arriba; los siguientes los elige `Random(seed)` con peso. `--bot-mode MODO` fuerza uno solo.
- Mismo seed y mismos registros de estado dan las mismas respuestas: nada depende del reloj de pared, de hashes de Python ni del orden de sets.
- Atasco: si `screen` y la posición del tamer no cambian durante 20 s virtuales (1200 VBlanks), cambia de modo. No es un fallo. Con un modo forzado, reinicia ese modo con otra decisión.
- `reproduce.sh` y la reproducción de los otros builds usan solo el archivo grabado, nunca el bot. Un crash, cuelgue o aborto del primer build deja igual una grabación reproducible hasta ese punto.
- La invocación vigente del soak del homelab sigue siendo válida sin cambios. Claves nuevas en los JSON; ninguna se borra ni se renombra.
- Los controles salen de `src/` y se validan con el juego real; lo no validado se documenta como hipótesis.
- Detección de cuelgue, firma, volcado al morir y `--card` funcionan igual en lockstep.

**Never:**
- Cambiar `src/`, `port/`, los digests de `regress/` o el formato del canal de estado.
- Escribir memoria del juego, usar save states o agregar datos del disco al repo.
- IA de pathfinding con datos de colisión o de mapas: alcanza con una frontera simple.
- Guardar en memoria todos los registros de una corrida larga.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Modo por semilla | seeds 0..5 sin `--bot-mode` | modo inicial random, explore, battle, menus, care, npc | N/A |
| Modo inválido | `--bot-mode x` | No corre | Error de uso, exit 2 |
| `--bot-mode random` | cualquier prefijo | Inputs idénticos a los de `bot.generate` de hoy | N/A |
| Sesión exacta | `--inputs FILE` | Replay literal en todos los builds, sin bot | N/A |
| Prefijo | `.toml` o `.txt` | El bot responde el prefijo sin alterarlo y decide desde `prefix_end + 1` | N/A |
| Atasco | 1200 VBlanks con `screen` y `tx,ty,tz` iguales | Cambia de modo y suma 1 a `stuck_switches` | N/A |
| Cuelgue en lockstep | sin registros nuevos por `--hang-seconds` | `hang`, SIGQUIT, volcado, firma, grabación parcial | Como hoy |
| Crash en el primer build | señal en el VBlank k | Fallo con firma; los otros builds reproducen lo grabado | Como hoy |

</frozen-after-approval>

## Code Map

- `tools/port/playtest/bot.py` -- `BUTTON_MASKS`/`generate` (azar actual), `resolve_prefix`, `read_inputs`, `write_inputs`: reutilizar. Los modos van acá.
- `tools/port/playtest/channel.py` -- cliente del canal. `run()` junta todos los registros en una lista (540.000 dicts por corrida: inviable en soak) y no detecta cuelgues; reutilizar `parse_header`/`parse_record`. No romper a `test_channel.py`.
- `tools/port/playtest/run.py` -- `execute` arma el comando y `observe` monitorea por `digest.txt` (cuelgue, SIGQUIT, volcado, firma, `reproduce.sh`); `main.trial` genera inputs y recorre builds. `observe` lanza con `Popen`: el lockstep necesita `pass_fds` y atender el canal sin bloquear la detección de cuelgues.
- `docs/port/playtest.md` -- «Canal de estado» (campos, `want`, `hold`, `--record-inputs`), tablas `GAME_STATE`/`MAIN_STATE`, «Contrato con el soak del homelab».
- `include/dw/input.h` y `include/dw/params.h:10-16` -- botones confirmar/cancelar de USA y bits `CONDITION_*` (sueño 1, cansancio 2, hambre 4, baño 8, infeliz 16, herido 32, enfermo 64). La máscara del canal es la de `--inputs` (orden wire: Start 3, arriba 4, derecha 5, abajo 6, izquierda 7, L1 10, R1 11, triángulo 12, círculo 13, cruz 14, cuadrado 15); `POLLED_INPUT` del juego tiene los bytes al revés.
- `src/main/tamer.c:525-612` -- caminar (ocho direcciones relativas a la cámara) y abrir el menú (`0x10` en USA, solo con `IS_SCRIPT_PAUSED == 1`: el campo `paused` en 1 significa que no hay script y el tamer se controla).
- `src/main/tamer.c:676-740` -- hablar con NPC al tocarlo y confirmar; warps al pisar tiles 110-119; tile 120 = baño si `cond & 8`; tiles 80-109 y cofres con confirmar.
- `src/main/battle_tick.c:87-190` -- combate con `gs == 1`: izquierda/derecha mueven el comando, confirmar elige, `0x80` lanza el finisher cargado; el comando 1 es huir. `:240-260` ítems.
- `src/main/game_menu.c:1640-1930`, `src/main/inventory.c:340-560` -- navegación del menú, y uso de ítems (comida).
- `src/main/script_textbox.c:230-380`, `src/main/script_common.c:830-1510` -- textos, opciones y tiendas: confirmar, cancelar, arriba/abajo.
- `CMakeLists.txt:485-499` -- registro de `playtest_channel` y `playtest_seed_sparse`; patrón para el test clase B nuevo.

## Tasks & Acceptance

**Execution:**
- [x] `tools/port/playtest/bot.py` -- política con estado: recibe un registro y devuelve `(máscara, hold)`; seis modos, elección con peso, detector de atasco y contadores de cobertura. `explore` arma el grafo `(screen, dirección) → screen` y prioriza direcciones sin probar y pantallas menos visitadas. `battle` camina buscando contacto y en `gs == 1` elige comandos sin huir. `care` atiende los bits de `cond`. `menus` y `npc` recorren menús, NPCs y tiendas. Todo modo avanza textos y sabe pelear si entra en combate.
- [x] `tools/port/playtest/run.py` -- `--bot-mode`; primer build en lockstep con `--record-inputs` y procesamiento de registros en streaming; los demás reproducen la grabación; cobertura en ambos JSON.
- [x] `tools/port/playtest/test_playtest.py` -- L1 con estados sintéticos: cada fila de la matriz, una decisión esperada por modo, determinismo y contadores.
- [x] `tools/port/playtest/test_bot.py` y `CMakeLists.txt` -- clase B `playtest_bot`: `explore` corto desde `newgame` cambia de `screen` al menos una vez después del prefijo, y el replay de su grabación da el mismo digest. Salida 77 sin disco.
- [x] `docs/port/playtest.md` -- modos, controles usados (cita y estado de validación), claves JSON nuevas y contrato del soak.
- [x] Evidencia en `docs/implementation-artifacts/evidence/story-6-16.log` -- con `tools/port/remote_run.sh`: soak corto desde `newgame.toml`, 12 semillas, `--vblanks 36000`, release y ASan. Solo conteos, overlays, pantallas, horas y tiempos; incluir la misma tanda con `--bot-mode random` para comparar, y VBlanks/s con y sin lockstep.

**Acceptance Criteria:**
- Given el soak corto desde `newgame.toml`, when termina, then `overlays` incluye BTL, `battles_started > 0` y visita más pantallas distintas que la tanda `random`.
- Given un fallo del juego hallado por el bot, when se informa, then queda su grabación y su firma para el triage; no se oculta ni se evita cambiando el bot.
- Given `ctest -R '^playtest_'` con disco en `native-headless`, when corre, then pasa con los digests de regresión sin cambios.

## Implementation Notes

- 2026-12-28: la intención sale del plan aprobado el 2026-11-17, que no estaba en el repo. `--start-dir` de ese plan quedó reemplazado por la 6.15.
- 2026-12-28: recuperación de atasco: cruz y 1 a 4 triángulos; un Start solo en cada segundo atasco seguido. Dos Start juntos dejaban el juego en pausa.
- 2026-12-28: en combate el cursor solo se mueve una vez (izquierda dos veces) y nunca a la derecha, porque el canal no expone el cursor ni `numCommands`. Los controles sin validar figuran como hipótesis en `playtest.md`.

- 2026-12-28: la verificación final halló un fallo del juego (`getTileTrigger` lee antes de `MAP_COLLISION_DATA`, semilla 1 desde `newgame` y semilla 2 desde un combate). Queda en la fila 27 de `docs/port/triage.md`; el bot no se cambió para evitarlo.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Ruta y evidencia |
|---|---|---|
| blind-hunter, edge-case: el atasco dentro de un combate (tamer quieto) vacía la cola y mete cruz, triángulos y Start | medium | patch: reproducido por el revisor con registros sintéticos (Start en k=2411 con `gs=1`). El atasco sigue contando y cambiando de modo, pero en combate no toca la cola |
| blind-hunter, edge-case (2): el cambio de modo corta un plan a medias; un solo LEFT deja el cursor en huir | medium | patch: 53 de 213 movimientos cortados en la simulación. El cambio por tiempo espera a la cola vacía |
| blind-hunter, edge-case: si el prefijo termina en combate, mueve el cursor desde una posición desconocida y `battles_finished` supera a `battles_started` | medium | patch: pasa con `regress/battle_first_1004` como prefijo del soak |
| blind-hunter: la doc dice índice 2 para cualquier `numCommands` | low | patch: con `FLEE_DISABLED` cae en 3 (`battle_tick.c:87-104`); en ningún caso en huir |
| blind-hunter, edge-case: `--bot-mode` se ignora con `--inputs` | low | rechazado: `--inputs` se puede combinar con `--prefix`, donde el modo sí vale; el replay literal está en la matriz y en la doc |
| blind-hunter, edge-case: un error del bot o del parser aborta toda la tanda | medium | patch: pasa a ser el fallo de esa corrida y las demás se conservan |
| blind-hunter: tras un crash del primer build, los demás reproducen la grabación parcial hasta el límite | false | es lo que pide la matriz («los otros builds reproducen lo grabado») |
| blind-hunter, verification-gap: `battle`, `menus`, `care` y `npc` sin verificación con el juego real | medium | defer: los controles ya figuran como hipótesis; hace falta un escenario determinista por modo |
| blind-hunter: `visits` cuenta 2 en la primera visita por transición y 1 en la inicial | low | patch: corrección directa |
| blind-hunter: `care` repite la acción mientras el bit siga activo | low | rechazado: el modo dura 3600 VBlanks como máximo y un límite agrega estado |
| blind-hunter: `FINISHER_GS` nombra mal los estados de combate | low | patch: renombrar |
| verification-gap: sin test de errores del bot en el hilo | medium | patch: test |
| verification-gap: sin test de registro truncado | medium | patch: test |
| verification-gap: sin test de la agregación de cobertura | medium | patch: test |
| verification-gap: sin test de las claves por corrida en `summary.json` | medium | patch: test |
| verification-gap: sin test del grafo de exploración | medium | patch: test |
| verification-gap: rama de ítems de `care` sin test | medium | patch: test |
| edge-case: encabezado del canal truncado hace fallar `parse_header` | low | patch: misma guarda que en los registros |
| edge-case: fuga de cuatro descriptores si `Popen` falla | low | rechazado: el binario inexistente termina la tanda; no se acumulan |

## Design Notes

Claves de cobertura, por corrida y agregadas en `report.json` y `summary.json`: `screens`, `battles_started`, `battles_finished`, `mode_vblanks`, `stuck_switches`. Se cuentan desde que el bot toma el control, así lo que recorre el prefijo no cuenta como mérito del bot. Son números del juego, sin bytes del disco.

## Verification

**Commands:**
- `tools/port/docker_run.sh python3 -I -B tools/port/playtest/test_playtest.py` -- expected: OK
- `tools/port/remote_run.sh` con `ctest --preset native-headless -R '^playtest_'` y `DW1_DISC_DIR=/dw/game_rom/extracted` -- expected: 100 % pasan, sin omitidos
- Soak corto de la evidencia -- expected: BTL en `overlays`, `battles_started > 0`, digests iguales entre builds
