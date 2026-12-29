---
title: 'Renderer WebGL2 idéntico a 1×'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/video.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Hace falta una base acelerada que no pierda fidelidad.

**Approach:** El Renderer software sigue corriendo siempre y pasa sus primitivas decodificadas a un Renderer WebGL2 con VRAM propia, cuyo shader repite la misma aritmética entera.

</frozen-after-approval>

## Implementation Notes

- `port/backend/gpu_gl`, `gpu_shadow.h`. El tiempo virtual depende de los píxeles del software, por eso no se reemplaza.
- Los casos de `test_gpu.c` y 12.000 comandos al azar dan la misma VRAM en Chromium y Firefox (`web_gpu`).
- Las 13 Escenas de `scene_starts` dan cero diferencias de VRAM comparando cada 10 cuadros (Chromium, 2026-12-29).
- Sin excepciones en los `.toml`. Límite conocido: una primitiva que usa como textura los píxeles que ella misma pinta.

## Review Triage Log

- high, corregido: `web_video` no estaba registrada en CTest.
- medium, corregido: un shader rechazado o una textura demasiado grande detenía el Juego; ahora baja la escala o sigue el
  software.
- medium, corregido: perspectiva y Gouraud precisos sin prueba; a 1× la suite de video no comprobaba la imagen, y el
  digest de referencia no venía del software.
- medium, corregido: la comparación de Renderers en Escenas no estaba en CTest (`web_renderer`).
- medium, desvío aceptado (5.3): en lugar de una Escena `wobble_*.toml`, la prueba `gte` mide el movimiento de un vértice
  con la cámara quieta, y `web_gpu` comprueba los bordes con tolerancia de 0,1 píxel de salida.
- low, corregido: la primera mitad de un cuadrilátero sin área omitía la comprobación del fondo de la segunda.
- low, corregido: un vértice saturado dejaba a todo su polígono en píxeles enteros, separado de los vecinos.
- low, documentado: `MoveImage` copia sin el detalle añadido (el Juego solo lo usa para animar texturas).
- low, pendiente en 5.6: medir ×4 en el hardware de referencia, por la lectura de vuelta de cada cuadro.
- Hallazgo propio: los modelos de `libgs.c` no pasaban por el canal de posiciones; la suite de video ahora exige que el 3D
  gane detalle.
