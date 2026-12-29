---
title: 'Escala de resolución de 1× a 4×'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/video.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El 3D se ve a la resolución de la consola (FR-12).

**Approach:** VRAM de N píxeles por píxel de consola: el 2D en bloques enteros y el 3D con la posición de cada vértice antes del recorte del GTE.

</frozen-after-approval>

## Implementation Notes

- `port/backend/precise.c` reconoce el vértice del paquete por dirección y valor: 99,7 % de los proyectados.
- `web_video`: el título, todo 2D, idéntico a ×3; un mapa gana detalle en el 2 % de la pantalla (los personajes).

## Review Triage Log

La revisión se hizo junto con la 5.1; el registro está en `spec-5-1-renderer-webgl2.md`.
