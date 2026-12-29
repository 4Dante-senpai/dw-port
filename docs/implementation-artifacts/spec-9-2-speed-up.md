---
title: 'Speed-up'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El entrenamiento y los traslados son lentos a la velocidad original (FR-18).

**Approach:** Factor de velocidad del reloj de pared (AD-8 enmendado): opción ×2 guardada y tecla de avance rápido
reasignable, en web y en `native`, sin cambiar el tiempo virtual ni el estado del Juego y sin cortes de audio.

</frozen-after-approval>

## Implementation Notes

- El plazo entre VBlanks se divide por el factor en `port/host/web/pace.c` y `port/host/sdl/video.c` (`--speed N`).
- Audio: `audio_rate_push_fast` promedia muestras (sube el tono) y sigue la velocidad real si la máquina no llega.
- «Avance rápido» (×4) es un botón más del mapa de controles, en el bit 16: el juego solo ve 16 bits.
- Medido con `web_speed` (3.600 VBlanks de partida nueva): ×2 da ×2,00 en Chromium y ×1,97 en Firefox, con el digest de
  nativo y sin underruns. El digest completo por VBlank dejaba a Firefox en ×1,59, así que las partidas en vivo pasan a
  `--digest-sparse`; `session.py replay` lee `digest_sparse` de `meta.json`.

## Review Triage Log

- high, corregido: a ×2 la pausa no retenía al productor de audio.
- medium, corregido: los bloques chicos no se comprimían (faltaba arrastrar la suma entre llamadas).
- medium, corregido: saltos de tono cuando la máquina no llega al factor pedido; ahora la razón es continua.
- medium, corregido: la migración desde v1 perdía el botón 11.
- low, corregido: resincronización falsa al soltar la tecla, muestras perdidas sin contar, umbrales de la web sin prueba
  de C, partida en vivo sin comprobar que usa el digest disperso, documentación.
- low, sin corregir: la Shell no muestra la velocidad alcanzada; `native` sigue contando resincronizaciones a ×2, que
  solo ve quien desarrolla.
