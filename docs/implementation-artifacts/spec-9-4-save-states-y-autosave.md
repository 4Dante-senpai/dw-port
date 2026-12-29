---
title: 'Save states y autosave'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El progreso entre guardados del Juego se pierde al cerrar la página (FR-19).

**Approach:** Con el mecanismo de la Historia 9.3, la Shell guarda y carga estados en cualquier momento, toma un autosave
periódico y al ocultar la pestaña, y ofrece «Continuar donde estaba».

</frozen-after-approval>

## Implementation Notes

- `port/host/web/state.c`: copia cada 300 VBlanks en dos buffers; al cargar repone la memoria y repite los inputs sin
  ritmo ni sonido hasta el VBlank del guardado.
- Cargar con el Juego en marcha usa `longjmp` hasta el hilo del Juego: sirve en combate y en pausa.
- IndexedDB `dw1` v3, almacén `states`: `auto`, `manual` y `previous`. PortSettings v6 (`autosave`, 60 s por defecto).
- `web_state` compara con el digest nativo, reproduciendo los inputs grabados y también en vivo.

## Review Triage Log

- high, corregido: tras cargar, la última copia era de la corrida abandonada y un guardado inmediato mezclaba las dos.
- high, corregido: al cargar el estado manual, el cierre de la página escribía el autosave sobre una copia ajena.
- medium, corregido: carrera entre el autosave y el cierre; la copia lleva identificador y se comprueba al cargar.
- medium, corregido: «Jugar» en lugar de «Continuar» pisaba el autosave (ahora pasa a «partida anterior»), y una carga
  fallida arrancaba una partida nueva.
- medium, corregido: la salida de audio venía dentro del estado; cargar en la pausa del Juego esperaba a Start; cargar con
  el Juego terminado no respondía.
- medium, corregido: faltaba una prueba en vivo del mismo estado, en combate y con guardado después de cargar.
- low, corregido: `scene_starts` aceptaba en silencio que faltara el estado; el registro del cierre llevaba toda la
  historia de inputs; la pausa no se respetaba durante la recuperación.
