---
title: 'Historia 12.2: Digimon de la ciudad'
type: 'feature'
created: '2027-01-01'
status: 'done'
route: 'dispatch'
baseline_commit: '766dc707c51493e3f6bc2bc213b24469f9a06584'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-12-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador no sabe a quién reclutó, a quién le falta traer a la ciudad ni cómo se hace.

**Approach:** Un segundo apartado en la guía de la izquierda, «Digimon de la ciudad»: prosperidad, cuántos hay, primero los que
faltan en la zona donde está el jugador y después el resto por zona, cada uno con lo que necesita y cómo se consigue.

## Boundaries & Constraints

**Always:**
- Pedido del dueño (2027-01-01): «si estoy en Ciudad Bicho, que sepa dónde estoy y me muestre que me faltan Kabuterimon y
  Kuwagamon y cómo se hace».
- Reclutado es `isTriggerSet(200 + id)` y prosperidad `readPStat(1)`; los 50 son los ids 3 a 58 de nivel 3 o más, como en
  `recalculatePPandArena`. Los nombres salen de `DIGIMON_DATA` y la zona de `CURRENT_SCREEN` y `MAP_ENTRIES`.
- Solo lectura: los digests no cambian.
- Pistas por niveles: a la vista, zona y nombre; al abrir, lo que necesita; en otro desplegable, la solución.
- Lo no confirmado lleva «(sin confirmar)». Los textos son los de Design Notes.
- Las reglas de la 12.1: no tapa el Juego, teclado, foco, casilla «Ocultar los que no tuve» sin efecto acá.

**Never:** tocar `src/`; archivos web nuevos; teletransportes ni cambios en la partida; mapa dibujado (queda pendiente en la
historia, el dueño pidió la lista).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Zona con faltantes | Beetle Land, sin 19 ni 51 | Primero «Estás en Beetle Land» con Kabuterimon y Kuwagamon | N/A |
| Zona completa | Los de la zona reclutados | «Estás en … No falta nadie acá» | N/A |
| Zona sin reclutas | Pantalla fuera de la tabla | El nombre de la zona y la lista general | Nombre vacío: sin línea de zona |
| Interior de la ciudad | Tienda, clínica, arena | Cuenta como File City | N/A |
| Todos | 50 marcas | «50 de 50» y ningún faltante | N/A |
| Sin partida | Título, VS, película | «Sin compañero por ahora»; sin lista | No leer el estado del Juego |

</frozen-after-approval>

## Code Map

- `port/host/guide.c`, `guide.h`, `port/host/web/partner.c` (`web_guide`) -- de la 12.1: sumar prosperidad, 50 marcas, nombres y
  zona a la misma lectura o a otra exportación del mismo estilo.
- `src/main/main.c:3955` -- `recalculatePPandArena`. `isTriggerSet`, `readPStat`: comprobar que solo lean.
- `src/main/map.c:470` -- `MAP_ENTRIES[255]`, `loadingName` es el índice de `MAP_NAME_PTR` (nombres del disco, con espacios a los
  lados). Grupos por índice: File City 8, 43 a 49, 53 a 55; Native Forest 0 a 4 y 68 (3 también es de Drill Tunnel); Tropical Jungle 5, 6, 69;
  Mt. Panorama 7, 9 a 11; Drill Tunnel 3, 12 a 17; Overdell 18, 19, 27 a 29, 65, 66; Great Canyon 20 a 24, 26, 39 y Ogre Fortress 25;
  Gear Savanna 30 y Trash Mountain 56; Dino 31 a 33; Freezeland 34, 35, 60; Misty Trees 38; Geko Swamp 41, 42; Toy Town 50, 61 a 63;
  Factorial 52, 57; Beetle Land 58; Mt. Infinity 59, 67. 51 es una cueva de la playa: sin zona. Comprobar 36, 37, 40 y 64 con
  la tabla; si no hay certeza, sin zona.
- `memory_cards/nunemon.mcd` -- partida privada, solo lectura: prosperidad 1 y solo el trigger 203 (Agumon). No copiarla ni nombrarla en tests.
- `port/web/tests/partner.spec.cjs` -- `edit`; en la copia de la tarjeta los triggers están en 0x290+245 (bit t: byte t>>3, máscara
  1 << t%8) y los pstats en 0x290+345. `port/host/tests/test_guide.c` -- prueba L1.

## Tasks & Acceptance

**Execution:**
- [x] `port/host/guide.c`, `port/host/guide.h`, `port/host/web/partner.c` -- exponer prosperidad, marcas, nombres y zona.
- [x] `port/host/tests/test_guide.c` -- cada marca contra su trigger, los 50 ids iguales a los de `recalculatePPandArena`, y la
  prosperidad calculada por esa función igual a la leída.
- [x] `port/web/dev/index.html` -- apartado «Digimon de la ciudad» con la tabla de Design Notes; los reclutados, juntos al final con ✓.
- [x] `port/web/tests/partner.spec.cjs` -- matriz, los 50 ids de la tabla, y al menos 3 partidas en puntos distintos (una con varias marcas).
- [x] `docs/port/controls.md` -- sección y fuentes de los textos, con enlace a Almar's Guides.

**Acceptance Criteria:**
- Given el cajón abierto, when el jugador recluta a alguien o cambia de zona, then la lista se actualiza en menos de un segundo.
- Given una partida repetida con el cajón abierto, when termina, then el digest es el nativo.

## Implementation Notes

- Green Gym (índice 36) cuenta como File City, la cueva de Leomon (37) como Drill Tunnel y el segundo Freezeland (40) como Freezeland; 64 (sin pantallas) como Overdell.
- La pantalla 7 (entrada del Drill Tunnel) es de dos zonas: «Estás en Native Forest y Drill Tunnel».
- El apartado nace cerrado y recuerda si se abrió (`localStorage.city_open`).
- Verificado: `tools/port/quick.sh` todo ok; `partner` 21/21 y `shell` 25/25 en Chromium y Firefox (`remote_run.sh`).

- Verificación final: una falla intermitente en Firefox («a phone upright», texto vacío). Medido con una sonda: a 360 px el botón
  «Guía» se corre 48 px entre 20 y 50 ms después de aparecer, cuando se muestran «Guardar» y «Cargar», y el clic se perdía. La
  prueba ahora espera la barra completa.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia | Destino |
|---|---|---|---|
| blind 2, edge 1: Nanimon no figura en sus cinco lugares | medium | ninguna pantalla pertenece a `varias`; puede decir «No falta nadie acá» con él presente | patch |
| gap 1: filas abiertas tras reconstruir | medium | las filas se mueven, pero ninguna prueba lo mira | patch |
| gap 2, blind 1: pantalla de dos zonas | medium | la doble zona es a propósito (entrada del Drill Tunnel); falta la prueba | patch (prueba y comentario) |
| gap 3: prosperidad mostrada | medium | la prueba acepta cualquier número | patch |
| gap 4: pantalla 255 | low | la guarda no se ejecuta en pruebas; un caso | patch |
| blind 3, edge 2: pantalla sin zona | low | la matriz pide el nombre y la lista general; es lo que hace | rechazado |
| blind 4: blur | low | a propósito: el foco retiene las teclas del Juego | rechazado |
| blind 5: TextDecoder en cada lectura | low | costo despreciable, cuatro veces por segundo | rechazado |
| blind 6: layout duplicado en C y JS | low | mismo patrón que 12.1; las pruebas del navegador leen todos los campos | rechazado |
| blind 7: 255 y 70 sin nombre | low | son los tamaños de las tablas de `src/main/map.c`, con comentario | rechazado |
| blind 8: orden de las pruebas de C | false | el barrido asigna todo el estado que usa en cada caso | rechazado |
| blind 9: prueba de Mt. Infinity | low | solo cuenta y el comentario nombra a MetalMamemon por MetalGreymon | patch |
| gap, otros: `web_city` sin lista de exportación | low | `EMSCRIPTEN_KEEPALIVE` alcanza (las pruebas la usan); falta por consistencia | patch |
| gap, otros: shotscity.spec.cjs | false | era mi script de capturas, ya borrado | rechazado |

## Design Notes

Filas: `[id, zona, necesita, cómo, sin confirmar]`. Hechos tomados de Almar's Guides, escritos con palabras propias.

```js
const ZONES = {ciudad: 'File City', bosque: 'Native Forest', jungla: 'Tropical Jungle', tunel: 'Drill Tunnel', panorama: 'Mt. Panorama', sabana: 'Gear Savanna', geko: 'Geko Swamp', niebla: 'Misty Trees', canon: 'Great Canyon', hielo: 'Freezeland', dino: 'Ancient Dino Region', overdell: 'Overdell', bichos: 'Beetle Land', juguetes: 'Toy Town', factorial: 'Factorial Town', infinito: 'Mt. Infinity', varias: 'Varias zonas'};
const RECRUITS = [
  [3, 'bosque', '', 'Está cerca de la entrada del bosque. Hablale y ganale el combate.'],
  [4, 'jungla', '', 'En el manglar, arriba a la derecha. Alcanza con hablarle.'],
  [5, 'ciudad', 'Prosperidad 15 o más', 'Hablá con Jijimon, salí de su casa y ganale a Greymon, que aparece en la ciudad.'],
  [6, 'infinito', 'Mt. Infinity abierto', 'Está en el camino de subida. Ganale el combate.', 1],
  [7, 'ciudad', 'Prosperidad 50 o más', 'Hablá con Jijimon, salí de su casa y ganale. Después queda abierto Mt. Infinity.'],
  [8, 'dino', 'Centarumon reclutado', 'Ganale en la zona veloz, seguí por la salida oculta hasta Meteormon y volvé.'],
  [9, 'tunel', '', 'Ganale a Drimogemon en la zona de viviendas y hablá con el que excava. Esperá 5 días, o pagá 500 bits por ayudante para apurarlo. Con un Champion se puede correr la roca; Meramon está detrás.'],
  [10, 'bosque', 'Shellmon reclutado; caña Amazing Rod', 'Leé el tablón de la ciudad. Pescá en Dragon Eye Lake a las 8 o a las 17 h y pedile ser amigos.'],
  [11, 'factorial', '', 'Seguí la historia de la ciudad, ganale a Giromon y después a Numemon.'],
  [12, 'infinito', 'Mt. Infinity abierto', 'Está en el camino de subida. Ganale el combate.', 1],
  [13, 'panorama', '', 'En las llanuras, con poca probabilidad (cerca de 5 %): entrá y salí hasta verlo. Hablale y ganale.'],
  [14, 'juguetes', 'Cherrymon te lleva a Toy Town', 'Entrá en el disfraz con un Numemon, ganale a WaruMonzaemon y llevale el engranaje a Tinmon.'],
  [17, 'niebla', '', 'Entrando desde Geko Swamp, al norte, cerca del precipicio. Alcanza con hablarle.'],
  [18, 'sabana', '', 'Hablale tres veces.'],
  [19, 'bichos', 'Greymon reclutado (Arena); Seadramon te lleva', 'Gimnasio de la derecha: hablá con el de abajo a la izquierda e invitalo a entrenar en la Arena.'],
  [20, 'hielo', 'Compañero de tipo Vaccine', 'En Ice Sanctuary, por pasadizos ocultos y teletransportes hasta el final.'],
  [21, 'canon', '', 'Subí con el ascensor hasta el nido y ganale.'],
  [22, 'hielo', '', 'Ganale dos veces: la segunda, al día siguiente entre las 16 y las 20 h.'],
  [23, 'hielo', '', 'Dejá que se enferme cerca del iglú un compañero que no soporta el frío. Volvé más tarde con uno que sí lo soporta.'],
  [24, 'hielo', 'Ogremon vencido en la cueva de Whamon', 'Hablale en su cueva después del combate con Ogremon.'],
  [25, 'jungla', 'Palmon reclutado', 'El día 15 conseguí una Rain Plant en la ciudad y usala en el brote, una pantalla al este del baño.'],
  [26, 'overdell', 'Shellmon reclutado; prosperidad 40 o más; compañero Virus', 'Leé la noticia 6 del tablón y andá al laboratorio secreto de la mansión.'],
  [27, 'factorial', '', 'Segunda pantalla al este. Aparece pocas veces; ganale.'],
  [28, 'panorama', 'Shellmon reclutado; prosperidad 45 o más', 'Leé la noticia 2 del tablón, apretá ✕ en los círculos de la zona de esporas, leé la noticia 8 y volvé.'],
  [31, 'sabana', '', 'Tres combates seguidos.'],
  [32, 'bosque', '', 'En la Cama de Kunemon, dale de comer y después ganale.'],
  [33, 'panorama', 'Centarumon reclutado; hablá con él en la clínica', 'En la zona de esporas, dale un objeto que cure.'],
  [34, 'tunel', 'Hablá con Yuramon sobre los bandidos', 'Ganale tres veces: en Great Canyon, en la cueva de Whamon en Freezeland y en el cruce de cuatro caminos del Drill Tunnel.', 1],
  [35, 'canon', 'Ogremon vencido en Ogre Fortress', 'Bajá con el ascensor y seguí hacia el oeste y el sudoeste. Hablale.'],
  [36, 'jungla', '', 'En Amida Forest, doblá en cada cruce del laberinto para salir por la puerta O.'],
  [37, 'overdell', '', 'En el cementerio, al sudeste. Contestá sí, sí y no.'],
  [38, 'tunel', 'Meramon reclutado', 'Hablale y volvé a los 3 días.'],
  [39, 'sabana', '', 'En Trash Mountain, el primero que te habla.', 1],
  [40, 'factorial', 'Numemon reclutado; tienda, clínica, restaurante y Arena abiertos', 'Seguí la historia de la ciudad y volvé al día siguiente.'],
  [41, 'factorial', 'Andromon reclutado', 'Hablale.'],
  [42, 'bosque', 'Prosperidad 50 o más; Mt. Infinity abierto', 'Entrá por la puerta del árbol al este de donde estaba Palmon y ganale.'],
  [45, 'sabana', '', 'Se escapa dos veces: cortale el paso.'],
  [46, 'bosque', '', 'Al sur del baño. Ganale el combate.'],
  [47, 'canon', 'Prosperidad 6 o más, para el puente', 'Trabajá en su tienda: 20 clientes y al menos 3075 bits de ganancia.'],
  [48, 'sabana', 'Meramon reclutado; prosperidad 45 o más', 'Llevale la tablilla de Leomon Ancestor’s Cave, a la que se entra por el Drill Tunnel.'],
  [49, 'bosque', '', 'En Coela Point, a la tarde: hablale, cruzá, volvé y hablale otra vez.'],
  [50, 'niebla', '', 'Dos pantallas al este de Geko Swamp y al norte, desde las 4 h hasta el amanecer. Ganale.'],
  [51, 'bichos', 'Seadramon te lleva', 'Gimnasio de la izquierda, el que está más al norte: elegí la segunda respuesta.'],
  [52, 'hielo', '', 'Hay tres en la zona: hacé un intercambio con cada uno.'],
  [53, 'varias', 'Terminar la historia de cada lugar', 'Encontralo en cinco lugares: Ogre Fortress, Leomon Ancestor’s Cave, Toy Town, las cloacas de Factorial Town y Ancient Dino Region. Salí y volvé a entrar en cada uno.'],
  [54, 'infinito', 'Mt. Infinity abierto', 'Está en el camino de subida. Ganale el combate.', 1],
  [55, 'jungla', '', 'Primera pantalla al este de la playa, con poca probabilidad (cerca de 5 %). Combate difícil.'],
  [56, 'infinito', 'Juego terminado y guardado', 'Volvé a la sala final, examiná el huevo y ganale.'],
  [57, 'hielo', '', 'Ganale al curling.'],
  [58, 'bosque', 'Tienda secreta abierta', 'De noche, cerca de Digimon Bridge: te embosca con poca probabilidad (cerca de 5 %).'],
];
```

## Verification

**Commands:**
- `tools/port/quick.sh` -- expected: todo `ok`.
- suites `partner` y `shell` en Chromium y Firefox, en trabajos separados a la vez con 20 s entre arranques -- expected: sin fallos.
