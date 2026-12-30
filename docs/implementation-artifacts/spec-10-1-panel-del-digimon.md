---
title: 'Panel del Digimon'
type: 'feature'
created: '2026-12-30'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El jugador cuida a su Digimon adivinando: el Juego muestra parte de su estado y solo en un menú (FR-21).

**Approach:** Panel de la Shell con hambre, cansancio, peso, disciplina, felicidad, errores de cuidado y barra de virus,
leídos de `PartnerPara`. Se abre con un botón o `F9`, no tapa el Juego, se recuerda y no cambia ningún digest.

</frozen-after-approval>

## Implementation Notes

- `port/host/web/partner.c` copia los campos con los encabezados del Juego; la Shell no conoce direcciones ni offsets de `src/`.
- «Hay compañero» se deduce sin tocar `src/`: verdadero en el punto seguro del bucle principal, falso al cargarse el overlay
  de videos (`plat_overlay`, gancho débil nuevo en `playtest.c`). El título y el modo VS siempre siguen a un video.
- PortSettings v9: `partner_panel`.
- Se agrega la energía junto al hambre: es el valor que decide si una comida atrasada suma un error de cuidado.

## Review Triage Log

- medium, corregido: ninguna prueba veía vaciarse el panel con una partida en marcha; ahora sí, en el final del Juego.
- medium, corregido: sin prueba del hambre ni del nombre; sin prueba de la migración v8 a v9.
- low, corregido: `F9` con Ctrl, Alt o Meta también abría el panel; «-35 de 100» confundía; ejemplo de PortSettings viejo.
- low, sin corregir: en pantalla completa sin lugar ni para ×1, el panel no se muestra. No pasa en pantallas de 640 px o más.
- low, sin corregir: el botón dice «(F9)» aunque el jugador haya asignado esa tecla a otra cosa.
- false: falta probar el panel tras cargar un estado. La carga termina en el punto seguro, que es el mismo que marca al
  compañero en una partida normal (`plat_state_point`).
