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

## Pantallas de la Shell (historia 10.7)

- **Inicio:** la primera vez solo pide el disco. Con un Pack muestra el título, dibujado por la página, la última partida con su captura y
  «Continuar donde estaba», y arriba (abajo en un teléfono) «Jugar», «Partidas» y «Opciones».
- **Juego:** ocupa la ventana. Arriba quedan «Pausa», «Guardar» (`F2`) y «Cargar» (`F4`), y los accesos a estado del Digimon, rebobinar, velocidad y pantalla
  completa. Quedan siempre a la vista.
- **Menús:** pausa, partidas y opciones detienen el Juego. `Escape` abre la pausa y sube un nivel; el botón atrás del
  navegador sube un nivel. «Volver al inicio» recarga la página (pide un segundo clic).
- **Opciones:** Imagen, Sonido, Juego, Controles y Datos. Reasignar controles, Memory cards, instalar y borrar datos solo
  desde el inicio.
- **Debug:** solo en un servidor de testing (responde `/sessions/`): datos en pantalla, inputs, commit, cuadros a tiempo en
  pantalla táctil y registro.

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
{"schema_version": 13, "stick_dpad": false, "volume": 1, "scale": 0, "speed": 1, "autosave": 60,
 "video": {"resolution": 1, "smooth": false, "wide": false}, "partner_panel": false, "guide": false, "guide_hide_unseen": false, "game": {"short_fades": false}, "rewind": false,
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

«Tamaño», en Opciones, elige «Ajustar» (por defecto: el Juego llena la ventana) o ×1 a ×4, y se guarda en `scale` (0 a 4;
«Restaurar valores por defecto» no lo cambia). La migración v11 → v12 convierte ×1, el valor anterior por defecto, en
«Ajustar»; los demás se conservan. Con ×N, «Pantalla completa» usa el mayor múltiplo entero que entra. Con ×N la imagen se
escala por vecino más cercano en píxeles enteros del monitor (con densidad fraccionaria se redondea al entero más próximo);
con «Ajustar», si el múltiplo no es entero, el navegador la suaviza. Se sale de pantalla completa con Escape.

## Velocidad (historia 9.2)

«Velocidad» alterna ×1 (por defecto) y ×2, en Opciones o con el botón de la pantalla del juego, y se guarda en `speed` («Restaurar
valores por defecto» no lo cambia). «Avance rápido» (tecla `F`, botón 11 del gamepad, reasignable) pide ×4 mientras se
mantiene; el juego nunca ve esa tecla. Mientras el jugador carga un ataque definitivo con L1/R1 el Juego va a ×1 y después vuelve solo a la
velocidad elegida: los toques se cuentan por cuadro del juego y a más velocidad no se llega a llenar la barra. En `native` el factor se elige con `--speed N` (1 a 4). La migración v4 → v5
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
-100 a 100), errores de cuidado y barra de virus del compañero. Arriba muestra HP y
MP actuales y máximos con barras, y «Más estadísticas» despliega ataque, defensa, velocidad, inteligencia, edad, vidas, combates y
técnicas aprendidas. Va al lado de la pantalla, o debajo si no hay lugar; en
pantalla completa la imagen se achica lo necesario para no taparla. Se guarda en `partner_panel` (cerrado por defecto) y,
si `F9` está asignada a un botón, solo queda el botón de la página.

La Shell lee la memoria del Juego cuatro veces por segundo (`port/host/web/partner.c`) y no escribe nada. En el título, los
videos y el modo VS muestra «Sin compañero por ahora»: hay compañero desde que corre el bucle principal hasta que se carga
el overlay de videos, que precede siempre al título. Lo prueba `web_partner` (clase B): valores de una partida editada, título, VS y final del
Juego, con el digest nativo.

## Guía de evoluciones (`F10`, historia 12.1)

`F10` o el botón «Guía» abre y cierra un cajón a la izquierda del Juego, con dos pestañas, «Evolución» y «Ciudad»; recuerda la
última. «Evolución» muestra arriba la próxima forma y el tiempo que lleva, y debajo una tarjeta por forma posible, la más
cercana primero: al abrirla, sus cuatro puntos (estadísticas, peso, errores de cuidado y extra) con el valor actual, el
pedido y si está cumplido. Hacen falta tres. La marcada «Próxima» es la que hoy elegiría la función del Juego: entre
varias que suman tres decide él. Al final van los casos especiales de la especie. «Ocultar los que no tuve» cambia por «???»
los nombres de las formas que el jugador nunca crió.

Va al costado de la pantalla, que se corre hacia el otro lado, si así queda más grande, y debajo si no; puede estar abierto junto con el estado del Digimon. Se guarda en
`guide` y `guide_hide_unseen` (`PortSettings` v13, ambos desactivados por defecto); si `F10` está asignada a un botón,
solo queda el botón de la página. `port/host/guide.c` copia los valores desde las tablas del Juego y no escribe nada. Lo
prueban `ctest -R guide` (sin disco, contra `calculateRequirementScore` y las funciones de selección) y `web_partner`.

## Digimon de la ciudad (historia 12.2)

La pestaña «Ciudad» de la guía muestra cuántos de los 50 reclutas están en la ciudad, la prosperidad y los que faltan en la
zona donde está el jugador. Las demás zonas van plegadas, con la cantidad que falta en cada una, y al final los
reclutados. Al abrir un Digimon, lo que necesita, y en otro desplegable, cómo se
consigue. «Ocultar los que no tuve» no cambia esta lista.

Del Juego salen las marcas (trigger 200 + id), la prosperidad (pstat 1), los nombres de los Digimon y de la pantalla; no se
escribe nada. La zona de cada pantalla y las pistas son de la Shell (`AREAS` y `RECRUITS` en `port/web/dev/index.html`).
Los textos son propios; los hechos se tomaron de [Almar's Guides](https://www.almarsguides.com/retro/walkthroughs/ps1/games/digimonworld/)
y no se comprobaron en el Juego. «(sin confirmar)» marca los que la fuente no deja claros. Queda pendiente el mapa dibujado.
Lo prueban `ctest -R guide` (marcas y prosperidad contra `recalculatePPandArena`) y `web_partner`.

## Pantalla táctil (historia 10.5)

En un teléfono o tableta la cruceta y los botones aparecen al empezar; en una computadora con pantalla táctil, al primer toque y hasta que se use el teclado. Van
debajo de la pantalla en vertical y a los costados en horizontal, nunca encima: el tamaño se limita para dejarles lugar
desde 360 px de ancho; con un tamaño ×N, si un múltiplo entero desperdicia más de un cuarto del lugar la imagen se suaviza. Las esquinas de la cruceta son diagonales.

- Cada dedo mantiene lo que tiene debajo: deslizarlo cambia de botón y sacarlo suelta. También suelta todo una llamada, una
  notificación que tome el foco o pasar a otra aplicación.
- Se suma al teclado y al gamepad, y queda en la grabación igual que ellos.
- **Es experimental:** no se midió en un teléfono real. La página lo avisa en el inicio; el porcentaje de cuadros a
  tiempo desde que empezó el juego está en Opciones > Debug (servidor de testing); NFR-2 pide 99 % en 10 minutos.
- `web_input` prueba los 14 botones, varios a la vez, el deslizamiento, la interrupción y que nada tape la pantalla en seis
  tamaños, en vertical, horizontal y pantalla completa.

### Prueba en un teléfono (pendiente, del dueño)

1. Abrir la versión con HTTPS en Chrome de Android, con la batería por encima del 30 % y sin ahorro de energía.
2. La primera vez hace falta el Pack: en la página privada se carga solo; en otra, elegir el `.bin` del disco copiado al teléfono.
   Después, tocar «Jugar» y jugar 10 minutos: mapa, un cambio de zona y un combate.
3. Mantener una dirección y tocar X a la vez; girar el teléfono; recibir una llamada o abrir otra aplicación con un botón
   apretado y volver: el personaje no tiene que seguir caminando solo.
4. Abrir Pausa > Opciones > Debug y anotar el modelo del teléfono y la línea «Cuadros a tiempo: … % en … min». Con 99 % o más se quita el aviso de
   experimental; con menos, queda.

## Save states (historia 9.4)

- «Guardar» (`F2`) y «Cargar» (`F4`) usan una ranura aparte, «Guardado rápido», que se reemplaza sin preguntar y también
  figura en «Partidas guardadas». Si la tecla está asignada a un botón del mando, queda solo el botón de la página.
- «Partidas guardadas» tiene además seis ranuras con captura, fecha, tiempo de juego y un nombre editable (historia 10.2). Se guarda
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

El volumen general va de 0 a 100 % en Opciones > Sonido, también durante el juego. El cambio se oye en vivo mediante un `GainNode`; se guarda al soltar el
control. El control pierde foco después de cambiar para dejar las teclas al juego.
0 % silencia la salida y sigue consumiendo PCM. Restaurar controles conserva el
volumen. `PortSettings` v3 agrega `volume` numérico y finito en [0, 1]; la migración
v2 → v3 agrega 1 y conserva controles y campos desconocidos. Un volumen inválido
protege el registro completo, usa valores por defecto y muestra un aviso.

«Jugar» habilita el audio con un gesto. Pausa manual y pestaña oculta suspenden el
contexto y conservan el anillo; reanudar continúa sin contar underruns por la pausa.
Un fallo al crear el contexto o cargar el worklet muestra un aviso y permite jugar
sin audio.
