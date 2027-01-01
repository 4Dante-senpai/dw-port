# Epic 10 Context: Comodidades de partida

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

El jugador entiende mejor a su Digimon, guarda sin miedo y juega donde quiera: panel del compañero, varias ranuras de
guardado, fundidos más cortos, rebobinado, controles táctiles e instalación como aplicación. Es la primera épica de la v2,
optativa: nada cambia para quien no la usa.

## Stories

- Story 10.1: Panel del Digimon
- Story 10.2: Ranuras de guardado con captura
- Story 10.3: Fundidos más cortos
- Story 10.4: Rebobinar
- Story 10.5: Controles táctiles
- Story 10.6: Instalar como aplicación
- Story 10.7: Rediseño del Shell

## Requirements & Constraints

- Todo viene apagado. Con las opciones apagadas, los digests de `scene_starts` y de los playtests son los de la v1.
- Una opción que cambia el estado del Juego viaja en grabaciones, save states y sesiones; la repetición usa las opciones con
  las que se grabó. Las que solo cambian imagen o sonido no alteran ningún digest.
- NFR-2 (ritmo): 60,0087 VBlanks por segundo sin cortes ni resincronizaciones en el hardware de referencia.
- NFR-3 (tamaño): el build comprimido tiene un límite que comprueba `web_size_check`.
- Ningún dato del disco sale del navegador ni entra al repositorio; los save states contienen memoria del Juego.
- No se pierden guardados existentes: los registros nuevos en IndexedDB migran los anteriores.
- El servidor de publicación depende de los id `load-pack`, `play`, `disc` y `launcher`, de sus `disabled` y `hidden`, de
  `<title>` sin atributos y de las rutas `/`, `/index.html`, `/version.txt` y `/__fixture/*`. Un archivo web nuevo va a la
  lista del nginx de la imagen y, si sirve sin conexión, a `FILES` de `sw.js`.

## Technical Decisions

- El hilo del Juego corre en un pthread; la Shell habla con él por palabras en memoria compartida y exportaciones de WASM.
- Save states: copia de memoria en el punto seguro del bucle principal más inputs desde ella; en combate se reproducen. Un
  estado de otro build no se carga.
- El tiempo virtual es el único reloj del Juego. Cambios en `src/` solo bajo `DW1_PORT`, con fila en `src-changes.md` y
  `make compare` idéntico.
- PortSettings: JSON con `schema_version` y una migración por versión.

## UX & Interaction Patterns

Estilos de `port/web/dev/index.html`; español neutro; todo se puede usar con teclado; nada tapa el Juego por defecto. Un
control con foco conserva sus teclas, así que los botones del Juego devuelven el foco al terminar.

## Cross-Story Dependencies

- 10.4 usa el mismo mecanismo de copias que 10.2. 10.3 crea el registro de opciones del Juego que 10.2 y 10.4 deben guardar y
  restaurar, y que reutilizan las épicas 11, 14, 15 y 16.
- 10.5 necesita un teléfono real y 10.6 HTTPS: esas pruebas son del dueño.
