---
title: 'Historia 6.20: Chromium pinta todos los frames de web_long en el runner'
type: 'bugfix'
created: '2026-12-22'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '20b18c3d2167d3d6f127a6be2ae51f6d8a7bca82'
context:
  - '{project-root}/docs/port/triage.md'
  - '{project-root}/docs/port/local-infra.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** En el runner-231, `web_long` falla en Chromium con `shown/presented` 0,981 (umbral > 0,99; fila 21 de `triage.md`, pipeline 233, job 1059). El ritmo es correcto: 0 resincronizaciones, 0 underruns y los VBlanks exactos. Lo que falla es el pintado, y de forma transitoria: entre los segundos 260 y 280 (2026-12-21, ~12:49:50-12:50:15 UTC) Chromium pintó 495 de 814 frames. En el mismo runner, los pipelines 222 y 229 pintaron ese tramo casi completo (814/815, 813/814) y en el propio 233 la ráfaga de los segundos 400-410 salió entera (601/601). En `docker-server` la prueba pasa (0,9986). Firefox pasa en los dos. Causa sin identificar. Como `web-disc` corta en ese test, no corren `web_battle` ni el deploy de testing, y el dueño no puede jugar.

**Approach:** Dejar evidencia en cada corrida para identificar la caída: en el job, throttling del cgroup y presión de CPU, memoria e I/O (PSI) antes y después; en `web_long`, la hora UTC de la peor ventana de 10 s, el renderer WebGL y `hardwareConcurrency`, para cruzarla con los logs del Proxmox (backups, `pvestatd`, otros CT). Con esa evidencia, corregir la causa raíz para que `web_long` pase en CI sin tocar el umbral. Decisión del dueño (2026-12-22): si la caída viene de fuera del job, se le da el cambio para el Proxmox; si no se repite en varias corridas, la fila 21 queda abierta con la evidencia y sin tocar el test.

## Boundaries & Constraints

**Always:**
- Al runner solo se llega con pipelines (MCP `GitLab-Local`). Nada por SSH ni accediendo al host.
- La evidencia queda en el log del job o en los artefactos (`long-<browser>.json`). Solo números y textos de entorno; nunca bytes del disco.
- Si la causa está en la configuración del runner (`config.toml`, límites del executor de Docker) o en el Proxmox, se le da al dueño el cambio exacto y se espera su OK. No se esquiva desde el test.
- La misma medición se corre en `docker-server` (`remote_run.sh`) para comparar.

**Never:**
- Bajar el umbral 0,99, acortar `web_long`, `allow_failure`, reintentos hasta que pase, ni sacar Chromium de la prueba.
- Cambiar flags de Chromium que dejen la prueba sin representar el pintado real (por ejemplo, desactivar el pintado o la limitación por rAF).
- Correr Chromium por fuera de `run.py` o con otra imagen que la del job.

## I/O & Edge-Case Matrix

| Escenario | Estado | Resultado esperado | Manejo de error |
|---|---|---|---|
| Ráfaga de 44-57 frames/s en el runner | `web_long` Chromium en `web-disc` | `shown/presented` > 0,99 y ninguna ventana de 10 s con más de 10 frames sin pintar | N/A |
| El entorno no expone un dato (sin `cpu.max`, sin WebGL debug info) | Reporte de entorno | Se imprime `unknown` y el job sigue | El reporte nunca hace fallar el job |

</frozen-after-approval>

## Code Map

- `port/web/tests/long.spec.cjs` -- L4 de pintado. `sample()` lee `Module.frames` (`shown`, `presented`) cada 10 s y `result` va a `${DW1_WEB_BUILD}/long-<browser>.json`. Acá se suman los datos del navegador: versión, `navigator.hardwareConcurrency` y `UNMASKED_RENDERER_WEBGL` de un canvas WebGL de prueba.
- `port/web/tests/playwright.config.cjs:13` -- args de Chromium (`--enable-unsafe-swiftshader`, headless shell salvo en las suites `disc|cards|offline`). No se cambian sin evidencia.
- `.gitlab-ci.yml` `web-disc` (línea ~76, `resource_group: dw1-disc`) -- corre `ctest --preset web -R "^(pack_disc|web_data_leak|…|web_long|web_playtest)$"` y después la parte `web-release` (`web_battle`). Imagen `dw-port@sha256:66f358…` (`default:`).
- `tools/port/remote_run.sh:28` -- `docker-server` corre con `--cpus 22 --memory 20g` sobre `dw-port:latest` (`4e5878…`, Playwright 1.64.0, `chromium_headless_shell-1248`). El `Dockerfile` (`tools/port/Dockerfile:84`) fija Playwright 1.64.0, así que la imagen de CI debería traer el mismo Chromium (verificarlo en el reporte).
- `tools/port/ci/` -- scripts de CI (`ctest_no_skip.sh`, `repro_check.sh`). Ahí va el reporte de entorno nuevo.
- `docs/port/local-infra.md` -- runner-231 (Xeon E5-2696 v4, CT 231, cpuset exclusivo de 24 hilos desde el 2026-12-21, `concurrent = 4`).
- `docs/port/triage.md` fila 21 -- se actualiza con la causa y la evidencia.

## Tasks & Acceptance

**Execution:**
- [x] `tools/port/ci/env_report.sh` -- nuevo. Imprime fecha UTC, `nproc`, `cpu.max`, `cpu.stat` y `cpu.pressure`/`memory.pressure`/`io.pressure` del cgroup (v2; v1 o ausente: `unknown`), tamaño de `/dev/shm`, si existe `/dev/dri`, modelo de CPU y MHz (`/proc/cpuinfo`), load average y la versión de `chromium_headless_shell` en `$PLAYWRIGHT_BROWSERS_PATH`. Toma una etiqueta como argumento. Cada dato que falte se imprime como `unknown` y siempre sale con 0 -- para comparar los entornos con los mismos datos.
- [x] `.gitlab-ci.yml` `web-disc` -- llamar a `env_report.sh before` antes del `ctest` web y a `env_report.sh after` con `after_script` o `|| true` para que corra aunque falle `ctest`. El `nr_throttled` y el `throttled_usec` de antes y después muestran si la cuota frenó el job.
- [x] `port/web/tests/long.spec.cjs` -- guardar en `result` la versión del navegador, `hardwareConcurrency` y el renderer WebGL, más la peor ventana de 10 s (`presented - shown` máximo entre muestras) con su hora UTC de inicio y fin (`Date` de la muestra, no `performance.now`). Imprimir lo mismo en consola al empezar. No cambia ninguna aserción.
- [x] Evidencia -- correr `env_report.sh` y `web_long` en `docker-server` con `remote_run.sh` y, en CI, un pipeline sobre `main` (merge de esta rama con solo la instrumentación). Comparar las dos salidas.
- [x] Arreglo -- según la evidencia (si la caída no se repite, la fila 21 queda abierta con la evidencia: decisión del dueño en Intent). (a) Si la causa está en el repo (args de Chromium, variables del job, imagen), corregirla ahí. (b) Si está en el runner o el Proxmox, escribir en `triage.md` la causa y el cambio exacto para el dueño, y detenerse hasta su OK. Después, volver a correr el pipeline.
- [x] `docs/port/triage.md` fila 21 -- causa, evidencia de los dos entornos y commit. `docs/STATUS.md` al cerrar.

**Acceptance Criteria:**
- Given un pipeline de `main` con el arreglo, when corre `web-disc`, then `web_long` pasa en Chromium y Firefox, y la peor ventana de 10 s del JSON de Chromium tiene como máximo 10 frames sin pintar.
- Given ese mismo pipeline, when termina, then `web-disc` queda verde completo (incluido `web_battle` de `web-release`) y se ejecuta el job `testing`.
- Given el log de `web-disc`, when se lee el reporte, then muestra los datos de entorno antes y después de `ctest`, y la causa queda escrita en la fila 21 con esa evidencia.

## Implementation Notes

- Instrumentación (subagente + revisión): `tools/port/ci/env_report.sh` (también imprime `CI_JOB_IMAGE`), `web-disc` con reporte `before`, `after` (`after_script`) y una serie cada 10 s en `build/port/web/env-samples.log` (artefacto) mientras corre el resto del job; `long.spec.cjs` guarda `env` y `worst_window` (con `span_ms`) en `long-<browser>.json`.
- Evidencia `docker-server` (2026-12-22, 10 min, `remote_run.sh`): `web_long` pasa en los dos. Chromium 18878/18881, peor ventana 1 frame (12:14:01-12:14:11 UTC), renderer `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))`, `hardwareConcurrency` 24, Chromium 156.0.8078.4. Firefox 18815/18884, peor ventana 16 (`llvmpipe`, 88 hilos). Cgroup: `cpu.max` 2200000/100000, `nr_throttled` 0 antes y después, PSI de memoria 0, `/dev/shm` 64 MiB, sin `/dev/dri`, Xeon E5-2696 v4, `chromium_headless_shell-1248`.
- Evidencia del runner (pipeline 234, `main` 0e72194, job 1068): la caída no se repitió. Chromium 18873/18884 (0,9994), peor ventana 7 frames (13:09:46-13:09:56 UTC); Firefox 0,9967, peor ventana 15. Mismo Chromium y renderer que `docker-server`. Serie del cgroup sin throttling ni presión (PSI 0) alrededor de la peor ventana. `web-disc` verde completo, incluido `web_battle`.
- Cierre (dueño, 2026-12-23): sin causa que corregir, la fila 21 queda abierta con la evidencia y el test sin cambios, como dice Intent. Los criterios de aceptación de `testing` no se cumplieron en el 234 porque `native-asan-disc` cortó por el timeout de `scene_naming_compare` (fila 22, ajena a esta historia). La aserción de peor ventana ≤ 10 (triage de revisión, fila 4) no se agrega: con 7 en el runner y 15-16 en Firefox, se decide si la fila 21 vuelve.

## Spec Change Log

## Review Triage Log

| # | Hallazgo | Veredicto | Evidencia / ruta |
|---|---|---|---|
| 1 | `after_script` con ruta relativa | low | GitLab corre `after_script` en el directorio del build, pero se pasó a `$CI_PROJECT_DIR/...` (patch) |
| 2 | Los contadores acumulados before/after no ubican una caída de 20 s | medium | Real: el delta no da la hora. Patch: serie cada 10 s en `env-samples.log` (artefacto) |
| 3 | `before` corre tras el build y antes de `pack_disc` | low | El delta cubre toda la ctest; la serie de 10 s (fila 2) lo resuelve |
| 4 | Sin aserción de la peor ventana ≤ 10 | defer | La spec dice que la instrumentación no cambia aserciones; se decide con el arreglo |
| 5 | Ventana de más de 10 s bajo carga | low | Patch: `span_ms` en `worst_window` |
| 6 | Cgroup anidado: `/sys/fs/cgroup` no sería el del job | false | Con cgroupns privado (Docker v2) la raíz es el cgroup del contenedor: en `docker-server` mostró la cuota propia 2200000/100000 |
| 7 | `PLAYWRIGHT_BROWSERS_PATH` sin definir | false | La imagen lo define (`tools/port/Dockerfile:85`) |
| 8 | Falta el digest de la imagen | low | Patch: imprime `CI_JOB_IMAGE` |
| 9 | `df` partido en dos líneas | low | Patch: `df -kP` |
| 10 | `blocked`/`after` fuera del barrido | false | El bloqueo de 2 s es deliberado y tiene su propia aserción (`shown_after_block`) |
| 11 | Sonda WebGL en otra página que la del juego / `evaluate` sin guarda | low | Corre en la página de `seed` tras sembrar; dato de diagnóstico, el renderer real del juego es el mismo proceso GPU |
| 12 | `gl` nulo da TypeError tragado | false | Queda `unknown`, que es lo pedido por la matriz |

## Verification

**Commands:**
- `tools/port/remote_run.sh sh -c 'tools/port/ci/env_report.sh docker-server; DW1_DISC_DIR=/dw/game_rom/extracted ctest --preset web -R "^(pack_disc|web_long)$" --output-on-failure'` -- expected: el reporte sale completo y `web_long` pasa con la peor ventana ≤ 10 en Chromium.
- `ctest --preset web -R '^(testing_deploy|pre_commit)$'` -- expected: pasan (con la CI editada).
- Pipeline de `main` (MCP `get_pipeline`) -- expected: `web-disc` y `testing` en verde.
