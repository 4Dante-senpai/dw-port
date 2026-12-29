---
title: 'Rendimiento en el hardware de referencia'
type: 'feature'
created: '2026-12-29'
status: 'in-progress'
route: 'oneshot'
context: ['docs/port/setup.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Falta comprobar que el Juego no pierde frames en una computadora común (NFR-2, SM-3).

**Approach:** Medir 10 minutos de juego real en cada navegador del hardware de referencia y dejar el informe en `docs/port/perf/`.

</frozen-after-approval>

## Implementation Notes

- `pace.c` cuenta los frames a velocidad normal y cuántos no estaban listos en su VBlank. La sesión de testing sube esos
  contadores con los de audio.
- Desvío: en lugar de reproducir una grabación con Playwright en esa máquina, `run_l4.py` toma las sesiones que el dueño
  juega en testing. No hay que instalar nada allí y mide el navegador real, con su GPU y su audio.
- Medición previa en el servidor de desarrollo, 3 minutos (`web_long`): Chromium 99,95 % a tiempo, Firefox 100 %, cero
  underruns y resincronizaciones. No reemplaza la del hardware de referencia.

## Pendiente del dueño

Jugar 10 minutos o más en testing con Chrome y con Firefox, con las opciones de video por defecto, y avisar el modelo del
equipo. El comando está en `docs/port/setup.md`.
