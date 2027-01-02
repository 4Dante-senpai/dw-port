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

## Respaldos

El servicio copia la base una vez por día y al arrancar si falta la del día (`VACUUM INTO`, con escritura a un temporal y cambio de nombre) y
conserva 14. Una prueba restaura una copia. Van a una carpeta aparte, para poder montarla en otro disco: una copia en el mismo disco no
protege de perderlo. Dónde montarla lo decide quien administra el servidor.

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

## Prueba

`web_login` (`port/web/tests/login.spec.cjs`), en Chromium y Firefox, con los encabezados de `port/web/deploy/nginx.conf` y otro sitio como
proveedor: la vuelta conserva `crossOriginIsolated` y un hilo con memoria compartida, también con el service worker activo; la página no puede
leer la cookie; un ingreso cancelado o alterado no abre sesión; y el login pasa por un filtro sin
perderse. Que la cuenta no dependa del filtro lo prueba el servicio real en la 18.3.

## Lo que hace el dueño

1. En Google Cloud: crear un cliente OAuth «Aplicación web» con `https://<dominio>/api/callback` como dirección de vuelta.
2. Cargar el id y el secreto en el servidor (historia 18.3); nunca en el repositorio.
3. Aprobar que se abra a otras personas.
