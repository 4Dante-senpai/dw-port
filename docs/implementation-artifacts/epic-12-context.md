# Epic 12 Context: Guía, progreso y logros

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

El jugador ve lo que el Juego esconde: qué le falta al compañero para cada evolución, a quién reclutó, a quién no y cómo se
consigue, y sus logros. El dueño adelantó 12.1 y 12.2 a la Épica 18 el 2027-01-01.

## Stories

- Story 12.1: Guía de evoluciones
- Story 12.2: Mapa y reclutas
- Story 12.3: Logros

## Requirements & Constraints

- FR-30 (evoluciones), FR-31 (reclutas y progreso), FR-32 (logros).
- Solo se lee memoria del Juego: ningún digest cambia. Todo viene cerrado por defecto.
- Los valores salen de las tablas del Juego y la próxima forma es la que elige su propia función.
- Cambio del dueño (2027-01-01): los nombres se muestran por defecto, con una opción para ocultar los no vistos.
- Textos con palabras propias; sin imágenes ni prosa de guías. Lo que no se pudo comprobar se marca como dudoso.
- Un archivo web nuevo va a la lista del nginx y a `FILES` de `sw.js`. Se conservan los id y rutas del servidor público.

## Technical Decisions

- Exportaciones de WASM que copian campos a una estructura de C; la Shell las lee cada 250 ms (`port/host/web/partner.c`).
- PortSettings: JSON con `schema_version` y una migración por versión.

## UX & Interaction Patterns

Un solo cajón a la izquierda del Juego, con apartados desplegables: «Evoluciones» (12.1) y «Digimon de la ciudad» (12.2). Los
botones del Juego devuelven el foco al terminar; español neutro; teclado completo.

## Cross-Story Dependencies

12.2 agrega su apartado al cajón de 12.1. Reclutado = trigger 200 + id del Digimon (ids 3 a 58 de nivel 3 o más,
`recalculatePPandArena`); prosperidad = pstat 1.
