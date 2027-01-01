---
status: final
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - docs/planning-artifacts/prds/prd-dw-port-2026-10-11/prd.md
  - docs/planning-artifacts/architecture/architecture-dw-port-2026-10-11/ARCHITECTURE-SPINE.md
  - docs/planning-artifacts/epics.md
  - docs/port/video.md
  - docs/port/save-states.md
  - CLAUDE.md
mode: autónomo (lista de mejoras aprobada por el dueño el 2026-12-30; los menús del workflow se confirman sin parada humana, como en la v1)
---

# DW1 Web Port v2 - Mejoras opcionales, desglose en épicas

## Resumen

Mejoras que el dueño aprobó el 2026-12-30. La v1 (`epics.md`, épicas 2 a 9) no cambia y tiene prioridad: la v2 no frena
sus cierres. No hay PRD ni documento de UX propios de la v2: los requisitos están en este documento. Las épicas siguen la numeración de la v1.

La v2 levanta para sí cuatro "No objetivos" del PRD (§7): multijugador, traducciones, cambios en las reglas y, desde el
2026-12-31, cuentas con partidas en la nube (épica 18). Siguen fuera
las versiones JP y PAL y la carga de otros juegos.

**Orden:** 10 → 12.1 y 12.2 (adelantadas por el dueño el 2027-01-01) → 18 → 11 → 12 → 13 → 14 → 15 → 16 → 17 (el dueño pidió la 18 a continuación de la 10). Solo la 14 necesita otra épica de la v2 (la 13); las demás se pueden
adelantar. Las historias se hacen en orden dentro de cada épica.

## Inventario de requisitos

### Requisitos funcionales

- FR-21: Panel con el estado del Digimon compañero.
- FR-22: Varias ranuras de guardado con captura y fecha.
- FR-23: Fundidos más cortos entre zonas.
- FR-24: Rebobinar unos segundos.
- FR-25: Controles táctiles.
- FR-26: Instalar la página como aplicación.
- FR-27: El idioma del Juego se cambia a español durante la partida, sin otra versión del disco.
- FR-28: Todo el texto del Juego está en español: diálogos, menús, nombres de objetos y carteles dibujados.
- FR-29: Letra en alta resolución.
- FR-30: Guía de evoluciones: qué le falta al compañero para cada forma.
- FR-31: Mapa y progreso: Digimon reclutados y por reclutar.
- FR-32: Logros.
- FR-33: Modo VS entre dos personas en la misma computadora.
- FR-34: Modo VS online por enlace de invitación.
- FR-35: Reglas de arena: niveles parejos, equipos de tres y elección por turnos.
- FR-36: Control directo del Digimon en combate (primero, estudio de viabilidad).
- FR-37: Filtro de TV antigua.
- FR-38: Texturas y fondos de mapa reemplazables por un paquete del usuario.
- FR-39: Música reemplazable por archivos del usuario.
- FR-40: Más cuadros por segundo que el original.
- FR-41: Correcciones opcionales de errores del juego original.
- FR-42: Modo aleatorio.
- FR-43: Dificultad ajustable y partida nueva+.
- FR-44: Compartir y ver repeticiones.
- FR-45: Partidas en la nube: las Memory cards del jugador se guardan en el servidor propio y siguen en sus otros equipos.
- FR-46: Cuenta con login externo (Google o similar), sin contraseñas propias.

### Requisitos no funcionales

Los NFR-1 a NFR-10 de la v1 siguen vigentes, con estos agregados:

- NFR-11 Original intacto: todo viene apagado. Con las opciones de la v2 apagadas, los digests de `scene_starts` y de los
  playtests son los de la v1.
- NFR-12 Reproducible: una opción que cambia el estado del Juego queda en la grabación de inputs, en los save states y en
  las sesiones. Una repetición usa las opciones con las que se grabó. Las que solo cambian la imagen o el sonido de salida no alteran ningún digest.
- NFR-13 Contenido derivado: el repositorio no guarda texto ni imágenes del disco. La traducción usa como clave un hash
  del texto original. Los paquetes de texturas se generan en el equipo del usuario. Incluir la traducción en un deploy
  público lo decide el dueño (7.3).
- NFR-14 Red solo por pedido: enmienda de NFR-5. Únicamente el VS online y la sincronización usan la red, y solo después de que el
  usuario los active. La Imagen del disco y el Pack nunca salen del equipo.
- NFR-15 Datos mínimos: la cuenta guarda un identificador, un apodo y las Memory cards. Nada de contraseñas ni del mail. El
  jugador puede bajar sus datos y borrarlos.

### Requisitos adicionales de la arquitectura

- Los cambios en `src/` van con `DW1_PORT`, una fila por bloque en `docs/port/src-changes.md`, y `make compare` idéntico.
- El tiempo virtual (AD-8) sigue siendo el único reloj del Juego: lo que venga de la red entra como input en un VBlank.
- El Renderer software sigue siendo el oráculo (AD-9): las mejoras de imagen van en el WebGL2 o después.
- Los registros nuevos en IndexedDB suben la versión de la base `dw1` y migran los datos existentes (AD-13).
- Un save state no se puede cargar en otro build (`docs/port/save-states.md`); las Memory cards sí.

### Requisitos de UX

Sin documento de UX. Las pantallas nuevas usan los estilos de `port/web/dev/index.html`, funcionan con teclado y no tapan el Juego por defecto.

## Mapa de cobertura

| Requisito | Historias |
|---|---|
| FR-21 a FR-26 | 10.1 a 10.6, en ese orden; 10.7 rehace su presentación |
| FR-27 | 11.1, 11.2, 11.3 |
| FR-28 | 11.4, 11.5, 11.6, 11.7, 11.9 |
| FR-29 | 11.8 |
| FR-30, FR-31, FR-32 | 12.1, 12.2, 12.3 |
| FR-33 | 13.1, 13.2 |
| FR-34 | 13.3, 13.4, 13.5, 13.6 |
| FR-35 | 14.1, 14.2, 14.3 |
| FR-36 | 14.4 |
| FR-37, FR-39 | 15.1, 15.2 |
| FR-38 | 15.3, 15.4, 15.5 |
| FR-40 | 15.6, 15.7 |
| FR-41 | 16.1 |
| FR-42 | 16.2, 16.3 |
| FR-43 | 16.4, 16.5 |
| FR-44 | 17.1, 17.2 |
| FR-45 | 18.4, 18.5 |
| FR-46 | 18.1, 18.2, 18.3 |
| NFR-11, NFR-12 | 10.3 crea el mecanismo; lo usa toda historia que cambie el estado del Juego |
| NFR-13 | 11.1, 15.5 |
| NFR-14 | 13.4, 13.5, 18.4 |
| NFR-15 | 18.1, 18.3, 18.6 |

## Lista de épicas

| Épica | Qué gana el jugador |
|---|---|
| 10 Comodidades de partida | Ve cómo está su Digimon, guarda en varias ranuras, rebobina y juega desde el celular |
| 11 El juego en español | Cambia el idioma en plena partida y lee todo en español |
| 12 Guía, progreso y logros | Sabe qué le falta para cada evolución y a quién le queda reclutar |
| 13 VS entre dos personas | Pelea contra otra persona, en la misma computadora u online |
| 14 Arena | Combates parejos, por equipos y con elección por turnos |
| 15 Imagen y sonido | Filtro de TV, texturas y música propias, movimiento más fluido |
| 16 Volver a jugarlo | Errores corregidos, modo aleatorio, dificultad y partida nueva+ |
| 17 Compartir repeticiones | Guarda un momento de su partida y lo muestra |
| 18 Cuenta y partidas en la nube | Entra con su cuenta de Google y sigue su partida en cualquier equipo |

## Epic 10: Comodidades de partida

El jugador entiende mejor a su Digimon, guarda sin miedo y juega donde quiera.

### Story 10.1: Panel del Digimon

Como jugador,
quiero ver hambre, cansancio, peso, disciplina, felicidad, errores de cuidado y barra de virus de mi compañero,
para cuidarlo sin adivinar (FR-21).

**Criterios de aceptación:**

**Given** una partida en curso
**When** el jugador abre el panel con un botón o una tecla
**Then** los valores coinciden con los del Juego (`PartnerPara`, `include/dw/params.h`) y se actualizan solos
**And** en el título, los videos y el modo VS el panel indica que no hay compañero
**And** el panel solo lee memoria: el digest de un playtest es el mismo con el panel abierto y cerrado
**And** no tapa el Juego y su estado (abierto o cerrado) se recuerda

### Story 10.2: Ranuras de guardado con captura

Como jugador,
quiero varias ranuras de guardado rápido con captura, fecha y nombre,
para volver a distintos momentos (FR-22).

**Criterios de aceptación:**

**Given** una partida en curso
**When** el jugador guarda en una ranura, recarga la página y la carga
**Then** el Juego continúa en el mismo estado, también si guardó en combate
**And** cada ranura muestra captura, fecha y tiempo de juego, y pide confirmación antes de reemplazarse o borrarse
**And** el guardado manual que ya existe pasa a la primera ranura sin perderse
**And** una ranura de otro build se muestra como no disponible y sugiere usar la Memory card
**And** sin espacio en el navegador, el guardado falla con un mensaje y las ranuras anteriores quedan intactas

### Story 10.3: Fundidos más cortos

Como jugador,
quiero que el paso entre zonas tarde menos,
para esperar menos (FR-23, NFR-12).

**Criterios de aceptación:**

**Given** la opción apagada
**When** corren `scene_starts` y los playtests
**Then** los digests son los de la v1
**And** encendida, el cambio de zona tarda menos VBlanks, con la medida antes y después en la evidencia
**And** la opción queda en grabaciones, save states y sesiones por un mecanismo común de opciones del Juego, y su repetición da el mismo digest en nativo y web
**And** los eventos del guion durante el fundido ocurren todos y en el mismo orden

### Story 10.4: Rebobinar

Como jugador,
quiero volver unos segundos atrás,
para corregir un error (FR-24).

**Criterios de aceptación:**

**Given** al menos 30 segundos de juego en el mundo
**When** el jugador rebobina
**Then** el Juego vuelve al menos 10 segundos y continúa; repetir los mismos inputs desde ahí da el mismo digest
**And** en combate vuelve al último punto disponible, y la espera se mide y se avisa
**And** con la opción encendida se cumple NFR-2 y la memoria usada queda dentro de un límite documentado
**And** rebobinar no deshace una escritura en la Memory card; la Shell lo aclara

### Story 10.5: Controles táctiles

Como jugador en celular o tablet,
quiero botones en pantalla,
para jugar sin teclado (FR-25).

**Criterios de aceptación:**

**Given** un dispositivo táctil
**When** empieza el Juego
**Then** aparecen la cruceta y los 14 botones, y se pueden mantener varios a la vez
**And** un dedo que sale del botón, o una llamada que interrumpe, suelta la tecla
**And** en vertical y horizontal los controles no tapan la pantalla del Juego en 360 px de ancho
**And** se mide el ritmo en un teléfono real y se registra; si no cumple NFR-2, la Shell avisa que es experimental

### Story 10.6: Instalar como aplicación

Como jugador,
quiero instalar la página,
para abrir el Juego como un programa más (FR-26).

**Criterios de aceptación:**

**Given** Chrome de escritorio o Android con HTTPS
**When** el jugador la instala
**Then** abre en su propia ventana, con el ícono del port, y funciona sin conexión
**And** el manifiesto y los íconos no contienen arte del disco y entran en el límite de NFR-3
**And** el Pack y las partidas del navegador siguen disponibles
**And** sin HTTPS (el testing actual usa HTTP) la Shell no ofrece instalar

### Story 10.7: Rediseño del Shell

Como jugador,
quiero una página moderna y cómoda, con la identidad del Juego,
para llegar a mi partida sin ver botones sueltos ni datos técnicos (FR-21 a FR-26; pedido del dueño, 2026-12-31).

**Criterios de aceptación:**

**Given** la maqueta que aprobó el dueño
**When** abre la página en una computadora o en un teléfono
**Then** ve inicio, pausa, partidas y opciones con ese diseño, con el menú arriba en la computadora y abajo en el teléfono
**And** el título es propio, con letras pixeladas (el dueño descartó el logo del disco el 2027-01-01); el repositorio y la imagen no contienen arte del disco
**And** el público no ve commit, registro ni mediciones; en testing hay una sección Debug que los muestra
**And** la animación del inicio no corre durante el Juego
**And** se conservan las partidas, las Memory cards y las opciones guardadas, y el contrato con el servidor de publicación

## Epic 11: El juego en español

El jugador elige español en Opciones, en plena partida. Los textos los traduce el proyecto a partir de la versión USA.

### Story 11.1: Inventario de textos y formato de la traducción

Como traductor del proyecto,
quiero la lista completa de textos con su contexto y su espacio disponible,
para traducir sin omitir nada ni romper cuadros (FR-27, NFR-13).

**Criterios de aceptación:**

**Given** el disco del usuario
**When** corre la herramienta
**Then** extrae a una carpeta ignorada por Git los textos de `DG.SCN` (unos 13.500 fragmentos), los de `src/` y la lista de imágenes con texto
**And** cada entrada tiene hash, mapa o pantalla, ancho y líneas disponibles, y códigos de control
**And** el archivo de traducción versionado tiene solo hash y español; un test falla si contiene texto original
**And** un test informa claves faltantes, sobrantes y repetidas con contexto distinto

### Story 11.2: Letras del español

Como jugador,
quiero ver tildes, ñ, ü, ¿ y ¡,
para leer español correcto (FR-27).

**Criterios de aceptación:**

**Given** la letra del Juego, que tiene 79 símbolos en la versión USA
**When** se dibuja un texto con todos los signos del español
**Then** todos se ven, con el estilo y la altura de la letra original (11 píxeles) y dibujados para el port
**And** el ancho de cada letra se respeta en diálogos y menús
**And** los textos en inglés se dibujan igual que antes, píxel a píxel

### Story 11.3: Cambio de idioma en caliente

Como jugador,
quiero cambiar el idioma durante la partida,
para no reiniciar (FR-27).

**Criterios de aceptación:**

**Given** una partida en curso en un mapa ya traducido
**When** el jugador elige español
**Then** el siguiente cuadro de diálogo sale en español, sin recargar la página ni el mapa
**And** volver a inglés funciona igual, y la elección se recuerda
**And** la traducción conserva la cantidad de cuadros y opciones de cada diálogo: los mismos inputs llevan al mismo estado del Juego, sin contar imagen ni texto
**And** un texto sin traducir sale en inglés y queda en un registro
**And** el idioma viaja en grabaciones y save states

### Story 11.4: Diálogos en español, primera parte

Como jugador,
quiero en español el comienzo y la ciudad,
para entender la historia desde el principio (FR-28).

**Criterios de aceptación:**

**Given** el inventario de la 11.1
**When** se traduce la primera mitad del guion: introducción, File City y las zonas cercanas
**Then** el 100 % de esas entradas tiene traducción y ninguna excede su ancho ni sus líneas (test automático)
**And** un glosario fija nombres propios, objetos, técnicas y tono en español neutro
**And** los nombres de los Digimon no se traducen
**And** una captura por mapa se revisa y se fija por hash

### Story 11.5: Diálogos en español, segunda parte

Como jugador,
quiero en español el resto de la historia hasta el final,
para terminar el juego en mi idioma (FR-28).

**Criterios de aceptación:**

**Given** el glosario de la 11.4
**When** se traduce el resto de `DG.SCN`, incluidos los finales y los créditos con texto
**Then** el guion completo tiene traducción, con los mismos controles de espacio
**And** los tramos automáticos de la 6.7 llegan a los créditos en español sin textos en inglés en el registro

### Story 11.6: Menús, objetos y combate en español

Como jugador,
quiero en español los menús, objetos, técnicas y mensajes de combate,
para no mezclar idiomas (FR-28).

**Criterios de aceptación:**

**Given** los textos que están en `src/`
**When** el idioma es español
**Then** se traducen en los puntos donde se dibujan, sin cambiar las tablas originales ni `make compare`
**And** cubre menú, inventario, tiendas, entrenamiento, combate, torneo, VS, pesca, minijuegos y Memory card
**And** el nombre que escribe el jugador no se traduce
**And** los 13 arranques de `scene_starts` se capturan en español y se revisan

### Story 11.7: Carteles y textos dibujados

Como jugador,
quiero en español los textos que son imágenes,
para que no quede nada en inglés (FR-28).

**Criterios de aceptación:**

**Given** la lista de imágenes con texto de la 11.1
**When** el idioma es español
**Then** se reemplazan por versiones dibujadas para el port, reconocidas por el hash de la imagen original al subirse a la VRAM
**And** el logotipo del título queda como está
**And** cambiar de idioma con un cartel en pantalla lo actualiza al volver a cargarse, o antes
**And** ninguna imagen nueva contiene partes del disco (`data_leak_check`)

### Story 11.8: Letra en alta resolución

Como jugador,
quiero letra nítida al agrandar la pantalla,
para leer mejor (FR-29).

**Criterios de aceptación:**

**Given** el Renderer WebGL2 a ×2 o más
**When** se enciende la opción
**Then** el texto se dibuja a la resolución de salida, en la misma posición y con el mismo ancho, en inglés y en español
**And** la letra tiene licencia que permite distribuirla y entra en NFR-3
**And** los colores, sombras y la aparición letra por letra se conservan
**And** es una opción de imagen: no cambia ningún digest

### Story 11.9: Revisión completa en pantalla

Como jugador,
quiero una traducción revisada dentro del juego,
para no encontrar frases cortadas o sin sentido (FR-28).

**Criterios de aceptación:**

**Given** la traducción completa
**When** el recorrido automático abre los mapas y pantallas de la v1 en español
**Then** no hay textos cortados, encimados ni en inglés
**And** el dueño puede marcar una frase desde la Shell: se guarda su clave y su contexto en la sesión
**And** las frases marcadas se corrigen o se responden en `docs/port/translation.md`

## Epic 12: Guía, progreso y logros

El jugador ve lo que el juego esconde, con control de los spoilers.

### Story 12.1: Guía de evoluciones

Como jugador,
quiero ver qué le falta a mi Digimon para cada evolución posible,
para criarlo con un objetivo (FR-30).

**Criterios de aceptación:**

**Given** un compañero en cualquier etapa
**When** el jugador abre la guía
**Then** lista sus evoluciones posibles y, por requisito, el valor actual y el necesario, leídos de `EVOLUTION_REQS`
**And** la forma que la guía da como próxima es la que elige el Juego, comprobado con un barrido de casos contra su propia función
**And** los casos especiales (objetos, muerte, eventos) se explican
**And** por defecto muestra todos los nombres, con una opción para ocultar los de formas no vistas (dueño, 2027-01-01)

### Story 12.2: Mapa y reclutas

Como jugador,
quiero ver a quién recluté, quién falta y dónde está,
para completar la ciudad (FR-31).

**Criterios de aceptación:**

**Given** una partida o una Memory card
**When** el jugador abre el progreso
**Then** muestra la prosperidad y los Digimon reclutados según los indicadores del Juego
**And** cada uno pendiente ofrece una pista por niveles: zona, condición y solución
**And** los indicadores se comprueban contra al menos 3 partidas en distintos puntos
**And** el mapa está dibujado para el port (pendiente: el dueño pidió la lista el 2027-01-01; ver `deferred-work.md`)

### Story 12.3: Logros

Como jugador,
quiero logros por metas del juego,
para tener nuevos objetivos (FR-32).

**Criterios de aceptación:**

**Given** una partida en curso
**When** el jugador cumple una meta (primera evolución, reclutas, torneos, final)
**Then** se registra una sola vez, con fecha, y se avisa sin pausar el Juego
**And** detectarla solo lee memoria: no cambia ningún digest
**And** los logros se conservan entre partidas y se pueden borrar
**And** cargar un guardado viejo no los quita ni los repite

## Epic 13: VS entre dos personas

El juego ya trae el modo VS con dos mandos. Online se envían solo los inputs: el port da el mismo resultado en todos los navegadores soportados.

### Story 13.1: Segundo mando

Como segundo jugador,
quiero mi propio mando o mi parte del teclado,
para jugar en la misma computadora (FR-33).

**Criterios de aceptación:**

**Given** dos gamepads, o un gamepad y el teclado, o el teclado compartido
**When** los dos jugadores presionan botones a la vez
**Then** cada uno llega a su mando (`PadRead`, mitad baja y alta) sin mezclarse
**And** se asignan y reasignan en Opciones, y un mando desconectado no le quita el suyo al otro
**And** las grabaciones guardan los dos mandos y las anteriores, de uno solo, siguen funcionando

### Story 13.2: VS completo en la misma computadora

Como jugador,
quiero elegir Digimon de dos Memory cards y pelear contra otra persona,
para usar el modo VS como en la consola (FR-33).

**Criterios de aceptación:**

**Given** dos Memory cards con Digimon guardados
**When** los dos jugadores hacen un combate completo, desde la selección hasta el resultado
**Then** cada uno da órdenes solo a su Digimon y el combate termina sin caídas, en nativo, Chromium y Firefox con el mismo digest
**And** se documenta qué datos de cada tarjeta usa el modo VS
**And** queda un arranque de `starts.py` con inputs de los dos mandos

### Story 13.3: Estudio de sincronización

Como desarrollador,
quiero comprobar que dos páginas se mantienen iguales enviando solo inputs,
para elegir el diseño online antes de construirlo (FR-34).

**Criterios de aceptación:**

**Given** dos navegadores con el mismo Pack y build
**When** juegan un combate intercambiando inputs con demora, variación y pérdida simuladas
**Then** el estado coincide en cada control durante 10 combates, entre Chromium y Firefox
**And** se mide la fluidez con 50, 100 y 200 ms de ida y vuelta, y se elige la demora de input
**And** se decide entre esperar los inputs y predecirlos: el modo VS no pasa por el punto de copia de los save states, y ese costo se mide
**And** la decisión queda como AD nuevo en la arquitectura

### Story 13.4: Invitación y conexión

Como jugador,
quiero mandar un enlace a otra persona,
para conectarnos sin cuentas (FR-34, NFR-14).

**Criterios de aceptación:**

**Given** dos jugadores con el Juego instalado en su navegador
**When** uno crea una sala y el otro abre el enlace
**Then** se conectan directamente por WebRTC; el servidor propio solo los presenta
**And** build o Pack distintos se rechazan con un mensaje claro
**And** antes de conectar se avisa que el otro jugador puede ver la dirección IP
**And** el enlace vence, sirve para una sola persona y el servidor no guarda partidas
**And** si la red impide la conexión directa, se informa; usar un servidor intermediario lo decide el dueño

### Story 13.5: Combate online

Como jugador,
quiero un combate VS completo contra otra persona por internet,
para pelear a distancia (FR-34, NFR-14).

**Criterios de aceptación:**

**Given** dos jugadores conectados
**When** cada uno elige su Digimon y pelean
**Then** el combate termina con el mismo resultado en los dos equipos
**And** solo se envían los datos de los Digimon elegidos y los inputs, nunca la Memory card completa; los datos recibidos se validan antes de usarse
**And** el combate corre aparte de la partida de cada uno, que queda intacta
**And** cada jugador puede tener su idioma y sus opciones de imagen
**And** si los estados difieren, el combate se detiene, avisa y guarda un diagnóstico

### Story 13.6: Cortes, abandono y revancha

Como jugador,
quiero que un corte breve no arruine el combate y poder pedir revancha,
para jugar varias seguidas (FR-34).

**Criterios de aceptación:**

**Given** un combate online
**When** la conexión se corta menos de 10 segundos
**Then** el combate espera, avisa y continúa igual en los dos equipos
**And** pasado ese tiempo, o si alguien cierra la página, termina sin trabarse
**And** los dos ven la calidad de la conexión y pueden pedir revancha sin crear otra sala

## Epic 14: Arena

Reglas nuevas sobre el modo VS, para que gane quien juega mejor y no quien entrenó más horas. Necesita la Épica 13.

### Story 14.1: Combates parejos

Como jugador,
quiero igualar las estadísticas de los dos Digimon,
para una pelea justa (FR-35).

**Criterios de aceptación:**

**Given** dos Digimon de niveles distintos
**When** los jugadores eligen «Parejo»
**Then** los dos pelean con un presupuesto igual de estadísticas que conserva sus proporciones y sus técnicas
**And** las partidas guardadas no cambian
**And** en 1.000 combates automáticos por cruce de un conjunto representativo se publica el porcentaje de victorias, y los desvíos grandes se ajustan o se documentan

### Story 14.2: Equipos de tres

Como jugador,
quiero pelear con tres Digimon, uno tras otro,
para armar una estrategia (FR-35).

**Criterios de aceptación:**

**Given** dos equipos de tres
**When** un Digimon cae
**Then** entra el siguiente, el rival conserva su vida y la serie termina cuando un equipo se queda sin Digimon
**And** el orden se elige antes de empezar sin que el rival lo vea
**And** funciona en la misma computadora y online, con el mismo resultado en los dos equipos

### Story 14.3: Elección por turnos

Como jugador,
quiero elegir y vetar Digimon por turnos de una lista común,
para jugar aunque no tenga un Digimon entrenado (FR-35).

**Criterios de aceptación:**

**Given** una lista de Digimon con estadísticas parejas definida por el port
**When** los jugadores vetan y eligen por turnos con tiempo límite
**Then** se arman los equipos y empieza la serie de la 14.2
**And** si se acaba el tiempo se elige por el jugador con una regla igual en los dos equipos
**And** no hace falta tener una Memory card

### Story 14.4: Estudio de control directo

Como dueño del proyecto,
quiero saber si vale la pena manejar al Digimon directamente,
para decidir antes de invertir en casi otro juego (FR-36).

**Criterios de aceptación:**

**Given** el combate actual, donde el jugador da órdenes y el Digimon decide sus movimientos
**When** se arma un prototipo con movimiento, un ataque y una defensa para un solo Digimon
**Then** el dueño lo prueba y decide seguir o descartarlo
**And** el informe estima qué falta: animaciones, colisiones, equilibrio, rival automático y online
**And** si sigue, sus historias se escriben aparte; si no, el prototipo se borra

## Epic 15: Imagen y sonido

El jugador ajusta cómo se ve y cómo suena, sin cambiar el Juego.

### Story 15.1: Filtro de TV antigua

Como jugador,
quiero un filtro que imite un televisor de tubo,
para verlo como en su época (FR-37).

**Criterios de aceptación:**

**Given** cualquiera de los dos Renderers
**When** se enciende el filtro
**Then** se aplica a la imagen final con intensidad ajustable, también en pantalla completa
**And** cumple NFR-2 en el hardware de referencia y no cambia ningún digest
**And** no produce patrones irregulares a ×1, ×2, ×3 y ×4

### Story 15.2: Música propia

Como jugador,
quiero reemplazar canciones por archivos míos,
para jugar con otra banda sonora (FR-39).

**Criterios de aceptación:**

**Given** archivos de audio elegidos por el jugador y asignados a canciones del Juego
**When** el Juego pide una de esas canciones
**Then** suena el archivo, en bucle, y respeta el volumen, los fundidos y las pausas del Juego
**And** los efectos de sonido no cambian
**And** los archivos quedan en el navegador y se pueden borrar
**And** el estado del Juego y su digest son los mismos que con la música original

### Story 15.3: Paquete de texturas

Como jugador,
quiero cargar un paquete con texturas mejores,
para ver a los personajes con más detalle (FR-38).

**Criterios de aceptación:**

**Given** un paquete con imágenes nombradas por el hash de la textura y su paleta
**When** el Renderer WebGL2 dibuja una textura incluida en el paquete
**Then** usa la nueva, y las que faltan siguen como antes
**And** reconoce las que el Juego mueve por la VRAM y las que cambian de paleta; las que no puede reconocer se listan
**And** un paquete dañado o demasiado grande se rechaza con un mensaje, y hay un límite de memoria documentado
**And** el Juego sigue con el Renderer software si WebGL2 falla

### Story 15.4: Fondos de mapa en alta resolución

Como jugador,
quiero fondos más nítidos,
para que no contrasten con los personajes en alta resolución (FR-38).

**Criterios de aceptación:**

**Given** un paquete con fondos completos por mapa
**When** el jugador entra a ese mapa con resolución ×2 o más
**Then** ve el fondo nuevo alineado al píxel con el original, también al desplazarse
**And** no se ven uniones entre los bloques con los que el Juego arma el fondo
**And** los objetos animados y los que tapan al personaje siguen en su lugar

### Story 15.5: Generar el paquete en casa

Como jugador,
quiero una herramienta que genere el paquete a partir de mi disco,
para no depender de archivos con derechos de autor (FR-38, NFR-13).

**Criterios de aceptación:**

**Given** el disco del usuario
**When** corre la herramienta en su equipo
**Then** exporta texturas y fondos, los agranda con un método elegido y arma el paquete para la 15.3 y la 15.4
**And** se comparan al menos dos métodos con capturas, y sus licencias permiten el uso
**And** el usuario puede reemplazar cualquier imagen a mano y volver a armarlo
**And** los archivos generados quedan fuera de Git y del deploy, con el control del hook

### Story 15.6: Estudio de más cuadros por segundo

Como desarrollador,
quiero saber dónde se puede suavizar el movimiento,
para no construir algo que se vea peor (FR-40).

**Criterios de aceptación:**

**Given** que el Juego espera varios VBlanks por cuadro
**When** se mide el ritmo real por escena y se prueba a interpolar vértices entre dos cuadros en un mapa y en un combate
**Then** el informe dice qué se puede interpolar y qué no: cortes de cámara, partículas y personajes que aparecen
**And** mide la demora de input que agrega
**And** termina con una recomendación: seguir, limitarlo a algunas escenas o descartarlo

### Story 15.7: Movimiento más fluido

Como jugador,
quiero ver el Juego a 60 cuadros por segundo,
para que el movimiento sea más suave (FR-40).

**Criterios de aceptación:**

**Given** una recomendación favorable de la 15.6; si es desfavorable, la historia se cierra sin hacerse
**When** se enciende la opción en las escenas aprobadas
**Then** se muestran cuadros intermedios a la velocidad original del Juego
**And** los cortes de cámara y los cambios de zona no muestran deformaciones, con capturas de cada caso
**And** el digest no cambia y la demora agregada se informa en Opciones

## Epic 16: Volver a jugarlo

Opciones que cambian las reglas. Se eligen al empezar una partida y quedan marcadas en ella.

### Story 16.1: Correcciones opcionales

Como jugador,
quiero corregir errores del juego original, de a uno,
para jugar sin sus fallos conocidos (FR-41).

**Criterios de aceptación:**

**Given** una lista de errores comprobados en el código o en el emulador de referencia, con su efecto
**When** el jugador enciende una corrección
**Then** cambia solo ese comportamiento, con un test que falla sin ella
**And** apagadas, el Juego conserva sus errores y sus digests
**And** cada error tiene una explicación de una línea en Opciones
**And** lo que no se pudo comprobar no entra en la lista

### Story 16.2: Modo aleatorio de objetos y reclutas

Como jugador,
quiero una partida con objetos y reclutas mezclados a partir de una semilla,
para que cada partida sea distinta (FR-42).

**Criterios de aceptación:**

**Given** una semilla
**When** se empieza una partida nueva
**Then** la misma semilla da siempre la misma partida, en cualquier navegador
**And** un comprobador demuestra que la partida se puede terminar, sobre 1.000 semillas
**And** la semilla se guarda con la partida, y una Memory card de una partida aleatoria se distingue al cargarla
**And** se puede descargar la lista de cambios para consultarla

### Story 16.3: Modo aleatorio de enemigos

Como jugador,
quiero enemigos mezclados dentro de un rango razonable,
para no saber qué espera en cada zona (FR-42).

**Criterios de aceptación:**

**Given** una semilla con la opción encendida
**When** el jugador recorre los mapas
**Then** los enemigos cambian, con una dificultad que crece con el avance
**And** los combates obligatorios de la historia se pueden ganar
**And** todos los mapas cargan sin caídas con los modelos cambiados, dentro de la memoria del Juego, en un recorrido automático

### Story 16.4: Dificultad

Como jugador,
quiero elegir una dificultad menor o mayor,
para adaptar el Juego a mi experiencia (FR-43).

**Criterios de aceptación:**

**Given** las opciones fácil, original y difícil
**When** el jugador elige una
**Then** cambian valores documentados: fuerza de los enemigos, ganancia de entrenamiento y ritmo de hambre y cansancio
**And** «original» da los digests de la v1
**And** se puede cambiar durante la partida y queda registrado

### Story 16.5: Partida nueva+

Como jugador que terminó el juego,
quiero empezar de nuevo conservando parte de lo logrado,
para seguir con mis recuerdos (FR-43).

**Criterios de aceptación:**

**Given** una partida terminada
**When** el jugador elige partida nueva+
**Then** la historia empieza de cero y conserva lo que elija de una lista: dinero, objetos y técnicas
**And** la partida original queda intacta en su ranura
**And** los eventos del comienzo funcionan con lo conservado, comprobado con los tramos automáticos de la 6.7

## Epic 17: Compartir repeticiones

El jugador muestra lo que hizo. Las historias 17.3 y 17.4 (sincronizar con un código, sin cuentas) pasaron a la épica 18 el
2026-12-31.

### Story 17.1: Guardar una repetición

Como jugador,
quiero descargar un tramo de mi partida como archivo liviano,
para compartir un momento (FR-44).

**Criterios de aceptación:**

**Given** una sesión en curso
**When** el jugador guarda la repetición
**Then** el archivo lleva los inputs, las opciones, la versión del build, el hash del Pack y las Memory cards del comienzo
**And** antes de guardarlo se avisa que incluye esas Memory cards
**And** no lleva copias de memoria, que contienen datos del disco

### Story 17.2: Ver una repetición

Como jugador,
quiero abrir la repetición de otra persona,
para verla en mi propio Juego (FR-44).

**Criterios de aceptación:**

**Given** una repetición y el mismo disco
**When** el jugador la abre
**Then** se reproduce igual, con pausa y velocidad, y termina en el mismo estado
**And** mis partidas y Memory cards no cambian
**And** si es de otro build o el estado difiere, avisa en vez de mostrar algo distinto
**And** un archivo dañado o manipulado se rechaza sin afectar la página

## Epic 18: Cuenta y partidas en la nube

El jugador entra con una cuenta que ya tiene y encuentra su partida en cualquier equipo. Pedida por el dueño el 2026-12-31,
para después de la épica 10.

**Reglas de la épica:**

- Es opcional: sin cuenta, sin conexión o con el servidor caído, el Juego funciona y guarda en el navegador como hoy.
- Solo suben Memory cards. Los save states y las ranuras no: contienen memoria del Juego con datos del disco y no sirven en otro build.
- El servicio va en rutas nuevas del mismo origen y no cambia las que ya existen. `/sessions/` sigue respondiendo 404 en el servidor público.
- **Decidido por el dueño (2026-12-31):** puede entrar cualquiera que tenga cuenta del proveedor; quién llega a la página lo filtra, mientras
  dure la etapa de pruebas, el login que ya tiene el servidor. El servicio se hace desde el principio como si fuera público.
- **Decidido por el dueño (2026-12-31):** el servidor puede leer las Memory cards, para sacar métricas. No van cifradas desde el
  navegador, y la página lo dice antes de activar las partidas en la nube.
- Abrir el servicio a otras personas es publicar: lo aprueba el dueño, como la 7.3.

### Story 18.1: Estudio y decisiones

Como dueño,
quiero decidir con información cómo se guardan las cuentas y las partidas,
para no rehacer el servicio después (FR-45, FR-46, NFR-15).

**Criterios de aceptación:**

**Given** la página actual, con COOP, COEP y CSP, detrás de un login del servidor
**When** se estudian el login, la base y dónde corre el servicio
**Then** un ADR elige el proveedor de login, la base, el lenguaje del servicio, el despliegue y las copias de seguridad
**And** una prueba mínima muestra que el login por redirección vuelve a la página sin perder el aislamiento que necesita el Juego
**And** el login del Juego no depende del que hoy protege al servidor: quitar ese filtro no cambia las cuentas ni las partidas
**And** el ADR dice qué métricas se sacan de las Memory cards y para qué, sin guardar más datos que los necesarios

### Story 18.2: Servicio y base de datos

Como dueño,
quiero un servicio chico con su base en mi servidor,
para guardar las partidas sin depender de otra empresa (FR-45, FR-46).

**Criterios de aceptación:**

**Given** las decisiones de la 18.1
**When** se despliega el servicio
**Then** corre en su propio contenedor, con la base en un volumen, y la imagen de la página sigue siendo de solo lectura
**And** la base se respalda sola y una prueba restaura un respaldo
**And** las claves del login y de la base no están en el repositorio, en la imagen ni en los registros
**And** actualizar el servicio conserva los datos, y con el servicio caído la página y el Juego siguen andando

### Story 18.3: Entrar con mi cuenta

Como jugador,
quiero entrar con mi cuenta de Google,
para no crear otra contraseña (FR-46, NFR-15).

**Criterios de aceptación:**

**Given** la página abierta sin cuenta
**When** el jugador toca «Entrar» y acepta en Google
**Then** vuelve a la página con la sesión iniciada y elige un apodo
**And** el servidor guarda un identificador y el apodo, sin mail ni contraseña
**And** la sesión va en una cookie que el código de la página no puede leer, vence y se cierra con «Salir»
**And** las pruebas usan un proveedor de login simulado y cubren un ingreso cancelado, uno manipulado y una sesión vencida
**And** sin entrar, la página no hace ningún pedido al servicio

### Story 18.4: Memory cards en la nube

Como jugador,
quiero mis Memory cards en mis otros equipos,
para seguir la partida donde la dejé (FR-45, NFR-14).

**Criterios de aceptación:**

**Given** una cuenta con las partidas en la nube activadas
**When** el jugador guarda en el Juego en un equipo y abre la página en otro
**Then** el segundo ofrece la partida más nueva
**And** vienen apagadas; antes de activarlas la página avisa que el servidor las lee para sacar métricas
**And** al activarlas, las Memory cards que ya estaban en el navegador no se pierden ni se pisan
**And** sin conexión el Juego funciona igual y sube los cambios después
**And** cada subida lleva el hash de su contenido y el de la versión de la que parte: una Memory card dañada o basada en una versión vieja no
reemplaza a la guardada
**And** el servicio acepta solo Memory cards de 128 KB con formato válido, con límite de pedidos, y nadie puede leer ni cambiar las de otra cuenta

### Story 18.5: Conflictos y copias anteriores

Como jugador,
quiero elegir qué partida conservar si jugué en dos equipos,
para no perder progreso (FR-45).

**Criterios de aceptación:**

**Given** la misma Memory card cambiada en dos equipos
**When** se sincronizan
**Then** la Shell muestra las dos con su fecha y su contenido, y no reemplaza ninguna sin elección
**And** se conservan las últimas 5 copias y se pueden restaurar
**And** un corte durante la sincronización deja la copia anterior o la nueva, nunca una dañada

### Story 18.6: Mis datos

Como jugador,
quiero bajar y borrar lo que el servidor guarda de mí,
para decidir sobre mis datos (NFR-15).

**Criterios de aceptación:**

**Given** una cuenta con partidas guardadas
**When** el jugador pide sus datos
**Then** baja sus Memory cards, con las copias anteriores, en el formato que ya importa la página
**And** «Borrar mi cuenta» pide confirmación, borra la cuenta, las copias y las sesiones, y no toca lo guardado en el navegador
**And** borrar la cuenta borra también las métricas que se puedan asociar a ella
**And** la página explica qué se guarda, para qué, dónde y cuánto tardan los respaldos en olvidarlo

## En espera: tablas de clasificaciones

Sin historias, por decisión del dueño (2026-12-31). Usarían las cuentas de la épica 18. Antes hay que resolver con el dueño las trampas y
las Memory cards editadas:

- El hash de la última Memory card no alcanza: cada guardado legítimo lo cambia, y quien edita la partida puede calcular el nuevo.
- Subir la grabación de los botones para que el servidor repita la partida queda descartado por intrusivo.
