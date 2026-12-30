---
title: 'Fundidos más cortos y opciones del Juego'
type: 'feature'
created: '2026-12-30'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md', 'docs/port/game-options.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Cada cambio de zona espera un fundido de salida y otro de entrada (FR-23), y el port no tiene forma de cambiar el
Juego sin perder la repetición exacta de grabaciones y estados (NFR-12).

**Approach:** Un mecanismo común de opciones del Juego, documentado en `docs/port/game-options.md`, que viaja en grabaciones,
save states y sesiones. Su primera opción, «Fundidos cortos», apagada por defecto, acorta a la mitad los fundidos de 20 cuadros o más.

</frozen-after-approval>

## Verification

- `scene_short_fades`: mismos eventos en el mismo orden; VBlanks antes y después.
- `kar_short` en `scene_starts` (nativo, ASan) y `web_starts` (Chromium, Firefox): mismo digest, también desde un save state.
- `web_state`: la opción prendida en medio de una partida en vivo queda en la grabación y nativo la repite igual.
- `make compare`; digests de la v1 sin cambios.

## Review Triage Log

- critical, corregido: `run.py --inputs` rechazaba una grabación con opciones y, de aceptarla, las perdía. La copia entera.
- high, corregido: prueba de que la grabación con opciones llega completa al Host.
- medium, corregido: ninguna prueba dependía de que el save state llevara las opciones; ahora `web_state` carga con la opción
  apagada un estado que la tenía, con un cambio de zona en el medio, y exige que sin la columna el digest sea otro.
- low, corregido: `game-options.md` decía de más sobre el bot y sobre los fundidos del combate.
