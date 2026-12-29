---
title: 'Historia 6.1: definición de la suite de Escenas'
type: 'feature'
created: '2026-12-29'
status: 'done'
baseline_commit: '3e6956c458a66180362e2d86901e6d42e162500c'
route: 'oneshot'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** FR-5 pide una Escena de regresión por overlay, pero no hay una lista verificable: 12 de los 16 overlays no tienen Escena definida.

**Approach:** `tools/port/scenes/suite.toml` con al menos una Escena por overlay (id estable, punto de entrada, frames a capturar y puntos de control) y un check que falla si falta un overlay. Las Escenas nuevas no capturan referencia.

</frozen-after-approval>

## Implementation Notes

- El check toma los 16 overlays de `enum Overlay`, no de la lista de TUs: en USA esa lista tiene 15, porque el código de `SHOP` está en `main`. CMake ya exige que toda unidad de la lista esté en los nombres de overlay.
- `state` distingue las entradas que ya corren de las que construyen las historias 6.2 a 6.6, para no dar por hecho lo que no se ejecutó.
- Los puntos de control deben existir en los símbolos USA y uno debe ser del propio overlay (salvo `SHOP`, sin símbolos).
- El dueño pidió avanzar sin esperar aprobaciones (2026-12-29).

## Review Triage Log

- EVL marcado `ready` sin cargarse: `high`, patch. Confirmado en las corridas del 2026-12-24 y 2026-12-28 en release, Debug y ASan: solo carga MOV, SHOP y BTL. `murd_battle_1021` tampoco llega a MURD (release, 2026-12-28). Las dos Escenas pasan a `planned` y `check_replay.py` exige el overlay.
- `std_tournament` usa el cargador de DGET: `medium`, patch (`startTournament`).
- `mov_opening` no coincide con `capture_vblank` 6000: `false`. Con `checkpoints`, la captura termina al completar los puntos (`scenes.md`); ahora se comparan overlay y puntos con el TOML.
- `ready` no se verifica contra el test: `medium`, patch para Escenas; para `playtest_*` se documenta que solo compara el digest.
- Tabla sin BTL, EVL ni MOV y DOOA sin la segunda ruta: `low`, patch.
- `shop_buy` con `loadShopLibrary`: `medium`, patch (`openShop`).
- Capturas en la carga y no en la acción: `medium`, patch (pesca, entrenamiento y VS).
- Semilla 5 sin evidencia: `false`, consta en `evidence/story-6-16.log`; se cita.
- Entradas planeadas sin descripción: `medium`, patch (`[cards]`).
- `story`, `boot` y `card` sin validar: `low`, patch. Tipos incorrectos con traceback: `low`, rechazado: igual falla el test.

## Verification

**Commands:**
- `python3 -I -B tools/port/scenes/test_suite.py` -- expected: OK
- `ctest --preset native-headless -R '^scene_suite$'` -- expected: pasa
