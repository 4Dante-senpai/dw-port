---
title: 'Historia 18.6: Mis datos'
type: 'feature'
created: '2027-01-02'
status: 'done'
route: 'dispatch'
baseline_commit: 'e5ba72b9e61e534dc20a59fbaa680abffeb0a89f'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md', '{project-root}/docs/port/accounts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador no puede llevarse ni borrar lo que el servidor guarda de él, ni saber qué es.

**Approach:** En «Cuenta», un apartado «Mis datos» con la explicación, la descarga de todo y «Borrar mi cuenta».

## Boundaries & Constraints

**Always:**
- La explicación dice qué se guarda (identificador de Google, apodo, fechas, sesiones y Memory cards con sus copias), para qué, dónde (el servidor de quien
  publica la página) y que los respaldos lo olvidan a los 14 días. Coincide con «Reglas del servicio» de `docs/port/accounts.md`.
- Se bajan la Memory card actual y las copias de las dos ranuras como `.mcd`, que la página ya importa, y un `.json` con el resto de los datos.
- Borrar pide escribir el apodo, o «BORRAR» si no tiene. Borra cuenta, copias y sesiones en una transacción, y el número de cuenta va antes a la lista de borrados.
- Nada de lo guardado en el navegador cambia, salvo el recuerdo de la cuenta y de la sincronización.
- Las métricas no dejan rastro: se calculan sobre lo que existe.

**Never:** conservar datos «por las dudas»; borrar con un solo clic; un archivo comprimido que la página no pueda importar.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Bajar | Cuenta con copias | Un `.mcd` por versión, con ranura y fecha en el nombre, y el `.json` | Falla uno: lo dice y permite repetir |
| Bajar, sin tarjetas | Cuenta nueva | Solo el `.json` | N/A |
| Borrar | Confirmación correcta | 204, página sin cuenta, tarjetas locales intactas | Sin red: la cuenta sigue y se avisa |
| Confirmación incorrecta | Otro texto | El botón sigue deshabilitado; el servicio también la exige | 400 |
| Otros equipos | Sesión abierta en otro equipo | 401 en su próximo pedido; conserva sus tarjetas | N/A |
| Volver a entrar | La misma cuenta de Google | Cuenta nueva y vacía | N/A |
| Restaurar un respaldo anterior | La cuenta estaba en el respaldo | No vuelve | N/A |

</frozen-after-approval>

## Code Map

- `port/server/db.mjs` -- `ON DELETE CASCADE`, `secure_delete`, `/backup/deleted.txt` y `restore` de la 18.2.
- `port/server/server.mjs` -- `GET /api/me`, sesión y `Origin`. `port/web/dev/index.html` -- pestaña «Cuenta»; `#leave` es un ejemplo de acción en dos pasos.
- `port/web/tests/login.spec.cjs`, `cloud.spec.cjs` -- dónde van las pruebas.

## Tasks & Acceptance

**Execution:**
- [x] `port/server/server.mjs`, `db.mjs` -- `GET /api/export` (JSON, con la lista de versiones) y `DELETE /api/me` con la confirmación
- [x] `port/web/dev/index.html` -- «Mis datos»
- [x] `port/server/test.mjs`, `port/web/tests/cloud.spec.cjs` -- la matriz; después de borrar, los bytes de la tarjeta y el `sub` no están en la base ni en su WAL
- [x] `docs/port/accounts.md`
- [x] `port/web/dev/index.html` -- el inicio dice que «las partidas quedan solo en este dispositivo»: con la nube activa es falso. Corregir el texto (y sus pruebas)

**Acceptance Criteria:**
- Given los archivos bajados, when se importan en otro navegador, then las ranuras tienen los mismos bytes
- Given una cuenta borrada, when se buscan su identificador y sus tarjetas en `/data`, then no aparecen

## Implementation Notes

- El `.json` no lleva la huella de las sesiones: no sirve fuera del servidor.
- Los enlaces de la descarga quedan a la vista, porque un navegador puede no guardar varios archivos de una vez.
- Cambio frente a la matriz: sin red, la página no afirma que «la cuenta sigue», porque la respuesta pudo perderse después del borrado. Pregunta a
  `/api/me` y, si tampoco contesta, dice que no se sabe.
- Si otro proceso está leyendo la base, los bytes borrados siguen en el WAL hasta la pasada siguiente (se reintenta cada minuto).

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| «Tu cuenta sigue» con la cuenta ya borrada: respuesta perdida, fallo local tras el 204 o error al vaciar el WAL | high | Cierto, por tres caminos. Corregido y probado |
| El vaciado del WAL espera 5 s a un lector y nginx corta a los 4 s | medium | Cierto. No espera; se reintenta cada minuto |
| El vaciado comparte el `try` con el respaldo | medium | Cierto. Separado |
| Un segundo DELETE mientras corre el primero | low | Cierto. Campo y botón deshabilitados |
| Descargar mientras se sale no hace nada y no lo dice | low | Cierto. Lo dice |
| Apodo con dos espacios o en otra forma Unicode: la confirmación no coincide nunca | medium | Cierto. Corregido |
| La lista de borrados conserva número y fecha 15 días y no se dice | medium | Cierto. Está en la página y en la documentación |
| Sin prueba: sesión vencida, apodo cambiado en otro equipo, enlaces tras «Salir», lector concurrente | medium | Cierto. Pruebas agregadas |
| La descarga no es una foto única si otro equipo sube a la vez | low | Real; falla entera, lo dice y se repite. Rechazado |
| Otro equipo conserva el registro `cloud` de la cuenta borrada | low | Número sin dueño en su propio navegador; se limpia al entrar otra cuenta. Rechazado |

## Verification

**Commands:**
- `tools/port/docker_run.sh node --test port/server/test.mjs` -- expected: todo pasa
- `DW_IMAGE=dw-port:remote tools/port/docker_run.sh python3 -I -B port/web/tests/run.py build/port/web cloud`, `login` y `shell` -- expected: pasan en los dos navegadores
