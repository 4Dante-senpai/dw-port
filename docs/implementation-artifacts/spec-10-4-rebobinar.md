---
title: 'Rebobinar'
type: 'feature'
created: '2026-12-30'
status: 'done'
route: 'oneshot'
review_loop_iteration: 0
context: ['docs/implementation-artifacts/epic-10-context.md', 'docs/port/save-states.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Un error cuesta volver al último guardado (FR-24).

**Approach:** Opción, apagada por defecto, que conserva en memoria las copias que el Juego ya toma cada 5 s, con un límite de 64 MiB.
Un botón y `F7` vuelven al menos 10 s; en combate se reproduce hasta ese punto y la espera se mide y se avisa. La Shell aclara
que la Memory card no se deshace.

</frozen-after-approval>

## Verification

- `web_state`, Chromium y Firefox: rebobinar en el mapa y en combate con ×2, 3D al doble, sin temblor y 16:9, en una página recién
  abierta, y mismo digest en nativo; 80 s en vivo con la opción encendida dentro de NFR-2 y del límite de memoria.

## Review Triage Log

- critical, corregido: el autosave tomado al rebobinar podía ser la última copia de la partida deshecha. El hilo del Juego avisa
  la carga recién después de tomar su copia, así que la Shell no ve la vieja. Vale también para cargar una ranura.
- high, corregido por lo mismo: esa copia podía entrar en la lista de las que se pueden rebobinar.
- medium, corregido: las pruebas no veían ese autosave, ni el corte de la grabación, ni un botón mantenido a través del corte.
- low, corregido: botón activo con el Juego terminado; mensaje falso al repetir `F7`; «combate» en esperas que no lo son; tres frases de la
  documentación; un pedido de carga que podía perderse entre dos lecturas de la palabra `LOAD`.
- Encontrado por la prueba en combate: la espera pasaba de cinco minutos en Chromium sin GPU, porque la repetición dibujaba con todas las
  opciones de video. Ahora no las usa: 24 s en Chromium y 40 s en Firefox para 2.866 VBlanks.
