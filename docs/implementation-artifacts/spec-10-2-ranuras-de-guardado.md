---
title: 'Ranuras de guardado con captura'
type: 'feature'
created: '2026-12-30'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md', 'docs/port/save-states.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Hay un solo guardado rápido: guardar pisa el anterior y no se ve qué contiene (FR-22).

**Approach:** Seis ranuras con captura, fecha, tiempo de juego y nombre, en la página de inicio y con el Juego en marcha. La
primera es el guardado manual que ya existe. Reemplazar y borrar piden confirmación; una ranura de otro build queda visible
y sin cargar; sin espacio, falla con un mensaje y nada cambia.

</frozen-after-approval>

## Implementation Notes

- El formato de los estados no cambia: los campos nuevos se agregan al registro y `dw1` sigue en la versión 3.
- Reemplazan a «Guardar estado», «Cargar estado» y «Continuar desde el estado guardado». `load-pack`, `play`, `disc` y
  `launcher` no se tocan.

## Verification

- `web_state` completo, `web_launcher`, `web_shell`, `web_partner` y `web_settings` en Chromium y Firefox.

## Review Triage Log

- high, corregido: la lista de la página de inicio seguía activa con el Juego en marcha y podía arrancar un segundo Juego.
- high, corregido: Enter sostenido confirmaba reemplazar o borrar.
- medium, corregido: en juego, el botón armado conservaba el foco: el Juego perdía las teclas y Start confirmaba.
- medium, corregido: dos cargas seguidas pasaban las dos la comprobación de «carga en curso».
- low, corregido: botones que podían quedar deshabilitados en la página de inicio; aviso borrado por otra acción;
  `controls.md` viejo; pruebas de los puntos anteriores.
- Encontrado por la prueba de cuota: el autosave pisaba el mensaje con otro que no se entendía; ahora dicen lo mismo.
