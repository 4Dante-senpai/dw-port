---
title: 'Historia 6.15: arranques del soak lejos del boot'
type: 'feature'
created: '2026-12-23'
status: 'done'
baseline_commit: 'a10363e7e99d6b4b5bef6e2efaa3f55ee275189a'
route: 'dispatch'
review_loop_iteration: 0
context:
  - '{project-root}/docs/port/playtest.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El soak del homelab siempre arranca desde el boot con el prefijo `newgame.toml`, y el bot al azar nunca sale de File City: en 20 horas virtuales solo pasó por MOV, TRN y SHOP (`docs/port/playtest.md`, segundo soak). Los 13 overlays restantes no reciben horas de soak.

**Approach:** Decisión del dueño (2026-12-23): usar como prefijo del soak las grabaciones sintéticas de `tools/port/playtest/regress/*.inputs.txt` (ya llegan a combate, MURD, EVL y otros puntos), además de `newgame.toml`. No se agregan save states (FR-19 sigue en la Épica 9) ni cards de las sesiones del dueño. Cada semilla se reparte entre los puntos de arranque en lugar de multiplicarlos, y la fase al azar dura lo mismo sin importar dónde termina el prefijo.

## Boundaries & Constraints

**Always:**
- Un prefijo `.txt` se reproduce con el estado de `rand()` con que se grabó (el de por defecto); si no, el juego diverge antes de llegar al punto de arranque.
- Los digests de las regresiones y de `playtest_*` no cambian; no se toca `src/` ni `port/`.
- `soak.sh` toma los prefijos con un glob de `regress/`, así una regresión nueva del triage pasa a ser punto de arranque sin editar el script.
- Las invocaciones existentes con un solo prefijo (o ninguno) dan las mismas tareas, los mismos inputs generados y el mismo `report.json` que hoy, salvo el largo de la corrida en `--soak` (ver matriz).
- El contrato con el soak del homelab (`docs/port/playtest.md`) documenta cada cambio de comportamiento.

**Never:**
- Save states, snapshots, cards nuevas con partidas guardadas o cambios en el host `dw1`.
- Grabaciones de partidas reales en el repo (las regresiones ya versionadas son sintéticas).
- Bajar el `--vblanks` ni las tolerancias del soak para que entre en el tiempo.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Reparto | `--soak`, semillas `[s0..sN]`, fuentes `[p0..pM]` | La tarea `i` usa la semilla `si` y la fuente `p(i mod M+1)`; N+1 tareas (por card) | N/A |
| Una sola fuente | `--soak --prefix newgame.toml`, 15 semillas | Mismas 15 tareas que hoy | N/A |
| Sin `--soak` | varias fuentes | Producto semillas × fuentes, como hoy | N/A |
| Largo en soak | prefijo que termina en `end`, `--vblanks V` | La corrida llega a `end + V` (la fase al azar dura `V`) | N/A |
| Semilla de rand con `.txt` | `--rand-seed X` y algún `--prefix *.txt` | No corre | Error de uso (`p.error`), exit 2 |
| Prefijo `.txt` vacío o inexistente | ruta mala | Igual que hoy (error de uso o prefijo vacío) | Sin cambios |

</frozen-after-approval>

## Code Map

- `tools/port/playtest/run.py:355-470` -- `main()`: `tasks = itertools.product(seeds, sources, cards)` (:391); `limit = max(a.vblanks, end + 600) if a.smoke else a.vblanks` dentro de `trial()`; `--rand-seed` se aplica al prefijo (`launch_prefix`) y a todos los builds. Acá van el reparto, el largo y la validación.
- `tools/port/playtest/bot.py:36-48` -- `resolve_prefix`: para `.txt` devuelve los eventos y `end = último VBlank + 1`. Reutilizar sin cambios; `bot.generate(seed, limit, events, end)` agrega el azar después de `end`.
- `tools/port/playtest/soak.sh` -- invocación del homelab: hoy pasa solo `--prefix tools/port/scenes/newgame.toml`; sumar los `regress/*.inputs.txt`.
- `tools/port/playtest/regress/*.inputs.txt` -- 9 grabaciones (últimos VBlanks: pause 31.428, healing 45.079, toilet 49.186, look_at_npc8 65.259, evo_chart 68.873, collision_grace 114.715, battle_first 118.878, murd 250.854, evl 515.278). Solo lectura.
- `tools/port/playtest/test_playtest.py` -- L1 del runner (procesos falsos); sumar los casos de la matriz.
- `docs/port/playtest.md` (sección «Contrato con el soak del homelab», :336) -- documentar la invocación nueva, el reparto, el largo y la restricción de `--rand-seed`.
- `CMakeLists.txt:501` -- lista `regress` (solo referencia: VBlanks de cada regresión).

## Tasks & Acceptance

**Execution:**
- [x] `tools/port/playtest/run.py` -- en `--soak`, repartir las semillas entre las fuentes en ronda (por card) en lugar del producto; en `--soak`, `limit = end + a.vblanks`; rechazar `--rand-seed` si hay un prefijo `.txt` -- cumplir la matriz sin cambiar el resto del contrato.
- [x] `tools/port/playtest/test_playtest.py` -- L1 de los seis escenarios de la matriz con el runtime falso.
- [x] `tools/port/playtest/soak.sh` -- sumar `--prefix` por cada `tools/port/playtest/regress/*.inputs.txt` (glob ordenado) a `newgame.toml`.
- [x] Evidencia en `docker-server` (`tools/port/remote_run.sh`) -- un soak corto con la invocación de `soak.sh` (las 10 fuentes, al menos 10 semillas, `--vblanks 3600`, release y ASan, `--digest-sparse` opcional): 0 fallos y `overlays` de `summary.json` con al menos BTL y MURD además de MOV y SHOP. Medir VBlanks/s de reproducción del prefijo más largo en release y ASan y estimar la duración de un soak completo de 15 semillas con `--jobs 14`. Guardar el log en `docs/implementation-artifacts/evidence/story-6-15.log` (solo conteos, overlays, horas y tiempos).
- [x] `docs/port/playtest.md` -- contrato: invocación nueva, reparto, largo `end + --vblanks` en soak, restricción de `--rand-seed`, overlays que da el soak corto y la estimación de duración.

**Acceptance Criteria:**
- Given el soak corto de la evidencia, when termina, then `summary.json` da `failures` 0 y `overlays` incluye BTL y MURD (criterio corregido: ver Implementation Notes).
- Given `ctest --preset native-headless -R 'playtest'` con disco, when corre, then todos los `playtest_*` pasan con los digests sin cambios.
- Given `python3 -I -B tools/port/playtest/test_playtest.py`, when corre, then pasa, incluidos los casos nuevos.

## Implementation Notes

- 2026-12-23: el criterio pedía EVL y el soak corto no lo visitó (BTL, MOV, SHOP, MURD; 30 corridas, 0 fallos). La suposición de planning era errónea: `evl_visible_1018` pasa por MURD y termina en SHOP. Ninguna grabación existente llega a EVL; se corrige el criterio y EVL queda pendiente (dueño informado).

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Ruta y evidencia |
|---|---|---|
| Con 4 semillas por defecto solo corren 4 de 10 fuentes | high | patch: una semilla por fuente (mínimo 4) y aviso si faltan |
| `--prefix` extra ignorado sin aviso | medium | patch: mismo aviso |
| `--rand-seed` solo mira `.txt`, no otros sufijos grabados | low | patch: `suffix != '.toml'`, como `resolve_prefix` |
| `--rand-seed` con `--session` grabada | low | rechazado: comportamiento previo y legítimo si se grabó con esa semilla |
| `soak.sh --rand-seed` siempre sale 2 | low | patch: documentado |
| El reporte no nombra la fuente de cada semilla | low | rechazado: `reproduce.sh` y sus inputs reproducen el fallo |
| Sin test del glob de `soak.sh` | medium | patch: asserts sobre los argumentos |
| Sin test del reparto con varias cards | medium | patch: test nuevo |
| Doc desactualizada (producto cartesiano, semillas, invocación) | low | patch |
| EVL no visitado | medium | defer: `deferred-work.md` |

## Design Notes

El reparto en ronda mantiene el costo del soak igual al de hoy (una corrida por semilla y build) aunque haya 10 fuentes; el homelab ya pasa 15 semillas, así que cada punto de arranque recibe una o dos. `--rand-seed` queda incompatible con los `.txt` porque las regresiones se grabaron con el estado por defecto; para variar el azar ya está `--seed` del bot.

## Verification

**Commands:**
- `tools/port/docker_run.sh python3 -I -B tools/port/playtest/test_playtest.py` -- expected: OK
- `tools/port/remote_run.sh` con `ctest --preset native-headless -R '^playtest_'` y `DW1_DISC_DIR=/dw/game_rom/extracted` -- expected: 100 % pasan
- Soak corto de la evidencia -- expected: `failures` 0, overlays con BTL y MURD
