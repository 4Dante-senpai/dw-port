---
title: 'Sin wobble'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/video.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Los polígonos tiemblan al recortarse a píxeles enteros (FR-13).

**Approach:** La opción usa las posiciones precisas también a 1× y da perspectiva a las texturas.

</frozen-after-approval>

## Implementation Notes

- Apagada y a 1×, la imagen es idéntica a la del Renderer software (`web_video`).
- Encendida, un vértice en movimiento nunca salta un píxel entero de golpe (`gte`).

## Review Triage Log

La revisión se hizo junto con la 5.1; el registro está en `spec-5-1-renderer-webgl2.md`.
