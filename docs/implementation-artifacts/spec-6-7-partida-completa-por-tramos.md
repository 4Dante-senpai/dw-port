---
title: 'Partida completa por tramos'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/research/overlays.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El criterio original pedía grabar una partida continua hasta los créditos. El dueño no va a jugarla (2026-12-29).

**Approach:** Enmienda aprobada por el dueño: tramos automáticos que cubren todos los overlays y el final, cada uno dos veces, en optimizado y con ASan.

</frozen-after-approval>

## Implementation Notes

- Sin código nuevo: `scene_starts` (historias 6.2 a 6.6 y 9.3) ya corre cada arranque dos veces contra `starts.digests`.
- Cobertura: `starts.py` exige por número 15 de los 16 overlays; `MOV_REL.BIN` se carga siempre al iniciar.
- Límite aceptado: no prueba una partida seguida de principio a fin, ni el paso de un tramo a otro.

## Verification

- 2026-12-29, código de `f3d33f6`: `starts.py` sobre `native-headless-release` (4 min 48 s) y `native-asan` (6 min 50 s),
  13 de 13 en los dos, salida 0. Los dos builds dan los mismos digests, iguales a `starts.digests`.
- `eab_endi` carga EAB, BTL y ENDI: jefe final, final y créditos.
