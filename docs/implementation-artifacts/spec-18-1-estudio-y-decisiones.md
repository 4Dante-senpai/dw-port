---
title: 'Historia 18.1: Estudio y decisiones'
type: 'chore'
created: '2027-01-02'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Falta decidir cómo se guardan las cuentas y las partidas. Equivocarse obliga a rehacer el servicio.

**Approach:** Un AD en la arquitectura elige proveedor, base, lenguaje, despliegue, respaldos y métricas. Una prueba automática en
Chromium y Firefox muestra que el login por redirección vuelve a la página, con sus encabezados reales, sin perder el aislamiento que
necesita el Juego, y que la cuenta es la misma con o sin un filtro de acceso delante del servidor.

</frozen-after-approval>

## Implementation Notes

- AD-19 en la arquitectura y `docs/port/accounts.md` con motivos, límites, respaldos, métricas y lo que queda para el dueño.
- `port/web/tests/login.spec.cjs` (`web_login`): 6 de 6 en Chromium y Firefox el 2027-01-02, con los encabezados de la imagen y el service worker.
- Testing es HTTP con IP: Google no lo acepta como dirección de vuelta. Ahí irá un proveedor simulado, que el servicio solo permite sobre HTTP.

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| El caso alterado no llegaba a `state` ni a PKCE | high | Cierto: la cookie ya estaba borrada. Corregido con un login nuevo por caso |
| La cuenta no depende del filtro por construcción | medium | Cierto para el servicio simulado. Aclarado; lo prueba la 18.3 |
| nginx no arranca si el servicio no resuelve | medium | Cierto con un destino literal. AD-19 exige `resolver` y variable |
| Registros sin decidir | medium | Cierto. Regla agregada: sin consulta, cookies, cuerpos ni IP |
| Restaurar trae cuentas borradas | high | Cierto. Lista de borrados por número al azar, aplicada por `restore`, que cierra las sesiones |
| Faltan límites, sesión, estado del login, claves y origen | medium | Cierto. «Reglas del servicio» |
| Versión de la base sin decidir | medium | Cierto. `user_version`, con respaldo previo |
| Ninguna métrica dice hasta dónde llega la gente | medium | Cierto. Reparto por prosperidad; fechas y hashes listados entre lo guardado |
| Cómo salir de un filtro vencido | low | Cierto, corrección de una línea |
| Structural Seed sin `port/server/` | low | Cierto. Agregado |
| Spec sin notas ni evidencia | low | Cierto: se completan al cerrar |
