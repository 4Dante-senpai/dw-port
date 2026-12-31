---
title: 'Instalar como aplicación'
type: 'feature'
created: '2026-12-30'
status: 'in-review'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md', 'docs/port/install.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El Juego solo se abre desde una pestaña (FR-26).

**Approach:** Manifiesto e íconos propios servidos y guardados como el resto del programa, y un botón que aparece cuando el navegador
ofrece instalar sobre HTTPS. No cambian rutas, ids ni el Pack.

</frozen-after-approval>

## Verification

- `web_offline`, `web_launcher`, `web_icons`, `web_sw_stamp`, `web_size_check`, `web_data_leak` y las pruebas de la imagen.
- **Pendiente del dueño:** instalar de verdad con HTTPS (pasos en `docs/port/install.md`).

## Review Triage Log

- medium, corregido: la prueba del botón sin HTTPS pasaba con la página inicial todavía oculta.
- medium, documentado: con la sesión del login vencida la aplicación no se actualiza; `install.md` dice cómo volver a entrar.
- low, corregido: la documentación daba por hecha la instalación en Android y la ausencia de toda oferta sin HTTPS.
- low, documentado: el servidor propio tiene que servir las tres rutas nuevas.
