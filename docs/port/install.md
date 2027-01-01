# Instalar como aplicación (historia 10.6, FR-26)

Con HTTPS, Chrome de escritorio y de Android pueden instalar la página: abre en su propia ventana, con el ícono del port, y
funciona sin conexión. Nadie lo probó todavía en un dispositivo; en Android, detrás de un login, podría quedar solo un acceso directo. Cuando el navegador lo permite aparece el botón «Instalar como aplicación» en Opciones > Datos, desde el inicio. Firefox y
Safari de escritorio no muestran el botón. Sin HTTPS el botón no aparece.

- El manifiesto es `port/web/manifest.webmanifest`. Los íconos los dibuja `tools/port/web/icons.py` en cada build desde el huevo de
  `port/web/dev/index.html`: son arte propio, nada sale del disco.
- El Service Worker guarda los tres archivos junto con el programa. `web_size_check` los cuenta en la primera carga (NFR-3).
- La aplicación instalada en Chrome usa los datos del mismo sitio y del mismo perfil: ve el Pack, las Memory cards y las
  partidas guardadas que ya estaban. Desinstalarla y elegir también «borrar los datos» los borra.
- El manifiesto se pide con credenciales para que funcione detrás de un login. Si la sesión del login vence, el programa sigue
  abriendo con lo guardado, pero deja de actualizarse. Para volver a entrar hay que abrir `/version.txt?login` del sitio en una
  pestaña de Chrome: con esa consulta la página no sale de la copia guardada.
- `web_offline` comprueba con Chromium que, ya sin servidor, el navegador acepta la página como instalable; `web_launcher`, que el
  botón solo sale con HTTPS.

## Prueba pendiente (del dueño)

Hace falta la versión publicada con HTTPS; ninguna prueba automática instala de verdad.

1. **Chrome de escritorio:** abrir la página, comprobar que haya un Pack y una partida guardada y apretar «Instalar como aplicación»
   en Opciones > Datos.
2. Tiene que abrir en una ventana sin barra de direcciones, con el huevo como ícono, y mostrar el logo o el título y la partida.
3. Cerrar la ventana, desconectar la red, abrir la aplicación desde el escritorio y continuar la partida.
4. **Chrome de Android:** repetir los tres pasos (para el paso 3, modo avión). El ícono de la pantalla de inicio no
   tiene que llevar el logo de Chrome en una esquina: eso indica un acceso directo y no una aplicación.
5. Abrir la versión de testing por HTTP: el botón no tiene que aparecer.

Si el servidor propio tiene su lista de rutas, `/manifest.webmanifest`, `/icon-192.png` y `/icon-512.png` tienen que responder 200:
sin ellos la versión nueva no se guarda para usar sin conexión.
