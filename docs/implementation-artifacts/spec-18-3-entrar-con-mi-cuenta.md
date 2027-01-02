---
title: 'Historia 18.3: Entrar con mi cuenta'
type: 'feature'
created: '2027-01-02'
status: 'done'
route: 'dispatch'
baseline_commit: 'a7198a498fd53cb3942438350eb4624c28495861'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md', '{project-root}/docs/port/accounts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador no tiene cómo identificarse para seguir su partida en otro equipo, y no quiere otra contraseña.

**Approach:** «Entrar con Google» en una pestaña nueva de Opciones, «Cuenta». El servicio hace el login OpenID Connect, abre una sesión en
una cookie que la página no lee y guarda un apodo. Las pruebas y el entorno de testing usan un proveedor simulado.

## Boundaries & Constraints

**Always:**
- AD-19 y «Reglas del servicio» de `docs/port/accounts.md`: alcance `openid`, PKCE, `state`, `nonce`, firma y campos del token verificados, cuenta
  = (proveedor, `sub`), sesión al azar de 32 bytes con solo su hash en la base, 90 días desde el último uso, `__Host-`, `HttpOnly`, `Secure`,
  `SameSite=Lax`, límites y registros.
- Un pedido que cambia datos exige `Origin` igual a `DW1_ORIGIN`; si falta o es otro, 403.
- Sin haber entrado, la página no hace ningún pedido a `/api/`. Lo sabe por un registro local (`account` en el almacén `settings`), no por preguntar.
- Con el servicio caído, sin red o con la sesión vencida, el Juego y las partidas locales funcionan igual y ningún mensaje tapa el Juego.
- El proveedor simulado solo existe con `DW1_ORIGIN` en `http://`. Con `https://` y el proveedor simulado pedido, el servicio no arranca. Solo sobre
  `http://` la cookie pierde `Secure` y el prefijo `__Host-`, porque testing no tiene HTTPS.
- Sin proveedor configurado el servicio arranca, y «Entrar» dice que este servidor no tiene cuentas.

**Never:** pedir o guardar mail, nombre o foto; cargar código o imágenes de Google en la página; ventana emergente; cambiar COOP, COEP, CORP o CSP; leer
encabezados o cookies de Cloudflare Access; Memory cards (18.4) o borrar la cuenta (18.6); escribir claves en el repositorio.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Primer ingreso | «Entrar», acepta | Vuelve a `/` con sesión y elige apodo | N/A |
| Ingreso siguiente | La misma cuenta, otro navegador | La misma cuenta y apodo | N/A |
| Cancelado | `error=access_denied` | Vuelve a `/`, «Ingreso cancelado» | Sin sesión ni cuenta nueva |
| Alterado | `state`, `nonce`, código, firma, `iss`, `aud` o `exp` incorrectos; sin la cookie del login | «No se pudo entrar» | Sin sesión ni cuenta nueva |
| Vuelta repetida | La misma dirección de vuelta otra vez | No abre otra sesión | Vuelve a `/` |
| Proveedor caído | El intercambio falla o tarda más de 10 s | «No se pudo entrar. Probá de nuevo» | N/A |
| Sesión vencida | Más de 90 días sin uso | `/api/me` 401; la página olvida la cuenta y lo dice en «Cuenta» | N/A |
| Salir | «Salir» | Borra esa sesión y la cookie; las de otros equipos siguen | Sin red: avisa y no finge haber salido |
| Apodo | 1 a 20 caracteres visibles, recortado; repetido permitido | Se guarda | Vacío, largo o con caracteres de control: 400 y mensaje |
| Límite | Más de 1.000 cuentas, o de 120 logins por minuto | «No hay lugar para cuentas nuevas»; 429 | Las cuentas existentes entran |
| Filtro delante | Cookies y encabezados `Cf-Access-*` presentes, ausentes o cambiados | La misma cuenta | Se ignoran |

</frozen-after-approval>

## Code Map

- `port/server/` -- servicio de la 18.2: todo el SQL en `db.mjs`, rutas en `server.mjs`. La tabla `sessions` ya existe.
- `port/web/tests/login.spec.cjs` (`web_login`) -- prueba de la 18.1 con servicio simulado. Reemplazar ese servicio por el real y conservar las
  comprobaciones: aislamiento, memoria compartida, service worker, `document.cookie` vacío y filtro.
- `port/web/dev/index.html` -- Shell en un archivo, sin dependencias. Pestañas de Opciones: `[data-tab]` y `[data-panel]` (`showTab`); filas `.set`,
  `.note`, `.only-playing`, `.only-launcher`; IndexedDB por `dwStore`; `start()` y `launch()`; `setMenu('options')`. `#first`, `#welcome` y los id
  del servidor público (`load-pack`, `play`, `disc`, `launcher`) no se tocan.
- `port/web/deploy/nginx.conf`, `port/web/testing/nginx.conf` -- `/api/` corta a los 4 s. La vuelta del login habla con Google: pedirle como mucho 8 s en total y
  subir el límite solo para `/api/callback` (12 s). `DW1_SECRETS_DIR` está documentado y nadie lo monta todavía: los scripts de despliegue lo montan de solo lectura
  desde un volumen propio, que puede estar vacío.
- `port/web/sw.js` -- `/api/` no está en `FILES`, así que pasa a la red. Navegar a `/api/login` también.
- `tools/port/testing/deploy.sh` -- testing corre el servicio: ahí se enciende el proveedor simulado, con `DW1_ORIGIN` de la URL de testing.
- `port/web/tests/shell.spec.cjs` -- pruebas de la Shell, incluida «nothing overlaps» en tres tamaños.

## Tasks & Acceptance

**Execution:**
- [x] `port/server/oidc.mjs` -- descubrimiento, claves en memoria, intercambio y verificación del token -- aislado para probarlo solo
- [x] `port/server/fake.mjs` -- proveedor OIDC simulado bajo `/api/fake/`, con firma real y una página para elegir persona, aceptar o cancelar
- [x] `port/server/server.mjs`, `db.mjs` -- `GET /api/login`, `GET /api/callback`, `GET /api/me`, `PUT /api/me` (apodo), `POST /api/logout`
- [x] `port/server/test.mjs` -- la matriz completa del lado del servicio
- [x] `port/web/dev/index.html` -- pestaña «Cuenta»: sin cuenta, explicación de una línea y «Entrar con Google»; con cuenta, apodo editable y «Salir».
  Durante el Juego se ve el apodo, sin botones que salgan de la página
- [x] `port/web/tests/login.spec.cjs` -- recorrido real en Chromium y Firefox, y que sin entrar no haya pedidos a `/api/`
- [x] `tools/port/testing/deploy.sh` y su prueba, `docs/port/accounts.md` -- configuración, alta del cliente de Google y proveedor simulado

**Acceptance Criteria:**
- Given una página sin cuenta, when se abre, se juega y se recorren las Opciones, then no hay pedidos a `/api/`
- Given un ingreso completo, when se mira la base, then hay proveedor, `sub`, apodo y fechas, y ningún mail
- Given una sesión abierta, when se reinicia el servicio, then sigue abierta
- Given el servicio detenido y una cuenta recordada, when se abre la página, then se puede jugar y «Cuenta» dice «Sin conexión con tu cuenta»

## Implementation Notes

- Rutas y reglas en `server.mjs`; OIDC en `oidc.mjs`; proveedor simulado en `fake.mjs`. El resultado del ingreso suma `none` (servidor sin cuentas).
- `/api/callback` tiene su propio límite de 120 por minuto, que solo cuentan las vueltas que llegan al proveedor.
- El apodo exige al menos un carácter visible y rechaza la categoría Unicode C, salvo el unidor de ancho cero entre pictogramas.
- «Entrar» consulta antes `/api/status`, para no dejar al jugador en una página de error con el servicio caído.
- El despliegue privado toma la dirección pública de `DW1_WEB_ORIGIN`; testing la arma del host de Docker o de `DW1_TESTING_ORIGIN`.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| «Jugar» con «Entrar» esperando saca al jugador de la partida | high | Cierto. Se abandona el ingreso si el Juego empezó |
| La primera respuesta de `/api/me` pisa un «Guardar» o «Salir» posterior | medium | Cierto. Se ignora |
| Vueltas sin cookie gastan el cupo de todos | medium | Cierto. Solo cuentan las que llegan al proveedor |
| Un error de la base al entrar termina en JSON | medium | Cierto. Vuelve al inicio con «No se pudo entrar» |
| Claves de Google: reintento sin límite tras un fallo, documento incompleto guardado, una clave rara descarta todas | medium | Cierto. Corregido y probado |
| Apodos invisibles aceptados y emoji compuestos rechazados | medium | Cierto. Corregido |
| Textos en inglés en 403 y 500; fallos de IndexedDB mudos | low | Cierto. Corregido |
| Sin prueba: limpieza de sesiones, cierre de la anterior, emisor corto de Google, textos `full` y `none`, `DW1_ORIGIN`, `/api/callback` por nginx | medium | Cierto. Pruebas agregadas |
| Abrir la página por otra dirección que `DW1_ORIGIN` impide entrar | low | Real y documentado: Google solo acepta la dirección registrada. Rechazado |
| Límites globales de ingreso | low | Decisión de la spec: el servicio no guarda direcciones. Rechazado |
| Sesiones por cuenta sin tope | low | Vencen a los 90 días y cada una ocupa decenas de bytes. Rechazado |
| «Tu sesión venció» no abre el panel | low | A propósito: la cuenta es opcional y no interrumpe. Rechazado |
| Bloques de nginx repetidos; `compose.yaml` sin prueba | low | nginx no hereda `proxy_pass`; lo demás ya se rechazó en la 18.2 |

## Design Notes

El servicio informa el resultado en el fragmento (`/#login=cancelled|failed|full`): no llega al servidor ni cambia `location.search`, que la Shell usa
para distinguir el modo de prueba. La página lo muestra y lo quita con `history.replaceState`.

El registro local se escribe antes de navegar a `/api/login` y se borra cuando `/api/me` responde 401. Un fallo de red lo conserva.

## Verification

**Commands:**
- `tools/port/docker_run.sh node --test port/server/test.mjs` -- expected: todo pasa
- `DW_IMAGE=dw-port:remote tools/port/docker_run.sh python3 -I -B port/web/tests/run.py build/port/web login` y `... shell` -- expected: pasan en los dos navegadores
- `tools/port/docker_run.sh python3 -I -B tools/port/testing/test_deploy.py` -- expected: pasa
