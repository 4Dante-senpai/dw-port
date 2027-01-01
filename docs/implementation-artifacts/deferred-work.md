# Trabajo diferido

## Estado al 2026-12-29

Pasada sobre todas las entradas. Las que no figuran en esta lista son mejoras de fidelidad contra el emulador de referencia:
desde el cambio de rumbo del 2026-11-11 no bloquean, y se retoman solo si aparece un fallo visible.

| Entrada | Estado |
|---|---|
| Stubs con NULL (2.6), punteros con tipo distinto (2.6), presentación continua (8.5, 4.4), pausa de audio (4.4), base `dw1` (4.6) | Resueltas en 4.1, 4.4, 4.5, 4.7 y 4.8 |
| Crecimiento de memoria de Chromium (4.5) | Resuelta: `web_long` lo limita a 10 % entre el segundo y el último minuto |
| Lectura de vuelta por cuadro del Renderer WebGL2 (4.5) | Tomada en 5.1; su costo se mide en 5.6 |
| Modo acelerado (E3) | Resuelta en 9.2 |
| nginx sin compresión y doble descarga del programa (4.10) | Resueltas en 7.1: Brotli, y `sw.js` revalida en lugar de volver a descargar |
| El soak no visita EVL; grabaciones que lleguen a EVL y MURD (6.15, 6.1) | Resueltas en 6.2 a 6.6 por `scene_starts` |
| Merge entre pestañas del Pack (4.3) | Resuelta en 4.4: el Web Lock cubre toda la Shell |

Agregadas desde las retrospectivas (E3 F7 a F12, E4 F5), todas de prioridad baja:

- Siete constantes `[hypothesis]` en `port/psyq/clock_costs.h`, sin una Escena estricta que pase por ellas.
- `port/psyq/libcd_stream.c`: un frame STR de más de 12 sectores podría pisar su marca al dar la vuelta al anillo.
- Duplicación del escritor WAV y de los parsers del mapa de símbolos; `tools/port/scenes/run.py` es grande.
- `port/backend/spu.c` usa `assert` en lugar de `PORT_ASSERT`.

- source_spec: `docs/implementation-artifacts/spec-2-1-esqueleto-del-build-del-port.md`
  summary: Fijar `SOURCE_DATE_EPOCH` en el build del port (AD-17) junto con el check de `.wasm` reproducible.
  evidence: AD-17 lo exige y no está en `CMakeLists.txt`; hoy ningún TU usa `__DATE__`/`__TIME__`, así que se verifica con NFR-7 en la Historia 4.10.

- source_spec: `docs/implementation-artifacts/spec-2-6-linkeo-y-frame-0.md`
  summary: `rand`/`srand` con la semántica de PsyQ (RAND_MAX 0x7FFF) en vez de la libc del host.
  evidence: `randomLimit` (`src/main/math.c`) hace `(limit * rand()) >> 15`; con glibc el resultado sale de rango. Historia 2.9.
- source_spec: `docs/implementation-artifacts/spec-2-6-linkeo-y-frame-0.md`
  summary: Stubs que devuelven NULL para funciones que reservan memoria o devuelven punteros (`malloc3`, `CdSearchFile`).
  evidence: el Juego recibe NULL sin aviso; se resuelve con `malloc3` real (2.9) y stubs con comportamiento definido (2.14).
- source_spec: `docs/implementation-artifacts/spec-2-6-linkeo-y-frame-0.md`
  summary: Inventario de llamadas por puntero con tipo distinto antes del build web (resuelto en 4.1).
  evidence: `tools/port/metrics/fnptr_casts.tsv` + CTest `fnptr_inventory`; web usa `EMULATE_FUNCTION_POINTER_CASTS`. Native-asan conserva `-fno-sanitize=function`.

- source_spec: `docs/implementation-artifacts/spec-2-7-manifest-y-herramienta-nativa-del-pack.md`
  summary: Test del hook pre-commit y del `.gitignore` para todos los patrones prohibidos (incluidos `*.pack` y `*.pack.tmp`).
  evidence: ningún test corre `tools/port/hooks/pre-commit`; quitar `|pack` del regex o volver a `pack/` en `.gitignore` deja todo verde.
- source_spec: `docs/implementation-artifacts/spec-2-7-manifest-y-herramienta-nativa-del-pack.md`
  summary: Confirmar que el SHA-256 de las filas `F2` (2336 B con EDC de Form 2) acepta dumps de otras herramientas.
  evidence: medium sin verificar; se resuelve validando un segundo dump (otra herramienta) de un disco USA contra `us.tsv`.
- source_spec: `docs/implementation-artifacts/spec-2-7-manifest-y-herramienta-nativa-del-pack.md`
  summary: Verificar si el Juego lee archivos `F1` en `CdlModeSize1` (2340 B), que el Pack no puede servir sin subheader ni EDC/ECC.
  evidence: medium sin verificar; Historia 2.8 (trazar los `CdControl(CdlSetmode)` del Juego).
- source_spec: `docs/implementation-artifacts/spec-2-12-renderer-software-y-libgpu.md`
  summary: Verificar contra el Emulador de referencia el orden de copia de filas de GP0 80 (`MoveImage`) con solape, incluida la envoltura 511→0.
  evidence: `gpu_soft.c` elige el orden por `dy > sy` (semántica memmove); si el hardware copia siempre de arriba hacia abajo, las copias solapadas hacia abajo difieren. Se resuelve con un caso sintético en DuckStation (Historia 3.1).

- source_spec: `docs/implementation-artifacts/spec-2-13-libgs-con-el-pipeline-tmd.md`
  summary: Validar con los TMD del Pack que llegan sin mapear (bit 0 de flags en 0) antes de `GsMapModelingData`.
  evidence: `[hypothesis]` anotada en `port/psyq/libgs.c`; si alguno llegara mapeado con direcciones PS1, `GsLinkObject4` apuntaría fuera de la memoria del port. Se resuelve leyendo el campo flags de cada TMD del disco (Historia 3.11); la especificación 2.15 difiere expresamente esa validación.

- source_spec: `docs/implementation-artifacts/spec-2-14-stubs-con-comportamiento-definido-para-audio-video-y-memory.md`
  summary: `MOV_playMovie` (`src/mov/mov.c:263`) pasa un `DRAWENV` local sin inicializar a `PutDrawEnv`; con los stubs de 2.14 ese camino ya se ejecuta en el port.
  evidence: lectura de stack sin inicializar (UB en C, igual que en la PS1); puede dejar estado de dibujo dependiente de la pila y romper la captura determinista de 2.15. Comprobación 2.15: las dos corridas de `title` en cada preset (`native-headless` y `native-asan`) dan el mismo SHA-256 de captura y de reloj dentro de cada preset. La captura también coincide entre presets; no se exige igualdad de trazas entre builds. No afecta la captura observada del título; no se modifica `MOV_playMovie`. La lectura sin inicializar sigue pendiente para el video real de la Épica 3.

- source_spec: `docs/implementation-artifacts/spec-2-15-pantalla-de-titulo-en-nativo-headless.md`
  summary: La traza de eventos del reloj de la Escena `title` difiere entre `native-headless` y `native-asan` (SHA-256 `1dec875a…` frente a `befd2a43…`), aunque la captura coincide.
  evidence: cada preset es determinista consigo mismo, pero el tiempo virtual no debería depender del build; candidatos: costos de `DrawSync` que dependen del contenido de paquetes con stack sin inicializar (`DRAWENV` de `MOV_playMovie`) o del layout de memoria. Se resuelve comparando las dos trazas hasta el primer evento distinto (antes de la Historia 3.10, calibración del reloj). Repetición 3.10 (2026-10-24): no reproducida con el árbol actual. Dos corridas en cada uno de `native-headless`, `native-asan` y `native` producen las mismas seis trazas de reloj (`00a77ce8…`) y temporales (`6a3ab8bb…`), además de la captura idéntica. No hay primer evento distinto; no se ha identificado la causa histórica ni corregido el `DRAWENV` sin inicializar. Evidencia y hashes completos: `docs/port/clock-calibration.md`.
- source_spec: `docs/implementation-artifacts/spec-4-1-el-juego-en-wasm-con-su-propio-hilo-y-presentacion.md`
  summary: `scriptStartAnimation`/`scriptSetEntityWalking` llaman `setActiveAnim(0xc)` con un solo argumento, pero la definición consume `animId`; el port hace trap si existe un NPC con `scriptId` 12.
  evidence: asm `scriptStartAnimation` (0x80105540) no carga `a1` antes de `jal setActiveAnim`; `a1` es el residuo de `scriptNPCStartAnimation` (igual a `animationId` si ningún NPC coincide, residuo de `startAnimation` si coincide). Severidad medium sin verificar; se resuelve trazando `a1` en el emulador de referencia (épica 3) o con el compilador matching.
- source_spec: `docs/implementation-artifacts/spec-4-1-el-juego-en-wasm-con-su-propio-hilo-y-presentacion.md`
  summary: con `-fsanitize=function` en `native-asan`, la escena del título (clase B) produjo un solo color en lugar de 256, sin diagnóstico de ASan/UBSan.
  evidence: observado en la iteración 0 de la historia 4.1 (adaptadores manuales, luego revertidos); el control con `-fno-sanitize=function` dio 256 colores. Causa no aislada (maybe-false, medium si es real): repetir con el árbol final y `-fsanitize=function` para ver si persiste; la hipótesis previa es `DRAWENV` sin inicializar en `MOV_playMovie`.

- source_spec: `docs/implementation-artifacts/spec-8-5-entorno-de-testing-en-el-homelab.md`
  summary: Presentación continua en el navegador: con una corrida sin fin el canvas queda en blanco, porque `plat_present` dibuja en el `OffscreenCanvas` del hilo del juego (AD-9) y el navegador solo compone ese frame cuando el hilo vuelve a su bucle de eventos, cosa que no pasa hasta que termina la corrida.
  evidence: Reproducido 2026-10-17 en Chromium con el build web: `?pack=1&frames=300` muestra el título al terminar; `?pack=1&frames=1000000000` sigue en blanco a los 15 s. Los tests no lo detectaron porque leen el framebuffer con `glReadPixels`. Requiere una decisión de arquitectura (por ejemplo, presentar desde el hilo principal con `requestAnimationFrame` leyendo un buffer compartido, o ceder el hilo con JSPI/ASYNCIFY) antes de las historias interactivas de la Épica 4 (4.5 en adelante). Mientras tanto, "Jugar" usa 300 frames.

- source_spec: `docs/implementation-artifacts/spec-3-1-emulador-de-referencia-y-captura-automatica.md`
  summary: Repetir la captura de referencia de `title` con el BIOS real del dueño (`capture.py title --bios <ruta>`, fuera del repo) y registrar en `docs/port/reference.md` si coincide con OpenBIOS o qué difiere (pregunta abierta 3 del PRD).
  evidence: Decisión del dueño (2026-10-17, opción 1B): la historia 3.1 cierra con la referencia OpenBIOS marcada provisional; la corrida con BIOS real depende del dueño. Resuelto el 2026-10-18 con SCPH-1001: `title` coincide; en `newgame` coincide el estado, pero la semilla de `rand` del BIOS real es `0x24040001`, no 0 (`docs/port/reference.md`, "Resultado"). Decisión cerrada por el dueño (spec E3, `spec-e3-semilla-de-rand-del-bios-real.md`): el port y OpenBIOS parcheado usan `0x24040001`; New Game con OpenBIOS parcheado coincide con SCPH-1001 en estado, `rand` y frame. Cerrado.

- source_spec: `docs/implementation-artifacts/spec-3-1-emulador-de-referencia-y-captura-automatica.md`
  summary: Verificar en `tools/port/reference/capture.lua` el efecto real de los inputs por VBlank (pulsación, mantenimiento y liberación en el latch previsto) con una secuencia no vacía.
  evidence: Revisión de 3.1 (medium): `test_capture.py` reemplaza el adaptador Lua por un comentario y la escena `title` usa `inputs = []`, así que borrar `pad.setOverride` no rompe ningún test. Corresponde a la historia 3.3, la primera con inputs.

- source_spec: `docs/implementation-artifacts/spec-e2-retro-a1-gssortot-sin-terminales.md`
  summary: Decidir contra el Emulador de referencia si `ClearOTagR` debe restaurar los paquetes terminales `nop2` → `sys_nop` del original (GP0 `0x80` con `0x80000000, 0, 0, 0x00000002` y cuatro NOP al final de cada OT).
  evidence: `asm/us/main/psyq/libgpu.s` `ClearOTagR` y `asm/us/main/data/psyq/libgpu.data.s:66-84`; el port los omite (`port/psyq/libgpu.c`, comentario de `ClearOTagR`), así que `DrawOTag` no ejecuta esa copia de VRAM ni su costo en `DrawSync`. Puede afectar al bit de máscara y al ritmo; se resuelve en la 3.2 (diff de píxeles) o en la 3.10 (costos).

- source_spec: `docs/implementation-artifacts/spec-2-8-libcd-y-modelo-del-cd-sobre-el-pack.md`
  summary: En el último sector de un archivo, el port copia solo los bytes del archivo; la PS1 copia el sector entero de 2048 B (registrado en la retro de la Épica 2, F4).
  evidence: spec 2.8:135-140 (aprobado en su checkpoint porque el sector entero desborda `MAPHEAD_SCRIPT_BUFFER` en nativo). En la consola ese desborde escribe sobre la memoria vecina, así que el estado del port puede divergir. Se resuelve en la 3.10/3.11: identificar con el Emulador de referencia qué queda después del buffer y si el Juego depende de esos bytes.
- source_spec: `docs/implementation-artifacts/spec-2-5-reloj-virtual.md`
  summary: Los root counters sin IRQ no se reinician al llegar al target con reset-at-target; `GetRCnt` devuelve la cuenta acumulada con wrap de 16 bits (retro de la Épica 2, F6).
  evidence: `port/psyq/libapi.c` (`counter_value` solo hace `& 0xFFFF`; `arm` programa reinicios solo con `mode & 0x10`); `port/psyq/tests/test_clock.c` espera `12500 & 0xFFFF` con target 1000. Hoy `src/` no llama `GetRCnt`. Se corrige con el test cuando la 3.5 (`libsnd`) use los root counters.
- source_spec: `docs/implementation-artifacts/spec-2-12-renderer-software-y-libgpu.md`
  summary: `DrawOTag` con una OT que no termina imprime un aviso y retorna en lugar de usar `PORT_ASSERT` en debug (retro de la Épica 2, F7).
  evidence: `port/psyq/libgpu.c` `DrawOTag` (corte tras 0x100000 paquetes); la convención de invariantes es `PORT_ASSERT` (`port/psyq/port.h`). Agregar el assert y un test de abort la próxima vez que se toque `libgpu`.

- source_spec: `docs/implementation-artifacts/spec-3-2-runner-de-escenas-y-pantalla-de-titulo-exacta.md`
  summary: Paridad general del rasterizador `gpu_soft` con SoftGPU de PCSX-Redux en sala limpia (escenas de prueba renderizadas en el emulador; reglas de bordes e interpolación de color/UV para triángulos y quads arbitrarios), sin leer su código GPL.
  evidence: Decisión del dueño (2026-10-17, opción B empezando por C): la 3.2 solo corrige la regla que hace pasar `title`; las demás Escenas (NFR-8) pueden encontrar otras diferencias del rasterizador.

- source_spec: `docs/implementation-artifacts/spec-3-2-runner-de-escenas-y-pantalla-de-titulo-exacta.md`
  summary: Verificar contra el Emulador de referencia la regla UV de `scan_uv` (`port/backend/gpu_soft/gpu_soft.c`) en primitivas inclinadas, UV decrecientes, winding inverso, recorte y V fraccionario.
  evidence: Revisión de 3.2 (maybe-false, medium sin verificar): la regla se infirió solo del quad del título y se aplica a todos los triángulos texturados; los SHA de VRAM existentes no cambian, pero no tienen referencia de consola. Se resuelve con escenas de prueba renderizadas en PCSX-Redux (parte de la paridad general en sala limpia).

- source_spec: `docs/implementation-artifacts/spec-3-3-inputs-por-vblank-y-comparacion-de-estado.md`
  summary: Validar en `state_vars.txt` que la lectura declarada no exceda el objeto PS1 original (hoy solo se controla el tamaño nativo y los límites de RAM).
  evidence: Revisión de 3.3, hallazgo #4: `config/us/symbols.txt` no registra tamaños; habría que derivarlos de la dirección del símbolo siguiente. Las 15 variables actuales se revisaron a mano.
- source_spec: `docs/implementation-artifacts/spec-3-3-inputs-por-vblank-y-comparacion-de-estado.md`
  summary: Canonicalizar los punteros al área fusionada `TAMER_MODEL_BUFFER` + `MAIN_D_801A8B98` (en nativo se ven como `TAMER_MODEL_BUFFER+0x7800...` y en PS1 como `MAIN_D_801A8B98+...`).
  evidence: Revisión de 3.3, hallazgo #6: ninguna variable actual apunta a esas áreas. Resolverlo cuando una Escena compare un puntero a ellas.

- source_spec: `docs/implementation-artifacts/spec-e3-semilla-de-rand-del-bios-real.md`
  summary: Paridad de píxeles de New Game: `scene_newgame_state` solo informa el diff de imagen; el port difiere de la referencia en 402 píxeles (caja 87..217, 46..121) también con la semilla nueva.
  evidence: Revisión de E3 (blind-hunter y verification-gap). `run.py --state` captura el `ValueError` de imagen y sigue; con OpenBIOS parcheado la referencia ya coincide con SCPH-1001 (`48322f1c…e508`), así que una vez cerrado el diff podría exigirse el frame.

- source_spec: `docs/implementation-artifacts/spec-e3-capturas-de-referencia-mas-rapidas.md`
  summary: Incluir el SHA-256 del binario de PCSX-Redux en `state_fingerprint` para que `--reuse` no acepte referencias de otro emulador.
  evidence: Con `reference_newgame_state --reuse`, reconstruir la imagen local con otro PCSX-Redux mantiene la huella (escena, scripts, símbolos, OpenBIOS) y reutiliza la referencia vieja; en CI lo cubre la clave de caché por `.gitlab-ci.yml`. Requiere cambiar la huella, que la historia excluía.

- source_spec: none
  summary: Descartado (2026-10-18): graphify (`graphifyy==0.9.92`, grafo AST local) como skill de navegación de código para Claude Code y Codex, porque no redujo tokens.
  evidence: Medición con n=1 y `codex-run.sh container`, misma pregunta (callers de `AddPrim` y `addObject`, definición de `GsSortClear`), comparada con `codex_usage.py`. Sin skill: 228k de input (29k sin caché) y 7 llamadas. Con skill: 255k (57k sin caché) y 8 llamadas. Respuestas equivalentes. Codex contrasta las aristas INFERRED con `rg` y termina haciendo el trabajo dos veces. Límites del grafo: no indexa `asm/`, no modela structs de headers y parsea parcialmente unos 26 archivos. Si se reevalúa: medir antes preguntas de impacto multinivel y caminos entre funciones, donde `rg` no alcanza. No usar `graphify install`, `graphify claude install` ni `graphify codex install`: `AGENTS.md` es symlink de `CLAUDE.md` y la sección quedaría duplicada, y el hook PreToolUse gasta tokens. No instalarlo vía `requirements.txt` (archivo de upstream; el volumen `dw_venv` tapa `/dw/.venv`): usar un venv en `/opt/graphify` desde `tools/port/Dockerfile`. Excluir con `.graphifyignore`: `reference/ external/ permuter/ .claude/ _bmad/ docs/ text/ config/`. La implementación descartada estaba en el commit local `703daa2`, ya borrado.
- source_spec: `docs/implementation-artifacts/spec-3-6-xa-y-sectores-form-2.md`
  summary: Verificar contra `StCdInterrupt` del asm USA si, con el anillo STR lleno, la consola descarta sectores en vez de pausar la lectura como hace el port (medium, sin verificar).
  evidence: El port reintenta el mismo LBA y alarga la película; se resuelve leyendo `asm/us/main/psyq/libcd.s` (StCdInterrupt, 800B3468) o con una escena que llene el anillo en la referencia (3.7/3.10).
- source_spec: `docs/implementation-artifacts/spec-3-7-mdec-libpress-y-videos-str.md`
  summary: Redondeo de color del MDEC: cuatro componentes azules de OP1 difieren 5/255 de PCSX-Redux (2318 (144,80), 2587 (224,64), 3439 (176,96), 3453 (176,96)), aceptados como desvío conocido (decisión 5).
  evidence: psx-spx no especifica la precisión fija de YUV→RGB; las variantes probadas sobre los 3636 frames (`build/verification-3-7-gates/`) no cumplen máximo y media a la vez. Se resuelve con documentación del hardware o pruebas en una consola real.
- source_spec: `docs/implementation-artifacts/spec-3-7-mdec-libpress-y-videos-str.md`
  summary: `movie0_skip` vuelve 1 VBlank tarde (123 frente a 122), aceptado con `skip_vblank_delta = 1` hasta la Historia 3.10 (decisión 7).
  evidence: `ClearImage` de 480×480 tras `CdlPause` cuesta 230.464 ciclos en el port frente a 1.107 hasta el retorno original, y `PadRead` ve Start en el VBlank 121 frente a 120 (`build/verification-3-7/report.md`). Criterio agregado a la Historia 3.10 en `epics.md`.

- source_spec: `docs/implementation-artifacts/spec-e3-ritmo-y-texto-sjis-nativo.md`
  summary: Modo acelerado opcional para la versión web.
  evidence: Decisión del dueño (2026-10-23): durante el desarrollo el juego corre siempre a velocidad normal; esta corrección solo ajusta el ritmo por VBlanks.

- source_spec: `docs/implementation-artifacts/spec-e3-ritmo-y-texto-sjis-nativo.md`
  summary: El modelo 3D de Jijimon en `naming` difiere de la referencia en 663 píxeles (hasta 12 niveles RGB555), declarado como excepción de región `[190, 167, 254, 220]`.
  evidence: Con la referencia parcheada para el dithering de texturas planas moduladas, la interfaz coincide exacta y solo queda el modelo. Las magnitudes descartan el dithering; falta investigar el rasterizado de polígonos texturados 3D o la GTE frente a PCSX-Redux (primera escena que compara 3D).
- source_spec: `docs/implementation-artifacts/spec-3-10-calibracion-de-costos-y-ritmo-nativo.md`
  summary: `psyq_memcpy` y `psyq_memset` cobran todo su costo antes de modificar el destino, así que una IRQ despachada durante el avance ve el buffer sin copiar.
  evidence: hallazgo del review 3.10 sin verificar (maybe-false; si es real, medium). Se resuelve buscando callbacks de VSync, CD o SPU que lean un buffer que el juego copia con memcpy/memset en el mismo tramo.

- source_spec: `docs/implementation-artifacts/spec-e3-gate-de-imagen-y-espera-de-audio-en-vsync.md`
  summary: Quitar la contrapresión de audio dentro de `spu_sync` (`port/host/sdl/audio.c`, espera de hasta 100 ms por bloque) y alinear la pared también en los avances de costo de CPU modelada y en las esperas bloqueantes de dispositivo. Hoy es la excepción aceptada de AD-8 (retro de la Épica 3, F3/A3).
  evidence: |
    Dos ensayos en la corrección E3 del 2026-10-26, ambos retirados. Ensayo 1, pausa solo en `VSync`: `CdInit` avanza del VBlank 2 al 12 sin `VSync` y desborda el anillo (`evidence/story-e3/vsync-audio-stop.log`). Ensayo 2, pausa también en esperas de dispositivo: corrige `CdInit`, pero `dw1 --frames 1200` da `overflows=630 underruns=3`, porque `DecDCTvlcBuild` (desde `MOV_playMovie`) cobra 6.742.591 ciclos de CPU modelada, unos 199 ms, entre los VBlanks 356 y 368 (`evidence/story-e3/device-wait-followup.md`, `device-wait-cpu-stop.log`). Con ese ensayo, la captura de `sdl_pacing` tardó 5,225 s frente al límite de 5 s.
    Hay que pausar donde el reloj cobra costo de CPU, fuera de callbacks y de escrituras de registros, y después verificar `sdl_frame0`, `sdl_pacing`, `native_wall_10min` y `--frames 1200` con 0 desbordes. Prioridad baja: con la contrapresión actual no hay desbordes ni resincronizaciones medidos (los underruns de `--frames 1200` se registran aparte). Revisar en la épica 4, que repite el ritmo en web con AudioWorklet.

- source_spec: `docs/implementation-artifacts/spec-e3-ritmo-de-pared-en-diez-minutos.md`
  summary: `dw1 --frames 1200` con `SDL_AUDIODRIVER=dummy` da `overflows=0 underruns=2`; la historia "ritmo y texto SJIS nativo" había registrado `underruns=0`. Las corridas de 10 minutos dan 5 y 6 underruns.
  evidence: Medido el 2026-10-27, determinista en el PC del dueño (tres corridas) y en este servidor (dos corridas). `main` (`0f823f8`) da el mismo valor, así que no lo introdujo la corrección E3 y su origen está entre esa historia y la 3.11. Para resolverlo, bisecar con `--frames 1200` y ubicar los VBlanks de los underruns. Ningún test lo exige hoy: `sdl_pacing` usa carga sintética y `native_wall_10min` no mira underruns. Severidad sin verificar (medium si se oye un corte con un driver real). Revisar junto con el ritmo de audio de la épica 4.
- source_spec: `docs/implementation-artifacts/spec-4-3-seleccion-del-disco-validacion-y-pack-en-el-navegador.md`
  summary: El Web Lock de instancia única (historia 4.4) también debe serializar la construcción y el borrado del Pack en OPFS entre pestañas.
  evidence: `port/web/io_worker.js` usa nombres fijos (`us.pack.tmp`, `us.pack.previous`, `us.pack.sha256.tmp`); dos pestañas que construyen o borran a la vez pueden eliminar o reemplazar archivos de la otra.
- source_spec: `docs/implementation-artifacts/spec-8-1-metricas-automaticas-en-status-md.md`
  summary: Agregar a `status_table.py` un modo de chequeo (por ejemplo `--check docs/STATUS.md`) que falle si el bloque `<!-- status_table:begin/end -->` no coincide con lo que la herramienta genera, y usarlo en `status_table_repo`.
  evidence: Revisión de la 8.1 (blind hunter). Hoy el bloque solo se actualiza si alguien corre `--update`; `status_table_repo` no lo compara, así que `STATUS.md` puede quedar desactualizado sin que falle nada. El chequeo cambia la interfaz de la herramienta, que la historia no pidió. Ojo: las Escenas dependen de `--junit`, así que el chequeo debería ignorar las filas `sin verificar` o correr con los mismos JUnit.

- source_spec: `docs/implementation-artifacts/spec-4-4-pantallas-de-la-shell-web-y-capacidades.md`
  summary: Pausa de audio web resuelta en 4.7: la pausa manual y la pestaña oculta suspenden y reanudan `AudioContext`; el worklet conserva el anillo sin contar underruns.
  evidence: `web_audio` prueba pausa de 30 s, pestaña oculta, reanudación y contadores. El pendiente nativo de `--frames 1200` permanece separado; no se modifican SDL ni sus constantes.

- source_spec: `docs/implementation-artifacts/spec-4-4-pantallas-de-la-shell-web-y-capacidades.md`
  summary: Presentación continua resuelta en la 4.4 con `ImageBitmap`; queda por verificar si hace falta contrapresión (resuelto en 4.5: L4 sin cola; la fuga que reveló obligó a pasar a memoria compartida, donde nada puede encolarse).
  evidence: medium sin verificar. El hilo del juego envía un `ImageBitmap` por frame sin esperar confirmación, así que la cola crece si el hilo principal se bloquea. Se resuelve midiendo memoria y latencia en la prueba L4 de 10 minutos (NFR-2).

- source_spec: `docs/implementation-artifacts/spec-4-5-teclado-y-gamepad.md`
  summary: Chromium crece unos 6 MiB por minuto en la corrida larga; hay que confirmar si se estabiliza.
  evidence: medium sin verificar. `long-chromium.json`: 866 a 933 MiB en 10 minutos, igual con `postMessage` y con `requestAnimationFrame`; Firefox queda plano. Pasa el umbral de 10 %, pero a ese ritmo serían unos 400 MiB por hora. Lo decide una corrida de 60 minutos (`DW1_WEB_LONG_MINUTES=60`) con desglose por proceso; encaja en la L4 de la 5.6.

- source_spec: `docs/implementation-artifacts/spec-4-5-teclado-y-gamepad.md`
  summary: El Renderer WebGL2 de la Épica 5 debe contar con `glReadPixels` por frame: `ImageBitmap` hacia otro hilo pierde memoria en Chromium y `glReadPixels` retiene el hilo del juego en Firefox si el hilo principal se bloquea.
  evidence: Sondas y L4 de la 4.5. A 1× no afecta el ritmo; a escala 4× la lectura mueve 16 veces más datos. Las Design Notes de 4.4 que proponen el camino `ImageBitmap` para la Épica 5 ya no valen; la decisión se toma en la 5.1.

- source_spec: `docs/implementation-artifacts/spec-4-6-remapeo-y-opciones-persistentes.md`
  summary: Resuelto en 4.8: `dwStore` centraliza la base `dw1` v2 y migra por `oldVersion`, conservando `settings` y creando `cards`.
  evidence: `port/web/dev/index.html`; `web_cards` verifica la migración desde v1 y protege una base posterior a v2 sin sobrescribirla. `schema_version` sigue versionando únicamente `PortSettings`.

- source_spec: `docs/implementation-artifacts/spec-4-8-memory-cards-en-el-navegador.md`
  summary: En Chromium, un `put` de 128 KB iniciado solo en `pagehide` no persiste; por eso `flush` corre también en `beforeunload`, y un cierre sin ese evento puede perder la última escritura sin atender (queda el estado anterior).
  evidence: `web_cards` con solo `pagehide`: entrada nula en Chromium y correcta en Firefox (`build/port/remote48-cards.log`). Hipótesis sin verificar: Chromium envuelve los valores grandes en un paso asíncrono. Se resuelve probando con un valor de menos de 64 KB o con una traza de IndexedDB. Severidad low: la ventana es el tiempo entre `commit` y su aviso.

## Pipeline 141: `#play` deshabilitado tras recargar en Firefox (2026-11-01)

`web_disc_real` falló una vez en el job `testing` de CI: tras `page.reload()`, `#play` siguió deshabilitado 5 s en Firefox. La causa no está identificada. No se reprodujo en 6 de 6 repeticiones de Firefox con 2,5 CPU en el PC remoto, donde el botón se habilitó en unos 150 ms. El log de CI no registró `#pack-status` ni `#status`, así que no distingue lentitud de un bloqueo real. El test ahora afirma esos estados antes de `#play`, con 60 s de margen; si reaparece, el fallo mostrará el estado alcanzado. En la 4.8 no reapareció (2026-11-01): 3 pasadas de 20 recargas por navegador con máximo de 169 ms y `web_disc_real` verde, y el test afirma además `#instance` oculto para detectar una espera del Web Lock.

## Pipeline 141: `Target crashed` de Firefox en `web_scene_title_audio` (2026-11-01)

En el reintento del job `testing`, el test pasó en la primera ronda y Firefox se cayó con `Target crashed` en la segunda, dentro de la espera de `Module.finished`. La causa no está identificada. No se reprodujo en 4 de 4 repeticiones con 2,5 CPU en el PC remoto; el muestreo cada 20 s mostró 0 KB en `/dev/shm` y un pico de 1,8 GB de RSS, así que no hay evidencia de que falte `/dev/shm`. El job no conserva volcados ni el estado de memoria del runner: si reaparece, hay que capturarlos antes de descartar un fallo del port.


## Historia 4.9: medición offline y activación (2026-11-02)

El bucle de 20 recargas por navegador registra aislamiento, espera del Web Lock,
estado del Pack, error y tiempo hasta «Jugar», con límite total de 5 s, sin reintentos.
La pasada final midió máximos de 352 ms en Chromium y 340 ms en Firefox.
Los JSON y la validación final están en `evidence/story-4-9/`. La metadata opcional
(`version.txt` y fixture) ya no forma parte del camino que habilita «Jugar»; una
prueba mantiene esa respuesta pendiente mientras construye el Pack y habilita el botón.
Esto elimina esa dependencia de red, pero no demuestra la causa del incidente de
Firefox del pipeline 141; ese incidente conserva su estado de causa no identificada.

Durante la implementación se reprodujo en Chromium un worker instalado que recibía
`activate` pero cuya promesa `skipWaiting()` no terminaba. Cambiar solamente el orden
de `registration.update()` no lo resolvió: fallaron 8 de 12 casos dirigidos al omitir
esa comprobación con un worker esperando. La instrumentación JavaScript no mostró
fetches pendientes; activar el tracing del navegador cambió el comportamiento, por
lo que esas pasadas no se usan como evidencia de corrección.

El Launcher ahora consume también los cuerpos de metadata con respuesta no exitosa
y espera a que terminen sus lecturas iniciales antes de solicitar activación; «Jugar»
no espera ni esa metadata ni el service worker. Después pasaron los 12 casos dirigidos
sin instrumentación, incluyendo la siguiente carga offline. La relación con el estado
interno de reposo de Chromium es una hipótesis, no una causa demostrada. La validación
final está en `evidence/story-4-9/`. No hay reintentos automáticos de Playwright ni
ampliación del límite de «Jugar».

La regresión general de esta historia se superpuso por error con pruebas de título
y audio reales dentro del contenedor limitado a 2,5 CPU. Fallaron una aserción de
resincronización de audio de Firefox y el audio del arranque normal de Chromium.
Los resultados originales se conservan en `evidence/story-4-9/`. Audio pasó sus
32 casos al ejecutarse solo (246,42 s), sin cambios de código, límites ni aserciones.
La contención sigue siendo una hipótesis; esta observación no explica los fallos
históricos del pipeline 141.
La comprobación aislada del arranque normal del título pasó después en Chromium
y Firefox (2/2, 4,7 min). Se conserva el fallo concurrente como riesgo pendiente;
no se declara verde aquella pasada general. Con esta cuota, ejecutar las suites
sensibles al reloj en serie.

El segundo arranque de `web_offline_real` mostró que, en Chromium, `Worker.terminate()` no libera a tiempo el handle de OPFS de un worker bloqueado en `Atomics.wait`, y abrir el Pack fallaba tras dos recargas seguidas. La Shell ahora pide un cierre explícito y el worker cierra el handle antes de terminar. No hay evidencia de que explique el `#play` deshabilitado del pipeline 141, que fue en Firefox y antes de arrancar el Juego; si reaparece, el JSON y los asertos de `#status` deben distinguirlo.

## Historia 4.10: transferencia inicial real (Épica 7)

- source_spec: `docs/implementation-artifacts/spec-4-10-checks-del-build-web.md`
  summary: nginx de testing no comprime el programa. Configurar y verificar compresión en el deploy de la Épica 7; el check estático mide Brotli calidad 11, no los bytes transferidos por HTTP actualmente.
  evidence: `port/web/testing/nginx.conf`; `tools/port/ci/size_check`.

- source_spec: `docs/implementation-artifacts/spec-4-10-checks-del-build-web.md`
  summary: La instalación de `sw.js` vuelve a descargar el programa en la primera visita (`cache: reload`). Evitar esa descarga duplicada y medir la transferencia real en la Épica 7.
  evidence: `port/web/sw.js`, instalación con `cache.addAll`; el check de primera carga suma una sola copia comprimida de cada entrada de `FILES` y `version.txt` opcional.

## Verificación final 4.10: fallo no reproducido de `web_settings` (2026-11-04)

El dueño informó un fallo de `web_settings` a los 159 s en la suite completa
serial, con builds frescos y `DW_IMAGE=dw-port:remote`. El caso, navegador y
diagnóstico de esa ejecución no están identificados en el informe disponible.
La única ejecución solicitada dentro de este contenedor,
`ctest --preset web -R '^web_settings$' --output-on-failure`, pasó en 157,08 s:
38/38 casos, 19 de Chromium y 19 de Firefox, sin reintentos ni cambios de
aserciones o timeouts. Evidencia: `evidence/story-4-10/web-settings-review.txt`
y `evidence/story-4-10/web-settings-review-details.txt` (salida completa por caso).

La causa sigue sin identificar. Esta pasada aislada no demuestra que el fallo
sea ajeno al diff ni permite atribuirlo a contención o al navegador. Los tests
`settings.spec.cjs`, su helper `input_helpers.cjs` y la Shell `port/web/dev/`
no tienen cambios en esta historia; los cambios compartidos de configuración
añaden la autorización del puerto 9 para el test negativo de red. Si reaparece,
conservar la salida del caso fallido y el diagnóstico del navegador para
determinar su relación con la historia. El incidente queda pendiente.

## Historia 6.9: velocidad del playtest headless (2026-11-11)

- source_spec: `docs/implementation-artifacts/spec-6-9-playtest-automatico-grabador-bot-y-soak.md`
  summary: Resuelto por la historia 6.11: `native-headless-release` usa `-O2 -g`, conserva `-finstrument-functions` y compara su digest con Debug.
  status: resolved
  evidence: el headless Debug corre a 72 VBlanks/s (1,2× tiempo real); 20 horas virtuales necesitan unas 17 horas de pared por build.

## Historia 6.11: IDCT del MDEC (2026-11-12)

- source_spec: `docs/implementation-artifacts/spec-6-11-build-optimizado-para-jugar-ci-y-soak.md`
  summary: Optimizar la IDCT de `port/backend/mdec.c` (precalcular la tabla escalada, evitar aritmética de 64 bits en i686) conservando la salida bit a bit.
  evidence: gprof del build optimizado sobre los primeros 12.000 VBlanks del smoke: `read_block`/`idct` 41% y `mdec_out` 13% del tiempo.

## Historia 6.11: `web_scene_title_audio` diverge del PCM nativo (2026-11-12)

- source_spec: `docs/implementation-artifacts/spec-6-11-build-optimizado-para-jugar-ci-y-soak.md`
  summary: El PCM del worklet web difiere del nativo a partir del byte 22.733.052 (frame estéreo 5.683.263, sobre 51.369.620 bytes), igual en Chromium y Firefox. Es previo a la 6.11: el test solo corre en el job `testing` y pasó por última vez en el pipeline 148 (`07c27f1`). Bloquea el deploy de testing, por lo que pasa a la Historia 6.10.
  status: closed (Historia 6.10, sin commit aún; causa y corrección en `docs/port/triage.md`, fila 2)
  evidence: corrida serial en docker-dev con `ctest --preset web -R "^web_scene_title_audio$"`; `build/port/web/title-audio-{chromium,firefox}.json` con `underruns=0` y `overflows=0`. `scene_title_audio_compare` nativo contra Redux pasa.

## Historia 6.11: cuelgue en el VBlank 34.200 del benchmark extendido (2026-11-12)

- source_spec: `docs/implementation-artifacts/spec-6-11-build-optimizado-para-jugar-ci-y-soak.md`
  summary: En la muestra extendida a 60.000 VBlanks, el bot deja de recibir frames durante 30 segundos virtuales en el mismo VBlank 34.200, en Debug y en el optimizado. Es candidato de triage para la Historia 6.10.
  status: closed (Historia 6.10, sin commit aún; no era un cuelgue sino una pausa legítima, `docs/port/triage.md`, fila 1)
  evidence: reproducciones e inputs en `build/port/verification-6-11/benchmark-soak/` (privado, no versionado).

- 2026-11-20 (6.17, decisión del dueño): fila 17 de `docs/port/triage.md`. El build Debug (-O0) dibuja distinto que release y ASan desde el VBlank 166.997 de `playtest_murd_battle_1021`; se reproduce con `entityCheckCollision` a -O0. Historia aparte: comparar la lista de primitivas de los dos builds en ese VBlank.
- 2026-12-19 (6.10, decisión del dueño): fila 18 de `docs/port/triage.md`. En web (Chromium y Firefox) el dibujo del compañero diverge de nativo desde el VBlank 117.574 de `playtest_battle_first_1004`; `web_battle` compara hasta el 117.540. Va a la Historia 6.18 junto con la fila 17 (mismo síntoma: cambia lo dibujado en combate, no la lógica).
- source_spec: `docs/implementation-artifacts/spec-6-18-dibujo-del-companero-en-combate.md`
  summary: Unificar los parámetros de `src/` que una unidad declara `int32_t` y la definición recibe en 8 o 16 bits (unas 60 funciones). Los retornos ya están corregidos (triage 44) y los vigila `return_types`.
  evidence: Clang supone que quien llama ya extendió el valor, así que solo importa si alguien pasa un valor fuera de rango; la PS1 lo recorta. Escaneo del AST del 2026-12-29, sin divergencias observadas: siete arranques de Escena dan los mismos digests en release y ASan.
- source_spec: `docs/implementation-artifacts/spec-6-18-dibujo-del-companero-en-combate.md`
  summary: Verificar contra PCSX-Redux que la secuencia de combate de `playtest_murd_battle_1021` (o una Escena equivalente) coincide con los digests regenerados en la Historia 6.18 (comportamiento de Debug, `entityCheckCollision` con retorno `int16_t` con signo).
  evidence: Los digests se regeneraron con el asm de la PS1 como única evidencia (`asm/us/main/map.s`, 0x800D4814, `sll/sra 16`); la revisión de la 6.18 marcó la hipótesis sin cotejar con el emulador (CLAUDE.md regla 8). Severidad medium, sin verificar.

- source_spec: `docs/implementation-artifacts/spec-6-15-arranques-lejos-del-boot.md`
  summary: El soak no visita el overlay EVL (tampoco TRN en la tanda corta); falta una grabación que llegue ahí.
  evidence: `evidence/story-6-15.log`, 30 corridas: solo BTL, MOV, SHOP y MURD.
- source_spec: `docs/implementation-artifacts/spec-6-16-bot-con-objetivos.md`
  summary: Los modos `battle`, `menus`, `care` y `npc` del bot no tienen una prueba que confirme su efecto en el juego real.
  evidence: `playtest_bot` fuerza `explore` y los tests L1 comparan contra las constantes del propio bot; un botón mal asignado pasaría todas las pruebas. `docs/port/playtest.md` marca esos controles como hipótesis. Lo resolvería un escenario determinista por modo que compruebe el efecto (menú abierto, ítem usado, combate terminado).
- source_spec: `docs/implementation-artifacts/spec-6-18-dibujo-del-companero-en-combate.md`
  summary: `renderCardCount` y `renderEvoChartDetail` (`src/main/game_menu.c`) llaman a `renderString` sin el noveno argumento (la sombra del texto); en el port vale lo que haya en la pila.
  evidence: Escaneo de todas las llamadas del AST del 2026-12-29 (12.497): son las únicas que quedan con argumentos de menos. En la PS1, `renderCardCount` guarda `ra` en ese lugar de la pila (distinto de cero: con sombra). Solo cambia el dibujo de esos textos.

- source_spec: `docs/implementation-artifacts/spec-10-7-rediseno-del-shell.md`
  summary: El gamepad no abre ni recorre los menús de la Shell (pausa, partidas, opciones).
  evidence: `inputControls` solo publica los botones al Juego; `setMenu` se llama desde teclado, mouse y el botón atrás.

- source_spec: `docs/implementation-artifacts/spec-12-1-guia-de-evoluciones.md`
  summary: Probar que F9 y F10 no abren su panel cuando están asignadas a un botón del Juego.
  evidence: La guarda `'F10' in keys` no tiene prueba, igual que la de F9, que es anterior a esta historia.

- source_spec: `docs/implementation-artifacts/spec-12-2-digimon-de-la-ciudad.md`
  summary: Dibujar para el port el mapa de zonas de la historia 12.2 y marcar en él dónde falta gente.
  evidence: El criterio original lo pide; el dueño pidió la lista y se entregó sin mapa.

- source_spec: `docs/implementation-artifacts/spec-12-2-digimon-de-la-ciudad.md`
  summary: Comprobar en el Juego las pistas de los 50 Digimon, empezando por los cinco «sin confirmar».
  evidence: Los textos salen de una guía externa; las marcas y zonas sí se comprobaron contra el Juego.
