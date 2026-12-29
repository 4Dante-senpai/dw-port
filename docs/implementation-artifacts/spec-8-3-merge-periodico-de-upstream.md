---
title: 'Merge periódico de upstream/main'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/setup.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Seguir el decomp sin conflictos grandes (NFR-10).

**Approach:** Merge de prueba en memoria (`git merge-tree`) que falla si un conflicto no está documentado.

</frozen-after-approval>

## Implementation Notes

- `tools/port/upstream/merge_check.sh`, probado con un repositorio sintético: conflicto documentado (0) y sin documentar (1).
- Merge real de `aaf69a4` (renombres de funciones EFE), sin conflictos.

## Review Triage Log

- Sin hallazgos en `merge_check.sh`.
