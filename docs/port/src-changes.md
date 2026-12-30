# Cambios en `src/` respecto de upstream

Registro de todo cambio del port en archivos de upstream (`src/`, `include/`, `config/`, `mk/`,
`Makefile`). Cada cambio va detrás de `#ifdef DW1_PORT` y no altera el build PS1
(regla 2 y 3 de `CLAUDE.md`).

| Fecha | Archivo | Función / símbolo | Motivo | Historia | Verificación |
|---|---|---|---|---|---|
| 2026-10-11 | `include/dw/main.h` | `GENERAL_BUFFER`, `TEXTURE_BUFFER`, `BOSS_EFE_TMD_BUFFER` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1); `overlay_probe` (`ENDI_FADE_CLUT_BUFFER`, `ARRAY_SECTION_START`, `BOSS_EFE_TMD`) |
| 2026-10-11 | `include/dw/vs.h` | `VS_FINISHER_TIM`, `VS_FINISHER_MODEL`, `VS_CONFUSION_MODEL`, `VS_STUN_MODEL`, `VS_BUFF_MODEL` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/main/btl.c` | `BTL_FINISHER_TIM`, `BTL_FINISHER_MODEL`, `BTL_CONFUSION_MODEL`, `BTL_STUN_MODEL`, `BTL_BUFF_MODEL` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/std/std_setup.c` | `STD_FINISHER_TIM`, `STD_FINISHER_MODEL`, `STD_CONFUSION_MODEL`, `STD_STUN_MODEL`, `STD_BUFF_MODEL` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/std/std_hud.c` | `STD_TMD_BUFFER` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/vs/vs_hud.c` | `VS_TMD_BUFFER` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/murd/murd.c` | `MURD_ORDERING_TABLE_0` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/evl/evl.c` | `EVL_MMD_BUFFER` (entero: guarda el puntero nativo) | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1); `overlay_probe` (`MAIN_D_801349E4`) |
| 2026-10-11 | `src/dooa/dooa.c` | `DOOA_MMD_BUFFER`, `DOOA_SHARD_BUFFER` (enteros) | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/dooa/dooa.c` | `DOOA_ORDERING_TABLE_0`, `DOOA_ORDERING_TABLE_1` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1) |
| 2026-10-11 | `src/main/utils2.c` | `shop_START` | Dirección PS1 fija usada como puntero: pasa a `PS1_RAM_ADDR()` (arena, AD-4) | 2.4 | L0a; `ps1_literals.py` (literales de la rama del port = rama PS1); `overlay_probe` (`REL_BIN_OFFSETS[10]`) |
| 2026-10-11 | `src/main/utils2.c` | `btl_START` … `vs_START` (15 `extern char <ovl>_START[]`) | Símbolos del linker script PS1: pasan a `#include <dw1_overlay_starts.h>`, generado de `config/<version>/overlay.ld` (direcciones en la arena) | 2.4 | L0a; `test_ovl_starts.py`; `overlay_probe` (las 16 entradas de `REL_BIN_OFFSETS`) |
| 2026-10-11 | `src/main/efe.c` | `MAIN_D_8012342C` | `char[16]` con 16 caracteres y sin terminador: en la PS1 el `EFEDAT_CD_LOCATION` en cero que sigue cierra el string de `strcpy`; en el port pasa a `char[17]` | 2.6 | L0a; `frame0` bajo ASan (antes: `global-buffer-overflow` en `findEFEDATFile`) |
| 2026-10-16 | `src/main/main.c` | `runLandingScreen` | Una llamada `port_scene_mark("runLandingScreen")` con declaración local, para capturar el display desde el Host tras la primera entrada al título | 2.15 | L0a; `make compare`; escena `title` nativa y ASan/UBSan determinista |
| 2026-10-23 | `src/main/file_queue.c` | `addFileReadRequest` | Las cargas por nombre (`addFileReadRequestPath`: overlays asíncronos de entrenamiento, batalla y final) pasan `loc = NULL` con `size = -1`. La PS1 lee la RAM en 0 y el tick reemplaza `pos` al buscar el archivo; en el port era un segfault al tocar una máquina del gimnasio. Solo copia `*loc` si no es NULL | Corrección E3 | L0a; `make compare`; `overlay_probe` (`path_request=OK`; sin el cambio, segfault) |
| 2026-10-23 | `src/main/btl.c` | `handleBattleStart` | En las batallas predefinidas (la primera contra Agumon), el bucle que esconde a los NPC no presentes desreferencia `ENTITY_TABLE[i]` sin mirar NULL. La PS1 lee la RAM cerca de 0 y luego `isInvisible(NULL)` saltea el slot; en el port era un segfault. Saltea antes los slots vacíos | Corrección E3 | L0a; `make compare` |
| 2026-11-11 | `src/main/script_textbox.c` | `drawString2` (`adv`) | En USA, un espacio de ancho completo (`0x4081`) suma `adv` sin asignarlo. Como primer glifo de una llamada lee un valor sin inicializar: en la PS1 un registro, en el port basura de pila distinta en cada build, y `native-headless` divergía de `native-asan` desde el VBlank 8.640 del playtest (36 píxeles). El port inicializa `adv = 0xc`, una celda, como el rectángulo de 12×12 que limpia [hipótesis: 0 y 12 dan el mismo digest en esa corrida; sin verificar contra PCSX-Redux] | 6.9 | L0a; `make compare`; bisección por archivo con `-ftrivial-auto-var-init`; digest del playtest semilla 1 igual en `native-headless` y `native-asan` |
| 2026-11-15 | `src/main/particle.c` | `tickHealingParticles` (`512 / (i * 13 / 4)`) | Con `i = 0` el divisor es 0. El `div` de la PS1 no genera excepción (el original no tiene chequeo: `asm/us/main/matchings/particle/tickHealingParticles.s`) y deja LO = -1 para un dividendo positivo; en x86 es SIGFPE. El port suma -1 en ese caso. Fallo del soak (semillas 1, 2 y 3: señal 8 / UBSan `division by zero`) | 6.10 | L0a; `preproc_check`; test `playtest_healing_div0` |
| 2026-11-15 | `src/main/game_menu.c` | `EVO_CHART_BOX_COUNT` (tamaño de `EVO_CHART_BOXES`) | Los dos bucles del gráfico de evolución llegan a `i < 0x3e` (62) sobre un arreglo de 61. En la PS1 la entrada 62 son los primeros 8 bytes de `MAIN_D_8012472C` (siguiente símbolo, `0x8012472C`); en el port era una lectura fuera del arreglo (ASan, semilla 4). El arreglo pasa a 62 entradas con esos bytes | 6.10 | L0a; `preproc_check`; test `playtest_evo_chart_oob` (ASan) |
| 2026-11-15 | `src/main/game_menu.c` | `EVO_CHART_BOXES` (entrada 62) | Entrada extra con los primeros 8 bytes de `MAIN_D_8012472C`, que en la PS1 leen los bucles de `0x3e` | 6.10 | L0a; `preproc_check`; test `playtest_evo_chart_oob` (ASan) |

## Historia 4.1: ABI directas para WASM

Todos estos bloques usan `DW1_PORT && !DW1_ABI_AUDIT`; la macro de auditoría
permite reproducir las declaraciones PS1 en el inventario. Las llamadas indirectas
se conservan y usan `EMULATE_FUNCTION_POINTER_CASTS`, sin adaptadores en el juego.
Las macros de aridad eliminan solo argumentos que la definición no recibe.

`handlePraiseScold(partnerState)` conserva a0: en el asm de
`partnerTickPraiseScold`, la rama de estado 2 llega a `jal handlePraiseScold`
(0x800DDE34) sin modificar a0 desde la entrada. `tickCameraMoveTo` devuelve
`checkCameraMovement`: el asm termina con un salto directo a esa función
(0x800D88F4), conservando su v0 de retorno.

| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `include/dw/world_object.h` | `removeObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `removeObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `addObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `BTL_initializeFinisherChargeup` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `BTL_addBuffRingsEffect` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `BTL_addAuraProjectile` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_main.c` | `removeBuffModelObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/btl/battle_setup.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dget/dget.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dget/dget.c` | `showTextboxReady` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dooa/dooa.c` | `setEFEFlashOffset` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dooa/dooa.c` | `waitForDeathMapLoading` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dooa/dooa.c` | `fadeoutCLUT1` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/dooa/dooa.c` | `DOOA_storeDigimonY` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/evl/evl.c` | `fadeoutCLUT1` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/evl/evl.c` | `fadeoutCLUT2` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/battle_ui.c` | `BTL_tickBattleEndText` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/btl.c` | `initializeBuffModelObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/evl.c` | `loadMapSounds2` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/evl.c` | `isSoundLoaded` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/evl.c` | `loadVLALL` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/fish.c` | `triggerSeadramonCutscene` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/game_menu.c` | `activateMedalTexture` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/inventory.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `checkFishingMap` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `BTL_addBuffDiskEffect` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `MemCardInit` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `MemCardStart` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `initializeMusic` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/main.c` | `memcpy` (declaración en `initializeLoadedMap`) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/map.c` | `checkFishingMap` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/map.c` | `tickCameraMoveTo` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/map.c` | `tickCameraMoveTo` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/map.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `handleSpecialEvolutions` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `handlePraiseScold` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `loadMapSounds2` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `isSoundLoaded` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | `loadMapSounds` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/partner.c` | llamada a `handlePraiseScold` | Pasar `partnerState` consumido, verificado en asm | L0a, `make compare`, enlace WASM |
| `src/main/script_interp.c` | `port_script_animation_residue` | Reconstruir el byte de a1 que consume `setActiveAnim` tras `scriptNPCStartAnimation` | Asm de las llamadas, `startAnimation`, `setupModelMatrix` y `ScaleMatrix`; sonda de referencia en `setActiveAnim` |
| `src/main/script_interp.c` | `scriptSetDigimon` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/script_interp.c` | `setupMap` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/tamer.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/tamer.c` | `getEntityScreenPos` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/tamer.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/main/ui.c` | `playSound` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/murd/murd.c` | `waitForDeathMapLoading` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/murd/murd.c` | `fadeoutCLUT1` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/std/std_main.c` | `STD_addWinScene` | Ajustar aridad a la definición; solo elimina argumentos no consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/std/std_setup.c` | `readFile` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_brain.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_def.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_hp.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_hud.c` | `worldPosToScreenPos` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_mp.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_off.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_reward.c` | `createMenuBox` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn/trn_speed.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn2/trn2_hud.c` | `worldPosToScreenPos` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/trn2/trn2_mp.c` | `checkCameraMovement` (retorno) | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/vs/vs_hud.c` | `addObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/vs/vs_hud.c` | `removeObject` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |
| `src/vs/vs_scene.c` | `readFile` | Corregir declaración/retorno de llamada directa para wasm-ld, conservando parámetros consumidos | L0a, `make compare`, enlace WASM fatal |

## Historia 3.3: búsqueda de Jijimon con slots vacíos

`src/shop/script_menu.c`: las tres búsquedas de `ENTITY_TABLE[i]->type == 0x75`
comprueban NULL solo bajo `DW1_PORT`. New Game deja los slots 3..9 en NULL; el original
lee RAM en la dirección 0 y el nativo disparaba UBSan en `setupNewGameDialogueBox`.
La sonda del emulador fijado con OpenBIOS observó `Entity.type` en RAM[0] = 0 al primer
`VSync` (`build/reference/null-probe/log.txt`). El build PS1 conserva la expresión original.
La referencia sigue siendo provisional respecto del BIOS real del dueño.

`NAMING_CTRL_BOXES` agrega dos shorts solo bajo `DW1_PORT` para representar la lectura
contigua de `NAMING_ROLLOVER_CHARS[0..1]` que hace `renderNamingBox` en el original.
ASan detectó la lectura fuera del array de 10 elementos al entrar al selector de
nombres. Se verificaron los valores `0x8000, 0x8000` y la contigüidad en
`asm/us/main/shop/script_menu.data.s` (`0x801307A0..A2`), y la lectura en
`asm/us/shop/script_menu.s:renderNamingBox`. No cambia el array del build PS1.

| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `src/shop/script_menu.c` | `NAMING_CTRL_BOXES` (12 shorts) | Dos shorts finales con `NAMING_ROLLOVER_CHARS[0..1]` para la lectura contigua de `renderNamingBox` | L0a; `make compare`; ASan en el selector de nombres; `script_menu.data.s` `0x801307A0..A2` |
| `src/shop/script_menu.c` | `setupNewGameDialogueBox` | Saltear `ENTITY_TABLE[i]` NULL al buscar a Jijimon (`type == 0x75`) | L0a; `make compare`; UBSan en New Game; sonda `null-probe` |
| `src/shop/script_menu.c` | `setupNameSelectorBox` | Saltear `ENTITY_TABLE[i]` NULL al buscar a Jijimon (`type == 0x75`) | L0a; `make compare`; sonda `null-probe` |
| `src/shop/script_menu.c` | `setupNameDisplayBox` | Saltear `ENTITY_TABLE[i]` NULL al buscar a Jijimon (`type == 0x75`) | L0a; `make compare`; sonda `null-probe` |

## Historia 3.3: áreas de modelos y escritura en RAM baja

`src/main/main.c` conserva bajo `DW1_PORT` una única área de `0xe000` bytes para
`TAMER_MODEL_BUFFER` y el área que comienza a `+0x7800`. `MAIN_D_801A8B98` apunta a
esa segunda parte; `src/vs/vs_hud.c` adapta su declaración solo para el port.
`BOYS.MMD` ocupa 57036 bytes, más que los `0x7800` del primer array. En el original,
`config/us/symbols.txt` fija las direcciones `0x801A1398`, `0x801A8B98` y el siguiente
objeto `MAP_COLLISION_DATA` en `0x801AF398`: ambos espacios forman un bloque contiguo.
El layout de datos de `asm/us/main/data/` y las referencias a ambos buffers se
conservan; los arrays del build PS1 mantienen su tamaño original.

`src/main/overworld.c:clearMapDigimon` pone a cero `isOnMap` de la entidad sobre la
arena PS1, después de borrar el slot. El asm original almacena NULL en
`ENTITY_TABLE[i+2]` (`800B64C4`), lo vuelve a cargar (`800B64C8`) y escribe el byte
`0x34` a través de ese cero (`800B64D0`). El cambio traduce esa escritura a la RAM
baja del port; no accede al objeto que ocupaba antes el slot ni omite el efecto.
La expresión original permanece en la rama PS1.

`renderMapOverlays` omite primero `currentFrame == -1` bajo `DW1_PORT`.
El asm (`800B4480..44B8`) lee antes `animSprites[-1]` y luego salta incondicionalmente
ese objeto cuando el frame es -1. La comprobación previa evita el acceso
fuera del array detectado por UBSan sin cambiar qué objetos se dibujan. Se adelanta
también el wrap a cero de `currentFrame >= 8`: los dos caminos del asm
(`800B46A8..46C8`, `800B471C..4738`) descartan esa lectura de índice 8 y siempre
escriben cero. Las expresiones originales se conservan intactas en PS1.

`script_interp.c` reconstruye el segundo argumento de `setActiveAnim`, que el
original no prepara después de `scriptNPCStartAnimation` (`80105538..5544` y
`801054C4..54D0`). Sin NPC coincidente, a1 conserva la animación; con offset de
animación cero, `startAnimation` deja a1=0 (`800C1A48`). En el resto de casos,
la última llamada a `setupModelMatrix` pasa la escala del último hueso a
`ScaleMatrix` (`800C19E0`), cuya implementación (`8009B0C0..B1F4`) no cambia a1.
El port usa el byte bajo de la dirección original dentro del heap PS1, traduciendo
el puntero de la arena, y mantiene un trap para almacenamiento fuera de ella.
Las dos llamadas y la declaración PS1 se conservan bajo la rama sin `DW1_PORT`.
Una sonda en `setActiveAnim` del original observó a0=12, a1=0x801D9548
(byte 72, igual al primer caso nativo), seguido de 0x801D9EB8 y 0x801D86B8
(byte 184): `build/reference/animation-check/run-1.log`.


`mov.c:MOV_playMovie` inicializa a cero el `DRAWENV` local solo en el port.
El asm reserva ese objeto en sp+0x40 y lo pasa a `PutDrawEnv` en `800108A4`
sin inicializarlo. En ASan, sus bytes indeterminados activaban `isbg` con un
rectángulo que alcanzaba toda la VRAM, incluyendo las texturas del título.
Un watchpoint en VRAM[0][768] localizó la primera escritura en `PutDrawEnv`
desde esa llamada (`build/title-watch.log`). La inicialización evita ejecutar
comandos GPU derivados de memoria indeterminada; la rama PS1 conserva la
declaración original. `scene_title` y `scene_title_compare` pasan también en
ASan, con cero píxeles RGB555 distintos respecto de la referencia.


| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `src/main/main.c` | `TAMER_MODEL_BUFFER` / `MAIN_D_801A8B98` | Una sola área de `0xe000` bytes para las dos áreas contiguas del original (`BOYS.MMD` ocupa 57036 bytes) | L0a; `make compare`; ASan; `config/us/symbols.txt` |
| `src/vs/vs_hud.c` | `MAIN_D_801A8B98` (declaración) | Declarar el puntero a la segunda parte del área de `main.c` | L0a; `make compare` |
| `src/main/overworld.c` | `renderMapOverlays` (`startFrame == -1`) | Omitir antes el objeto con frame -1 para no leer `animSprites[-1]` | L0a; `make compare`; UBSan; asm `800B4480..44B8` |
| `src/main/overworld.c` | `renderMapOverlays` (wrap de `currentFrame`, camino 1) | Pasar a cero `currentFrame >= 8` antes de leer el índice 8 | L0a; `make compare`; UBSan; asm `800B46A8..46C8` |
| `src/main/overworld.c` | `renderMapOverlays` (wrap de `currentFrame`, camino 2) | Pasar a cero `currentFrame >= 8` antes de leer el índice 8 | L0a; `make compare`; UBSan; asm `800B471C..4738` |
| `src/main/overworld.c` | `clearMapDigimon` | Escribir `isOnMap = 0` en la RAM baja de la arena PS1, como la escritura a través de NULL del original | L0a; `make compare`; asm `800B64C4..64D0` |
| `src/main/script_interp.c` | `scriptSetEntityWalking` | Pasar a `setActiveAnim` el residuo de a1 reconstruido por `port_script_animation_residue` | L0a; `make compare`; `animation-check/run-1.log` |
| `src/main/script_interp.c` | `scriptStartAnimation` | Pasar a `setActiveAnim` el residuo de a1 reconstruido por `port_script_animation_residue` | L0a; `make compare`; `animation-check/run-1.log` |
| `src/mov/mov.c` | `MOV_playMovie` (`DRAWENV draw`) | Inicializar a cero el `DRAWENV` local que el original pasa sin inicializar a `PutDrawEnv` | L0a; `make compare`; `scene_title` y `scene_title_compare` en ASan; `title-watch.log` |

## Historia 3.7: espera de DMA MDEC

`src/mov/mov.c`: bajo `DW1_PORT` se incluye el reloj del port y se llama
`clock_advance(CLOCK_MOVIE_FLIP_POLL_CYCLES)` dentro de `MOV_waitForFlip` (constante centralizada en `clock_costs.h` por 3.10, aún hipotética). Permite despachar las
terminaciones asíncronas de `DecDCTout` y sus callbacks de slices. La rama
PS1 mantiene exactamente el bucle original. El inventario `isr_spins.tsv`
retira esa fila porque el bucle ya contiene una llamada explícita.
Costes sin calibrar: [mdec.md](mdec.md), historia 3.10.

| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `src/mov/mov.c` | `#include` de `port/psyq/clock.h` | Declarar el reloj del port para los bloques de `mov.c` | L0a; `make compare` |
| `src/mov/mov.c` | `MOV_waitForFlip` | `clock_advance(CLOCK_MOVIE_FLIP_POLL_CYCLES)` en el bucle de espera | L0a; `make compare`; escenas `movie0` y `movie0_skip` |

### Historia 3.10: CPU de búsqueda de archivos

`src/main/file.c`: `lookupFileTable` suma bajo `DW1_PORT` el trabajo de CPU
del recorrido de la tabla (86 ciclos fijos y 22 por entrada examinada). Los
costos de `strrchr`/`strcmp` se contabilizan en sus propias implementaciones.
El conteo se obtiene del asm USA y se contrasta con el probe de Redux
`build/calibration/lookup-cpu-probe`; no cambia el recorrido ni los datos.

`src/mov/mov.c`: el sondeo fallido de `MOV_readFrame` suma bajo `DW1_PORT`
16 ciclos de CPU entre llamadas a `StGetNext` (ocho instrucciones RAM del
asm USA). `StGetNext` cobra sus propios 38 ciclos medidos; no se salta al
siguiente sector ni se cambia el latch del pad.

| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `src/main/file.c` | `#include` de `port/psyq/clock.h` | Declarar el reloj del port para los bloques de `file.c` | L0a; `make compare` |
| `src/main/file.c` | `lookupFileTable` (costo fijo) | Cobrar los 86 ciclos fijos del recorrido de la tabla | L0a; `make compare`; `lookup-cpu-probe` |
| `src/main/file.c` | `lookupFileTable` (costo por entrada) | Cobrar 22 ciclos por entrada examinada | L0a; `make compare`; `lookup-cpu-probe` |
| `src/mov/mov.c` | `MOV_readFrame` | Cobrar 16 ciclos de CPU por sondeo fallido entre llamadas a `StGetNext` | L0a; `make compare`; escenas `movie0` y `movie0_skip` |

### Historia 3.10: trabajo de CPU entre llamadas de carga de audio

`src/main/sound.c`, `initializeMusic`: los bloques `DW1_PORT` cobran el
trabajo propio entre ResetCallback, SsInit, SsSetTableSize, SsSetTickMode,
las dos lecturas VHB y SsStart (9/4/10/4/10/16/10 ciclos). Las cifras
salen del asm USA y de `tick-mode-probe`; no dependen de la escena.
`src/main/file.c`, `readFile` y `readFileSectors`: 10 ciclos entre CdRead
y CdReadSync, correspondientes al retorno, la rama y la llamada del
original. Se descuentan del cobro previo de readFile para conservar la
cantidad y corregir el orden. `readFile` separa además 18 ciclos de entrada,
14 antes de cada CdControl y 21 antes de CdRead. `readVHBFile` conserva
el orden observado de sus seis intervalos propios (29/6/24/19/8/4 ciclos)
y 18 de retorno; `SsUtGetVBaddrInSB` cobra sus 40 ciclos dentro de libsnd.
Evidencia: `file-probe`, `vhb-tail-probe` e `intro-music-spans`. Todos los
bloques nuevos están bajo DW1_PORT. `resume69-matching.log` confirma
`Compiled binaries match with target binaries`.

| Archivo | Bloque / símbolo | Motivo | Verificación |
|---|---|---|---|
| `src/main/file.c` | `readFile` (`CdControl` y `CdRead`) | Cobrar los ciclos antes de cada `CdControl` y antes de `CdRead` | L0a; `make compare`; `file-probe` |
| `src/main/file.c` | `readFile` (`CdReadSync`) | Cobrar los 10 ciclos entre `CdRead` y `CdReadSync` | L0a; `make compare`; `file-probe` |
| `src/main/file.c` | `readFileSectors` (`CdReadSync`) | Cobrar los 10 ciclos entre `CdRead` y `CdReadSync` | L0a; `make compare`; `file-probe` |
| `src/main/sound.c` | `#include` de `port/psyq/clock.h` | Declarar el reloj del port para los bloques de `sound.c` | L0a; `make compare` |
| `src/main/sound.c` | `readVHBFile` (antes de `memcpy`) | Cobrar el intervalo propio de `readVHBFile` antes de `memcpy` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `readVHBFile` (antes de `SsVabClose`) | Cobrar el intervalo propio de `readVHBFile` antes de `SsVabClose` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `readVHBFile` (antes de `SsVabOpenHeadSticky`) | Cobrar el intervalo propio de `readVHBFile` antes de `SsVabOpenHeadSticky` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `readVHBFile` (antes de `SsVabTransBody`) | Cobrar el intervalo propio de `readVHBFile` antes de `SsVabTransBody` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `readVHBFile` (antes de `SsVabTransCompleted`) | Cobrar el intervalo propio de `readVHBFile` antes de `SsVabTransCompleted` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `readVHBFile` (antes de `SsUtGetVBaddrInSB`) | Cobrar el intervalo propio de `readVHBFile` antes de `SsUtGetVBaddrInSB` | L0a; `make compare`; `vhb-tail-probe` |
| `src/main/sound.c` | `initializeMusic` (antes de `ResetCallback`) | Cobrar el trabajo propio de `initializeMusic` antes de `ResetCallback` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de `SsInit`) | Cobrar el trabajo propio de `initializeMusic` antes de `SsInit` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de `SsSetTableSize`) | Cobrar el trabajo propio de `initializeMusic` antes de `SsSetTableSize` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de `SsSetTickMode`) | Cobrar el trabajo propio de `initializeMusic` antes de `SsSetTickMode` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de la lectura VHB de `SOUND\SS`) | Cobrar el trabajo propio de `initializeMusic` antes de la lectura VHB de `SOUND\SS` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de la lectura VHB de `SOUND\SL`) | Cobrar el trabajo propio de `initializeMusic` antes de la lectura VHB de `SOUND\SL` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/sound.c` | `initializeMusic` (antes de `SsStart`) | Cobrar el trabajo propio de `initializeMusic` antes de `SsStart` | L0a; `make compare`; `tick-mode-probe`, `intro-music-spans` |
| `src/main/file.c` | `loadTextureFile` (`*outTPage`) | Guarda NULL: MURD y BOULDER pasan NULL (la PS1 escribía en 0x0, hipótesis) | `playtest_murd_battle_1021` |
| `src/main/file.c` | `loadTextureFile` (`*outClut`) | Guarda NULL: MURD y BOULDER pasan NULL (la PS1 escribía en 0x0, hipótesis) | `playtest_murd_battle_1021` |
| `src/main/btl.c` | `loadBattleData` | `isInvisible((Entity *)e)` en lugar de `&e->entity`: sin UB con slots vacíos (offset 0) | `playtest_murd_battle_1021` (ASan) |
| `src/main/map.c` | `#include` de `sound_tables.h` | Declarar el lector de la ventana de `COLLISION_GRACE_ROTATION` del ejecutable del Pack | `playtest_collision_grace_1020`; `sound_tables` (L1) |
| `src/main/map.c` | `collisionGrace` | Con `rotY / 512` fuera de 0..7 lee la ventana PS1 (filas -8..15) alrededor de `COLLISION_GRACE_ROTATION` | `playtest_collision_grace_1020`; `sound_tables` (L1) |
| `src/main/tamer.c` | `hasRotationData`, `getRotationData`, `setRotationData` | Accesores con el alias PS1 US para ids 8 y 9 (`PREVIOUS_CAMERA_POS_INITIALIZED`/relleno; `STORED_TAMER_POS`/16 bytes de `MAP_WARPS`) | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (`rotData`) | Variable local para el VECTOR leído con el alias | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (`switch`) | `HAS_ROTATION_DATA` por el accesor | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (caso 0) | Guarda destino con el accesor | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (`getRotationData`) | Lee el destino con el accesor | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (`getRotationDifference`) | Pasa la copia local | `playtest_look_at_npc8_1023` |
| `src/main/tamer.c` | `tickLookAtEntity` (fin de giro) | Limpia el flag con el accesor | `playtest_look_at_npc8_1023` |
| `src/main/partner.c` | `tickPartnerToilet` caso 4 | DIVERGENCIA: pasa `location` en lugar de `(VECTOR*)&location` (la PS1 hace que el tamer mire la pila; ahora mira al compañero) | `playtest_toilet_look_1009` |
| `src/btl/battle_effect.c` | `BTL_initializeBuffTrails` | Escribe solo los elementos que existen de `BTL_BUFF_TRAILS[1]` (la PS1 escribía 8, sin efecto observable) | `playtest_murd_battle_1021` (ASan) |
| `src/btl/battle_effect.c` | `BTL_initializeBuffTrails` (bucle de `pool`) | No lee `pool[8]` (el valor copiado a `pool[7]` nunca se usa) | `playtest_murd_battle_1021` (ASan) |
| `src/btl/battle_setup.c` | `BTL_handleBattleIntro` (`isInvisible`) | `isInvisible((Entity *)npc)` en lugar de `&npc->digimonEntity.entity`: sin UB con slots vacíos | `playtest_murd_battle_1021` (ASan) |
| `src/btl/battle_main.c` | `BTL_tickAttackHits` (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada, sin salir del arreglo declarado | `playtest_murd_battle_1021` (ASan) |
| `src/btl/battle_main.c` | `BTL_tickAttackState` (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada | `playtest_murd_battle_1021` (ASan) |
| `src/btl/battle_main.c` | `BTL_tickAttackHits` (segundo bloque) (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada | `playtest_murd_battle_1021` (ASan) |
| `src/std/std_main.c` | `STD_tickAttackState` (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada | `playtest_murd_battle_1021` (ASan) |
| `src/std/std_main.c` | `STD_tickAttackHits` (primer bloque) (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada | `playtest_murd_battle_1021` (ASan) |
| `src/std/std_main.c` | `STD_tickAttackHits` (segundo bloque) (`moves[animId - 0x2e]`) | Lee el mismo byte que la PS1 (offset negativo antes de `moves`) por un `uint8_t *` a la entrada | `playtest_murd_battle_1021` (ASan) |
| `src/murd/murd.c` | `MURD_setOtherEntitiesVisible` (ocultar) | Salta slots nulos de `ENTITY_TABLE` (la PS1 leía la RAM del kernel por NULL; el valor solo vuelve al mismo slot) | `playtest_murd_battle_1021` |
| `src/murd/murd.c` | `MURD_setOtherEntitiesVisible` (restaurar) | Salta slots nulos (la PS1 escribía en la RAM del kernel por NULL) | `playtest_murd_battle_1021` |
| `src/evl/evl.c` | `EVL_setOtherEntitiesVisible` (ocultar) | Salta slots nulos de `ENTITY_TABLE`, como en `MURD_setOtherEntitiesVisible` (fila 15 de triage) | soak de verificación de la 6.17 |
| `src/evl/evl.c` | `EVL_setOtherEntitiesVisible` (restaurar) | Salta slots nulos de `ENTITY_TABLE`, como en `MURD_setOtherEntitiesVisible` (fila 15 de triage) | soak de verificación de la 6.17 |
| `src/dooa/dooa.c` | `DOOA_setOtherEntitiesVisible` (ocultar) | Salta slots nulos de `ENTITY_TABLE`, como en `MURD_setOtherEntitiesVisible` (fila 15 de triage) | soak de verificación de la 6.17 |
| `src/dooa/dooa.c` | `DOOA_setOtherEntitiesVisible` (restaurar) | Salta slots nulos de `ENTITY_TABLE`, como en `MURD_setOtherEntitiesVisible` (fila 15 de triage) | soak de verificación de la 6.17 |
| `src/btl/battle_effect.c` | `BTL_startEFE` | Devuelve `EFE_ACTIVE_SECTION` (la PS1 hace tail-call a `BTL_runEFEScript`, que lo devuelve; el decomp no tenía `return`: UB, el valor dependía del -O) | `playtest_murd_battle_1021` (Debug) |
| `src/std/std_effect.c` | `STD_startEFE` | Devuelve `EFE_ACTIVE_SECTION` (la PS1 hace tail-call a `STD_runEFEScript`, que lo devuelve; el decomp no tenía `return`: UB, el valor dependía del -O) | `playtest_murd_battle_1021` (Debug) |
| `src/vs/vs_effect.c` | `VS_startEFE` | Devuelve `EFE_ACTIVE_SECTION` (la PS1 hace tail-call a `VS_runEFEScript`, que lo devuelve; el decomp no tenía `return`: UB, el valor dependía del -O) | `playtest_murd_battle_1021` (Debug) |
| `src/main/main.c` | prototipo de `entityCheckCollision` | Declarado `int16_t` como la definición de `map.c` (antes `int32_t`: UB; la mitad alta del retorno dependía del -O y `BTL_tickFighterAction` ponía `animFlag \|= 2` según el build; filas 17 y 18 de triage) | `playtest_murd_battle_1021`, `playtest_evl_visible_1018`, `playtest_battle_first_1004` en Debug, release y ASan; `web_battle` a 119.000 |
| `src/main/tamer.c` | prototipo de `entityCheckCollision` | Declarado `int16_t` como la definición de `map.c` (antes `int32_t`: UB; la mitad alta del retorno dependía del -O y `BTL_tickFighterAction` ponía `animFlag \|= 2` según el build; filas 17 y 18 de triage) | `playtest_murd_battle_1021`, `playtest_evl_visible_1018`, `playtest_battle_first_1004` en Debug, release y ASan; `web_battle` a 119.000 |
| `src/main/overworld.c` | prototipo de `entityCheckCollision` | Declarado `int16_t` como la definición de `map.c` (antes `int32_t`: UB; la mitad alta del retorno dependía del -O y `BTL_tickFighterAction` ponía `animFlag \|= 2` según el build; filas 17 y 18 de triage) | `playtest_murd_battle_1021`, `playtest_evl_visible_1018`, `playtest_battle_first_1004` en Debug, release y ASan; `web_battle` a 119.000 |
| `src/std/std_main.c` | prototipo de `entityCheckCollision` | Declarado `int16_t` como la definición de `map.c` (antes `int32_t`: UB; la mitad alta del retorno dependía del -O y `BTL_tickFighterAction` ponía `animFlag \|= 2` según el build; filas 17 y 18 de triage) | `playtest_murd_battle_1021`, `playtest_evl_visible_1018`, `playtest_battle_first_1004` en Debug, release y ASan; `web_battle` a 119.000 |
| `include/dw/btl.h` | prototipo de `entityCheckCollision` | Declarado `int16_t` como la definición de `map.c` (antes `int32_t`: UB; la mitad alta del retorno dependía del -O y `BTL_tickFighterAction` ponía `animFlag \|= 2` según el build; filas 17 y 18 de triage) | `playtest_murd_battle_1021`, `playtest_evl_visible_1018`, `playtest_battle_first_1004` en Debug, release y ASan; `web_battle` a 119.000 |
| `src/btl/battle_hud.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/btl/battle_main.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/btl/command_menu.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/btl/command_shout.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/dooa/dooa.c` | prototipo de `DOOA_getStoredDigimonY` | Declarado `int16_t` como la definición de `effect_common.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/btl.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/game_menu.c` | prototipo de `getCardAmount` | Declarado `uint8_t` como la definición de `script_interp.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/game_menu.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/tamer.c` | prototipo de `getCardAmount` | Declarado `uint8_t` como la definición de `script_interp.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/tournament.c` | prototipo de `getCardAmount` | Declarado `uint8_t` como la definición de `script_interp.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/main/utils2.c` | prototipo de `STD_tournamentMain` | Declarado `int16_t` como la definición de `std_setup.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/std/std_main.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/std/std_setup.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/std/std_setup.c` | prototipo de `STD_combatMain` | Declarado `int16_t` como la definición de `std_main.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/trn/trn_reward.c` | prototipo de `getItemCount` | Declarado `uint8_t` como la definición de `item.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/trn2/trn2_hud.c` | prototipo de `getItemCount` | Declarado `uint8_t` como la definición de `item.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/vs/vs_combat.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/vs/vs_main.c` | prototipo de `entityGetTechFromAnim` | Declarado `uint8_t` como la definición de `utils2.c` (antes `int32_t`: la mitad alta del retorno no está definida y depende del -O; fila 44 de triage) | CTest `return_types`; digests de combate y `scene_starts` |
| `src/vs/vs_combat.c` | `VS__tickVSInput` | Recibe la instancia del objeto y la pasa como jugador a `VS___tickVSInput`; el original no la pasa y en la PS1 llega porque nada toca `a0` (asm `VS__tickVSInput.s`). Fila 45 de triage | `scene_starts` (`vs`) en Debug, release y ASan |
| `src/vs/vs_combat.c` | prototipos de `VS___tickVSInput` y `VS__tickVSInput` | Con el parámetro de las definiciones del port (fila 45 de triage) | `scene_starts` (`vs`) |
| `src/vs/vs_scene.c` | prototipo de `VS__tickVSInput` | Igual que la definición del port (fila 45 de triage) | `scene_starts` (`vs`) |
| `src/btl/battle_effect.c` | `BTL_spawnEFESubEffect` | El tope `modelPtr` solo se aplica si no es NULL. Los efectos sin TMD tienen `modelPtr == NULL`; la PS1 compara punteros `0x80xxxxxx` como `int32_t` negativos y nunca llega al tope, en el port los punteros son positivos y el efecto no creaba ningún sub-efecto | Sesión real en testing (triage 24) |
| `src/std/std_effect.c` | `STD_spawnEFESubEffect` | El tope `modelPtr` solo se aplica si no es NULL. Los efectos sin TMD tienen `modelPtr == NULL`; la PS1 compara punteros `0x80xxxxxx` como `int32_t` negativos y nunca llega al tope, en el port los punteros son positivos y el efecto no creaba ningún sub-efecto | Sesión real en testing (triage 24) |
| `src/vs/vs_effect.c` | `VS_spawnEFESubEffect` | El tope `modelPtr` solo se aplica si no es NULL. Los efectos sin TMD tienen `modelPtr == NULL`; la PS1 compara punteros `0x80xxxxxx` como `int32_t` negativos y nunca llega al tope, en el port los punteros son positivos y el efecto no creaba ningún sub-efecto | Sesión real en testing (triage 24) |
| `src/evl/evl.c` | `EVL_renderSparkStreak` | Con `lenSq == 0` (hueso sobre la raíz durante una evolución) usa -1 como cociente, igual que el `div` de la PS1, que no genera excepción | Sesión real en testing (triage 25) |
| `src/main/map.c` | `MAP_CLUTS` | 5 entradas en el port: hay mapas con 4 y 5 CLUTs y en la PS1 el sobrante cae en `DRAW_OFFSET_LIMIT_*`, que `setupMap` reescribe después (triage 26) | ASan del replay de la sesión |
| `src/dooa/dooa.c` | `DOOA_hideAllButPartner` | Salta slots nulos de `ENTITY_TABLE` (la PS1 escribe en la RAM del kernel; el nativo caía con SIGSEGV) (triage 26) | Replay Debug de la sesión |
| `src/eab/eab.c` | `EAB_setEntitiesVisible` (ocultar) | Mismo caso: salta slots nulos (preventivo, mismo patrón) | — |
| `src/eab/eab.c` | `EAB_setEntitiesVisible` (restaurar) | Mismo caso: salta slots nulos (preventivo, mismo patrón) | — |
| `src/btl/battle_effect.c` | `BTL_loadNextEFEFile` | `path` empieza vacío: se pasaba sin inicializar y `addFileReadRequest` descarta el pedido si no encuentra NUL; en nativo -O2 el efecto nunca cargaba (triage 26) | Replay de la sesión en release, igual a la web |
| `src/std/std_effect.c` | `STD_loadNextEFEFile` | `path` empieza vacío: se pasaba sin inicializar y `addFileReadRequest` descarta el pedido si no encuentra NUL; en nativo -O2 el efecto nunca cargaba (triage 26) | Replay de la sesión en release, igual a la web |
| `src/vs/vs_effect.c` | `VS_loadNextEFEFile` | `path` empieza vacío: se pasaba sin inicializar y `addFileReadRequest` descarta el pedido si no encuentra NUL; en nativo -O2 el efecto nunca cargaba (triage 26) | Replay de la sesión en release, igual a la web |
| `src/btl/battle_effect.c` | `BTL_rotateTransformTowardPoint` | `__builtin_offsetof` en lugar de tomar la dirección de un miembro sobre `NULL`: UBSan detenía el replay (triage 26) | Replay de la sesión en ASan |
| `src/std/std_effect.c` | `STD_rotateTransformTowardPoint` | `__builtin_offsetof` en lugar de tomar la dirección de un miembro sobre `NULL`: UBSan detenía el replay (triage 26) | Replay de la sesión en ASan |
| `src/vs/vs_effect.c` | `VS_rotateTransformTowardPoint` | `__builtin_offsetof` en lugar de tomar la dirección de un miembro sobre `NULL`: UBSan detenía el replay (triage 26) | Replay de la sesión en ASan |
| `src/main/map_collision.c` | `getTileTrigger`, `checkMapCollisionX`, `checkMapCollisionZ` (`MAP_TILE`) | Fuera de `MAP_COLLISION_DATA` lee el mismo byte que la PS1 (cola de `TAMER_MODEL_BUFFER`); más lejos devuelve casilla libre (triage 27) | `playtest_shadow_off_map_1` |
| `src/fish/fish.c` | `copyVector` (macro) | Copia los mismos tres componentes, cada lado con su tipo, sin tratar `MATRIX.t` como un `VECTOR` de cuatro: UBSan detenía la pesca (triage 28) | `scene_starts` (ASan) |
| `src/fish/fish.c` | `FISH_tickFishPopulation` | Con divisor 0 (sin peces al entrar al mapa) usa -1, igual que el `div` de la PS1, que no genera excepción (triage 28) | `scene_starts` |
| `src/main/entity_text.c` | `renderEntityText` | Si el número anterior acaba de terminar, espera un cuadro en lugar de leer la entrada 255 de una lista de 8; la PS1 lee ahí un byte de `GENERAL_MESH_BUFFER` (triage 29) | `scene_starts` (`std`, ASan) |
| `src/std/std_bss_us.c` | `STD_D_8007B9EC`, `STD_D_8007B9FC` | Una sola tabla de 22, como la usa el juego: la contigüidad de dos variables no está garantizada en el port (triage 30) | `scene_starts` (`std`, ASan) |
| `src/std/std_bss_us.c` | `STD_D_8007BA9C`, `STD_D_8007BAAC` | Una sola tabla de 22, como la usa el juego: la contigüidad de dos variables no está garantizada en el port (triage 30) | `scene_starts` (`std`, ASan) |
| `src/vs/vs_bss_us.c` | `VS_D_80071A30`, `VS_D_80071A40` | Una sola tabla de 22, como la usa el juego: la contigüidad de dos variables no está garantizada en el port (triage 30) | `scene_starts` (`std`, ASan) |
| `src/vs/vs_bss_us.c` | `VS_D_80071AE0`, `VS_D_80071AF0` | Una sola tabla de 22, como la usa el juego: la contigüidad de dos variables no está garantizada en el port (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/std.h` | `STD_D_8007B9EC` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/std.h` | `STD_D_8007B9FC` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/std.h` | `STD_D_8007BA9C` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/std.h` | `STD_D_8007BAAC` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/vs.h` | `VS_D_80071A30` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/vs.h` | `VS_D_80071A40` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/vs.h` | `VS_D_80071AE0` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `include/dw/vs.h` | `VS_D_80071AF0` | Declaración de la tabla de 22 (triage 30) | `scene_starts` (`std`, ASan) |
| `src/btl/battle_effect.c` | EFE `%=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/btl/battle_effect.c` | EFE `/=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/btl/battle_effect.c` | EFE `%=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/btl/battle_effect.c` | EFE `/=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/btl/battle_effect.c` | EFE `%=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/btl/battle_effect.c` | EFE `/=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `%=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `/=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `%=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `/=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `%=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/std/std_effect.c` | EFE `/=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `%=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `/=` `int32_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `%=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `/=` `int8_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `%=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/vs/vs_effect.c` | EFE `/=` `int16_t` | División por cero como la PS1 (triage 31) | barrido de mapas: 16, 74, 87 y 139 |
| `src/main/overworld.c` | `tickMoveObjectTo` | El script del mapa pasa 0 pasos: división por cero como la PS1 (triage 32) | barrido de mapas: 17 |
| `src/main/map.c` | `updateTileRow` | Una pieza vacía de la fila que entra en pantalla no tiene imagen; el original revisa la pieza de otra fila y copia desde la dirección 0 (triage 33) | barrido de mapas: 8 y 27 |
| `src/main/script_interp.c` | `callScriptSection` | Ignora una sección que el script no tiene, en lugar de ejecutar la dirección 0 (triage 34) | barrido de mapas: 79 y 104 |
| `src/main/tamer.c` | `getEntityFromScriptId` | Devuelve NULL si el personaje no está en el mapa; el original no devuelve nada (triage 35) | barrido de mapas: 215 y 223 |
| `src/main/script_value.c` | `getSpeakerName` | Nombre vacío si quien habla no está en el mapa; el original lee fuera de `ENTITY_TABLE` (triage 35) | `scene_maps`: 223 |
| `src/main/overworld.c` | `LOCAL_MAP_OBJECTS` | 256 entradas: el mapa 160 carga más de 180 y el original escribe fuera de la tabla (triage 36) | `scene_maps` (ASan): 160 |
| `src/main/overworld.c` | `calcMapObjectOrder` | No usa el índice -1 de un objeto sin imágenes (triage 36) | `scene_maps` (ASan): 33 |
| `src/main/main_menu.c` | `tickMenuInput` | El mando 1 responde también por el jugador 2 (triage 38) | `scene_starts` (`vs`) |
| `src/main/main_menu.c` | `tickSelectSlotInput` | Igual que `tickMenuInput` (triage 38) | `scene_starts` (`vs`) |
| `src/vs/vs_select.c` | `VS__loadTextures` | No escribe en `ENTITY_TABLE[0]` si es nulo (triage 37) | `scene_starts` (`vs`) |
| `src/vs/vs_select.c` | `VS__tickSelectDigimonPlayer` | El mando 1 elige el equipo rival cuando el propio está listo (triage 38) | `scene_starts` (`vs`) |
| `src/kar/kar.c` | `KAR_tickYesNoPrompt` | No dibuja la segunda línea si es nula (triage 39) | `scene_starts` (`kar`) |
| `src/endi/endi.c` | `ENDI_releaseParticles` | No lee `t[3]` fuera de la matriz (triage 40) | `scene_starts` (`eab_endi`, ASan) |
| `src/main/main.c` | `port_state_pending`, `port_state_point` | Declaraciones de los save states (historia 9.3) | `scene_starts` |
| `src/main/main.c` | `main` (inicio) | Con un save state pendiente salta directo al bucle principal (historia 9.3) | `scene_starts` |
| `src/main/main.c` | `main` (`port_resume`) | Etiqueta de ese salto (historia 9.3) | `scene_starts` |
| `src/main/main.c` | `main` (bucle principal) | Punto seguro para guardar o cargar el estado entre dos frames (historia 9.3) | `scene_starts` |
| `src/btl/battle_main.c` | `BTL_startQueuedMove` | Al terminar la carga de un ataque definitivo, `tech` se usaba sin valor (triage 49) | `playtest_shadow_off_map_1` (ASan) |
| `src/std/std_main.c` | `STD_startQueuedMove` | Al terminar la carga de un ataque definitivo, `tech` se usaba sin valor (triage 49) | `playtest_shadow_off_map_1` (ASan) |
| `src/vs/vs_main.c` | `VS_startFighterMove` | Al terminar la carga de un ataque definitivo, `tech` se usaba sin valor (triage 49) | `playtest_shadow_off_map_1` (ASan) |
| `src/main/partner_impl.c` | `handlePraiseScold` | Al retar tras un rechazo, `happinessDelta` quedaba sin valor; toma el que encuentra la PS1 en `$s1`: el índice del compañero en `WORLD_OBJECTS` (triage 50) | `native-asan` con `-ftrivial-auto-var-init=pattern` |
| `src/vs/vs_intro.c` | `VS__runIntro` | `prev` no tenía valor en el primer cuadro; parte de 0 (triage 50) | `scene_starts` (`vs`) |
| `src/main/fade.c` | `PORT_SHORT_FADE` | Condición de la opción «Fundidos cortos», apagada por defecto (historia 10.3) | `scene_short_fades`, `scene_starts` (`kar_short`) |
| `src/main/fade.c` | `renderFadeIn` | Con la opción, el contador avanza de a dos (historia 10.3) | `scene_short_fades`, `scene_starts` (`kar_short`) |
| `src/main/fade.c` | `renderFadeOut` | Con la opción, el contador y el oscurecimiento avanzan de a dos (historia 10.3) | `scene_short_fades`, `scene_starts` (`kar_short`) |
