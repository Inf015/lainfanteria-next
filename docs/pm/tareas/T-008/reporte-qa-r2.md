# Reporte QA T-008 — ronda 2

**Veredicto:** FAIL  
**Resumen:** D01 y D03 corregidos; D02 cerrado por la enmienda de CA-8. Se confirma un defecto adicional: los IDs `bigint` fuera del rango seguro de JavaScript pierden precisión antes del INSERT y la verificación puede aprobar la copia alterada. Faltan pruebas efectivas de rollback y migración con pendientes.

## Alcance cubierto

- **Diff revisado:** 19 archivos, 10 commits, `38141fb..3875c57`. Rama: `oliver132123/entorno-staging`.
- **Base de prueba:** contexto, brief actualizado, entrega, reporte anterior, gates, pruebas del PM, migraciones y `lib/storage.ts`.
- **Técnicas:** particiones de equivalencia, valores límite, tabla de decisión, revisión de ramas y error guessing sobre URLs, conexión SQL, precisión numérica y fallos parciales.
- **Ejecutado localmente:**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false` → **exit 0**, sin escritura incremental.
  - `node --input-type=module -e '…'` → **29 aserciones puras aprobadas**, más reproducción de D04.
- **Gate del PM:** HEAD `3875c57861796bc33a0498acef75d7532bce2116` coincidente; typegen, tsc y lint OK; **12 archivos / 320 tests aprobados** (`docs/pm/tareas/T-008/gate-r2.txt:4`, `:41`, `:69`).
- **Pruebas funcionales del PM:** registran `ca7e1eb`; `git diff ca7e1eb..HEAD --stat` muestra únicamente el documento de resultados añadido. Cubren el código actual.
- **No ejecutado:** Vitest por la restricción de escritura; scripts remotos por prohibición expresa. No se leyeron credenciales ni se modificaron archivos.
- **Archivos adicionales:** documentos del circuito PM/QA y `tsconfig.json:9`, que permite imports `.mts`. No hay cambios en `app/`, `lib/`, `middleware.ts` ni `next.config.ts`.
- El único archivo sin seguimiento es el gate proporcionado: `?? docs/pm/tareas/T-008/gate-r2.txt`.

## Trazabilidad de criterios

| CA | Resultado | Evidencia |
| -- | --------- | --------- |
| CA-1 | **NO CUMPLE** | D04: pérdida de precisión en IDs. La copia del conjunto actual sí pasó según `docs/pm/tareas/T-008/pruebas-pm-r2.txt:6`. |
| CA-2 | CUMPLE en casos revisados y copia registrada | Allowlist, comprobación del endpoint y reescritura: `scripts/staging/logica.mts:252`, `:287`, `:352`. PM: 21/21 fotos y verificación OK, `pruebas-pm-r2.txt:6`. |
| CA-3 | CUMPLE en revisión estática | Prod solo recibe SELECT REST y descargas; SQL recibe configuración de staging: `scripts/staging/copiar.mts:64`, `:69`, `:91`. Archivos separados: `scripts/staging/entornos.mts:17`. |
| CA-4 | CUMPLE | Guardas antes de red y `--si` antes de subir: `scripts/staging/copiar.mts:232`, `:250`. Validaciones: `scripts/staging/logica.mts:154`. |
| CA-5 | **NO VERIFICABLE en ejecución** | Una conexión, `begin`, sentencias, `commit` y `rollback`: `scripts/staging/copiar.mts:107`. Fotos antes del SQL: `:254`. No hay fallo inducido registrado. |
| CA-6 | CUMPLE para los casos registrados; limitado por D04 | Ocho secuencias, incluido vacío: `scripts/staging/logica.mts:519`, `:534`. Segunda copia e insert sin ID: `docs/pm/tareas/T-008/pruebas-pm-r1.txt:12`, `:17`. |
| CA-7 | CUMPLE con el esquema actual | Lista cerrada: `scripts/staging/logica.mts:29`. Admin y login comprobados en `pruebas-pm-r1.txt:16`; ese camino no cambió en r2. |
| CA-8 | **NO VERIFICABLE completamente** | Guardas enmendadas y destino explícito correctos: `scripts/staging/logica.mts:93`, `:578`; `scripts/staging/migrar.mts:19`. El PM solo registra `--dry-run` sin pendientes: `pruebas-pm-r2.txt:7`. |
| CA-9 | CUMPLE en el diff y las salidas revisadas | Credenciales ficticias: `tests/unidad/staging.test.ts:45`. Comando mostrado con contraseña enmascarada: `scripts/staging/logica.mts:587`. Comprobación del PM: `pruebas-pm-r2.txt:7`. |
| CA-10 | CUMPLE | Entornos y prohibiciones: `docs/pm/contexto.md:46`. Procedimiento de refresco: `README.md:125`. |

### Tabla de decisión de guardas

`—`: condición irrelevante para ese rechazo.

| Variables requeridas completas | Mismo origen | Ref ≠ host staging | Ref = prod | `--si` | Resultado |
| -- | -- | -- | -- | -- | -- |
| No | — | — | — | — | Rechaza antes de red |
| Sí | Sí | — | — | — | Rechaza antes de red |
| Sí | No | Sí | — | — | Rechaza antes de red |
| Sí | — | — | Sí | — | Rechaza antes de red |
| Sí | No | No | No | No | Lee, muestra plan y sale 1 sin escribir |
| Sí | No | No | No | Sí | Procesa fotos y después SQL |

Además, host SQL o ref fuera de allowlist rechazan antes de red. Las condiciones invalidantes no se neutralizan al combinarlas (`scripts/staging/logica.mts:158`, `:177`, `:210`).

Para migrar, las variables requeridas son las de la enmienda; no exige `--si` (`docs/pm/tareas/T-008/brief-dev.md:230`).

## Confirmación de defectos anteriores

| ID | Estado | Evidencia |
| -- | ------ | --------- |
| T-008-D01 | **FIXED** | `%3F`, `%23`, `%25`, doble codificación y segmentos inseguros rechazados localmente. Allowlist y validación de petición final: `scripts/staging/logica.mts:252`, `:287`. SDK real con HTTP sustituido: `tests/unidad/staging.test.ts:171`. |
| T-008-D02 | **FIXED por modificación del contrato** | La enmienda permite omitir anon y service role al migrar: `docs/pm/tareas/T-008/brief-dev.md:230`. Test coherente: `tests/unidad/staging.test.ts:350`. |
| T-008-D03 | **FIXED** | Hosts maliciosos rechazados en ambos modos; contraseña y usuario conservados en la URL final. `scripts/staging/logica.mts:117`, `:550`, `:596`. Evidencia adicional del PM: `pruebas-pm-r2.txt:9`. |

## Defectos

### T-008-D04 — Los IDs bigint pierden precisión antes de copiarse y la verificación oculta la alteración

- **Severidad / Prioridad:** **S1 / P2**. Corrupción de identidades en staging; la condición requiere IDs fuera del rango seguro de JavaScript. No hay evidencia de que el conjunto actual alcance ese rango.
- **Área:** db / fidelidad de datos.
- **Ubicación:** `scripts/staging/copiar.mts:73`, `scripts/staging/logica.mts:501`, `scripts/staging/logica.mts:620`.
- **Pasos / condición:**
  1. Una fila pública tiene `id = 9007199254740993`, válido para las columnas `bigint`.
  2. REST devuelve ese ID como número JSON.
  3. El SDK lo procesa mediante `JSON.parse`; el runner entrega el resultado a `armarInsert`.
  4. El parámetro SQL contiene `9007199254740992`.
- **Esperado:** CA-1 exige conservar exactamente los IDs y sus relaciones.
- **Obtenido:** se construye un INSERT con otro ID. La comparación puede considerar iguales el origen redondeado y la fila alterada.
- **Evidencia:**
  - Identidad `bigint`: `supabase/migrations/0001_esquema_inicial.sql:56`; también `supabase/migrations/0011_logros_estructurados.sql:29`.
  - Parser efectivo instalado: `node_modules/@supabase/postgrest-js/src/PostgrestBuilder.ts:499`, `data = JSON.parse(body)`.
  - Reproducción local sin base ni red:

    ```js
    const filas = JSON.parse(
      '[{"id":9007199254740993,"nombre":"A"}]'
    );
    const sql = armarInsert(
      TABLAS.find(t => t.nombre === 'miembros'), filas
    )[0];

    String(sql.values[0]);
    // "9007199254740992"

    compararTabla('id', filas, [
      { id: 9007199254740992, nombre: 'A' }
    ]);
    // { faltan: [], sobran: [], distintas: [] }
    ```

  Se confirmó la alteración del parámetro y el falso negativo de comparación; no se ejecutó el INSERT remoto.
- **Sugerencia:** conservar PK/FK bigint sin pérdida desde la lectura —por ejemplo, representación textual— y evitar conversiones a `number` en comparaciones y secuencias. Añadir límites alrededor de `2^53` y comprobarlos con PostgreSQL real.
- **Introducido por:** este cambio, presente desde r1; no introducido por los fixes de r2.

## Evaluación de los tests del dev

- **Sin dobles de la capa de datos:** los tests de subida usan el SDK real y sustituyen HTTP para observar el endpoint; no acreditan persistencia (`tests/unidad/staging.test.ts:159`). Los tests SQL inspeccionan sentencias, sin mockear `pg`.
- **Regresiones útiles:** casos negativos de rutas y hosts detectarían la retirada de las validaciones (`tests/unidad/staging.test.ts:114`, `:282`).
- **Prueba de reversión registrada:** 37 fallos con lógica r1 y 84 aprobados con el fix (`docs/pm/tareas/T-008/entrega-dev.md:12`). No todos los fallos prueban comportamiento: algunos responden a cambios de forma, mensajes o funciones nuevas. La entrega reconoce parte de esa limitación en `:58`.
- **Hueco confirmado:** el test denominado bigint usa `'7'` y `7`; no prueba el límite numérico ni el parseo de la respuesta (`tests/unidad/staging.test.ts:396`).
- **Atomicidad e identidades:** las aserciones sobre texto SQL no sustituyen una ejecución real de rollback y secuencias (`tests/unidad/staging.test.ts:480`).

## Riesgos y preguntas (sin evidencia suficiente para defecto)

- **Storage no comparte rollback con SQL:** las subidas con `upsert` preceden a la transacción. Un fallo posterior puede dejar fotos actualizadas y filas antiguas; responde al diseño requerido (`scripts/staging/copiar.mts:103`, `:254`).
- **Lecturas sin snapshot común:** cambios concurrentes entre páginas o tablas podrían producir un conjunto inconsistente (`scripts/staging/copiar.mts:71`). No se observó en las pruebas registradas.
- **`CASCADE` y futuras migraciones:** nuevas FKs entrantes podrían ampliar el truncado. Las relaciones actuales están contempladas (`scripts/staging/logica.mts:511`; migraciones `0001`, `0011`, `0013`).
- **Conexión directa:** se acepta `db.<ref>.supabase.co`, manteniendo usuario `postgres.<ref>`. La entrega advierte un posible fallo de autenticación; falta comprobar esa modalidad (`docs/pm/tareas/T-008/entrega-dev.md:102`).
- Los puntos de UI, sesiones, CSP, hidratación, nuevos RPC y migraciones nuevas no aplican al diff revisado.

## Pruebas a ejecutar por el PM

- **D04, entorno desechable:** preparar PK/FK alrededor de `9007199254740991`, `9007199254740992` y `9007199254740993`; ejecutar la copia y comparar mediante SQL independiente usando `id::text`. Deben conservarse exactamente. No preparar estos datos en producción.
- **CA-5:** inducir un error de INSERT tardío en staging y ejecutar `npm run staging:copiar -- --si`. Comparar filas y secuencias antes/después mediante SQL independiente: deben permanecer iguales.
- **CA-5, fotos:** inducir fallo de descarga/subida en un entorno aislado. Debe abortar antes de abrir la transacción SQL.
- **CA-8:** ejecutar `npm run staging:migrar` con una migración pendiente controlada en un proyecto desechable. Registrar destino efectivo y cambio aplicado; el `--dry-run` sin pendientes no acredita ese comportamiento.
- **Regresión tras corregir D04:** `npm test` y gate completo, con pruebas que fallen antes del fix.

Estas pruebas requieren escritura o acceso remoto y no se ejecutaron desde esta revisión.