# Funciones no verificadas con el compilador matching (Historia 8.4)

Funciones de `src/` que no están en `upstream/main` y que no se compararon con objdiff. **Ninguna** (2026-12-29): upstream tiene
en C todo el código del juego USA, y el port no agregó funciones a la rama PS1.

El job `matching` corre `make` y `make compare` en cada push. Además, `tools/port/ci/preproc_check.sh` (L0a) exige que cada
TU, preprocesada sin `DW1_PORT`, sea idéntica a la de upstream. Una función nueva en la rama PS1 hace fallar ese control; por
eso no hay un script aparte. Si alguna vez se agrega una a propósito, se registra acá y se ajusta ese control.
