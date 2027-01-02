---
title: 'Historia 18.4: Memory cards en la nube'
type: 'feature'
created: '2027-01-02'
status: 'done'
route: 'dispatch'
baseline_commit: '6d5d6b62cac8d3104a14a193986219b0fa93b888'
review_loop_iteration: 0
context: ['{project-root}/docs/implementation-artifacts/epic-18-context.md', '{project-root}/docs/port/accounts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** La partida vive en un solo navegador: en otro equipo hay que exportarla e importarla a mano.

**Approach:** Con la cuenta abierta, el jugador activa «Partidas en la nube». Cada guardado del Juego sube su Memory card, y el inicio de otro
equipo ofrece la más nueva. Con dos versiones distintas no se pisa nada: la elección es de la 18.5.

## Boundaries & Constraints

**Always:**
- Viene apagado. Antes de activar, la página dice que suben las Memory cards, que el servidor las lee para sacar métricas y que nada más sube.
- El Juego siempre juega con la Memory card local; la red nunca lo demora ni lo detiene. Nada se descarga sobre una tarjeta con el Juego abierto.
- Una Memory card local solo se reemplaza si es idéntica a la última sincronizada y el jugador acepta. En cualquier otro caso es un conflicto: no se
  sube ni se baja nada de esa ranura, y las dos quedan intactas.
- Cada subida lleva el SHA-256 del contenido y el de la versión de la que parte (o «ninguna»). El servidor compara y cambia en una transacción.
- Se sincroniza lo que ya está escrito en IndexedDB. Un cambio pendiente sobrevive a cerrar la página y se sube en la próxima visita.
- El servidor acepta solo 131.072 bytes con cabecera `MC`, suma de control de la cabecera y del directorio, y cadena de bloques coherente.
- Cada pedido actúa sobre la cuenta de la sesión. La dirección no lleva ningún número de cuenta.
- Métricas solo agregadas y calculadas al pedirlas (`cli.mjs stats`).

**Never:** subir save states, ranuras, Pack, disco, opciones o grabaciones; leaderboards; borrar tarjetas del servidor desde acá; pantalla de conflictos e
historial (18.5).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Activar, nube vacía | Tarjeta local | Sube | N/A |
| Activar, local vacía | Tarjeta en la nube | La ofrece; al aceptar se escribe en la ranura | N/A |
| Activar, las dos iguales | Mismo hash | Queda sincronizada sin transferir | N/A |
| Activar, las dos distintas | Hashes distintos sin base común | Conflicto; nada cambia | «Hay dos versiones» |
| Guardado en el Juego | Nube en la versión base | Sube en segundo plano | Reintenta con espera creciente, hasta 5 min |
| Otro equipo avanzó | Local igual a la base | «Hay una partida más nueva», con fecha; al aceptar se baja | Hash de lo bajado distinto: se descarta |
| Cambió en los dos | Ninguna es la base | 409 y conflicto | Nada se pisa |
| Sin conexión | Guardado | Queda pendiente; sube al volver | El Juego sigue |
| Tarjeta dañada | Tamaño, cabecera o suma incorrectos | 400; la guardada no cambia | La página lo dice y no reintenta |
| Importación en la página | Archivo nuevo en una ranura | Es un cambio local como cualquier otro | N/A |
| Importada mientras subía | El contenido local cambió durante la subida | La base es lo subido; lo nuevo queda pendiente | N/A |
| Sesión vencida | 401 | Deja de sincronizar y conserva lo pendiente | «Volvé a entrar» |
| Otra cuenta en el mismo navegador | Base de la cuenta anterior | No vale la base: se trata como recién activada | N/A |
| Límite | Más de 60 escrituras por minuto | 429 con `Retry-After`, respetado | N/A |

</frozen-after-approval>

## Code Map

- `port/server/` -- `db.mjs` (SQL y migraciones), `server.mjs` (rutas, sesión, `Origin`, límites), `test.mjs`. Agregar una migración.
- `port/web/dev/index.html` -- `readCards`, `cardsEditor` (importar), `attachCards` (`persist` escribe cada copia con `durability: 'strict'`; enganchar la
  subida después, sin esperarla), `dwStore`, pestaña «Cuenta» de la 18.3, `#notes` del inicio para el aviso de partida más nueva.
- `dwStore` abre la versión 3 de `dw1`. El estado de la sincronización cabe en `settings` (clave `cloud`): no hace falta subir la versión.
- `port/psyq/card_image.c`, `docs/port/memcard.md` -- formato de la tarjeta, sumas de control y cadena de bloques.
- `src/main/main_menu.c:88-150` -- `SavegamePayload` y `SaveFile`. Comprobado con una partida real: el archivo `BASLUS-01032DMR*` ocupa un bloque; los
  datos empiezan en 0x200 del bloque; dentro de ellos, `scriptState` está en 0x290 y la prosperidad (`pstats[1]`) en `scriptState` + 346; suma de control (int32) en
  0x4FC = suma de bytes de 0 a 0x4E4 más la de 0x500 a 0xF00 (`createSavegameChecksum`).
- `port/web/tests/cards_helpers.cjs`, `cards.spec.cjs` -- leer y escribir tarjetas en las pruebas. Las de `h.pattern` no tienen formato válido: para subir hace
  falta una sintética con cabecera y sumas.

## Tasks & Acceptance

**Execution:**
- [x] `port/server/card.mjs` -- validar una tarjeta y leer de ella si hay partida de Digimon World y su prosperidad
- [x] `port/server/db.mjs`, `server.mjs` -- `GET /api/cards` (ranura, hash, fecha), `GET /api/cards/<0|1>`, `PUT /api/cards/<0|1>` con `X-Card-Sha256` y
  `X-Card-Base`; cada subida se guarda como copia, con 5 anteriores como máximo, listas para la 18.5
- [x] `port/server/cli.mjs` -- `stats`: cuentas, tarjetas, cambios en 30 días, con partida, reparto por prosperidad (0-19, 20-49, 50-79, 80 o más)
- [x] `port/web/dev/index.html` -- sincronización, interruptor en «Cuenta» con su aviso, estado por ranura y oferta en el inicio
- [x] `port/server/test.mjs`, `port/web/tests/cloud.spec.cjs` (suite `cloud`, registrada en CTest) -- la matriz; «otro equipo» es otro contexto del navegador
- [x] `docs/port/accounts.md` -- qué se sincroniza, cuándo y qué es un conflicto

**Acceptance Criteria:**
- Given un guardado en un equipo, when se abre la página en otro y se acepta, then la ranura tiene los mismos bytes
- Given dos cuentas, when una pide o cambia cualquier ranura, then nunca ve ni toca la de la otra
- Given el servicio caído en cualquier momento de una subida o bajada, when vuelve, then cada lado tiene una tarjeta entera, la anterior o la nueva
- Given las partidas en la nube apagadas, when se juega y se guarda, then no hay pedidos a `/api/cards`

## Implementation Notes

- `pending` es el hash de una subida sin respuesta; lo pendiente de subir se deduce de comparar la tarjeta local con la base.
- `saved` (fecha del servidor) se guarda junto a `base`: con L igual a B solo se ofrece una tarjeta posterior; si no, es conflicto.
- Otra cuenta que la recordada apaga las partidas en la nube y borra las bases. `fresh` marca que el interruptor se encendió y ninguna
  cuenta lo usó todavía, para distinguir eso de una activación hecha por la cuenta nueva. «Salir» también las apaga.
- `account` sale de `GET /api/cards`; `GET /api/me` no cambia.
- La preparación de `login.spec.cjs` pasó a `account_helpers.cjs`; la tarjeta sintética, a `card_fixture.cjs` (la usa también `test.mjs`).

## Spec Change Log

## Review Triage Log

| Hallazgo | Veredicto | Evidencia |
|---|---|---|
| Otra cuenta tras una sesión vencida: suben las tarjetas del jugador anterior sin aviso | high | Cierto. Con otra cuenta el interruptor se apaga. Más estricto que la matriz («recién activada»): manda «antes de activar, la página dice…» |
| Un respaldo restaurado ofrece una tarjeta vieja como «más nueva» | high | Cierto. Se compara la fecha; si es anterior, es un conflicto |
| Una bajada y una sincronización a la vez pisan la base | high | Cierto. Una cola |
| Un error en la ranura 1 frena la 2; 403 y 413 reintentan siempre; cualquier 400 es «dañada»; 409 sin espera | medium | Cierto. Corregido |
| «Salir» termina en «Tu sesión venció»; el interruptor muestra un estado no guardado | low | Cierto. Corregido |
| `prosperity` ignora la segunda copia de la partida | low | Cierto: `main_menu.c` la usa. Corregido |
| Entrar por otra dirección que la registrada falla sin explicación | medium | Visto en testing (IP en vez de nombre). La página dice cuál abrir |
| El validador solo ve tarjetas sintéticas | medium | Tarjeta vacía del port en `test.mjs`. Además, a mano: acepta 16 tarjetas escritas por el Juego y una partida real |
| Sin prueba: importar durante una bajada, apagar, cambio de cuenta con tarjeta, subida por nginx | medium | Cierto. Pruebas agregadas |
| Dos pestañas a la vez | false | El candado `dw1-game` deja una sola página activa |
| «Jugar» con una oferta pendiente o una bajada en curso termina en conflicto | low | Real. La red no demora el Juego (regla); el conflicto no pierde nada y se resuelve en la 18.5. Rechazado |
| Las 5 copias no se pueden recuperar | false | Es la 18.5 |
| El número de cuenta no viaja en la subida | low | La sesión solo cambia saliendo de la página. Rechazado |

## Design Notes

Estado por ranura en `cloud`: `{account, enabled, slots: [{base, pending}]}`. `base` es el hash de la última versión que tuvieron los dos lados. Comparar hash
local (L), base (B) y nube (N) decide todo:

```text
L == N            sincronizada (B = L)
L != N, N == B    subir L con base B
L != N, L == B    ofrecer N
los tres distintos, o sin B y las dos existen    conflicto
```

Sin B y con un solo lado: subir o bajar ese lado. Una ranura local vacía sin B nunca se sube ni borra la de la nube.

## Verification

**Commands:**
- `tools/port/docker_run.sh node --test port/server/test.mjs` -- expected: todo pasa
- `DW_IMAGE=dw-port:remote tools/port/docker_run.sh python3 -I -B port/web/tests/run.py build/port/web cloud`, y `login`, `cards`, `shell` -- expected: pasan en los dos navegadores
