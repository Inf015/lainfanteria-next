# Reporte QA T-008 — ronda 1

**Veredicto:** FAIL  
**Resumen:** Hay un defecto en la construcción de las rutas de subida que puede cambiar el objeto o el bucket de destino. Además, `staging:migrar` omite dos comprobaciones de variables exigidas por CA-8. El gate está verde y corresponde al HEAD, pero faltan pruebas de rollback y de aplicación efectiva de migraciones.

## Alcance cubierto

- **Diff completo:** 16 archivos, `38141fb..b8f58c2`, cinco commits. Rama confirmada: `oliver132123/entorno-staging`.
- **Base revisada:** contexto, brief, entrega, gate, pruebas del PM, migraciones y `lib/storage.ts`.
- **Técnicas:** particiones de equivalencia, valores límite, tabla de decisión, revisión de ramas y error guessing sobre URLs, destinos SQL y fallos parciales.
- **Ejecutado localmente:**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false` → exit 0. Se desactivó incremental para evitar escrituras.
  - Comprobaciones con `node --input-type=module -e '…'` → **26 aserciones puras OK**.
  - Reproducciones con `urlDeProd`, `validarEntornos` y `Request` nativo, sin enviar peticiones → resultados detallados abajo.
- **Evidencia del PM:** typegen, tsc y lint OK; **12 archivos / 284 tests aprobados**. HEAD coincidente: `b8f58c2583f3824f5eb98b133cc7e381641c1008` (`docs/pm/tareas/T-008/gate-r1.txt:5`, `:33`, `:61`).
- Las pruebas remotas registran `773e754`; entre ese commit y HEAD solo se agregó su documento de resultados: `git diff 773e754..HEAD --stat`.
- **No ejecutado:** Vitest por la restricción conocida de escritura; scripts de staging y servicios remotos por prohibición expresa. No leí archivos de credenciales ni modifiqué archivos.
- **Alcance adicional justificado:** `tsconfig.json` habilita imports `.mts`, documentado en la entrega. Los documentos adicionales pertenecen al circuito PM/QA. No se modificaron `app/`, `lib/`, `middleware.ts` ni `next.config.ts`.

## Trazabilidad de criterios

| CA | Resultado | Evidencia |
| -- | --------- | --------- |
| CA-1 | CUMPLE en la copia registrada | PM confirma filas y segunda copia: `docs/pm/tareas/T-008/pruebas-pm-r1.txt:10`. Paginación y filtrado: `scripts/staging/logica.mts:311`, `:348`. |
| CA-2 | **NO CUMPLE** | Las rutas aceptadas pueden cambiar al construir la subida: **D01**. Las 21 fotos del PM pasan, pero no cubren estos casos. |
| CA-3 | NO VERIFICABLE completamente | El runner de copia usa GET en prod y conexión SQL de staging: `scripts/staging/copiar.mts:60`, `:65`, `:83`. Queda pendiente cerrar el riesgo de parámetros inyectados en la URL de migración. |
| CA-4 | CUMPLE para copiar | Guardas antes de red: `scripts/staging/copiar.mts:207`. Sin `--si`, salida antes de subir: `:224`. Variables ausentes/blancas comprobadas localmente. |
| CA-5 | NO VERIFICABLE en ejecución | Una conexión y `begin`/`commit`/`rollback`: `scripts/staging/copiar.mts:93`. Fotos antes del SQL: `:229`. El registro del PM no incluye fallo inducido. |
| CA-6 | CUMPLE en los casos registrados | Segunda copia e insert sin ID: `docs/pm/tareas/T-008/pruebas-pm-r1.txt:12`, `:17`. Ocho identidades y vacío → próximo 1: `scripts/staging/logica.mts:432`, `:447`. |
| CA-7 | CUMPLE | Lista cerrada de tablas: `scripts/staging/logica.mts:29`. FKs actuales no arrastran `admins`/`auth`. Admin y login comprobados: `docs/pm/tareas/T-008/pruebas-pm-r1.txt:16`. |
| CA-8 | **NO CUMPLE** | Excepción a la guarda de variables: **D02**. Además, el PM solo registra `--dry-run` sin migraciones pendientes (`docs/pm/tareas/T-008/pruebas-pm-r1.txt:20`). |
| CA-9 | CUMPLE en el diff y salida registrada | Fixtures explícitamente ficticios: `tests/unidad/staging.test.ts:35`. Contraseña normal enmascarada: `scripts/staging/logica.mts:478`. Comprobación del PM: `docs/pm/tareas/T-008/pruebas-pm-r1.txt:23`. |
| CA-10 | CUMPLE | Entornos y restricciones: `docs/pm/contexto.md:46`. Instrucciones de refresco y migración: `README.md:125`. |

### Tabla de decisión de guardas

`—` significa que la condición no altera el resultado de esa fila.

| Variables completas | Mismo origen | Ref ≠ host staging | Ref staging = prod | `--si` | Resultado de copiar |
| -- | -- | -- | -- | -- | -- |
| No | — | — | — | — | Rechaza antes de red |
| Sí | Sí | — | — | — | Rechaza antes de red |
| Sí | No | Sí | — | — | Rechaza antes de red |
| Sí | No | No | Sí | — | Rechaza; incluye mismo proyecto con puerto distinto |
| Sí | No | No | No | No | Lee y muestra plan; sale 1 antes de subir |
| Sí | No | No | No | Sí | Habilita fotos y después SQL |

Evidencia: `scripts/staging/logica.mts:139`, `scripts/staging/copiar.mts:207`, `:224`. Las condiciones invalidantes se acumulan o provocan retorno anticipado; combinarlas no habilita la escritura.

## Defectos

### T-008-D01 — La ruta validada cambia al construir la petición de subida

- **Severidad / Prioridad:** **S1 / P1**
- **Área:** storage
- **Ubicación:** `scripts/staging/logica.mts:244`, `scripts/staging/copiar.mts:89`.
- **Pasos / condición:**
  1. Una foto referenciada tiene un nombre con caracteres codificados, por ejemplo `a%3Fb.jpg`, o segmentos doblemente codificados.
  2. `urlDeProd` decodifica el nombre y lo acepta.
  3. Si la descarga responde correctamente, el runner pasa ese nombre a `.upload(..., { upsert: true })`.
  4. El SDK interpola el nombre sin codificarlo nuevamente; la construcción HTTP interpreta sus caracteres como sintaxis de URL.
- **Esperado:** CA-2 exige copiar al mismo objeto dentro de `fotos`, conservando su identidad.
- **Obtenido:** puede escribirse otro objeto. La doble codificación también permite construir una ruta fuera del bucket `fotos`. Con un objeto de destino existente, `upsert` permite sobrescribirlo.
- **Evidencia:** reproducción local sin tráfico:

  | Path original después de `fotos/` | Objeto aceptado | Path de la petición de subida |
  | -- | -- | -- |
  | `a%3Fb.jpg` | `a?b.jpg` | `/storage/v1/object/fotos/a` con query `b.jpg` |
  | `a%23b.jpg` | `a#b.jpg` | `/storage/v1/object/fotos/a` con fragmento |
  | `%252e%252e/otro/victima.jpg` | `%2e%2e/otro/victima.jpg` | `/storage/v1/object/otro/victima.jpg` |

  El SDK instalado concatena la ruta en `node_modules/@supabase/storage-js/src/packages/StorageFileApi.ts:140` y la entrega a `fetch` sin recodificar en `node_modules/@supabase/storage-js/src/lib/common/fetch.ts:158`.

  Reproducción mínima del escape, sin red:

  ```js
  const f = urlDeProd(
    prod + '/storage/v1/object/public/fotos/%252e%252e/otro/victima.jpg',
    prod,
  );
  new Request(staging + '/storage/v1/object/fotos/' + f.objeto).url;
  // https://…/storage/v1/object/otro/victima.jpg
  ```

  Está confirmado el destino incorrecto de la petición. No se ejecutó una sobrescritura remota; esta requiere que la descarga original tenga éxito y exista el destino.
- **Sugerencia:** preservar la identidad del objeto durante todo el recorrido de codificación y comprobar el destino HTTP final. Agregar regresiones para `%3F`, `%23`, `%25` y segmentos doblemente codificados.
- **Introducido por:** este cambio.

### T-008-D02 — Migrar no aplica íntegramente la guarda de variables requerida

- **Severidad / Prioridad:** **S2 / P2**
- **Área:** configuración / contrato de aceptación
- **Ubicación:** `scripts/staging/logica.mts:93`.
- **Pasos / condición:** llamar a `validarEntornos(..., 'migrar')` con URLs, ref, host y contraseña válidos, pero sin `NEXT_PUBLIC_SUPABASE_ANON_KEY` de prod ni `STAGING_SERVICE_ROLE_KEY`.
- **Esperado:** CA-8 exige las mismas guardas 1–4 de CA-4; la primera rechaza variables faltantes.
- **Obtenido:** devuelve `ok: true`; `migrar.mts` puede continuar hasta ejecutar el CLI.
- **Evidencia:** salida local: `migrar sin anon ni service: true`. La exclusión está explícita en `scripts/staging/logica.mts:93`; el test la exige en `tests/unidad/staging.test.ts:224`.
- **Sugerencia:** aplicar la guarda requerida o acordar y registrar una modificación del criterio con el PM. Que esas claves no sean necesarias para migrar es una justificación técnica razonable, pero no modifica por sí sola CA-8.
- **Introducido por:** este cambio.

## Evaluación de los tests del dev

- **Sin mocks de datos:** importan lógica pura; no sustituyen `pg` ni supabase-js (`tests/unidad/staging.test.ts:1`). Los callbacks de paginación prueban rangos, no simulan una transacción real.
- Las aserciones detectarían la eliminación de la comparación de origen, de la parametrización o del filtrado de huérfanos. Ver `tests/unidad/staging.test.ts:73`, `:247`, `:313`.
- **D01 escapa a la suite:** los tests verifican el nombre decodificado y escapes simples, pero no su interpretación posterior como URL HTTP (`tests/unidad/staging.test.ts:65`, `:95`).
- **D02 pasa por una expectativa contraria al criterio:** el test aprueba explícitamente la ausencia de claves en migración.
- Los tests de SQL comprueban texto y orden; no acreditan rollback ni comportamiento real de secuencias. El propio archivo delimita ese alcance (`tests/unidad/staging.test.ts:29`).

## Riesgos y preguntas — sin evidencia suficiente para defecto

- **Posible sustitución del destino de migración mediante `STAGING_DB_HOST`.** La guarda acepta:

  ```text
  aws-0-us-east-1.pooler.supabase.com:5432/postgres?user=postgres.%70rodref000000000000&x=
  ```

  La URL generada contiene un parámetro `user` que, decodificado, vale `postgres.prodref000000000000`. Reproducido localmente; ubicación: `scripts/staging/logica.mts:179`, `:459`. Falta verificar cómo lo interpreta el parser concreto del CLI. **No doy por demostrada una escritura en prod**; si permite sustituir el usuario efectivo, el impacto sería S1.

- **Las fotos no tienen rollback conjunto con SQL.** Las subidas usan `upsert` antes de la transacción (`scripts/staging/copiar.mts:83`, `:229`). Esto sigue el diseño solicitado, pero un fallo posterior puede dejar objetos actualizados y filas antiguas.
- **Lectura sin snapshot común:** tablas y páginas se leen mediante peticiones sucesivas (`scripts/staging/copiar.mts:67`). Cambios concurrentes en prod pueden alterar el conjunto copiado; no hay evidencia de que haya ocurrido.
- **Migraciones futuras y `CASCADE`:** una nueva FK entrante podría ampliar las tablas truncadas (`scripts/staging/logica.mts:425`). Con las migraciones actuales, las cuatro relaciones de contenido están contempladas.
- El checklist de páginas, sesiones, CSP, hidratación y nuevos RPC no aplica: el diff no cambia esos componentes ni agrega migraciones.

## Pruebas a ejecutar por el PM

- **D01, en Storage local o entorno desechable:** preparar objetos con los nombres indicados y un destino centinela; ejecutar la copia con configuración aislada. Verificar nombre, contenido y que ningún otro objeto/bucket cambie. No requiere escribir en prod.
- **CA-5:** inducir un rechazo de insert en una tabla tardía de staging y ejecutar `npm run staging:copiar -- --si`. Comparar mediante SQL independiente filas y secuencias antes/después; deben permanecer iguales. `--verificar` contra prod no sustituye esa comparación.
- **CA-5, fotos:** inducir un fallo de descarga/subida en un entorno aislado; confirmar que no comienza la transacción SQL.
- **CA-8:** probar primero el parser del CLI con la URL sintética anterior, sin conexión remota. Debe rechazarse antes de ejecutar cualquier migración.
- **CA-8:** después de resolver las guardas, ejecutar `npm run staging:migrar` con una migración pendiente controlada en un entorno desechable. Registrar destino efectivo y cambio aplicado; el `--dry-run` sin pendientes no cubre esta condición.
- **Regresión:** `npm test` tras corregir los hallazgos, incluyendo casos que fallen con este HEAD.