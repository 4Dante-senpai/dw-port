---
title: 'Carga automática del Pack que ofrece el servidor'
type: 'feature'
created: '2026-12-30'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/port/setup.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El servidor privado del dueño ofrece el Pack, pero la página solo lo carga con un script que ese servidor le inserta y que se rompe si cambia la página.

**Approach:** Si el servidor ofrece el Pack y no hay uno al día, la Shell lo carga sola, con progreso y reintento, y oculta el selector de disco. Si no lo ofrece, todo sigue igual. «Jugar» sigue siendo un clic. La subida de sesiones usa una señal propia de testing. La imagen, el repo y el registry nunca contienen el Pack.

</frozen-after-approval>

## Implementation Notes

- La copia va por `io_worker.js`, como el Pack del disco: archivo temporal, SHA-256 verificado y reemplazo al final. La imagen no necesita `seed_worker.js`, que queda solo para los tests.
- La señal de testing es `/sessions/`: existe en el nginx de testing y no en la imagen de producción.
- Se conservan los id `load-pack`, `play`, `disc` y `launcher`, de los que depende el script del servidor hasta que se quite.
- Las suites comparten el directorio del build: `run.py` oculta el Pack de otra suite, salvo en `title` y `offline_real`.
- Después de «Borrar datos» no se copia de nuevo sin pedirlo: queda el botón «Cargar Pack».
- Verificado: `launcher` 8/8, `disc` 38/38, `offline` 54/54, `session` 1/1, `title` 4/4 (copia sola el Pack real) y `shell` 27/28 en
  paralelo con otra suite de reloj; la de ritmo que falló pasó sola. `disc`, `offline` y `title` con la versión final;
  `shell` y `session`, con la anterior a la revisión.

## Review Triage Log

- high, corregido: la copia borraba el Pack anterior antes de tener el nuevo y no verificaba el SHA-256; ahora va por `io_worker.js`.
- high, corregido: un worker que no abre terminaba como éxito, con «Jugar» habilitado y sin Pack.
- medium, corregido: `test_data_leak_scopes.py` fallaba al sumar `seed_worker.js` a la imagen; ya no se suma.
- low, corregido: porcentaje errado con `Content-Encoding`; el huevo se movía sin Pack; `testing-env.md` desactualizado.
- medium, corregido: faltaban pruebas del progreso, del worker caído y de una descarga dañada.
- medium, pendiente fuera del repo: el script que inserta el servidor actúa sobre `#load-pack` y puede reintentar solo o tapar
  «Reintentar»; hay que quitarlo al desplegar esta versión.
- low, aceptado: el selector de disco se ve un instante hasta que el servidor contesta; el Pack de ese disco tiene el mismo SHA-256.
- low, aceptado: con un Pack de un port más nuevo no se copia solo, pero el botón lo permite.
- low, aceptado: un servidor con un Pack de formato viejo lo copiaría en cada visita; al cambiar el formato se reemplaza el del servidor.
- false: `seed_worker.js` en `FILES` de `sw.js`; la copia usa `io_worker.js`, que ya está.
