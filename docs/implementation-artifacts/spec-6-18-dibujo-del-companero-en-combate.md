---
title: 'Historia 6.18: Dibujo del compañero en combate igual en todos los builds'
type: 'bugfix'
created: '2026-12-20'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '5a24492ab6a17689ae6280834c7018ded44c3d20'
context:
  - '{project-root}/docs/port/triage.md'
  - '{project-root}/docs/port/playtest.md'
  - '{project-root}/docs/port/src-changes.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** En combate, el Digimon compañero se dibuja distinto según cómo se compiló el port. Pasa en Debug (fila 17 de `triage.md`), en web (fila 18) y en ASan dentro del runner-231 (pipeline 229, job 1034). Por eso `playtest_battle_first_1004`, `playtest_murd_battle_1021` y `playtest_evl_visible_1018` dan otro digest y `native-asan-disc` queda en rojo. La lógica (pad, `rand()`, llamadas) coincide entre builds: cambia lo dibujado. Mientras no se arregle, el entorno de testing no se despliega y el dueño no juega (2026-12-20: «No quiero jugar un testing que va a romper por cosas que ya sabemos»).

**Approach:** Encontrar con evidencia la causa raíz: comportamiento indefinido o dependencia de la generación de código en la ruta colisión → dibujo del compañero. Se puede reproducir compilando solo `entityCheckCollision` (`src/main/map.c`) a -O0. Corregirla en su origen para que release, Debug, ASan y web den el mismo digest de punta a punta en las regresiones de combate.

## Boundaries & Constraints

**Always:**
- Arreglo en la causa raíz, en la función compartida que la origina. Un cambio en `src/` va detrás de `#ifdef DW1_PORT` y se registra en `docs/port/src-changes.md`.
- Si el original depende de algo que CodeWarrior resolvía de una forma concreta, el arreglo reproduce lo que hace el binario PS1 (verificado en el asm de `asm/` o con la referencia) y se marca como hipótesis hasta verificarlo.
- Los digests esperados de release y ASan (`tools/port/playtest/regress/*.digest`) no cambian, salvo que la evidencia muestre que release era el build equivocado. En ese caso se regeneran con motivo en el commit y en `triage.md`.
- Se verifica con `remote_run.sh` en `docker-server`. El trabajo pesado nunca va al runner.

**Never:**
- Bajar tolerancias, acortar `web_battle` ni los VBlanks de las regresiones, `allow_failure` o reintentos hasta que pase.
- Ocultar el síntoma (por ejemplo, excluir al compañero del hash de pantalla).
- Fijar flags de optimización por archivo o por función como arreglo.

</frozen-after-approval>

## Code Map

- `src/main/map.c:3412` `entityCheckCollision`: mueve `location` con `entityMoveForward` (`map.c:3693`, que además pone `vy = 0`), consulta colisiones y restaura `location` con `saved`. Recibe `&saved` en `entityCheckCombatArea` (`map.c:3054`). Además, `entity->anim.animFlag &= 5` persiste.
- Prototipos inconsistentes: la definición y `partner.c:126` devuelven `int16_t`; `main.c:3810`, `tamer.c:197`, `overworld.c:133` e `include/dw/btl.h:167` declaran `int32_t`. En la fila 17 se descartó como causa, pero sigue siendo comportamiento indefinido y en wasm una firma distinta es un error. Unificar a `int16_t` detrás de `DW1_PORT` si no lo es ya.
- Llamadores en combate: `partner.c:928` y `collisionGrace` (`map.c:3491`, `3504`).
- `CMakePresets.json:125`: tests con `ASAN_OPTIONS=detect_stack_use_after_return=0`. Un puntero colgado a la pila no se detecta: probar con `=1`.
- Herramientas: `tools/port/playtest/check_replay.py <dw1> <inputs> <vblank> <digest> <out>`, `dw1 --digest-every 1` (primer VBlank distinto), `port/web/tests/run.py <build> battle` con `DW1_PLAYTEST_DIGEST_EVERY=1`.
- Regresiones: `tools/port/playtest/regress/{murd_battle_1021,battle_first_1004,evl_visible_1018}.{inputs.txt,digest}`. Primer VBlank distinto: 166.997 en murd (Debug) y 117.574 en battle_first (web).

## Tasks & Acceptance

**Execution:**
- [x] Diagnóstico (sin commitear nada de diagnóstico que no quede como herramienta útil): corre `murd_battle_1021` en `native-headless` (Debug) y en `native-headless-release` con `ASAN_OPTIONS=detect_stack_use_after_return=1` en `native-asan`. Hay que comparar la memoria del juego (RAM PS1 y globales de `ENTITY_TABLE`/`posData` del compañero) entre release y Debug al final del VBlank 166.996 y durante el 166.997, hasta el primer byte que difiere y la instrucción que lo escribe o lo lee.
- [x] `src/main/*.c` (archivo de la causa): arreglo detrás de `DW1_PORT`. Incluye unificar los prototipos de `entityCheckCollision`.
- [x] `docs/port/src-changes.md`: fila del cambio.
- [x] `port/web/tests/battle.spec.cjs` (o donde esté el corte en 117.540): `web_battle` vuelve a comparar el digest final en 119.000.
- [x] `docs/port/triage.md`: filas 17 y 18 cerradas con la causa y el commit. Si la fila 20 o la diferencia de ASan en el CI resultan de otra causa, quedan anotadas.

**Acceptance Criteria:**
- Given los inputs de `murd_battle_1021`, `evl_visible_1018` y `battle_first_1004`, when se reproducen en `native-headless` (Debug), `native-headless-release` y `native-asan` con `detect_stack_use_after_return=1`, then los tres builds dan los digests de `regress/*.digest`.
- Given `web` y `web-release`, when corre `web_battle` en Chromium y Firefox, then el digest a 119.000 es `2976f2a0…`.
- Given el arreglo, when corre `ctest` completo de `native-headless-release` en `docker-server`, then pasa sin tests omitidos por datos.
- Given la causa encontrada, when se lee `triage.md`, then nombra la función, el comportamiento indefinido o la dependencia del compilador, y la evidencia (direcciones y VBlank).

## Implementation Notes

- 2026-12-20, implementador: la causa es el prototipo de `entityCheckCollision` declarado `int32_t` en `main.c`, `tamer.c`, `overworld.c`, `std_main.c` e `include/dw/btl.h` contra la definición `int16_t` de `map.c`. En x86, `BTL_tickFighterAction` leía `eax` entero y la mitad alta dependía del -O, así que ponía `animFlag |= 2` según el build. Evidencia: volcado de `ENTITY_TABLE`/`posData` por VBlank en `murd_battle_1021`; primer campo distinto en el VBlank 166.994 (`animFlag` 1 en Debug y 3 en release), primer screen hash distinto en el 166.997. En la PS1, `entityCheckCollision` extiende el retorno con signo (`asm/us/main/map.s`, 0x800D4814): el valor correcto es el de Debug, así que release era el build equivocado y se regeneraron los tres digests (coinciden con los que dio ASan en el runner-231, pipeline 229).
- El corte de `web_battle` en 117.540 estaba en `port/web/tests/run.py`, no en `battle.spec.cjs`; ahora lee el digest de `regress/battle_first_1004.digest`.
- `src-changes.md` lleva una fila por archivo (lo exige `status_table_repo`). Se regeneraron `tools/port/metrics/isr_spins.tsv` y `fnptr_casts.tsv` porque las líneas insertadas movieron los números.
- Verificación del implementador en `docker-server`: ASan con `detect_stack_use_after_return=1` (las tres regresiones pasan), `web_battle` en `web-release` (Chromium y Firefox pasan a 119.000), `ctest` completo de release (104/108 en la primera corrida; los 4 restantes eran los `.tsv` y `src-changes.md`, corregidos).
- Orquestador: un escaneo de prototipos de `src/` e `include/` encontró otros retornos declarados distintos entre unidades (por ejemplo `getCardAmount`, `getItemCount`, `entityIsOffScreen`, `STD_combatMain` y funciones `void` declaradas `int32_t` en otro archivo). Es la misma clase de comportamiento indefinido, pero no causa ninguna divergencia observada; queda en `deferred-work.md`.

## Spec Change Log

## Review Triage Log

| # | Capa | Hallazgo | Veredicto | Evidencia | Ruta |
|---|---|---|---|---|---|
| 1 | blind, verification-gap, edge | Ningún chequeo impide que vuelva un prototipo `int32_t` de `entityCheckCollision` | medium | Cierto: no hay `-Wlto-type-mismatch` ni script de consistencia | defer (unido a la entrada de prototipos de `deferred-work.md`) |
| 2 | blind | Cinco copias del prototipo en vez de una declaración compartida | low | Las copias locales son del decomp upstream; borrarlas agranda la divergencia (CLAUDE.md regla 3) | rechazado |
| 3 | blind | No se auditó el resto de prototipos desajustados | medium | Preexistente; el escaneo del orquestador encontró otros | defer (ya registrado) |
| 4 | blind, edge, verification-gap | Digests regenerados con la hipótesis de PS1 sin cotejar con Redux | medium | El asm (`sll/sra 16` en 0x800D4814) respalda la hipótesis, pero no hay comparación con el emulador | defer: verificación con Redux |
| 5 | blind | Fila 17 «Cerrada» con hipótesis pendiente | low | La fila ya nombra la hipótesis; se agregó la referencia al seguimiento | patch (triage.md) |
| 6 | blind | La fila 17 no explica por qué el descarte anterior del tipo de retorno no vale | low | Cierto | patch (triage.md) |
| 7 | blind | `src-changes.md` no cita logs de la evidencia | low | La evidencia está en Implementation Notes y en `triage.md`; los logs de `build/` no se versionan | rechazado |
| 8 | blind, edge | 119000 duplicado entre `run.py` y `CMakeLists.txt` | low | Preexistente (antes 117540 igual de fijo); un cambio de inputs cambia también el digest y rompe el test, no lo oculta | rechazado |
| 9 | blind, edge | Números de línea de los `.tsv` editados a mano | false | Los regeneró la herramienta en la imagen y `fnptr_inventory`/`inventory` los comprueban en ctest | rechazado |
| 10 | verification-gap | Llamadores del overworld (`tamer.c`, `overworld.c`) sin regresión propia | maybe-false | Las regresiones de overworld (`pause_34200`, `healing_div0`, etc.) no cambiaron de digest; un test dirigido lo cerraría | defer (unido al 1) |
| 11 | edge | El build PS1 mantiene `int32_t` | false | Regla 2 de CLAUDE.md: el build matching no se toca; el desajuste solo importa al port | rechazado |
| 12 | edge | Un llamador que guarde en `uint16_t` no vería -1 | false | Todos los llamadores comparan el retorno directo o lo guardan en `int16_t` (`battle_setup.c:224`, `tamer.c:674`) | rechazado |
| 13 | edge | `run.py` no valida que el `.digest` tenga 64 caracteres | low | Un digest vacío hace fallar `battle.spec.cjs`, no lo deja pasar | rechazado |

## Verification

**Commands:**
- `tools/port/remote_run.sh sh -c 'export DW1_DISC_DIR=/dw/game_rom/extracted; ctest --preset native-headless -R "^playtest_(murd_battle_1021|evl_visible_1018|battle_first_1004)$" --output-on-failure'` -- expected: pasan (hoy fallan en Debug)
- Lo mismo con `--preset native-asan` y `ASAN_OPTIONS=detect_stack_use_after_return=1` -- expected: pasan sin reporte
- `DW_IMAGE=dw-port:remote python3 port/web/tests/run.py build/port/web-release battle` -- expected: Chromium y Firefox pasan con el digest final
