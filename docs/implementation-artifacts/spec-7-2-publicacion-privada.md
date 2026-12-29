---
title: 'Publicación privada en el servidor propio'
type: 'feature'
created: '2026-12-29'
status: 'in-progress'
route: 'oneshot'
review_loop_iteration: 1
context: ['docs/port/setup.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Hay que probar el deploy real antes de abrirlo.

**Approach:** El job `private-deploy` publica la imagen en el registry, la corre por digest en el puerto 8091 y juega la suite `deploy` contra ella.

</frozen-after-approval>

## Implementation Notes

- `tools/port/web/deploy.sh`, con vuelta a la imagen anterior.
- Falta la primera corrida verde del job.

## Review Triage Log

- Junto con la 7.1; el registro está en su spec.
