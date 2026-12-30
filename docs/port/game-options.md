# Opciones del Juego

Una opción del Juego cambia lo que hace el Juego (tiempos, reglas), no solo cómo se ve o se oye. Todas están apagadas por
defecto y así los digests son los de la v1. Como cambian el estado, tienen que quedar en las grabaciones, los save states y las
sesiones de testing (NFR-12). El mecanismo es uno solo (historia 10.3) y cada opción nueva lo reutiliza.

## Mecanismo

- `port_options` (`port/psyq/options.h`, definida en `port/psyq/scene.c`) es una máscara con un bit por opción. El código
  del Juego la consulta dentro de un bloque `DW1_PORT`.
- **Cambia solo en un VBlank, junto con el mando.** La Shell publica la máscara que eligió el jugador en la palabra `OPTIONS` de
  `port/host/web/input.c` y el hilo del Juego la aplica justo antes de leer los botones.
- **Grabaciones:** cada línea es `VBLANK BOTONES [OPCIONES]`, con las dos últimas en hexadecimal. La tercera columna aparece solo
  cuando las opciones cambian; sin ella siguen como estaban. Una grabación sin opciones es idéntica a las de la v1, y las viejas se
  leen igual. Una opción desconocida es un error: la grabación es de una versión más nueva.
- **Save states:** `port_options` y la última máscara grabada son parte del estado (`port_scene_state`). Al cargar, la
  reproducción usa las opciones con las que se jugó; al terminar, rigen las que el jugador tiene ahora, y ese cambio queda
  grabado.
- **Sesiones:** suben la grabación, así que `session.py replay` repite también las opciones.
- `run.py --inputs` y `check_replay.py` repiten las opciones. El bot no las conoce: `--session` y `--prefix` rechazan una
  grabación que las tenga.

## Agregar una opción

1. Un bit nuevo en `port/psyq/options.h` y en `PORT_OPTIONS_ALL`. Los bits publicados no se reutilizan ni cambian de
   sentido.
2. El efecto en `src/` o `port/`, consultando `port_options` cada vez: puede cambiar en cualquier VBlank.
3. En la Shell (`port/web/dev/index.html`): la entrada en `GAME_OPTIONS`, el control en Opciones y el campo en `game`
   de PortSettings, con su migración.
4. Un arranque de `tools/port/scenes/starts.py` que la prenda en su tercera columna, con su digest fijo: queda probada en
   nativo, ASan, Chromium y Firefox. `web_state` ya prueba que las opciones viajan en un save state.

## Opciones

| Bit | Opción | Efecto |
|---|---|---|
| `1` | `short_fades`, «Fundidos cortos» | Los fundidos de 20 cuadros o más duran la mitad |

### Fundidos cortos

`renderFadeOut` y `renderFadeIn` (`src/main/fade.c`) cuentan de a dos. El contador pasa siempre por números pares, porque el
Juego espera `FADE_OUT_CURRENT == 10` para mostrar el nombre del mapa. Los fundidos de menos de 20 cuadros, como varios del
combate, no cambian.

Medido en el arranque `kar` (salida de un mapa caminando), en VBlanks desde que empieza el fundido (`scene_short_fades`):

| | Original | Cortos |
|---|---|---|
| Se cambia el mapa | 57 | 30 |
| Empieza a aparecer el mapa nuevo | 332 | 305 |
| Termina de aparecer | 421 | 367 |

La carga del disco, entre la primera y la segunda fila, no cambia; en el navegador esos VBlanks no se esperan. Los 57 eventos
de la transición (cambio de mapa, secciones de guion, objetos, música, estados del jugador y del compañero) son los mismos y en el mismo orden.
