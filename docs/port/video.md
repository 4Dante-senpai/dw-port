# Opciones de video (Épica 5)

Tres opciones de la Shell, por defecto apagadas («original»): **Resolución 3D** (×1 a ×4), **Polígonos sin temblor** y
**Pantalla ancha 16:9** (`widescreen.md`). Se aplican desde el cuadro siguiente, con el Juego en marcha, y quedan en PortSettings (`video`).

## Los dos Renderers

- El **software** (`port/backend/gpu_soft`) corre siempre: los píxeles que escribe cuentan para el tiempo virtual y su VRAM es
  parte del estado del Juego. Las opciones de video no cambian ningún digest.
- El **WebGL2** (`port/backend/gpu_gl`) recibe las primitivas ya decodificadas (`gpu_shadow.h`) y mantiene su propia VRAM.
  Con «original» está apagado. Se puede encender o cambiar en cualquier cuadro, y tras cargar un save state, porque
  copia la VRAM del software.
- Repite en el fragment shader la aritmética entera del software, así que a ×1 el resultado es el mismo en cualquier GPU.
  Única excepción conocida: una primitiva que usa como textura los píxeles que ella misma está pintando. No pasa en
  ninguna de las Escenas probadas.

## Resolución y temblor

- El 2D y los fondos se dibujan en bloques enteros: conservan sus píxeles a cualquier resolución.
- El GTE anota la posición de cada vértice antes de recortarla a píxeles enteros (`port/backend/precise.c`). El vértice del
  paquete se reconoce por su dirección de memoria y su valor. Por encima de ×1 el 3D usa siempre esas posiciones.
- Las animaciones de textura que copian VRAM (`MoveImage`) copian píxeles de consola, sin detalle añadido.
- Si WebGL2 falla o no admite texturas tan grandes, se baja la resolución o sigue el Renderer software.
- Si el navegador pierde el contexto WebGL con el Juego en marcha (reinicio del driver, suspensión), sigue la imagen del
  software en 4:3; las opciones de video vuelven al recargar la página.
- «Polígonos sin temblor» las usa también a ×1 y aplica corrección de perspectiva a las texturas.

## Pruebas

- `web_gpu`: los casos de `test_gpu.c` más comandos al azar, a ×1, ×2, ×3 y ×4, con la VRAM comparada entera.
- `web_renderer`: compara la VRAM de los dos Renderers cada 10 cuadros en dos Escenas. Con `DW1_RENDERER=1`, la suite
  `starts` lo hace en las 13.
- `web_video`: título (2D) idéntico a ×3; un mapa con personajes 3D gana detalle solo en ellos y conserva el digest.
- `web_context`: con el contexto WebGL perdido, la imagen sigue avanzando y es la correcta.
- `gte`: posiciones precisas de un vértice en movimiento con la cámara quieta.
