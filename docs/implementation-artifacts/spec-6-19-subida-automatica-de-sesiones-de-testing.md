---
title: 'Historia 6.19: Subida automática de sesiones de testing'
type: 'feature'
created: '2026-12-19'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '841dd8298f1e0faace61da52e8b93712467c3e6d'
context:
  - '{project-root}/docs/port/testing-env.md'
  - '{project-root}/docs/port/playtest.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** La sesión real del dueño en testing (Historia 6.10) depende de que descargue a mano el archivo de inputs y lo guarde; si el juego se cae o algo falla, el error solo queda en la pantalla de su navegador. El dueño pidió (2026-12-19) que el agente reciba la grabación y los errores sin intervención suya.

**Approach:** La Shell de testing sube sola, a un directorio de sesiones del mismo servidor nginx, la grabación (inputs, VBlank, digest), las cards con que arrancó, el log de la página y los errores, periódicamente y al terminar. Una herramienta del repo descarga esas sesiones, las reproduce en `native-headless-release` y resume fallos y divergencias.

## Boundaries & Constraints

**Always:**
- La subida no frena ni interrumpe el juego: corre en el hilo principal, asíncrona, y un fallo de red muestra un único aviso en la página y se reintenta en el próximo ciclo.
- Las sesiones, cards y logs descargados quedan fuera de Git (`build/port/sessions/`). El repo solo guarda código y documentación.
- El servidor acepta escrituras únicamente en `/sessions/<id>/` con nombres de archivo de una lista fija y tamaño acotado; el resto del sitio sigue de solo lectura.
- La reproducción usa los mismos inputs desde el frame 0, el mismo VBlank final y las mismas cards iniciales que la sesión web; el resultado indica si el digest final coincide.
- Se mantiene el botón «Descargar inputs» y el contrato de `Module.playtestSnapshot`.

**Never:**
- No agregar un servicio, contenedor o dependencia nueva: la escritura y el listado los da nginx (módulos `dav` y `autoindex` de la imagen oficial ya fijada).
- No subir bytes del disco ni del Pack.
- No exponer el servicio fuera de la LAN ni agregar autenticación (fuera de alcance; el entorno de testing ya es LAN sin credenciales).
- No dividir `port/web/dev/index.html` (acción de retrospectiva aparte).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Sesión normal | Dueño juega en testing sin query | `/sessions/<id>/` con `meta.json`, `inputs.txt`, `log.txt` y las cards iniciales; se actualiza cada 30 s y al terminar | Fallo de red: aviso único, reintento al ciclo siguiente |
| Caída del juego | `Module.finished` ≠ 0, aborto de WASM, error de worker o `unhandledrejection` | Subida inmediata con el código, el log completo y la última instantánea | Igual que arriba |
| Pestaña cerrada | Cierre sin terminar | Queda la última subida (como mucho 30 s atrás) | N/A |
| Card vacía o sin card | Ranura escribible sin datos, o no escribible | `meta.json` registra cada ranura; la reproducción pasa una card nueva o ninguna, igual que la web | N/A |
| Nombre o tamaño no permitido | PUT fuera de la lista o mayor al tope | nginx rechaza (403/405/413) | N/A |
| Digest distinto | Reproducción nativa termina con otro digest | El resumen lo marca como divergencia con ambos digests | Se tría en la 6.10 |

</frozen-after-approval>

## Code Map

- `port/web/testing/nginx.conf`, `port/web/testing/Dockerfile` -- servidor de testing (nginx 1.28.0-alpine fijado por digest). Agregar `location /sessions/` (GET con `autoindex_format json`) y una `location` anidada por regex `^/sessions/[0-9A-Za-z-]{1,64}/(meta\.json|inputs\.txt|log\.txt|card[01]\.mcd)$` con `dav_methods PUT`, `create_full_put_path on` y `client_max_body_size 16m`. Volumen montado en `/data` (sesiones en `/data/sessions`, `client_body_temp_path` en `/data/.tmp`, mismo filesystem); el Dockerfile crea esos directorios con dueño `nginx`.
- `tools/port/testing/deploy.sh:39-40` (`start`) -- agregar `-v dw1-testing-sessions:/data` (y crear el volumen como `dw1-testing-pack`); el rollback conserva el volumen. `tools/port/testing/test_deploy.py` verifica las llamadas con un doble del CLI de Docker: actualizarlo.
- `port/web/dev/index.html` -- `boot()` (~l. 207) agrega `--record-inputs`/`--digest` cuando no hay query; `Module.playtestSnapshot` se publica cada 60 VBlanks (`port/psyq/playtest.c:114,133`); `Module.finished` lo fija `port/host/web/io_mailbox.c:38` y llama `Module.onFinished` (hoy `apply` de `pauseControls`, no pisarlo: encadenar); `Module.print`/`printErr` ya acumulan en `status.textContent`; `attachCards()` (~l. 470) lee las ranuras con `readCards()` antes de entregarlas al juego (`slot.writable`, `slot.data`). Activar la subida cuando no hay query o con `upload=1`. Id de sesión: fecha UTC compacta + 6 hex aleatorios. `meta.json`: commit (`version.txt`), user agent, inicio, ranuras `{writable, data}`, `finished`, `vblank`, `digest`, errores.
- `port/web/dev/serve.py` -- servidor de pruebas: agregar `do_PUT` para `/sessions/` con la misma lista de nombres, escribiendo en `$DW1_SESSION_DIR` (sin la variable responde 405).
- `tools/port/playtest/session.py` (nuevo) -- subcomandos `collect <url> [--out]` (lista JSON de nginx, descarga lo nuevo o cambiado a `build/port/sessions/<id>/`), `replay <dir>... [--build native-headless-release]` (llama a `run.py --inputs ... --vblanks <meta.vblank> [--card <card0.mcd>]`, lee `report.json`, escribe `triage.json` e imprime una línea por sesión: código web, errores del log, resultado nativo y si el digest coincide) y `check <url>` (PUT, listado y GET de un `meta.json` de prueba en `/sessions/ci-<algo>/`). Reutilizar `run.py`; no cambiar su contrato. Card de la ranura 2: `run.py` solo admite `--card1`; si la ranura 2 tenía datos, el resumen lo indica (`ponytail:` con la mejora).
- `port/web/tests/` (`run.py`, `playtest.spec.cjs` como patrón; `storage.cjs` para `seed`/`errors`), `CMakeLists.txt:925-930` -- nuevo test clase B `web_session`.
- `.gitlab-ci.yml` job `testing` -- tras `deploy.sh`, correr `session.py check "$DW1_WEB_URL"` junto al chequeo del título; si falla, rollback como hoy.
- `docs/port/testing-env.md`, `docs/port/playtest.md` -- documentar subida, volumen y `session.py`.

## Tasks & Acceptance

**Execution:**
- [x] `port/web/testing/{nginx.conf,Dockerfile}`, `tools/port/testing/deploy.sh`, `tools/port/testing/test_deploy.py` -- directorio de sesiones con PUT restringido, listado JSON y volumen persistente.
- [x] `port/web/dev/index.html` -- subida periódica (30 s), inmediata ante fin o error, cards iniciales al arrancar, aviso único ante fallo.
- [x] `port/web/dev/serve.py` -- PUT de sesiones para las pruebas.
- [x] `tools/port/playtest/session.py` -- `collect`, `replay`, `check`.
- [x] `port/web/tests/session.spec.cjs`, `port/web/tests/run.py`, `CMakeLists.txt` -- `web_session` en Chromium y Firefox: sesión en vivo con teclas y card sembrada hasta 1.200 VBlanks; los archivos subidos coinciden con la instantánea; `session.py replay` da el mismo digest en `native-headless`.
- [x] `.gitlab-ci.yml` -- `session.py check` contra la URL desplegada.
- [x] `docs/port/testing-env.md`, `docs/port/playtest.md`, `docs/implementation-artifacts/spec-6-10-partida-real-en-testing-y-triage-de-caidas.md` (Spec Change Log) -- documentación y referencia desde la 6.10.

**Acceptance Criteria:**
- Given la Shell de testing sin query, when el dueño juega, then el servidor tiene su sesión actualizada como mucho 30 s atrás sin que él haga nada.
- Given una sesión subida, when corre `session.py collect` y `replay`, then queda `triage.json` con el resultado nativo y la comparación de digest.
- Given un deploy de testing, when termina, then `session.py check` pasa contra la URL o el job revierte.

## Implementation Notes

- Implementación en subagente Sonnet (2026-12-19, ~27 min). El orquestador agregó `--card2` a `run.py` (`execute(card2=)` y `reproduce.sh` restaura las dos cards), así `replay` reproduce las dos ranuras; `web_session` siembra cards distintas en ambas.
- Verificado: `test_deploy.py` OK; imagen real de testing con volumen temporal: `session.py check` OK (PUT, listado JSON, GET, 403/405 fuera de la lista o con id inválido, 413 con 16 MiB + 1); `web_session` y `web_shell` verdes en Chromium y Firefox (`web`, local con `dw-port:remote`), `replay` con `digest_match: true`; `playtest_unit` verde.
- No corrido: `web_playtest` completo (más de 1 h; sus URLs llevan query sin `upload=1`, así que la subida no se activa) y la evidencia de clase B en `remote_run.sh`; los cubre el job `web-disc`.

## Spec Change Log

## Review Triage Log

Pasada 1 (Sonnet `sonnet-merged`, 2026-12-19). Hallazgos repetidos entre capas en una sola fila.

| # | Hallazgo | Veredicto | Evidencia | Ruta |
|---|---|---|---|---|
| 1 | `meta.json` puede quedar en el servidor más nuevo que `inputs.txt` si un PUT falla a mitad de ciclo (BH, ECH) | medium | El orden era meta, log, inputs; `replay` compararía pares distintos y daría un DIVERGENT falso | patch: inputs y cards primero, `meta.json` último |
| 2 | `errors` sin tope ni deduplicación; un error por frame dispara un `flush` por evento (BH, ECH) | medium | `fail` empujaba y subía siempre | patch: tope de 50, sin repetidos, mensaje vacío como `unknown error` |
| 3 | `web_session` no corre en ningún job del CI (VG) | medium | Ausente de las listas `-R` de `.gitlab-ci.yml` | patch: agregado a `web-disc` |
| 4 | `check` no prueba el tope de 16 MiB ni un id inválido (VG) | low | Solo probaba un nombre fuera de la lista | patch: PUT de 16 MiB + 1 espera 413 y un id de 65 caracteres espera 403/405; verificado contra la imagen real |
| 5 | `collect` baja las sesiones `ci-*` del deploy y `replay` las marca como fallo; nombres del listado usados como rutas sin validar (BH, ECH) | low | Directorios `ci-*` sin grabación | patch: se saltean `ci-*` y nombres fuera de `[0-9A-Za-z-]{1,64}` / `[\w.-]+` |
| 6 | Sesión sin grabación se imprime como DIVERGENT (ECH) | low | `digest_match` ausente caía en DIVERGENT | patch: imprime `n/a` |
| 7 | Sin autenticación, cuotas ni retención en `/sessions/` (BH, ECH) | low | El intent excluye autenticación (LAN sin credenciales) y limita nombres y tamaño | reject |
| 8 | Subida sin consentimiento visible (BH) | false | Es el pedido explícito del dueño y solo corre en la Shell de testing o con `upload=1` | reject |
| 9 | Reenvío completo de `inputs.txt`/`log.txt` cada 30 s; un 413 bloquearía el resto (BH, ECH) | low | Una hora de juego son cientos de KB, lejos de 16 MiB; solo se reenvía lo que cambió | reject |
| 10 | `serve.py`: PUT sin `Content-Length`, cuerpo no drenado, errores de disco (BH, ECH) | low | Servidor solo de pruebas; `fetch` siempre manda `Content-Length` | reject |
| 11 | `ERROR_LINE` cuenta la palabra `error` suelta (BH) | low | Sobrecuenta posible en el resumen; el log completo queda en `triage.json` y se revisa a mano | reject |
| 12 | `replay` no tiene test de divergencia ni de `collect` incremental (VG) | low | La comparación es una igualdad de strings; `collect` se probó a mano contra la imagen real | reject |
| 13 | Final perdido si `Module.onFinished` o `finished` llegan antes de envolverlo (ECH) | false | `sessionUpload()` corre antes de `callMain`; el juego no puede terminar antes | reject |
| 14 | `report.json` viejo o `meta.json` corrupto (ECH) | false/low | `run.py` borra `report.json` al arrancar; un meta corrupto solo puede venir de otra sesión rota | reject |
| 15 | `--card2` en `reproduce.sh` depende de `--card1` (ECH) | false | El `cp` de `input2.mcd` está en su propia rama | reject |
| 16 | El test usa `native-headless` y la herramienta usa `-release` por defecto (VG, ECH) | low | Mismo código y digest entre los dos builds (6.11); el test usa el build disponible en el job | reject |
| 17 | `Module.onAbort` pisado o worker creado después de `sessionUpload` (ECH) | medium | `onAbort` no se reasigna, pero el worker de IO se creaba después: sus errores en tiempo de ejecución no se subían | patch: el worker reporta su `error` a `Module.sessionUpload.fail` al crearse |

## Verification

**Commands:**
- `python3 -B tools/port/testing/test_deploy.py` -- expected: verde.
- `DW_IMAGE=dw-port:remote tools/port/docker_run.sh sh -c 'export DW1_DISC_DIR=/dw/game_rom/extracted; ctest --preset web -R "web_session|web_playtest" --output-on-failure'` (serie) -- expected: verde en Chromium y Firefox.
- `docker run` local de la imagen de testing con un volumen temporal + `session.py check http://127.0.0.1:<puerto>` -- expected: PUT permitido en nombres de la lista, 403/405 fuera de ella, listado JSON.
- `tools/port/remote_run.sh ctest --preset native-headless` -- expected: verde.
