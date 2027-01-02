---
title: 'Historia 18.5: Conflictos y copias anteriores'
type: 'feature'
created: '2027-01-02'
status: 'done'
route: 'dispatch'
baseline_commit: '06fe321944b8826bd93a97abc012f6dfc8a47646'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md', '{project-root}/docs/port/accounts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Si el jugador avanzó en dos equipos, la 18.4 detecta el conflicto pero no deja resolverlo, y no hay cómo volver a una copia anterior.

**Approach:** «Cuenta» muestra las dos versiones con su fecha y su contenido y el jugador elige cuál sigue. Las últimas 5 copias anteriores de cada
ranura se ven y se restauran desde el mismo lugar.

## Boundaries & Constraints

**Always:**
- Ninguna versión se reemplaza sin una elección explícita. La que no se elige queda entre las copias anteriores: antes de bajar la de la nube, la local se
  sube como copia; si esa subida falla, no se baja nada.
- El contenido se lee de la tarjeta en la página: nombre del jugador y del compañero, horas jugadas y prosperidad. El foco y el orden no sugieren una por defecto.
- Una copia anterior que guardó un conflicto cuenta entre las 5; nunca se descarta por eso la versión actual.
- Restaurar crea una versión nueva con ese contenido; no borra la historia. Con el Juego abierto no se ofrece.
- Un corte en cualquier punto deja en cada lado una tarjeta entera, la anterior o la nueva.

**Never:** mezclar dos tarjetas; resolver solo por fecha; guardar más de 5 copias anteriores por ranura.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Conservar esta | Conflicto | La local pasa a ser la actual; la de la nube queda como copia | La nube cambió mientras tanto: 409, se vuelve a mostrar |
| Usar la de la nube | Conflicto | La local sube como copia y después se baja la otra | Falla la copia: no cambia nada |
| Decidir después | Conflicto | Sigue sin sincronizar y el aviso queda en «Cuenta» | N/A |
| Sin partida | Tarjeta formateada o de otro juego | «Sin partida de Digimon World» | Datos dañados: «No se puede leer» |
| Sexta copia | 5 anteriores | Se descarta la más vieja | N/A |
| Restaurar | Copia anterior | Pasa a ser la actual en la nube y en la ranura local | Local sin sincronizar: primero sube como copia |
| Cierre de la página | En medio de una elección | Al volver, el conflicto sigue o está resuelto | N/A |

</frozen-after-approval>

## Code Map

- `port/server/db.mjs`, `server.mjs` -- versiones por ranura de la 18.4. `port/server/card.mjs` -- lectura de la tarjeta; la página necesita la misma lectura, chica,
  en `index.html`.
- En la tabla `cards` de la 18.4 la tarjeta actual es la fila más nueva de la ranura. Una copia que no pasa a ser la actual rompe esa regla: elegir cómo
  marcarla (migración 3) sin dejar nunca una ranura sin actual.
- El bloque de una partida tiene una segunda copia en 0x200 + 0xF00, que se usa si la primera está dañada (ver `prosperity` en `card.mjs`).
- `src/main/main_menu.c:88-150` -- dentro de los datos (bloque + 0x200): `playtimeHours` uint16 en 0x1DA, `playerName` en 0x467 y `digimonName` en 0x47B (20 bytes
  cada uno, Shift JIS terminado en cero), prosperidad en 0x290 + 346. Comprobado con una partida real.
- `port/web/dev/index.html` -- sincronización y pestaña «Cuenta» de la 18.3 y la 18.4; la guía ya decodifica Shift JIS de ancho completo.
- `port/web/tests/cloud.spec.cjs` -- suite de la 18.4.

## Tasks & Acceptance

**Execution:**
- [x] `port/server/server.mjs`, `db.mjs` -- `GET /api/cards/<ranura>/versions`, `GET /api/cards/<ranura>/versions/<n>`, y subir una copia sin volverla la actual
- [x] `port/web/dev/index.html` -- comparación, elección, copias anteriores y restauración
- [x] `port/server/test.mjs`, `port/web/tests/cloud.spec.cjs` -- la matriz, con cortes en cada pedido de las dos elecciones
- [x] `docs/port/accounts.md` -- cómo se resuelve un conflicto

**Acceptance Criteria:**
- Given cualquier elección, when termina, then la versión no elegida se puede restaurar byte a byte
- Given un corte en cada pedido posible, when se reintenta, then nunca falta una de las dos versiones
- Given un teclado solo, when se resuelve un conflicto, then se puede hacer entero y el foco no se pierde

## Implementation Notes

- Sin migración 3: la copia se inserta y en la misma transacción la fila actual se mueve arriba (`keepCard` en `db.mjs`). Volver atrás el
  despliegue no exige restaurar la base.
- La fecha de la tarjeta local se anota en el almacén `cards` (`date0`, `date1`) en la misma transacción que la escribe. Las escritas
  antes de esta historia muestran «fecha desconocida».
- Restaurar olvida la base antes de subir: un corte queda como conflicto y nunca como subida automática.
- «Bajar» (18.4) también guarda primero la local como copia.

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| Restaurar ida y vuelta repite contenidos y desplaza versiones distintas de las 5 copias | high | Cierto. Al subir se quita la copia repetida, en la misma transacción |
| «Elegir» sin nada que elegir si falla la lectura o hay un Juego abierto | medium | Cierto. Solo aparece con la comparación lista |
| Un fallo de red borra la comparación, la lista abierta y el foco | medium | Cierto. Se conserva lo dibujado |
| Tarjeta local ilegible o dañada: sin copias a la vista ni salida | medium | Cierto. Se ven las copias y el mensaje dice qué hacer |
| Una elección encolada sobre un estado viejo | medium | Cierto. Los botones quedan deshabilitados hasta terminar |
| Restaurada en la nube y no en el navegador: el mensaje dice que nada cambió | medium | Cierto. Lo dice |
| Una copia ilegible impide restaurar las demás | medium | Cierto. Se aísla |
| Ruta literal `/:n` responde 500; mensaje de otra cuenta; foco tras «Decidir después» | low | Cierto. Corregido |
| Sin prueba: ranura 2, Jugar durante una restauración, copia antes de «Bajar», fecha local, segunda copia y nombres japoneses | medium | Cierto. Pruebas agregadas |
| La fecha de una copia es la de cuando llegó al servidor | low | Real. La fecha de juego no está en la tarjeta; el texto muestra además las horas jugadas. Rechazado |
| Botones del color de la tarjeta que los contiene | medium | Visto en capturas propias, en PC y teléfono. Corregido |

## Verification

**Commands:**
- `tools/port/docker_run.sh node --test port/server/test.mjs` -- expected: todo pasa
- `DW_IMAGE=dw-port:remote tools/port/docker_run.sh python3 -I -B port/web/tests/run.py build/port/web cloud` y `shell` -- expected: pasan en los dos navegadores
