# Save states: mecanismo elegido (historia 9.3)

Spike del 2026-12-29. Pregunta abierta 6 del PRD: qué mecanismo permite FR-19 (guardar y cargar en cualquier momento, y
retomar al volver a abrir la página).

## Recomendación

**Copiar la memoria del Juego en un punto seguro y reproducir los inputs desde ahí.** Combina lo mejor de las dos
opciones que planteaba la propuesta de cambio y no necesita Asyncify:

1. Entre dos frames del bucle principal (`while (MAIN_STATE != 3) gameLoop();` en `src/main/main.c`) la pila C del Juego
   no guarda nada: todo el estado está en memoria estática. Ahí se copia (`port/psyq/savestate.c`).
2. En combate, torneo, modo VS y videos el Juego corre bucles anidados y no pasa por ese punto. Un guardado pedido ahí es
   la última copia más los inputs por VBlank desde ella; al cargar se reproducen sin esperar al reloj.

## Mediciones

Sesión: `playtest_battle_first_1004` (119.000 VBlanks, 33 minutos de juego), digest encadenado de pantalla, `rand()` y
overlay. `web-release` en Chromium y Firefox; nativo con `native-headless-release`.

| | Copia en punto seguro (elegida) | Reproducir desde el arranque | Asyncify |
|---|---|---|---|
| Guardar | 6 ms nativo; 13 a 15 ms en el navegador, con la escritura al sistema de archivos en memoria | 0 (solo inputs) | la copia, más desenrollar la pila [no medido] |
| Cargar | 3 a 4 ms, más el arranque de la página | 380 s para 33 minutos, y crece con la partida | la copia, más rebobinar la pila [no medido] |
| Tamaño | 5,1 MB; 1,7 MB con gzip | pocos KB | la misma copia más la pila |
| `.wasm` (gzip, tras el mismo `wasm-opt -O2`) | sin cambio (1,35 MB) | sin cambio | 1,67 MB (+24 %) |
| Ritmo sin límite, Chromium | sin cambio (200 VBlanks/s) | sin cambio | 188 VBlanks/s (−6 %) |
| Ritmo sin límite, Firefox | sin cambio (268 VBlanks/s) | sin cambio | 242 VBlanks/s (−10 %) |
| Mismo estado después | sí | sí (es lo que ya prueban los playtests) | no probado |

- **Igualdad:** guardar no altera la corrida. Al cargar, el digest final es el de la corrida sin interrupción: en la
  sesión larga desde el VBlank 100.000, en los arranques de Escena que pasan por el bucle principal (12 de 13, `scene_starts` lo verifica
  siempre y falla si falta el estado) y en Chromium y Firefox.
- **Asyncify** se midió instrumentando el `.wasm` real (`wasm-opt --asyncify`) y corriéndolo, sin escribir el
  desenrollado: con un costo permanente en tamaño y ritmo solo evitaría la espera al cargar en combate. Además habría que comprobar
  que convive con las excepciones de WASM que usa el port.

## Cuánto dura la espera al cargar en combate

VBlanks seguidos sin punto seguro, medidos: video de introducción y partida nueva 16.780; torneo 5.476; jefe final 5.878;
menús y transiciones, menos de 410. A unos 200 VBlanks por segundo en Chromium, un combate de un minuto se recupera en
unos 18 s, y un torneo de 90 s, en unos 27 s. Antes de la primera copia no hay estado: se parte del arranque.
Esa repetición no usa las opciones de video y muestra uno de cada 8 cuadros: con ellas, sin GPU, bajaba a unos 20 VBlanks por segundo.

## Reglas

- **Qué se copia:** `.data` y `.bss` del Juego, de las librerías PsyQ y de los backends. `tools/port/savestate/ranges.py`
  saca las direcciones del mapa de enlace en cada build (`dw1.ranges`). Los módulos del runtime entregan los
  campos sueltos con `port_state_visit`. Quedan fuera los objetos del Host y los que guardan punteros a heap o a archivos.
- **Memory cards:** no forman parte del estado. Si la conectada no es la misma que al guardar, el Juego la ve como recién
  cambiada y vuelve a leer su directorio, como en la consola.
- **Build:** el estado lleva el SHA-256 del programa y otro build lo rechaza.
- **Contenido:** un estado contiene memoria del Juego, con datos del disco: nunca entra al repositorio.

## Uso en nativo

```
dw1 --state-ranges dw1.ranges --save-state FILE --save-state-vblank K ...
dw1 --state-ranges dw1.ranges --load-state FILE ...
```

## Uso en la web (historia 9.4)

- El hilo del Juego copia su estado cada 300 VBlanks (5 s) en el punto seguro, en dos buffers alternados
  (`port/host/web/state.c`). La Shell guarda en IndexedDB la última copia más los inputs grabados hasta ese momento.
- Al cerrar la página no hay tiempo para escribir 5 MB: se actualiza solo el registro, con los inputs desde la copia ya
  guardada.
- El primer autosave de una partida nueva pasa el anterior a «partida anterior», para no perderlo.
- Para cargar con el Juego en marcha, `VSync` (o `PadRead`, en la pausa del Juego) abandona el frame con `longjmp` y vuelve a entrar en `main`, que salta al
  bucle principal. Mientras se recupera el combate no hay ritmo, sonido ni input en vivo.
- `web_state` (clase B) guarda en el mapa y en un combate de torneo, carga dentro de la partida, recarga la página,
  continúa y exige el digest nativo de la corrida sin interrupción; en vivo, exige que cuatro guardados en 20 s no
  agreguen resincronizaciones ni underruns.

## Ranuras del jugador (historia 10.2)

- Hay seis: claves `manual`, `slot-2` … `slot-6` del almacén `states`, cada una con su `-copy`, igual que el autosave. La
  primera usa la clave del guardado manual de la v1: ese guardado aparece ahí sin migrar ni tocar nada.
- El registro de una ranura suma `shot` (JPEG de 120 px de alto, data URL), `played` (minutos según el Juego,
  `web_playtime`) y `name`. El de la v1 no los tiene y se muestra solo con su fecha. La captura contiene imagen del Juego: como
  el resto del estado, nunca entra al repositorio.
- Registro y copia se escriben en una sola transacción. Si el navegador no tiene espacio, la transacción se cancela entera
  y la ranura queda como estaba.
- Reemplazar y borrar piden un segundo clic en el mismo botón («¿Reemplazar?», «¿Borrar?») antes de 5 s; un doble clic
  no confirma.
- Una ranura de otro build conserva captura, fecha y nombre, no se puede cargar y recuerda que la partida de la Memory card
  sigue disponible.
- `web_state` prueba el guardado de la v1, la confirmación, el error de espacio (simulado: ninguno de los dos navegadores
  permite fijar la cuota desde la prueba) y cargar en una página recién abierta con ×2, 3D al doble, sin temblor y 16:9, en el
  mapa y en combate, contra el digest nativo.

## Rebobinar (historia 10.4)

- Apagado por defecto (`rewind` en PortSettings). Encendido, la Shell guarda en memoria, nunca en disco, cada copia que el hilo
  del Juego ya toma cada 300 VBlanks: el Juego no hace nada nuevo y ningún digest cambia.
- **Límite de memoria: 64 MiB** (`REWIND_BYTES`), unas 12 copias de 5,1 MB, cerca de un minuto. Al llenarse se reutiliza el buffer
  más viejo.
- **En el mundo** carga la última copia tomada al menos 600 VBlanks (10 s) antes, sin reproducir nada: vuelve entre 10 y 15 s.
- **En combate** no hay copias desde que empezó. Carga la última anterior y, si queda a más de 300 VBlanks del punto
  buscado, reproduce los inputs hasta 10 s antes. La Shell
  avisa la espera estimada, con el ritmo de la última espera (200 VBlanks por segundo hasta medir una), y al terminar muestra la real.
- La grabación se corta en el punto al que se volvió: repetirla da el mismo digest en nativo, salvo que el
  Juego haya escrito en la Memory card en el tramo deshecho: la repetición no tiene esa escritura. El autosave guardado era de la
  partida deshecha, así que se toma otro enseguida.
- Cargar un estado o una ranura vacía las copias: son de otra partida.
- Una escritura en la Memory card no se deshace, y la Shell lo dice cada vez. Después de volver, el Juego ve la card como recién
  cambiada y vuelve a leer su directorio.

