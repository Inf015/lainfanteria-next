# Entrega T-008 — ronda 3

**Estado:** LISTA PARA QA

D01, D02 y D03 quedaron FIXED según `reporte-qa-r2.md`. En esta ronda no se tocaron: el diff de r3 son solo `scripts/staging/logica.mts`, `scripts/staging/copiar.mts` y `tests/unidad/staging.test.ts`, y solo en lo que hace a D04.

## Defecto → fix → test
| Defecto | Fix | Test (falla sin el fix) |
| ------- | --- | ----------------------- |
| **T-008-D04** (S1/P2): un `bigint` por encima de 2^53 − 1 llega redondeado por `JSON.parse`, el INSERT lleva otro `id` y `--verificar` no lo detecta | **Clase:** todo entero de la base que pasa por JS como `number` (PK, FK, `orden` o cualquier otro, también dentro de arreglos). La decisión del PM es **abortar**, no copiarlo como texto.<br>**Detección:** `enterosInseguros` devuelve tabla, columna e id de cada entero que no es `Number.isSafeInteger`. Un double ≥ 2^53 siempre es entero, así que alcanza con mirar los enteros — `logica.mts:435`, `:450`, `:462`.<br>**Copia:** la comprobación corre apenas se lee prod, antes de los huérfanos, las fotos, el plan y el SQL. Si encuentra algo, sale con código 1 («No se escribió nada…» más una línea por hallazgo) — `copiar.mts:260`, `:268-270`. Las fotos recién empiezan en `:281`.<br>**`--verificar`:** mismo criterio sobre las filas de prod (`copiar.mts:263`) y de staging (`:156-158`). Para los `bigint` que `pg` devuelve como texto en las secuencias usa `enteroSeguroDeTexto` antes de cualquier `Number()` (`logica.mts:467`, `copiar.mts:221`). Cualquier hallazgo da FALLA. | `tests/unidad/staging.test.ts` › "enterosInseguros (D04)":<br>"2^53 − 1 pasa"<br>"2^53 + 1 en la pk aborta, nombrando tabla, columna e id"<br>"2^53 + 1 en una FK aborta, con el id de la fila hija"<br>"también en cualquier otro entero (orden) y en negativos fuera de rango"<br>"un negativo seguro, los decimales, el texto y los nulos pasan"<br>"mira adentro de arreglos"<br>"mismo criterio para los bigint que pg devuelve como texto (secuencias en --verificar)" |

### Las regresiones fallan sin el fix
Neutralicé un momento la comprobación en `logica.mts`: `esEnteroInseguro` → `return false` y `enteroSeguroDeTexto` sin `Number.isSafeInteger`. Fue sobre una copia en el scratchpad, sin stash. Corrí las pruebas y restauré (`cmp` idéntico):

```
$ npx vitest run tests/unidad/staging.test.ts   # con el fix revertido
     × 2^53 + 1 en la pk aborta, nombrando tabla, columna e id 5ms
     × 2^53 + 1 en una FK aborta, con el id de la fila hija 1ms
     × también en cualquier otro entero (orden) y en negativos fuera de rango 0ms
     × mira adentro de arreglos 0ms
     × mismo criterio para los bigint que pg devuelve como texto (secuencias en --verificar) 0ms
      Tests  5 failed | 86 passed (91)
```
Con el fix: `Tests  91 passed (91)`. "2^53 − 1 pasa" y "un negativo seguro… pasan" siguen verdes con el fix revertido. Es lo esperado: son las propiedades que el fix no puede romper.

No hay prueba de unidad de que el aborto ocurra **antes** de escribir, porque es el orden del runner y ejecutarlo requiere red. La evidencia es estática: `copiar.mts:260-271` corre antes de `enParalelo(fotos…)` (`:281`) y de `escribirEnStaging`.

## Commits
```
e4ef705 fix(db): abortar la copia ante enteros fuera del rango seguro de JS (T-008 r3)
6c8eb3c docs(pm): brief de fix T-008 ronda 3
ccffeaa docs(pm): QA T-008 r2 — FAIL
3875c57 docs(pm): pruebas del PM contra staging — T-008 r2
ca7e1eb docs(pm): entrega del dev de T-008, ronda 2
1cebf82 fix(storage): allowlist de objetos y conexión de staging armada y comprobada (T-008 r2)
53c2a4d docs(pm): brief de fix T-008 ronda 2
6f51545 docs(pm): QA T-008 r1 — FAIL
b8f58c2 docs(pm): pruebas del PM contra staging — T-008 r1
773e754 docs(pm): entrega del dev de T-008, ronda 1
434db8a docs(db): documentar los dos entornos y el flujo staging → prod (T-008)
2f207da feat(db): copiar prod a staging y migrar staging (T-008)
c57dc40 docs(pm): brief T-008 — entorno de pruebas
```
(más el commit de esta entrega)

## Verificación (salida real, recortada)
```
$ npx next typegen && npx tsc --noEmit
✓ Types generated successfully
tsc exit=0

$ npm run lint
> eslint
lint exit=0   (0 errores, 0 warnings)

$ npm test
 Test Files  12 passed (12)
      Tests  327 passed (327)     ← 91 en staging.test.ts (84 en r2)
```
Los scripts no se corrieron contra ningún entorno. Solo se probó el camino que sale antes de leer `.env*` (`node scripts/staging/copiar.mts --x` → exit 2).

## Migraciones
Ninguna

## Decisiones tomadas
- El chequeo va sobre los datos **crudos** de prod, antes de filtrar huérfanos. Con un id redondeado, la comparación de padres (`String(id)`) ya no es confiable.
- En `--verificar`, si prod tiene enteros inseguros se informan como FALLA y no se compara staging: la comparación fila a fila daría falsos iguales, que es justo lo que señaló QA.
- `max(id)` y `last_value` de las secuencias llegan como texto de `pg`. Se validan con `enteroSeguroDeTexto` antes del `Number()`, porque son la misma clase de valor.

## Fuera de alcance que vi (no tocado)
- Según el brief, quedan como reservas para el PR: rollback conjunto de storage y SQL, lectura sin snapshot común, `cascade` frente a FKs futuras y conexión directa `db.<ref>.supabase.co` con usuario `postgres.<ref>`.
- Siguen pendientes del PM la verificación remota de CA-5 (fallo inducido) y de CA-8 con una migración pendiente real.

## Preguntas / bloqueos
- Ninguna.
