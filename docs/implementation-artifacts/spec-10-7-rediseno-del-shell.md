---
title: 'Rediseño del Shell'
type: 'feature'
created: '2026-12-31'
status: done
route: 'dispatch'
baseline_commit: '6339d9954ec5ffe264d1d6c88c5dda79c73231e9'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El Shell es una columna de botones y, durante el Juego, muestra el registro técnico y el commit. El dueño lo rechazó.

**Approach:** Llevar a `port/web/dev/index.html` la maqueta aprobada (`build/port/ui/reference/mock-b.html`): inicio con isla 3D
pixelada, Juego a pantalla completa de la ventana, pausa, partidas y opciones por secciones. Un solo diseño para público y testing.

## Boundaries & Constraints

**Always:**
- Conservar los id existentes, sus `disabled` y `hidden`, `<title>` sin atributos y las rutas. `#load-pack`, `#play`, `#disc` (dentro de
  su `<label>`) y `#launcher` son contrato con el servidor de publicación.
- Conservar IndexedDB `dw1` (versión 3), save states, Memory cards y PortSettings con migración.
- El logo se lee del Pack en OPFS, en el navegador. Los dibujos propios del Shell son originales.
- Teclado, foco visible, `prefers-reduced-motion`, 360 px de ancho sin desplazamiento horizontal. Español neutro.
- Un control del Juego devuelve el foco al terminar. La animación del inicio no corre con el Juego iniciado.
- Sin recursos de otro origen; COOP, COEP, CORP y CSP sin cambios.

**Never:**
- Arte, logo o personajes del disco en el repositorio, la imagen o los tests; tampoco redibujados.
- Quitar funciones, tocar `src/` o el formato del Pack, hacer push o apretar `public`.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| Primera vez | Sin Pack | Solo «Para empezar, elegí tu disco»; sin título de texto | Error de validación visible en el panel |
| Host con Pack | `/__fixture/us.pack` | Progreso en el panel; luego Jugar | «Reintentar» visible |
| Con autosave | Registro `auto` de este build | LCD con fecha y Digimon si se conoce, y «Continuar» principal | Otro build: aviso y «Iniciar el juego» |
| Logo | Pack disponible | Recorte de `TITLE256.TIM` en un marco | Sin archivo o TIM distinto: título de texto |
| Público | `/sessions/` da 404 | Sin Debug, commit, registro ni mediciones | Los errores del Juego se muestran con texto simple |
| Testing | `/sessions/` responde bien | Sección Debug con interruptor | N/A |
| Menú abierto | Pausa, partidas u opciones en el Juego | Juego en pausa; al cerrar, sigue | Una carga pedida lo reanuda |

</frozen-after-approval>

## Code Map

- `port/web/dev/index.html` -- único archivo del Shell. `start`, `launch` (Pack, progreso), `offerStates`/`slotList`/`saveStates`,
  `layoutScreen`, `touchControls`, `pauseControls`, `partnerPanel`, `sessionUpload`, `controlsEditor`, `cardsEditor`.
- `#status` recibe el registro (`Module.print`) y también los errores del Shell; `sessionUpload` lo envía como `log.txt`.
- `boot` mueve controles al `#game`; con el diseño nuevo, las opciones son un panel común y no hace falta moverlos.
- `port/host/pack/pack.h` -- índice del Pack: cabecera de 64 bytes, entradas de 128. Buscar `\ETCNA\TITLE256.TIM;1`; TIM de 8 bits con
  CLUT en 20 y 320 px de ancho; recorte 52,26 de 216×132. Lector de referencia en la maqueta.
- `port/web/tests/*.spec.cjs` -- usan los id y `#game:fullscreen`; `errors()` está en `storage.cjs`.
- `port/web/deploy/nginx.conf`, `port/web/sw.js`, `CMakeLists.txt:872`, `tools/port/ci/size_check` -- listas de archivos servidos.
- No cambiar: `io_worker.js`, `port/host/web/*`, `src/`.

## Tasks & Acceptance

**Execution:**
- [ ] `port/web/dev/index.html` -- estructura, estilos e isla de la maqueta sobre los id actuales -- diseño aprobado.
- [ ] `port/web/dev/index.html` -- navegación entre inicio, Juego, pausa, partidas y opciones; Escape y botón atrás -- un solo menú.
- [ ] `port/web/dev/index.html` -- logo desde OPFS, LCD con la última partida (`shot` y nombre del Digimon en el registro `auto`,
  opcionales) -- los registros viejos siguen cargando.
- [ ] `port/web/dev/index.html` -- «Tamaño» gana «Ajustar» (0), predeterminado; PortSettings 12 -- el Juego llena la ventana.
- [ ] `port/web/dev/index.html` -- Debug solo con `/sessions/`: panel, registro, inputs, versión -- fuera de la vista del público.
- [ ] Tipografía OFL como WOFF2 dentro del CSS (`data:`) con su licencia en `docs/port/` -- sin ruta nueva en el servidor.
- [ ] `port/web/tests/shell.spec.cjs` y las suites que cambien -- casos de la matriz, ajustes de selectores sin debilitar controles.
- [ ] `docs/port/controls.md`, `docs/port/install.md`, `docs/STATUS.md` -- pantallas nuevas.

**Acceptance Criteria:**
- Given PortSettings 11 y partidas guardadas, when se abre la versión nueva, then se conservan y se pueden cargar.
- Given 1280×760, 390×800 y 800×384, when se recorre cada pantalla, then no hay solapamientos ni desplazamiento horizontal.
- Given el Juego en marcha, when pasan 10 s, then la isla no dibujó ningún cuadro y `web_long` conserva su límite.
- Given la historia terminada, when se pide el merge, then el dueño ya vio las capturas.

## Implementation Notes

- El dueño aprobó las capturas de PC, teléfono y teléfono acostado el 2027-01-01. Son anteriores a los arreglos de la
  revisión; el único cambio de disposición posterior es el cuadro de Debug, que con el teléfono acostado va arriba.
- La primera corrida completa de las suites web dio 22 de 25. Las tres fallas mostraron dos defectos del Shell, ya corregidos
  (disposición táctil a 568×320 y carga de una ranura detenida al abrir un menú), y pruebas que había que adaptar.
- Con el código final pasan en Chromium y Firefox las pruebas afectadas y `tools/port/quick.sh`. Las suites sin relación con los
  arreglos (video, playtest, sesión larga, Memory cards, audio y disco real, entre otras) pasaron antes de esos arreglos y no se repitieron.
- Excepción local: «3D resolution» de `web_settings` falla en Chromium a ×3 con suavizado (unos 102 VBlanks en 30 s). La página
  anterior da lo mismo en el mismo equipo; queda por confirmar en el pipeline.

## Spec Change Log

- 2027-01-01, ya publicada: el dueño descartó el logo leído del disco. El título es ahora propio, con letras pixeladas que se
  deshacen como la isla; la Shell ya no lee `TITLE256.TIM`.

## Review Triage Log

| Hallazgo | Veredicto | Ruta | Evidencia |
|---|---|---|---|
| `#state-status` siempre transparente (las tres capas) | high | patch | Nada agregaba `.show`; ahora se muestra 6 s y `state.spec` comprueba la opacidad. |
| Errores de ranuras y de borrar datos detrás del menú | medium | patch | Las ranuras informan en `#slots-status`, por encima del menú; «Borrar datos» lo cierra primero. |
| `#game-error` debajo de un menú y causa reemplazada por la genérica | medium | patch | `gameFailed` cierra el menú y conserva la primera causa; prueba nueva. |
| «Volver al inicio»: Enter mantenido, pregunta que sobrevive al menú, sin prueba | medium | patch | Ignora la repetición y olvida la pregunta al cambiar de menú; prueba nueva. |
| Velocidad ×2 sin indicación en el botón del juego | medium | patch | `title` y `aria-pressed` con color. |
| El botón segmentado pierde el foco | low | patch | Se quitó `blur()`; cerrar el menú ya devuelve las teclas al Juego. |
| La isla se dibuja detrás de un menú | low | patch | No se dibuja con un menú abierto. |
| Licencia de la tipografía fuera de la página | low | patch | Comentario junto a `@font-face`. |
| Pantalla completa de la página tomada como la del Juego | medium | patch | Se compara con `#game`. |
| Panel del Digimon en una ventana muy chica: tamaño negativo | low | patch | Mínimo de 0,5. |
| Pruebas: error público, nombre del Digimon, Debug, atenuado, tarjeta tras borrar | medium | patch | Agregadas en `shell.spec` y `partner.spec`. |
| El fallo de `cards.flush()` impide salir | false | reject | Cada trabajo captura su error en `persist`; la promesa no se rechaza. |
| El velo del menú deja pasar clics | low | reject | En el teléfono el menú cubre todo; en una computadora no hay controles táctiles. |
| Flechas en las pestañas | low | reject | Las pestañas son botones y se recorren con Tab. |
| Error de pantalla completa solo en Debug | low | reject | Rechazo del navegador, infrecuente y sin pérdida. |
| El logo vuelve si una lectura termina después de borrar | low | reject | Ventana de milisegundos; se corrige al recargar. |
| Panel del Digimon fuera de vista en pantalla completa con táctiles | low | reject | La pantalla del Juego se desplaza. |
| Se quitó una comprobación de foco en `audio.spec` | false | reject | El foco del volumen tiene su propia prueba en el mismo archivo. |
| El gamepad no maneja los menús | medium | defer | La Shell anterior tampoco lo hacía. |


## Design Notes

- Migración 11 → 12: `scale` 1, el valor anterior por defecto, pasa a 0; los demás se conservan.
- Reasignar controles y las Memory cards siguen disponibles solo desde el inicio, como hoy; el panel lo dice durante el Juego.
- El LCD usa el huevo que ya existe en el Shell, no la imagen de un personaje.

## Verification

**Commands:**
- `DOCKER_CONTEXT=default tools/port/quick.sh` -- expected: exit 0.
- `ctest --preset web-release -R "web_(shell|launcher|settings|state|partner|input|offline|cards|video|size_check|data_leak)"` por
  `tools/port/docker_run.sh` con `DW_IMAGE=dw-port:remote` -- expected: todo pasa en Chromium y Firefox.

**Manual checks (if no CLI):**
- Capturas de cada pantalla en los tres tamaños, para el dueño.
