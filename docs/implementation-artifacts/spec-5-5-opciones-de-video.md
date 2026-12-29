---
title: 'Opciones de video en la Shell'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/video.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Las opciones de video no se podían elegir (FR-15).

**Approach:** Selector «Resolución 3D» y casilla «Polígonos sin temblor», aplicadas desde el cuadro siguiente y guardadas en PortSettings v7.

</frozen-after-approval>

## Implementation Notes

- `web_renderer_set` cambia el Renderer con el Juego en marcha. Por defecto, «original»: el Renderer software.
- La Historia 5.4 agregó la casilla «Pantalla ancha 16:9» (PortSettings v8).

## Review Triage Log

La revisión se hizo junto con la 5.1; el registro está en `spec-5-1-renderer-webgl2.md`.
