---
title: 'Contenedor nginx con COOP/COEP'
type: 'feature'
created: '2026-12-29'
status: 'in-review'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/port/setup.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** La imagen de testing sirve el Pack y recibe sesiones: no es la que usaría un jugador.

**Approach:** Una imagen aparte con solo los archivos del programa, sus copias Brotli, los headers de aislamiento y una CSP que impide salir del origen.

</frozen-after-approval>

## Implementation Notes

- `port/web/deploy/`, `tools/port/web/image.sh`. nginx sin módulos: las copias `.br` se hacen al armar la imagen.
- `data_leak_check` acepta los archivos extraídos de la imagen: cero coincidencias con el disco.
- La Shell subía la sesión siempre que se jugaba sin parámetros. Ahora solo en los hosts que sirven el Pack (testing).
- Suite `deploy` contra el contenedor local, Chromium y Firefox, 4 de 4: headers, tipos, Brotli, 404 del resto, Pack desde
  el disco, título y Memory card igual a la nativa, sin pedidos fuera del origen ni subidas.

## Review Triage Log

- Revisión en curso.
