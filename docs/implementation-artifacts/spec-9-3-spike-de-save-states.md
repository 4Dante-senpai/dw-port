---
title: 'Spike de save states'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** No se sabía qué mecanismo de save states es viable en WASM (FR-19, pregunta abierta 6 del PRD).

**Approach:** Medir las dos opciones propuestas y una tercera, copiar la memoria en un punto del bucle principal donde la
pila del Juego está vacía, y recomendar una en `docs/port/save-states.md`.

</frozen-after-approval>

## Implementation Notes

- Elegida: copia en punto seguro más inputs desde ahí. Queda en nativo (`--save-state`, `--load-state`) como base de 9.4.
- `scene_starts` guarda al 60 % en la primera corrida y continúa desde el estado en la segunda; las dos terminan en el
  digest fijado (release y ASan).
- Asyncify: medido su costo en tamaño y ritmo sobre el `.wasm` real; no se escribió el ciclo de guardar y cargar.
- Fallas halladas al prototipar: `stderr` dentro de un rango copiado, punteros del Host en las Memory cards y copias en
  heap de la vigilancia de aliasing.

## Review Triage Log

- La revisión del módulo se hace junto con la Historia 9.4, que lo usa desde la Shell.
