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

## Sesión del dueño en Chrome (2026-12-29)

`20261229T142940Z-845f22`, Chrome 159, commit `6b7323e`, casi toda a ×2, con ×4 de resolución, sin temblor y 16:9.
`run_l4.py` no la acepta: pide el Renderer software a 1× y 10 minutos a velocidad normal, y tiene 2,7.

| Medida | Valor |
|---|---|
| Cuadros a tiempo (los 2,7 minutos a velocidad normal) | 99,6 % |
| Cuadros pintados (toda la sesión) | 99,7 % (58.678 de 58.852) |
| Resincronizaciones | 1 |
| Underruns | 82, en las cargas a ×2 (triage 42, corregido en `f3d33f6`) |

## Pendiente del dueño

Jugar 10 minutos o más en testing con Chrome y con Firefox, con las opciones de video por defecto, y avisar el modelo del
equipo. El comando está en `docs/port/setup.md`.
