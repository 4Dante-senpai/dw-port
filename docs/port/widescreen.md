# 16:9 por Escena (Historia 5.4)

Responde la pregunta abierta 2 del PRD: 16:9 es viable solo donde el fondo es 3D. En este Juego eso son las arenas del torneo
y del modo batalla. El resto son imágenes pre-renderizadas del tamaño de la pantalla (320 × 240), sin nada que mostrar a los
costados, y se ven en 4:3 con barras.

## Evidencia (2026-12-29)

Superficie que cubren por cuadro los dibujos 2D con textura y los polígonos 3D, en el build nativo: los 13 arranques de
`tools/port/scenes/starts.py` y una corrida en cada uno de los 242 mapas (4.000 VBlanks por mapa, caminando).

| Escena (overlay) | Cuadros con fondo 2D | Cuadros con fondo 3D | 16:9 |
|---|---|---|---|
| STD, torneo | 40 % (sala y menús) | 60 % (toda la arena) | Sí, en la arena |
| VS, modo batalla | 71 % (menús) | 25 % (todo el combate) | Sí, en el combate |
| BTL, TRN, TRN2, SHOP, KAR, MURD, FISH, DGET, DOOA, DOO2, EVL, EAB, ENDI | 100 % | 0 | No: barras |
| Los 242 mapas | ≥ 99 % | 0 | No: barras |
| MOV (videos) y título | Imagen completa | 0 | No: barras |

En cada combate de torneo o modo batalla los cuadros anchos forman un solo tramo seguido: la pantalla no alterna.

## Cómo funciona

- El Juego no cambia: ni la cámara, ni lo que dibuja, ni el digest. El Renderer WebGL2 dibuja una segunda copia de cada
  cuadro con 53 píxeles más a cada lado (426 × 240), donde están los polígonos que la consola recortaba.
- La interfaz 2D queda centrada, con la misma distribución. Los fundidos que cubren toda la pantalla se extienden.
- La decisión es por cuadro: ancho si no hay una imagen que cubra el 90 % y el 3D cubre al menos la mitad.
- `web_video` comprueba que las 320 columnas del centro son iguales a las de 4:3, con el mismo digest, y que la arena llena
  los costados.
