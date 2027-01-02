---
title: 'Historia 18.2: Servicio y base de datos'
type: 'feature'
created: '2027-01-02'
status: 'done'
route: 'dispatch'
baseline_commit: '0592518715c2b8a1430eea5ea36460fbaa901cbe'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md', '{project-root}/docs/port/accounts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** No hay dónde guardar cuentas ni partidas fuera del navegador.

**Approach:** Un servicio chico en Node con SQLite, en su propio contenedor, detrás de `/api/` en el nginx de la página, con respaldo
diario y restauración probada. Todavía sin login ni Memory cards: solo la base, `GET /api/status` y el despliegue.

## Boundaries & Constraints

**Always:**
- AD-19 y `docs/port/accounts.md`. Node 24 sin paquetes npm. Todo el SQL en `port/server/db.mjs`.
- La imagen de la página sigue de solo lectura y arranca aunque el servicio no exista. Con el servicio caído `/api/` da 502 y lo demás no cambia.
- El contenedor del servicio: usuario sin privilegios, raíz de solo lectura, volumen `/data` para la base y `/backup` para los respaldos.
- Las claves entran solo por archivos montados (`DW1_SECRETS_DIR`), nunca por la imagen, el repositorio, la línea de comandos ni los registros.
- Migraciones por `PRAGMA user_version`, en una transacción, con un respaldo previo. Una base de una versión más nueva no se abre ni se toca.
- Los registros llevan método, ruta sin consulta, código y duración. Nunca cookies, cuerpos, consultas ni direcciones IP.
- Testing (8090) y el despliegue privado (8091) corren el servicio con volúmenes propios que sobreviven a los despliegues.

**Never:** tocar los id de la Shell, `/sessions/`, `/__fixture/`, COOP, COEP, CORP o CSP; tocar el job `public` o el servidor público; login,
apodos o Memory cards (18.3 y 18.4); cambiar `index.html`.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Estado | `GET /api/status` | 200 JSON `{"ok":true}`, `Cache-Control: no-store` | Base ilegible: 503 |
| Ruta o método desconocidos | `/api/x`, `PUT /api/status` | 404, 405, JSON | N/A |
| Servicio caído o inexistente | `GET /api/status` por nginx | 502 rápido (menos de 5 s); `/` sigue en 200 y aislada | N/A |
| Cuerpo grande | Más de 256 KB | 413 sin leerlo entero | Corta la conexión |
| Primer arranque | `/data` vacío | Crea la base | N/A |
| Actualización | Base de la versión anterior | Respaldo y migración; los datos siguen | Si falla, la base queda como estaba y el proceso sale con error |
| Base más nueva | `user_version` mayor | No arranca y no escribe | Mensaje claro |
| Respaldo | Falta el de hoy (UTC) | Un archivo por día, 14 como máximo, escrito a un temporal y renombrado | Falla: se registra y el servicio sigue |
| Restauración | `restore <archivo>` con el servicio detenido | Comprueba integridad, conserva la base reemplazada, la cambia, borra las cuentas de la lista de borrados y cierra las sesiones | Archivo dañado: la base actual no cambia |

</frozen-after-approval>

## Code Map

- `port/web/deploy/nginx.conf` -- imagen de la página. `location / { return 404; }` al final. Agregar `location ^~ /api/` con `resolver 127.0.0.11` y
  `proxy_pass` por variable (así nginx arranca sin el servicio). Nombre en la red: `dw1-api`, puerto 8080. Los `add_header` del servidor se
  heredan solo si el `location` no define ninguno; que no se dupliquen `Cache-Control` ni `Vary` del servicio (`proxy_hide_header`).
- `port/web/testing/nginx.conf`, `tools/port/testing/deploy.sh` -- testing. `tools/port/web/deploy.sh` -- privado. `port/web/deploy/compose.yaml` --
  ejemplo para producción: agregar el servicio y su red.
- `tools/port/testing/test_deploy.py`, `tools/port/web/test_deploy.py` -- dobles de Docker de los dos scripts; hay que extenderlos.
- `port/web/tests/deploy.spec.cjs` -- suite de la imagen privada; `tools/port/web/image.sh` arma su contexto.
- `.gitlab-ci.yml` -- jobs `testing` y `private-deploy`; usan el daemon remoto por `HUB_DOCKER_HOST`. El host de despliegue puede no poder montar
  rutas del runner: los archivos entran por `docker cp` o por la imagen, como el Pack.
- `CMakeLists.txt` -- los tests sin disco (`web_deploy_unit`, línea 270) se registran ahí.
- Node 24.19.0 está en la imagen `dw-port`. `node:sqlite` trae SQLite 3.53 y avisa que es experimental: silenciar solo ese aviso.

## Tasks & Acceptance

**Execution:**
- [x] `port/server/db.mjs` -- abrir, WAL, `foreign_keys`, `secure_delete`, migraciones, respaldo (`VACUUM INTO`), rotación y restauración -- un solo lugar con SQL
- [x] `port/server/server.mjs` -- servidor HTTP, enrutador chico exportable para los tests, límites de tamaño y de tiempo, apagado ordenado con SIGTERM
- [x] `port/server/cli.mjs` -- `backup`, `restore <archivo>` y `stats` (métricas agregadas; por ahora, la cantidad de cuentas)
- [x] `port/server/test.mjs` -- `node --test`, cubre la matriz; registrarlo en CTest como `server`
- [x] `port/server/Dockerfile` -- `node:24-alpine` por digest, usuario `node`, healthcheck contra `/api/status`
- [x] `port/web/deploy/nginx.conf`, `port/web/testing/nginx.conf` -- `/api/`
- [x] `tools/port/testing/deploy.sh`, `tools/port/web/deploy.sh`, sus tests y `port/web/deploy/compose.yaml` -- el servicio en una red propia, con
  vuelta atrás. Un servicio que no arranca no deja afuera la página
- [x] `port/web/tests/deploy.spec.cjs` -- `/api/status` responde detrás de la página, con los encabezados de siempre
- [x] `docs/port/accounts.md`, `docs/port/setup.md` -- variables, respaldar, restaurar y actualizar

**Acceptance Criteria:**
- Given un servicio con datos, when se reemplaza el contenedor por otra versión, then los datos siguen
- Given un respaldo, when se restaura en un volumen vacío y se arranca, then responde con los mismos datos
- Given los dos contenedores en una red, when se detiene el servicio, then `/` sigue en 200 con sus encabezados y `/api/status` da 502
- Given las claves de prueba montadas, when se revisan imagen, variables y registros, then no aparecen

## Implementation Notes

- nginx: plazos de 4 s hacia el servicio y 504 convertido en 502; `access_log off` también en `@dw1_api_down` (si no, registraba la consulta).
- El healthcheck (`GET /api/status` con 200) no se registra.
- `restore` deja la base reemplazada en `/backup` (`-replaced-`), con la misma caducidad de 14 días.
- `DW1_SECRETS_DIR` queda documentada y sin uso hasta la 18.3.
- La prueba de `/api/` en la suite `deploy` solo corre con `DW1_WEB_API=1` (job `private-deploy`): el servidor público no tiene el servicio.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| `replace` corre sin `set -e` y no ve un `stop` o `rename` fallido | high | Cierto. Cada paso devuelve su error; probado con un `stop` que falla |
| Un primer servicio roto queda reiniciándose y pasa a ser «anterior» | medium | Cierto. Se quita |
| `--rollback` no llega al servicio si falla la página | medium | Cierto. Se intentan los dos |
| Con el servicio roto, la página nueva queda sin su suite | medium | Cierto. Código 3 y la suite corre igual |
| Nadie pide `/api/` por el nginx de testing, ni prueba la página sin servicio | medium | Cierto. Comprobaciones en los dos jobs |
| `compose.yaml` exige la imagen del servicio | medium | Cierto. Perfil `accounts` |
| Sin aserción de `no-cache`, de la vuelta atrás del servicio, del WAL, de una base actual dañada y de la caducidad | medium | Cierto. Pruebas agregadas |
| Una copia fallida impide borrar las vencidas | medium | Cierto. Se borran igual; la más nueva se conserva siempre |
| Un respaldo que falla solo se ve en el registro | low | Cierto. `stats` da la fecha del último |
| `restore` sin sincronizar a disco ni nombre temporal; entrada pegada en `deleted.txt`; carrera con la consola | medium | Cierto. Corregido |
| Tiempos revisados cada 30 s; healthcheck con puerto fijo; documentación sin nombres | low | Cierto, de una línea |
| El servicio puede arrancar en medio de `restore` | low | Real, pero exige desplegar a la vez que se restaura a mano, y un archivo de bloqueo suma estados. Rechazado |
| `error_log /dev/null` oculta la causa de un 502 | low | Real; es lo que impide registrar el código del login, y el servicio tiene su propio registro. Rechazado |
| Un fallo al publicar la imagen del servicio frena la página | low | Real; el registro caído frena a las dos igual. Rechazado |
| `compose.yaml` sin prueba automática | low | Validado con `docker compose config`; nadie lo usa todavía. Rechazado |

## Design Notes

La cuenta se crea acá para que las migraciones y el respaldo tengan algo que probar:

```sql
CREATE TABLE accounts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, subject TEXT NOT NULL,
  nickname TEXT, created INTEGER NOT NULL, UNIQUE (provider, subject)) STRICT;
CREATE TABLE sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  used INTEGER NOT NULL) STRICT;
```

`id` es al azar (`randomUUID`). La lista de borrados es `/backup/deleted.txt`, una línea `<id> <fecha>` por cuenta, agregada antes de borrar la fila;
se depuran las de más de 15 días.

Restaurar con el servicio andando corrompería la base: `restore` se niega si no consigue un bloqueo exclusivo.

El esquema baja de versión solo restaurando un respaldo: la vuelta atrás de un despliegue con una migración nueva deja el servicio viejo sin
arrancar, y la página sigue andando. Documentarlo.

## Verification

**Commands:**
- `tools/port/docker_run.sh node --test port/server/test.mjs` -- expected: todo pasa
- `tools/port/docker_run.sh python3 -I -B tools/port/web/test_deploy.py` y `tools/port/testing/test_deploy.py` -- expected: pasan
- Prueba con Docker local: construir las dos imágenes, red propia, y comprobar los criterios de aceptación; borrar solo lo creado
