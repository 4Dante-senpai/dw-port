# Controles nativos (historia 3.9)

El preset `native` usa el mismo juego y renderer software que `native-headless`.
La ventana inicial mide 640×480; presenta el display original con filtro nearest
y barras para conservar su proporción. No hay remapeo ni configuración persistente.

| PlayStation | Teclado | SDL_Gamepad |
|---|---|---|
| D-pad | Flechas o W/A/S/D | Cruceta |
| Cross | K | South |
| Circle | L | East |
| Square | J | West |
| Triangle | I | North |
| Start | Enter | Start |
| Select | Backspace | Back |
| L1 / R1 | Q / E | Hombros izquierdo / derecho |
| L2 / R2 | 1 / 3 | Gatillos izquierdo / derecho (>50 %) |

Se usa el primer gamepad disponible, con conexión y desconexión en caliente.
Los botones de teclado y gamepad se combinan. El teclado requiere foco en la
ventana. El host publica la máscara de botones y el hilo del juego la aplica
una vez por VBlank mediante `port_pad_latch`. Con `--inputs` manda la escena,
incluso si su archivo está vacío. `--headless` desactiva ventana, audio e input
en vivo sin cambiar el parser ni la ruta de captura.

El audio usa PCM estéreo s16 del SPU a 44.100 Hz, un ring SPSC de 8192 frames
y remuestreo lineal en C puro. Espera 2208 frames al iniciar y tras un underrun;
la salida se desvanece hacia silencio si el productor se detiene. El controlador
proporcional tiene una banda muerta de 384 frames, ganancia 5·10⁻⁵ por frame de
error y un ajuste máximo de ±2 %.
Solo cambia el consumo del host: nunca el reloj virtual ni la generación del SPU.

La frecuencia declarada del dispositivo se convierte directamente (por ejemplo,
47.520, 48.000 o 48.480 Hz). Un error **no declarado** del reloj del dispositivo
se compensa con el ratio hasta ±2 %. `test_audio_rate` lo verifica al 99 % y al
101 % durante 600,6 s simulados: 0 underruns y el nivel dentro de la banda.

## Navegador (historia 4.5)

El build `web` usa el mismo mapeo por defecto. El teclado se identifica por
`KeyboardEvent.code` (posición física, igual con cualquier distribución) y los
mandos por el mapeo estándar W3C de la Gamepad API.

| PlayStation | Bit de cable | Teclado (`code`) | Gamepad estándar (índice) |
|---|---|---|---|
| Select | 0 | `Backspace` | 8 (Back) |
| Start | 3 | `Enter` | 9 (Start) |
| Arriba | 4 | `ArrowUp` o `KeyW` | 12 |
| Derecha | 5 | `ArrowRight` o `KeyD` | 15 |
| Abajo | 6 | `ArrowDown` o `KeyS` | 13 |
| Izquierda | 7 | `ArrowLeft` o `KeyA` | 14 |
| L2 | 8 | `Digit1` | 6 (gatillo, valor > 0,5) |
| R2 | 9 | `Digit3` | 7 (gatillo, valor > 0,5) |
| L1 | 10 | `KeyQ` | 4 |
| R1 | 11 | `KeyE` | 5 |
| Triangle | 12 | `KeyI` | 3 (North) |
| Circle | 13 | `KeyL` | 1 (East) |
| Cross | 14 | `KeyK` | 0 (South) |
| Square | 15 | `KeyJ` | 2 (West) |

Se combinan el teclado y todos los mandos conectados con `mapping === 'standard'`;
los mandos sin mapeo estándar se ignoran (en `native`, SDL usa solo el primer mando
con mapeo de `SDL_Gamepad`). Las teclas con Ctrl, Alt o Meta, las que van a un control
enfocado de la Shell (por ejemplo, Enter sobre «Pausa») y las posteriores al fin de la
corrida no se envían al juego. Con «Stick izquierdo como
cruceta» (Opciones, desactivada por defecto) el eje izquierdo fuera de la zona muerta de 0,5 actúa como la cruceta. El hilo
principal publica la máscara en cada evento de teclado y en cada
`requestAnimationFrame`; el hilo del juego la aplica con `port_pad_latch_always` en cada
VBlank (`port/host/web/input.c`), que espera antes su hora de pared: así entra el estado más
reciente y no el del comienzo del cuadro. Perder el foco suelta las teclas. Conectar o
desconectar mandos no pausa el juego. Las corridas de captura de Escena no aplican
input en vivo, igual que `native-headless` (el preset `native` con ventana sí lo
aplica salvo con `--inputs` o `--headless`). El modelo de PsyQ no consulta el pad cuando un VBlank cae dentro de la
interrupción del sonido (`pad_poll_missed`). Como los dos relojes derivan despacio, eso se repetía 93 VBlanks seguidos
(1,55 s) cada 1721 y congelaba el control (triage 46). Solo lo conservan las escenas comparadas con el emulador de
referencia (`--inputs-from mark`, checkpoints y `--replay-absolute`); el juego en vivo, el bot y las grabaciones
aplican cada VBlank.

## Remapeo y `PortSettings` (historia 4.6)

En Opciones, «Reasignar» toma la próxima tecla (`KeyboardEvent.code`) o el próximo
botón de un gamepad estándar (índice W3C, pulsado con `value > 0,5`, igual que los
gatillos) y la asigna a ese botón PlayStation; reemplaza las asignaciones previas de
ese dispositivo para ese botón y la quita de cualquier otro botón. `Escape` cancela.
Los botones ya pulsados al empezar no cuentan; `Tab` y los atajos con Ctrl, Alt o Meta
siguen siendo del navegador. «Restaurar valores por defecto»
vuelve a la tabla de arriba y desmarca el stick. El remapeo se hace en el lanzador,
antes de «Jugar».

Se guarda en IndexedDB (base `dw1`, almacén `settings`, clave `port_settings`) al
instante, como JSON con claves `snake_case`:

```json
{"schema_version": 11, "stick_dpad": false, "volume": 1, "scale": 1, "speed": 1, "autosave": 60,
 "video": {"resolution": 1, "smooth": false, "wide": false}, "partner_panel": false, "game": {"short_fades": false}, "rewind": false,
 "controls": {"keyboard": {"cross": ["KeyK"], "up": ["ArrowUp", "KeyW"]},
              "gamepad": {"cross": [0], "l2": [6]}}}
```

Botones: `select`, `start`, `up`, `right`, `down`, `left`, `l2`, `r2`, `l1`, `r1`,
`triangle`, `circle`, `cross`, `square` y `fast` (avance rápido). La versión 1 (`{"schema_version": 1,
"stick_dpad": bool, "keyboard": {"KeyK": "cross"}}`) **no se publicó**: se definió
junto con la 2 como formato anterior para la cadena de migraciones y su test. Cada
migración `n → n + 1` conserva los campos que no conoce. Un registro de una versión
más nueva, ilegible o con forma inválida no se sobrescribe nunca: la Shell avisa y
usa los valores por defecto en memoria (los cambios de esa sesión no se guardan).


## Pantalla (historia 9.1)

El botón «Tamaño» pasa de ×1 (por defecto) a ×4, en Opciones o durante el juego, y se guarda en `scale` (entero de 1
a 4; «Restaurar valores por defecto» no lo cambia). «Pantalla completa» usa el mayor múltiplo entero que entra y se
cierra con Escape; oculta la pausa y el volumen. La imagen se escala por vecino más cercano, siempre en píxeles enteros
del monitor: con zoom o densidad fraccionarios el tamaño se redondea al entero más próximo.

## Velocidad (historia 9.2)

El botón «Velocidad» alterna ×1 (por defecto) y ×2, en Opciones o durante el juego, y se guarda en `speed` («Restaurar
valores por defecto» no lo cambia). «Avance rápido» (tecla `F`, botón 11 del gamepad, reasignable) pide ×4 mientras se
mantiene; el juego nunca ve esa tecla. En `native` el factor se elige con `--speed N` (1 a 4). La migración v4 → v5
deja «Avance rápido» sin asignar si el jugador ya usaba `F` o el botón 11.

Solo cambia el reloj de pared (AD-8): una partida grabada da el mismo estado a cualquier velocidad. El audio se acelera
(sube el tono) promediando muestras; si la máquina no llega al factor pedido, el audio sigue la velocidad real.

## Indicador de teclas (`F8`)

Durante el juego, `F8` muestra arriba a la izquierda las direcciones que tiene apretadas el navegador y las que recibió
el juego, y guarda una marca del momento en la sesión de testing (`performance.keys.marks` de `meta.json`: VBlank desde
el frame 0, con hasta 1 s de atraso). Cada `F8` agrega otra marca. El indicador queda visible hasta recargar la página;
si `F8` está asignada a un botón, no hace nada.

Sirve para ubicar una demora al soltar. Si las flechas se apagan y el personaje sigue, está entre el juego y la imagen.
Si las flechas siguen encendidas con las teclas ya sueltas, está antes del navegador (teclado o sistema) o en la
pantalla, porque el indicador se dibuja junto con la imagen.

## Estado del Digimon (`F9`, historia 10.1)

`F9` o el botón «Estado del Digimon» abre y cierra un panel con hambre, energía, cansancio, peso, disciplina, felicidad (de
-100 a 100), errores de cuidado y barra de virus del compañero. Va al lado de la pantalla, o debajo si no hay lugar; en
pantalla completa la imagen se achica lo necesario para no taparla. Se guarda en `partner_panel` (cerrado por defecto) y,
si `F9` está asignada a un botón, solo queda el botón de la página.

La Shell lee la memoria del Juego cuatro veces por segundo (`port/host/web/partner.c`) y no escribe nada. En el título, los
videos y el modo VS muestra «Sin compañero por ahora»: hay compañero desde que corre el bucle principal hasta que se carga
el overlay de videos, que precede siempre al título. Lo prueba `web_partner` (clase B): valores de una partida editada, título, VS y final del
Juego, con el digest nativo.

## Save states (historia 9.4)

- «Partidas guardadas» tiene seis ranuras con captura, fecha, tiempo de juego y un nombre editable (historia 10.2). Se guarda
  durante el juego y se carga ahí o desde la página de inicio, en cualquier momento, también en combate y en pausa.
  Reemplazar y borrar piden un segundo clic.
- El guardado automático se toma cada minuto (Opciones: no, 30 s, 1 o 5 minutos), al ocultar la pestaña y al cerrarla.
  La Shell ofrece «Continuar donde estaba» al volver.
- Un estado guardado en combate se recupera reproduciendo el combate sin sonido hasta ese punto: tarda unos segundos.
- «Rebobinar 10 s» (`F7`, historia 10.4) aparece si se activa «Poder rebobinar» en Opciones. En el mundo vuelve entre 10 y 15 s;
  en combate largo, 10 s justos, y avisa la espera. Se puede repetir hasta cerca de un minuto. Lo que el Juego ya guardó en la
  Memory card no se deshace.
- Los estados no modifican la Memory card y dejan de servir cuando se actualiza el port: para conservar la partida entre
  versiones hay que guardar en el Juego.

## Volumen (historia 4.7)

El volumen general va de 0 a 100 % en Opciones y pasa a la pantalla del juego al
arrancar. El cambio se oye en vivo mediante un `GainNode`; se guarda al soltar el
control. El control pierde foco después de cambiar para dejar las teclas al juego.
0 % silencia la salida y sigue consumiendo PCM. Restaurar controles conserva el
volumen. `PortSettings` v3 agrega `volume` numérico y finito en [0, 1]; la migración
v2 → v3 agrega 1 y conserva controles y campos desconocidos. Un volumen inválido
protege el registro completo, usa valores por defecto y muestra un aviso.

«Jugar» habilita el audio con un gesto. Pausa manual y pestaña oculta suspenden el
contexto y conservan el anillo; reanudar continúa sin contar underruns por la pausa.
Un fallo al crear el contexto o cargar el worklet muestra un aviso y permite jugar
sin audio.
