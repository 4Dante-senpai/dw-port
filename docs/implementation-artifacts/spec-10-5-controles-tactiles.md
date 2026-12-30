---
title: 'Controles táctiles'
type: 'feature'
created: '2026-12-30'
status: 'in-review'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md', 'docs/port/controls.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Sin teclado ni gamepad no se puede jugar (FR-25).

**Approach:** Cruceta y botones en pantalla para dispositivos táctiles, con varios dedos a la vez, fuera de la imagen del Juego desde
360 px de ancho. Un dedo que sale o una interrupción sueltan. Aviso de experimental y medida del ritmo a la vista hasta que se
pruebe en un teléfono real.

</frozen-after-approval>

## Verification

- `web_input` en Chromium y Firefox; en Chromium, también toques reales por DevTools. Capturas revisadas en cuatro tamaños.
- **Pendiente del dueño:** ritmo en un teléfono real (pasos en `docs/port/controls.md`).

## Review Triage Log

- high, corregido: en horizontal con la imagen baja, los controles tapaban «Pausa» y los otros botones de la página.
- medium, corregido: 4 px sin botón entre celdas cortaban la dirección al deslizar.
- medium, corregido: un toque en una notebook dejaba los controles para siempre; ahora se van al usar el teclado.
- medium, corregido: con 16:9 en un teléfono de densidad 2 la imagen quedaba a media pantalla.
- medium, corregido: pruebas de teléfono emulado, aviso, página oculta, 16:9, panel abierto y tamaños chicos.
- medium, corregido: un lector de pantalla anunciaba botones que no apretaban nada.
- medium, corregido: los pasos de la prueba en el teléfono no decían cómo cargar el Pack ni dónde ver la medida.
- low, corregido: hasta 5 px de superposición en pantalla completa horizontal.
