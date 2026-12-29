---
title: 'Escala entera de pantalla y pantalla completa'
type: 'feature'
created: '2026-12-29'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** El Juego se ve en una ventana de 320×240 (FR-20).

**Approach:** Opción ×1 a ×4 en la Shell, guardada en `PortSettings` (por defecto ×1), y un botón de pantalla completa con
el mayor múltiplo entero que entre. Vecino más cercano; no cambia la VRAM ni el estado del Juego.

</frozen-after-approval>

## Implementation Notes

- Solo cambia el tamaño CSS de `#screen` (`port/web/dev/index.html`); el canvas y el hilo del juego no se enteran.
- El múltiplo se calcula en píxeles del dispositivo: con zoom fraccionario los píxeles siguen siendo iguales entre sí.
- `PortSettings` pasa a la versión 4 (`scale`), con migración desde la 3.
- Prueba en `settings.spec.cjs`: patrón de ruido con el juego en pausa y comparación de cada píxel de la captura.
- La opción es un botón cíclico y no una lista: una lista enfocada se queda con las teclas del juego (revisión).
- El juego solo usa 320×240 (`GsInitGraph` en `src/main/main.c`); el múltiplo se aplica al tamaño del cuadro.

## Review Triage Log

- medium, corregido: la lista de tamaños retenía el foco y las teclas; ahora es un botón.
- medium, corregido: sin prueba con densidad fraccionaria (1,5 en Chromium; Playwright no la emula en Firefox).
- low, corregido: `requestFullscreen` ausente (se oculta el botón), ubicación y versión en `controls.md`, tolerancia de
  ±1 limitada a Firefox, píxeles también comprobados en pantalla completa.
- low, documentado: el tamaño se redondea a píxeles enteros del monitor con zoom fraccionario; pantalla completa oculta
  pausa y volumen.
- low, sin corregir: mover la ventana a un monitor de otra densidad sin `resize` (se corrige al cambiar el tamaño);
  avisos ocultos en pantalla completa (siguen visibles al salir); ×4 mayor que la ventana (elección del jugador).
- false: sin prueba de migración v3 a v4; la de v2 pasa por ella con campos desconocidos.
- false: estado del Juego sin comprobar; solo cambia CSS del canvas del hilo principal, que el hilo del juego no lee.
