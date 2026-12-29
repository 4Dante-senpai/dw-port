---
title: 'Relación de aspecto 16:9'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/widescreen.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador no puede usar toda la pantalla (FR-14).

**Approach:** Ampliar el campo de visión donde el fondo es 3D, sin tocar el Juego ni estirar la interfaz, y dejar barras en el resto.

</frozen-after-approval>

## Implementation Notes

- Viabilidad medida en las 16 Escenas y los 242 mapas: `docs/port/widescreen.md`.
- `gpu_gl.c` guarda la copia ancha en una segunda mitad de sus superficies; `gpu_soft.c` informa también lo que cae hasta
  53 píxeles a los lados del área de dibujo.

## Review Triage Log

- high, corregido: los fundidos y destellos del Juego son cuadriláteros, no rectángulos, y no llegaban a los costados.
- medium, corregido: con 16:9 a ×1 sin suavizado, las mitades de un cuadrilátero semitransparente podían leer un fondo
  viejo. `test_gpu` reproduce este caso y el anterior con el arreglo quitado.
- medium-low, corregido: una transferencia que cubre la pantalla reinicia la decisión entre ancho y barras; cuenta como
  imagen salvo que sea de un solo color.
- low, corregido: al cambiar la opción o cargar un estado, la cobertura se reinicia completa.
- low, corregido: los costados toman el color de una transferencia solo si toda ella es de ese color.
- low, aceptado: un Juego que dibujara siempre en el mismo buffer acumularía cobertura; este alterna dos en cada cuadro.
