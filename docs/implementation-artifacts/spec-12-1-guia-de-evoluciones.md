---
title: 'Historia 12.1: guía de evoluciones'
type: 'feature'
created: '2027-01-01'
status: 'done'
route: 'dispatch'
baseline_commit: 'b3cd80e5dcac665c366be4ccf9e2da1750bc1ae0'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-12-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador no sabe en qué puede evolucionar su Digimon ni qué le falta para cada forma; el Juego no lo dice.

**Approach:** Un cajón a la izquierda del Juego, cerrado por defecto, con las evoluciones posibles del compañero y, por
requisito, el valor actual, el necesario y si se cumple, en vivo y según las reglas y funciones del propio Juego.

## Boundaries & Constraints

**Always:**
- Decisiones del dueño (2027-01-01): cajón a la izquierda; los nombres se ven por defecto; una casilla «Ocultar los que no
  tuve» cambia por «???» los de formas que el jugador no crió (`hasDigimonRaised`).
- Solo lectura: nada escribe memoria del Juego ni llama funciones que lo hagan. Los digests no cambian.
- Requisitos desde `EVOLUTION_PATHS`, `EVOLUTION_REQS` y `DIGIMON_DATA`; ningún número de evolución copiado en JavaScript.
- La próxima forma sale de las funciones de selección del Juego, no de una reimplementación.
- El cajón nunca tapa la pantalla del Juego si hay lugar al costado; si no lo hay, va debajo, como el panel del Digimon.
  Puede estar abierto a la vez que ese panel (derecha).
- Textos de la interfaz en español neutro; código y comentarios en inglés. Se usan los estilos actuales de la Shell.

**Never:** tocar `src/`; imágenes o textos copiados de guías; archivos web nuevos; reclutas y mapa (historia 12.2).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Rookie | Agumon con partida cargada | Sus 6 formas; por cada una 4 puntos (estadísticas, peso, errores de cuidado, extra) y cuántos cumple; hacen falta 3 | N/A |
| Extra | Forma con disciplina, felicidad, combates, técnicas o Digimon de origen | Se listan como alternativas: alcanza con una | Los -1 no se muestran |
| Máximos | `flags` 0x10 (errores) o 1 (combates) | «como máximo N»; sin la marca, «N o más» | N/A |
| Destino Rookie | Compañero In-Training | El punto de estadísticas dice que la más alta debe ser una de las marcadas con 1 | N/A |
| Fresh | Botamon | Una sola forma, sin requisitos, a las 6 h | No llamar a `getFreshEvolutionTarget`: escribe `evoTimer` |
| Sin evolución | Nivel 5, o Champion sin destinos | «No tiene más evoluciones» y los casos especiales | N/A |
| Sin compañero | Título, VS, película | «Sin compañero por ahora» | No leer entidades |
| Ninguna cumple | Rookie sin forma con 3 puntos | «Por ahora ninguna; a las 96 h será Numemon» | N/A |

</frozen-after-approval>

## Code Map

- `src/main/evolution.c` -- `EVOLUTION_REQS` (:137), `calculateRequirementScore` (4 puntos; con `currentBest` -1 no suma ni
  resta por ya criado), `getInTrainingEvolutionTarget`, `getRookieEvolutionTarget`, `getChampionEvolutionTarget` (solo leen;
  Rookie devuelve 11 si no hay forma y `evoTimer` >= 96) y `handleSpecialEvolutions`. HP y MP se comparan divididos por 10: mostrar
  el requisito ×10. El último máximo empatado gana en el caso Rookie.
- `src/main/partner_impl.c:2114-2155` -- horas mínimas 6, 24, 72 y 144 por nivel 1 a 4; virus 16 da Sukamon; a las 360 h un
  Champion prueba `handleSpecialEvolutions(3)`.
- Casos especiales, en texto fijo en la Shell según tipo y nivel: **al despertar** (30 %) Birdramon o Seadramon a Airdramon con
  disciplina y felicidad 100 y sin cansancio; Vegiemon a Ninjamon con 50 combates y disciplina 100; Drimogemon a Monochromon
  con 500 de defensa y disciplina 100; (50 %) las cuatro formas In-Training a Kunemon si duermen en la Cama de Kunemon
  (pantalla 1). **Al retarlo o felicitarlo**: Whamon o Shellmon a Coelamon a las 200 h (30 %); Rookie con disciplina 0 y
  felicidad -100 al retarlo, Nanimon; Champion con 240 h o más, Vademon (50 %). **Siempre**: barra de virus llena, Sukamon;
  objetos de evolución, que exigen el nivel anterior; eventos de la historia. Comprobar ids contra `DIGIMON_DATA` (`src/main/main.c:279`).
- `port/host/web/partner.c` -- patrón a seguir: estructura con `_Static_assert` y `EMSCRIPTEN_KEEPALIVE`; `present` ya resuelve
  título, VS y películas. `CMakeLists.txt:877-891` -- lista de fuentes, opciones de cabeceras y `EXPORTED_FUNCTIONS`.
- `include/dw/evl.h`, `include/dw/params.h` -- tipos. `hasDigimonRaised(int32_t)` en `game_menu.c`/`evolution.c`.
- `port/web/dev/index.html` -- `partnerPanel` (:1314), `layoutScreen` (:622, centra la pantalla y reserva el doble del panel),
  estilos de `#partner` (:173), HUD (:258), `SETTINGS_VERSION` 12 y `MIGRATIONS` (:1405, :1436), validación (:1605), `F9` (:1804).
- `port/web/tests/partner.spec.cjs` -- `edit`, `prepare`, `until`: partidas con valores editados. Ids y suite `partner` existentes.

## Tasks & Acceptance

**Execution:**
- [x] `port/host/guide.c`, `port/host/guide.h` -- función pura que llena una estructura: presente, tipo, nivel, horas, próxima
  forma y hasta 6 destinos con id, nombre, ya criado, los 13 requisitos, `flags` y los 4 puntos; además los valores actuales del
  compañero -- usable en nativo y web.
- [x] `port/host/web/partner.c`, `CMakeLists.txt` -- exportar `web_guide` -- mismo criterio de `present`.
- [x] `port/host/tests/test_guide.c`, `CMakeLists.txt` -- barrido con semilla fija (todas las formas de nivel 1 a 4 y miles de
  estados, con casos en los bordes): la suma de los 4 puntos es igual a `calculateRequirementScore` y la próxima forma a la de la
  función del Juego; la memoria del compañero no cambia al leer -- test L1 sin disco.
- [x] `port/web/dev/index.html` -- cajón `#guide`, botón «Guía» en el HUD y tecla `F10` (`F8` ya marca un momento en la
  sesión), apartado «Evoluciones» con `<details>` por forma, casilla para ocultar nombres, ajustes `guide` y
  `guide_hide_unseen` con migración 12 a 13, y `layoutScreen` con ambos paneles -- la próxima forma va marcada.
- [x] `port/web/tests/partner.spec.cjs` -- casos de la matriz con partidas editadas, digest igual con el cajón abierto, cajón sin
  tapar la pantalla en PC, teléfono vertical y acostado.
- [x] `docs/port/controls.md` -- sección de la guía.

**Acceptance Criteria:**
- Given el cajón abierto, when cambia un valor del compañero, then el requisito se actualiza en menos de un segundo.
- Given el cajón abierto, when se recarga la página, then sigue abierto y conserva la casilla.
- Given un ajuste guardado de la versión 12, when se abre la página, then no se pierde ninguna opción.
- Given una partida repetida con el cajón abierto, when termina, then el digest es el nativo.

## Implementation Notes

- La estructura lleva un mapa de bits de formas criadas (ids 1 a 63) en vez de una marca por destino: así «???» alcanza
  también a los casos especiales, al Digimon de origen y a la próxima forma.
- Con los dos paneles debajo, la pantalla reserva el más alto y no la suma (en 800×900 la suma la dejaba en 284 px).
- `test_guide` enlaza los objetos del Juego como `dw1` (`--wrap=main`), así corre también con ASan.
- Verificado: `tools/port/quick.sh -- '^guide$'` todo `ok`; `partner` (28; 30 tras la revisión, 383 s Chromium y 425 s Firefox en serie), `shell` (50), `settings` (63, 1 omitido) y
  `audio` (32) en Chromium y Firefox con `remote_run.sh`.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia | Destino |
|---|---|---|---|
| blind 1, gap 1: bits comparados solo por cantidad | medium | `test_guide.c` usa popcount; un cruce de bits marcaría mal la línea | patch |
| gap 2: requisitos copiados sin comprobar | medium | ningún test compara los campos con `EVOLUTION_REQS` | patch |
| gap 3: «ya criado» sin comprobar | medium | solo se prueba el caso de todo oculto | patch |
| gap 4, blind 2: casos especiales y horas sin prueba | medium | solo Nanimon, Sukamon, 6 h y 72 h; los textos fijos son los que pide la spec | patch (pruebas) |
| gap 5: tamaño fijo y pantalla completa | medium | el test de dispositivos usa el tamaño por defecto | patch |
| gap 6: F10 asignada a un botón | low | mismo patrón que F9, ya existente | defer |
| blind 3, edge 1: horas ya pasadas | medium | «Evoluciona a las 72 h (lleva 200)» aparece cuando no cumple ninguna | patch |
| blind 4, edge 6: 3 de 3 sin ser la próxima | medium | el Juego desempata por formas no criadas y promedio; la pantalla no lo dice | patch |
| blind 5, edge 5: lectura desde otro hilo | low | solo lee; un dato viejo dura 250 ms; agregar sincronía cuesta más que el defecto | rechazado |
| blind 6, edge 3: Sukamon ofrece Sukamon | low | `cases()` no mira el tipo 39 | patch |
| blind 7, edge 2: Rookie sin estadística pedida | false | todos los destinos de nivel 3 de `EVOLUTION_PATHS` tienen al menos un 1 | rechazado |
| blind 8: blur y aria-live | low | el blur es a propósito (el foco retiene las teclas del Juego); un aviso en vivo cada cambio molestaría | rechazado |
| blind 9, edge 4: Shift+F10 | low | abre el menú contextual en Windows y Linux | patch |
| blind 10: etiqueta F10 con la tecla asignada | low | igual que F9; documentado en controls.md | rechazado |
| blind 11: temporizador con el apartado cerrado | low | costo despreciable, mismo patrón que el panel | rechazado |
| gap, otros: TIMEOUT de web_partner | maybe-false | se mide la duración de la suite | se mide en la verificación |
| gap, otros: shotsguide.spec.cjs | false | era mi script de capturas, ya borrado | rechazado |
| propio: teléfono acostado | medium | la guía se abre fuera de la vista y el botón parece no hacer nada | patch |

## Design Notes

Cada forma cerrada muestra nombre y «2 de 3»; abierta, sus cuatro líneas: `✓ Peso: 31 (25 a 35)`, `✗ Estadísticas: Ataque 84 de 100,
HP 1200 de 1000`, `✓ Errores de cuidado: 1 (como máximo 1)`, `✗ Extra, alcanza con una: Disciplina 50 de 90 · Técnicas 12 de 35`.
El signo no es la única señal: la línea lleva texto accesible. Que una forma sume 3 no asegura que sea la próxima: entre varias
decide el Juego, y por eso se marca aparte.

## Verification

Partir las suites en trabajos que no dependan entre sí y correrlos a la vez, con 20 s entre arranques que regeneran `starts`.

**Commands:**
- `tools/port/quick.sh` -- expected: todo `ok`.
- suite `partner` y `shell` en Chromium y Firefox (`port/web/tests/run.py`, imagen `dw-port:remote`) -- expected: sin fallos.
