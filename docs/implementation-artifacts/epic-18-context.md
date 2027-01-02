# Epic 18 Context: Cuenta y partidas en la nube

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

El jugador entra con una cuenta que ya tiene (Google) y encuentra sus Memory cards en cualquier equipo. El servicio y la base son del dueño.

## Stories

- Story 18.1: Estudio y decisiones
- Story 18.2: Servicio y base de datos
- Story 18.3: Entrar con mi cuenta
- Story 18.4: Memory cards en la nube
- Story 18.5: Conflictos y copias anteriores
- Story 18.6: Mis datos

## Requirements & Constraints

- Opcional: sin cuenta, sin conexión o con el servicio caído, el Juego funciona y guarda en el navegador como hoy. Sin entrar, la
  página no hace ningún pedido al servicio.
- Solo suben Memory cards. Nunca save states, la Imagen del disco ni el Pack.
- Se guarda un identificador, un apodo y las Memory cards. Ni mail ni contraseña.
- El servidor puede leer las Memory cards para sacar métricas; la página lo avisa antes de activar la nube.
- Puede entrar cualquiera con cuenta del proveedor. El login que hoy protege al servidor es un filtro aparte: quitarlo no cambia nada.
- Abrir el servicio a otras personas es publicar: lo aprueba el dueño. También es suyo crear el cliente de Google y cargar sus claves.
- Las claves no van al repositorio, a la imagen ni a los registros.

## Technical Decisions

- Rutas nuevas del mismo origen; no cambian las existentes, los id de la Shell ni los encabezados COOP, COEP, CORP y CSP. `/sessions/`
  sigue en 404 en el servidor público.
- La imagen de la página sigue de solo lectura. El servicio va en otro contenedor.
- Una Memory card es un `.mcd` crudo de 131.072 bytes en IndexedDB, clave `0|1`, escrita en una transacción con `durability: 'strict'`.
  Un almacén nuevo sube la versión de la base `dw1` y migra los datos.
- PortSettings: JSON con `schema_version` y una migración por versión.
- Las decisiones del servicio están en AD-19 y `docs/port/accounts.md`.

## UX & Interaction Patterns

Estilos de la Shell, teclado completo, español neutro. Nada tapa el Juego. Lo que puede perder progreso pide una elección.

## Cross-Story Dependencies

En orden: cada historia usa la anterior. Las leaderboards están en pausa por decisión del dueño y no se proponen acá.
