# Cuentas y partidas en la nube (épica 18)

Estudio de la historia 18.1 (2027-01-02). La regla corta es AD-19 de la arquitectura; acá están los motivos.

## Decisiones

| Tema | Elección | Por qué | Descartado |
|---|---|---|---|
| Proveedor | Google, con OpenID Connect estándar | Lo pidió el dueño. Otro proveedor OIDC se agrega con su emisor y sus claves | Auth0, Firebase y similares: otra empresa en el medio. Contraseñas propias |
| Login | Redirección de la página entera, código con PKCE | COOP `same-origin` corta la relación con una ventana emergente, y COEP y la CSP impiden cargar el botón de Google | SDK de Google, ventana emergente |
| Base | SQLite, un archivo | Pocas cuentas y 128 KB por Memory card; nada más que administrar | PostgreSQL: otro contenedor y otro respaldo, sin una necesidad medida |
| Lenguaje | Node 24, sin paquetes | Ya está en la imagen del proyecto; HTTP, criptografía y SQLite vienen incluidos | Python: su servidor HTTP no está pensado para producción. Go: suma un toolchain |
| Despliegue | Contenedor propio; el nginx de la página reenvía `/api/` | Mismo origen: no cambian la CSP ni las cookies | Otro dominio: exigiría CORS y abrir la CSP |

`node:sqlite` no está declarado estable en Node 24. Todo el acceso a la base vive en un archivo y la imagen se fija por digest: si cambia,
se toca un solo lugar.

## Google: lo que hay que saber

- La dirección de vuelta tiene que ser HTTPS y con nombre; solo `localhost` se exceptúa
  ([reglas](https://support.google.com/cloud/answer/15549257)). Testing (`http://<ip>:8090`) no puede usar Google: ahí el servicio corre con
  un proveedor simulado o con el login apagado.
- `sub` es único, nunca se reutiliza y no cambia si cambia el mail
  ([referencia](https://developers.google.com/identity/openid-connect/reference)).
- Con `openid` solo no hace falta la verificación de Google, y el límite de 100 usuarios de prueba no se aplica
  ([requisitos](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)). Hipótesis hasta crear el cliente
  real: que alcance con `openid` sin `email` ni `profile`.

## Reglas del servicio

- **Qué se guarda:** proveedor, `sub`, apodo, fecha de alta, hash y vencimiento de cada sesión, y las Memory cards con la fecha de cada copia.
- **Durante el login:** `state`, `nonce` y el verificador de PKCE van en una cookie `__Host-` de 10 minutos. El servidor no guarda nada hasta terminar.
- **Sesión:** 90 días desde el último uso. «Salir» borra esa sesión; borrar la cuenta borra todas.
- **Claves de Google:** se bajan de su documento de descubrimiento y se guardan en memoria; una clave desconocida las vuelve a pedir, como mucho una
  vez por minuto. El contenedor necesita salida a internet.
- **Origen público:** `DW1_ORIGIN`, fijo por configuración. Nunca sale de los encabezados del pedido.
- **Límites:** 1.000 cuentas, 60 escrituras por minuto y por cuenta, 120 logins por minuto en total. Con 2 Memory cards y 5 copias anteriores son
  1,5 MB por cuenta: 1,5 GB como máximo, lejos de lo que SQLite maneja.
- **Versión de la base:** `PRAGMA user_version`, una migración por versión, con un respaldo antes.

## Partidas en la nube (historia 18.4)

Vienen apagadas. Se activan en Opciones, pestaña «Cuenta», desde el inicio; la página avisa antes que suben las Memory cards, que el
servidor las lee para sacar métricas y que nada más sube. «Salir» las apaga: quien entre después en ese navegador decide por su cuenta.
Apagadas, la página no hace ningún pedido a `/api/cards`.

El Juego usa siempre la Memory card del navegador. La sincronización compara, por ranura, el SHA-256 de la local (L), el de la
nube (N) y el de la última versión que tuvieron los dos lados (B, la base):

| Caso | Qué pasa |
|---|---|
| L igual a N | Sincronizada; no se transfiere nada |
| Solo hay local, o N igual a B | Se sube L, con base N (o `none`) |
| Solo hay nube | Se ofrece en el inicio; se baja al aceptar |
| L igual a B y la fecha de N posterior a la de B | Se ofrece en el inicio; se baja al aceptar |
| L igual a B y la fecha de N anterior (el servidor volvió a un respaldo) | Conflicto |
| Todo lo demás | Conflicto: no se sube ni se baja, y las dos quedan como estaban hasta que el jugador elija |

Se compara al abrir la página, al activar, un segundo después de cada escritura de una Memory card (guardado o importación) y al volver
la conexión. Las comparaciones y las bajadas van de a una. Si una ranura falla, la otra sigue, y se reintenta esperando 5 s, 10 s, 20 s y
así hasta 5 minutos, también ante un 409 repetido; con 429 se espera lo que dice `Retry-After`. Una tarjeta que el servicio rechaza como
dañada, o que recibe 403 o 413, no se vuelve a mandar en esa visita. Lo pendiente no se guarda aparte: es la diferencia entre L y B, así
que sobrevive a cerrar la página. Antes de subir se anota el hash en camino: si la tarjeta llegó y la respuesta no, la próxima
comparación lo reconoce y no lo toma por conflicto. Una sesión vencida detiene la sincronización hasta volver a entrar con la misma
cuenta. Si entra otra, las partidas en la nube se apagan, las bases se borran y no se pide nada más a `/api/cards` hasta que la activen.
«Salir» espera a que termine lo que está en curso antes de cerrar la sesión. Lo bajado se descarta si no es lo ofrecido, si la tarjeta
local cambió o si mientras tanto se abrió el Juego.

El estado está en IndexedDB, `settings`, clave `cloud`: `{account, enabled, fresh, slots: [{base, saved, pending}]}`.

### Conflictos y copias anteriores (historia 18.5)

«Cuenta» muestra las dos versiones de una ranura en conflicto, cada una con su fecha (la local, cuándo se escribió en este navegador;
las tarjetas escritas antes de esta historia no la tienen) y lo que hay en ella, leído en la página: jugador, compañero, horas y
prosperidad. «Conservar esta» sube la local con la de la nube como base. «Usar la de la nube» sube la local como copia anterior y recién
entonces baja la otra. «Decidir después» no toca nada. Ninguna es la opción por defecto.

Antes de reemplazar una Memory card de este navegador, también al aceptar «Bajar», se la sube como copia; si eso falla, no se
reemplaza. Una tarjeta dañada o ilegible no se puede guardar, así que tampoco se reemplaza (importar otra desde «Datos» sigue
disponible).

Restaurar una copia la vuelve a subir como versión actual y después la escribe en la ranura; no borra las otras. Antes se olvida la base:
si se corta en el medio, quedan como conflicto y nada se sube solo. No se ofrece con el Juego abierto.

Una copia guardada sin pasar a ser la actual no necesita marca en la base: la actual sigue siendo la fila más nueva, así que en la misma
transacción se la mueve arriba. El mismo contenido no se guarda dos veces como copia anterior. `X-Card-Keep` nombra la copia que se va a
restaurar, para que guardar la local no descarte justo esa.

**Rutas**, todas sobre la cuenta de la sesión (la dirección solo nombra la ranura):

| Ruta | Respuesta |
|---|---|
| `GET /api/cards` | `{account, cards: [{slot, sha256, saved}]}` |
| `GET /api/cards/0` y `/1` | Los 131.072 bytes, o 404 |
| `GET /api/cards/<ranura>/versions` | `{versions: [{n, sha256, saved}]}`: las copias anteriores, la más nueva primero |
| `GET /api/cards/<ranura>/versions/<n>` | Los 131.072 bytes, o 404 |
| `POST /api/cards/<ranura>/versions` | Guarda una copia anterior sin cambiar la actual. Cuerpo y `X-Card-Sha256` como en `PUT`; `X-Card-Keep` opcional. Exige `Origin`. 409 si la ranura está vacía |
| `PUT /api/cards/0` y `/1` | Cuerpo: la tarjeta. `X-Card-Sha256` y `X-Card-Base` (un hash o `none`). Exige `Origin`. 409 si la base no es la actual; 400 si no es una Memory card |

El servidor acepta 131.072 bytes con cabecera `MC`, las sumas de la cabecera y del directorio correctas y una cadena de bloques
coherente por archivo (`port/server/card.mjs`). Compara y cambia en una transacción. Cada subida es una versión nueva; quedan la actual y
5 copias anteriores por ranura.

## Mis datos (historia 18.6)

En «Cuenta», desde el inicio, la página dice qué guarda el servidor (la lista de «Reglas del servicio»), para qué, dónde y que los
respaldos lo olvidan a los 14 días.

«Descargar mis datos» baja un `.mcd` por versión de cada ranura (la actual y las copias), con la ranura y la fecha en el nombre, y un
`.json` con el resto. No hay archivo comprimido: cada `.mcd` se importa desde «Datos». Si un archivo falla no se baja ninguno y se puede
repetir. Los enlaces quedan a la vista, porque un navegador puede no dejar guardar varios archivos de una vez. Es el único caso, además
de las partidas en la nube activadas, en que la página pide `/api/cards`, y solo porque el jugador lo pide.

`GET /api/export` responde `{account, provider, subject, nickname, created, sessions: [{used, expires}], cards: [{slot, n, sha256,
saved, current}]}`, con las fechas en ISO 8601; la página le agrega a cada tarjeta el nombre de su archivo (`file`). La huella de cada
sesión no se baja: no sirve fuera del servidor.

«Borrar mi cuenta» pide escribir el apodo, o «BORRAR» si no tiene. `DELETE /api/me` exige sesión, `Origin` y `{"confirm": "..."}` igual a
eso, comparado en NFC (400 si no), y responde 204. El número de cuenta va primero a la lista de borrados; después se borran la cuenta, sus sesiones y sus
tarjetas en una sola sentencia y se vacía el registro de escritura (WAL), así que nada queda en `/data`. Si otro proceso está leyendo la
base, el servicio no lo espera: responde igual, lo anota en el registro y reintenta cada minuto (también cada hora y al arrancar). Si la
respuesta del borrado se pierde, la página pregunta a `GET /api/me` antes de decir qué pasó.

En la lista de borrados (`deleted.txt`) quedan 15 días el número de cuenta y la fecha, sin la identidad: es lo que impide que restaurar un
respaldo traiga la cuenta de vuelta. La página lo dice. En el navegador solo se olvidan la cuenta y la sincronización: las Memory
cards no cambian. Otro equipo con la sesión abierta recibe 401 en su próximo pedido. Volver a entrar con la misma cuenta de Google crea
una cuenta nueva y vacía. Las métricas se calculan sobre lo que existe, así que no queda rastro.

## Respaldos

El servicio copia la base una vez por día y al arrancar si falta la del día (`VACUUM INTO`, con escritura a un temporal y cambio de nombre) y
conserva 14. Cada respaldo lleva las Memory cards: en el peor caso son 14 copias de hasta 1,5 GB, unos 21 GB. Una prueba restaura una copia. Van a una carpeta aparte, para poder montarla en otro disco: una copia en el mismo disco no
protege de perderlo. Dónde montarla lo decide quien administra el servidor: con compose, `DW1_BACKUP_MOUNT`;
en el privado, crear antes el volumen `dw1-web-api-backup` sobre la carpeta elegida (`docker volume create -o type=none -o o=bind
-o device=<ruta> dw1-web-api-backup`).

Lo que se borra desaparece de los respaldos a los 14 días. Restaurar no lo trae de vuelta: junto a los respaldos queda una lista con el número al
azar de cada cuenta borrada, sin su identidad, y `restore` la aplica. También cierra todas las sesiones.

## Métricas

Para saber si la nube se usa y hasta dónde llega la gente: cuántas cuentas y Memory cards hay, cuántas tuvieron cambios en los últimos 30
días, cuántas contienen una partida de Digimon World y cómo se reparten por prosperidad de la ciudad. Un comando las calcula en el momento, sin nombres, apodos ni filas por cuenta. Nada de
esto se guarda. Las leaderboards están en pausa y no forman parte de esto.

## Filtro de acceso

El login que hoy protege al servidor es anterior al Juego y no se usa para identificar a nadie. Si su sesión vence con la página abierta, un
pedido a `/api/` recibe una redirección a otro sitio que la CSP bloquea: la página lo trata como «sin conexión».
Recargar no alcanza, porque el service worker responde `/`: «Entrar» navega a `/api/login`, que sí pasa por el filtro.

## Operación

El servicio está en `port/server/` (historia 18.2): `GET /api/status` responde `{"ok":true}`, o 503 si no puede leer la base. El
nginx de la página lo busca con el nombre `dw1-api`, puerto 8080.

### Variables

| Variable | Por omisión | Qué es |
|---|---|---|
| `DW1_DATA_DIR` | `/data` | Carpeta de la base (`dw1.db`). Un volumen |
| `DW1_BACKUP_DIR` | `/backup` | Respaldos y `deleted.txt`. Otro volumen, de ser posible en otro disco |
| `DW1_API_PORT` | `8080` | Puerto. El nginx de la página espera 8080 |
| `DW1_SECRETS_DIR` | `/secrets` | Carpeta con `google-client-id` y `google-client-secret`. Un volumen, de solo lectura |
| `DW1_ORIGIN` | | Dirección pública, como `https://<dominio>`, sin ruta. Sin ella no hay cuentas |
| `DW1_PROVIDER` | `google` | `fake`: proveedor simulado, solo con `DW1_ORIGIN` en `http://` |

El contenedor corre como el usuario `node` (uid 1000), con la raíz de solo lectura. Un volumen nuevo de Docker toma ese dueño; una
carpeta del host montada en `/backup` (con compose, `DW1_BACKUP_MOUNT=<ruta>` en `.env`) necesita `chown 1000:1000`.

Con compose, el servicio solo se levanta con `COMPOSE_PROFILES=accounts` y `DW1_API_IMAGE=<imagen con digest>` en `.env`; sin
eso, `docker compose up` levanta solo la página.

### Ingreso (historia 18.3)

`GET /api/status` da además `origin` cuando hay cuentas: una página abierta por otra dirección (la IP en vez del nombre) no sale de ella
y dice por cuál entrar.

Rutas: `GET /api/login`, `GET /api/callback`, `GET` y `PUT /api/me` (apodo), `POST /api/logout`; `GET /api/export` y
`DELETE /api/me` (ver «Mis datos»). El resultado de un ingreso que no
termina vuelve en el fragmento: `/#login=cancelled|failed|full|none`. Los cambios exigen `Origin` igual a `DW1_ORIGIN`. `GET /api/me` da también
`account`, y la página lo manda en `X-Account`: si otra pestaña entró con otra cuenta, el pedido recibe 412 sin hacer nada y la página se
vuelve a cargar.

Sin `DW1_ORIGIN` o sin las dos claves, el servicio arranca y «Entrar» dice que el servidor no tiene cuentas. Las claves se leen al
arrancar: después de cargarlas o cambiarlas, reiniciar el contenedor.

**Alta del cliente de Google** (la hace el dueño): en Google Cloud, pantalla de consentimiento con el alcance `openid` y un
cliente OAuth «Aplicación web» con `https://<dominio>/api/callback` como dirección de vuelta. Luego, en el servidor:

```sh
# volumen: dw1-web-api-secrets (privado) o <proyecto>_dw1-api-secrets (compose, ver docker volume ls)
for file in google-client-id google-client-secret; do
  read -rsp "$file: " value; echo
  printf '%s' "$value" | docker run --rm -i -v <volumen>:/secrets alpine:3.21.3 sh -c "cat > /secrets/$file && chown 1000 /secrets/$file && chmod 400 /secrets/$file"
done
unset value
```

Además, `DW1_ORIGIN`: con compose, `DW1_ORIGIN=https://<dominio>` en `.env`; en el privado, la variable `DW1_WEB_ORIGIN` del
despliegue.

**Proveedor simulado:** testing corre con `DW1_PROVIDER=fake` y `DW1_ORIGIN=http://<host>:8090` (`tools/port/testing/deploy.sh`;
`DW1_TESTING_ORIGIN` si los jugadores abren otra dirección). Vive en `/api/fake/`: una página donde se escribe qué persona es, o se
cancela. Cualquiera entra como cualquiera; por eso el servicio no arranca si se lo pide con `https://`.

### Respaldar

El servicio lo hace solo (arriba). A pedido, y reemplazando el del día:

```sh
docker exec dw1-api node cli.mjs backup
docker exec dw1-api node cli.mjs stats     # las métricas de arriba (totales) y la fecha del último respaldo
```

Los nombres de contenedor son `dw1-api` (compose), `dw1-web-api` (privado) y `dw1-testing-api` (testing). En `/backup` quedan
`dw1-<fecha>.db` (uno por día), `dw1-<fecha>-before-v<N>.db` (antes de una migración) y `dw1-<fecha>-replaced-<hora>.db` (la base que
reemplazó un `restore`). El servicio borra
los de más de 14 días, contados por la fecha del nombre, aunque la copia del día falle; el más nuevo se conserva siempre, así que un
`stats` con fecha vieja indica que los respaldos están fallando. `backup` a mano no borra nada.

### Restaurar

Con el servicio detenido (`restore` se niega si no). Con compose:

```sh
docker compose stop dw1-api
docker compose run --rm dw1-api ls /backup
docker compose run --rm dw1-api node cli.mjs restore /backup/dw1-<fecha>.db
docker compose up -d dw1-api
```

En los hosts privado y de testing no hay compose. `<imagen>` es la del contenedor en uso:

```sh
# privado
docker inspect --format '{{.Config.Image}}' dw1-web-api
docker stop dw1-web-api
docker run --rm -v dw1-web-api-data:/data -v dw1-web-api-backup:/backup <imagen> node cli.mjs restore /backup/dw1-<fecha>.db
docker start dw1-web-api
# testing
docker inspect --format '{{.Config.Image}}' dw1-testing-api
docker stop dw1-testing-api
docker run --rm -v dw1-testing-api-data:/data -v dw1-testing-api-backup:/backup <imagen> node cli.mjs restore /backup/dw1-<fecha>.db
docker start dw1-testing-api
```

Antes de cambiar nada comprueba la integridad del respaldo; si está dañado, la base actual queda igual. Aplica la lista de borrados,
cierra todas las sesiones y deja la base reemplazada en `/backup`.

### Actualizar y volver atrás

Actualizar es cambiar la imagen: los volúmenes quedan y las migraciones corren al arrancar, con un respaldo antes. Si una migración
falla, la base queda como estaba y el proceso termina con error.

El esquema solo baja de versión restaurando un respaldo. Si un despliegue con una migración nueva se vuelve atrás, el servicio
anterior no arranca (`database version ... is newer than this service`) y la página sigue andando sin cuenta. Para recuperarlo: volver
a la imagen nueva, o restaurar con la imagen anterior el `before-v<N>` (se pierde lo escrito después).

## Prueba

`server` (`port/server/test.mjs`) cubre las reglas del ingreso contra el proveedor simulado. `web_login`
(`port/web/tests/login.spec.cjs`), en Chromium y Firefox, corre la Shell con el servicio real, los encabezados de
`port/web/deploy/nginx.conf` y el proveedor simulado en otro sitio: la vuelta conserva `crossOriginIsolated` y un hilo con memoria compartida, también con el service worker activo; la página no puede
leer la cookie; un ingreso cancelado o alterado no abre sesión; y el login pasa por un filtro sin
perderse, y la cuenta es la misma con o sin él. También que sin entrar no hay pedidos a `/api/` y que con el servicio detenido se
puede jugar.

`web_cloud` (`port/web/tests/cloud.spec.cjs`) recorre la sincronización en los dos navegadores, con la misma preparación
(`account_helpers.cjs`) y Memory cards sintéticas (`card_fixture.cjs`); «otro equipo» es otro contexto del navegador.

## Lo que hace el dueño

1. En Google Cloud: crear un cliente OAuth «Aplicación web» con `https://<dominio>/api/callback` como dirección de vuelta.
2. Instalar el servicio `dw1-api` en el servidor público con `port/web/deploy/compose.yaml` y `COMPOSE_PROFILES=accounts` («A mano», en
   `docs/port/setup.md`). El job `public` manda `deploy sha256:<página> sha256:<servicio>`: el comando de ese servidor tiene que aceptar
   los dos.
3. Poner `DW1_ORIGIN=https://<dominio>` en `.env`, cargar el id y el secreto (ver «Ingreso»; nunca en el repositorio) y reiniciar el
   contenedor.
4. Revisar el disco: los respaldos llegan a 21 GB con 1.000 cuentas llenas, y conviene que estén en otro disco (ver «Respaldos»).
5. Aprobar que se abra a otras personas.

Hasta entonces, en el servidor público la pestaña «Cuenta» dice «No se pudo conectar» y todo lo demás anda igual.

En testing, el registro de sesiones de diagnóstico (`/sessions/`) guarda también las Memory cards con las que se juega, con o sin
cuenta, y «Borrar mi cuenta» no lo toca. Ese registro no existe en los otros servidores.
