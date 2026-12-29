---
title: 'Contenedor nginx con COOP/COEP'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 1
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

- critical, corregido: el job `private-deploy` quedaba en una etapa anterior a la de su dependencia y GitLab rechazaba todo el
  pipeline (254).
- high, corregido: sin imagen anterior, volver atrás borraba la única en marcha; y una imagen rota podía reemplazar a la
  última buena. `web_deploy_unit` cubre los dos casos.
- high, corregido (5.6): una sesión sin audio contaba como «0 underruns».
- medium, corregido (5.6): un atraso cuenta por los VBlanks perdidos, los diez minutos son a velocidad normal, y se exigen cero
  resincronizaciones y 99 % de frames pintados.
- medium, corregido: `?upload=1` subía la sesión desde cualquier host.
- medium, corregido: `deploy.sh` revisa los archivos de la imagen contra el disco antes de publicarla.
- medium, corregido: la suite `deploy` prueba el service worker sin conexión. En CI corre solo Chromium, porque sin HTTPS
  Firefox necesita un ajuste manual; en local corren los dos.
- low, corregido: la dirección del host se oculta también con usuario en la URL.
