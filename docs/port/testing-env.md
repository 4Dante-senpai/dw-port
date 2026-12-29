# Entorno de testing en la LAN

Historia 8.5: despliegue de desarrollo previo a 3.1. No es el deploy de la Épica 7.
nginx está fijado por versión y digest. La imagen contiene solo el programa; el Pack privado reside en el volumen
`dw1-testing-pack`, montado en `/pack` de solo lectura. No se publican artifacts.

En GitLab, proteger `main` y configurar `HUB_DOCKER_HOST` como variable Protected +
Masked, con el mismo valor que el template del runner. `DW1_TESTING_PORT` también
es Protected; si falta, se usa 8090. Los valores reales se documentan únicamente
en `docs/port/local-infra.md`, ignorado por git. El runner `dw1-data` debe alcanzar
la API Docker de ese host y tener el disco en `/private/disc`.

Cada push a la rama por defecto protegida ejecuta `testing`: construye nativo y
`web-release` (compila con `-O2 -g`, enlaza con `-O0 -g` para que `data_leak_check`
pueda atribuir los datos), corre solo las pruebas que protegen lo desplegado (Pack,
fugas de datos, tamaño, contexto de la imagen) y construye nginx directamente en el daemon destino,
sin registry, y sincroniza el Pack por la API mediante un auxiliar Alpine. Solo
copia el Pack si su hash difiere. El CLI Docker 27.3.1 se descarga y verifica por
SHA-256 antes de usarlo. Los jobs de despliegue y rollback comparten
`resource_group: dw1-testing` para evitar concurrencia.

### Desplegar sin correr todo el pipeline

```sh
git push -o ci.variable="DW1_DEPLOY_ONLY=1" origin main
```

Con esa variable solo corre `testing` (y quedan manuales `testing-rollback` e `images`).
El deploy sale sin `matching` ni suites nativas y web.

### Qué corre cada pipeline

- **Push sin variables:** builds y pruebas sin disco, `matching` y deploy a testing.
- **`DW1_FULL=1` o programado:** además las suites con disco (`web-disc`, `native-disc`, `native-asan-disc`), que
  tardan horas. No bloquean nada; se lanzan aparte.
- **`DW1_FOCUS="PRESET ARRANQUE..."`:** solo esos arranques de `starts.py`, por ejemplo `native-asan std evl`. No
  despliega. Se pueden lanzar varios a la vez.
  Con `ctest` corre tests por nombre: `DW1_FOCUS="web-release ctest ^web_video"`.

Abrir `http://<deploy-host>:<port>/` en Chromium iniciado con:

```sh
chromium --unsafely-treat-insecure-origin-as-secure=http://<deploy-host>:<port>
```

En Firefox, añadir `http://<deploy-host>:<port>` a
`dom.securecontext.allowlist` en `about:config`. El origen debe ser confiable para
OPFS y SharedArrayBuffer; nginx añade COOP/COEP a todas las respuestas. Sin
aislamiento aparece `cross-origin isolation required`.

La página muestra el commit, el estado del Pack y los botones «Cargar Pack» y
«Jugar». La copia usa streaming y muestra bytes de progreso; solo al terminar se
escribe el sidecar `dw1/us.pack.sha256` en OPFS. Un sidecar distinto al servido
marca el Pack como desactualizado y requiere volver a copiarlo. «Jugar» arranca el juego en la
misma página, sin límite de frames y con ritmo de 60 Hz; el hilo del juego deja cada frame en
memoria compartida y el hilo principal lo pinta en `#screen`.

Después del healthcheck, Playwright Chromium valida contra la URL desplegada
el commit y el SHA-256 del título nativo, con el origen marcado como seguro.
Si falla la salud o la prueba remota, el job falla y restaura la imagen anterior
si existe. En el primer deploy no existe una imagen para restaurar.

Para rollback manual, ejecutar el job `testing-rollback` en la rama protegida.
También se puede ejecutar desde un entorno con Docker CLI:

```sh
# HUB_DOCKER_HOST y DW1_TESTING_PORT se suministran en el entorno privado.
tools/port/testing/deploy.sh --rollback
```

Se relanza `dw1-testing:previous`, se espera salud y se actualiza `current`.
Falla si no hay imagen anterior. El volumen es compartido: el rollback restaura
la imagen, conserva el Pack sincronizado y no restaura versiones del volumen.
No exponer este servicio fuera de la LAN.

## Sesiones de testing (Historia 6.19)

La Shell sin query (o con `upload=1`) sube sola a `/sessions/<id>/` (id: fecha UTC + 6 hex)
`meta.json` (commit, user agent, inicio, ranuras `{writable, data}`, `finished`, `vblank`, `digest`,
errores), `inputs.txt`, `log.txt` y las cards con que arrancó (`card0.mcd`, `card1.mcd`).
Sube cada 30 s y de inmediato al terminar o ante `error`, `unhandledrejection`, aborto de WASM o
error del worker. No frena el juego; un fallo de red muestra un aviso en la página y se reintenta
en el ciclo siguiente. Nunca se sube el Pack ni el disco.

nginx solo acepta `PUT` en `/sessions/<id>/{meta.json,inputs.txt,log.txt,card0.mcd,card1.mcd}`
(tope 16 MiB; otro nombre da 403/405, otro tamaño 413) y lista con `autoindex_format json`. Las
sesiones viven en el volumen `dw1-testing-sessions` (`/data`), que el deploy y el rollback conservan.
`session.py check <url>` (corre en el job `testing`) hace PUT, listado y GET de una sesión `ci-*`.

```sh
python3 -I -B tools/port/playtest/session.py collect http://<deploy-host>:<port>   # -> build/port/sessions/<id>/
python3 -I -B tools/port/playtest/session.py replay build/port/sessions/<id> --pack build/port/native-headless-release/us.pack
```

`replay` reproduce en `native-headless-release` con los mismos inputs desde el frame 0, el mismo
VBlank final y las cards iniciales de las dos ranuras (`run.py --card` y `--card2`; una card nueva
si la ranura era escribible y estaba vacía), escribe `triage.json` e imprime una línea por sesión con
el código web, los errores y si el digest coincide. `build/port/sessions/` queda fuera de Git.

## Comprobación local

```sh
cmake --preset native-headless && cmake --build --preset native-headless
cmake --preset web-release && cmake --build --preset web-release
DW1_DISC_DIR=<disc-dir> ctest --preset web-release
bash -n tools/port/testing/deploy.sh tools/port/testing/install-docker.sh
python3 -B tools/port/testing/test_context.py
python3 -B tools/port/testing/test_deploy.py
```

`deploy.sh` usa `build/port/web-release` por defecto; acepta otro directorio
como primer argumento. CI pasa explícitamente ese directorio y verifica la URL
con la misma versión optimizada antes de aceptar el deploy.

Para una URL existente, `DW1_WEB_URL=http://<deploy-host>:<port>` evita crear el
servidor local en `run.py`. `DW1_WEB_INSECURE_ORIGIN` pasa ese origen a Chromium.
Con esa variable se usa Chromium completo en modo headless: el headless-shell
fijado no habilita OPFS para el origen HTTP aunque reciba la flag.
La captura nativa debe existir en
`build/port/native-headless/scenes/title/run-1.ppm`.

El Manifest actual tiene seis columnas (el SHA-256 es la última); el chequeo
usa esa última columna. La referencia a columna 7 en el mapa de la spec no
coincide con el archivo real. El chequeo rechaza headers `DW1PACK`, hashes de
archivos del Manifest y enlaces simbólicos; solo imprime el resultado.
