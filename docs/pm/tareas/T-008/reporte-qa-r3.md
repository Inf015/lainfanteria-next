# Reporte QA T-008 — ronda 3

**Veredicto:** FAIL  
**Resumen:** D01–D04 quedan FIXED según el contrato actualizado. Se confirma D05: una tabla con IDs exclusivamente negativos provoca un `setval` inválido y aborta la copia, incumpliendo CA-1 y CA-6. El gate coincide con HEAD; las nuevas pruebas del PM cubren rollback SQL y migración pendiente real.

## Alcance cubierto

- **Diff revisado:** 22 archivos, 15 commits, `38141fb..c6b056e`.
- **Rama:** `oliver132123/entorno-staging`.
- **Base de prueba:** contexto, brief con enmiendas, entrega, reportes anteriores, gates, pruebas del PM, migraciones y `lib/storage.ts`.
- **Técnicas:** particiones de equivalencia; límites numéricos; tabla de decisión de guardas; revisión de ramas y orden de operaciones; error guessing sobre URLs, SQL, identidades y fallos parciales.
- **Ejecutado localmente:**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false` → **exit 0**.
  - `node --input-type=module -e '…'` → **68 aserciones aprobadas**, sin red ni escritura.
  - Reproducción pura adicional de D05 → guarda acepta el ID negativo y el SQL solicita `setval(..., 0, false)`.
- **Gate del PM:** HEAD completo `c6b056ee224259c956d07d2067cf75cf1ed25339` coincidente; typegen, tsc y lint OK; **327 tests / 12 archivos aprobados** (`docs/pm/tareas/T-008/gate-r3.txt:4`, `:49`, `:78`).
- **Pruebas remotas aportadas:** registran código `ad8d9ab`; `git diff ad8d9ab..HEAD --stat` muestra únicamente la incorporación de `pruebas-pm-r3.txt`. Son aplicables al código actual.
- **No ejecutado:** Vitest por requerir escritura; scripts y pruebas remotas por prohibición expresa. Un primer intento de comprobaciones mediante heredoc fue bloqueado por el sandbox; se repitió mediante `node -e`.
- **Alcance de archivos:** los documentos PM/QA justifican los archivos administrativos adicionales. `tsconfig.json:9` habilita imports con extensión TypeScript. No hay cambios en `app/`, `lib/`, `middleware.ts` ni configuración de Next.
- No se modificaron archivos ni se leyeron credenciales. `git status --short` conserva únicamente `?? docs/pm/tareas/T-008/gate-r3.txt`.

## Trazabilidad de criterios

| CA | Resultado | Evidencia |
| -- | --------- | --------- |
| CA-1 | **NO CUMPLE** | D05 impide copiar un conjunto válido con IDs exclusivamente negativos. Filtrado de las cuatro FKs actuales: `scripts/staging/logica.mts:29`, `:400`. Copia del conjunto actual registrada en `docs/pm/tareas/T-008/pruebas-pm-r3.txt:5`. |
| CA-2 | **CUMPLE en los casos revisados y ejecutados** | Origen exacto, prefijo y allowlist; comprobación del endpoint final: `scripts/staging/logica.mts:252`, `:287`, `:325`. PM: 21/21 fotos y verificación satisfactoria, `pruebas-pm-r3.txt:5`. |
| CA-3 | **CUMPLE en revisión estática** | Prod se lee por REST y descargas públicas; SQL usa configuración explícita de staging: `scripts/staging/copiar.mts:64`, `:69`, `:91`. Archivos parseados por separado: `scripts/staging/entornos.mts:17`. |
| CA-4 | **CUMPLE** | Guardas antes de leer datos; ausencia de `--si` detiene antes de subir fotos: `scripts/staging/copiar.mts:252`, `:274`, `:281`. |
| CA-5 | **CUMPLE por revisión y evidencia del PM**, con cobertura pendiente indicada abajo | Misma conexión para `begin`, truncate, inserts y rollback: `scripts/staging/copiar.mts:107`. Fallo tardío inducido conserva marca y conteos anteriores: `pruebas-pm-r3.txt:7`. |
| CA-6 | **NO CUMPLE** | D05. Las ocho identidades y tablas vacías están contempladas, pero no el máximo negativo: `scripts/staging/logica.mts:566`, `:581`. Segunda copia e insert sin ID sí pasaron con datos actuales: `pruebas-pm-r1.txt:12`, `:17`. |
| CA-7 | **CUMPLE con el esquema actual** | Lista cerrada excluye `admins` y `auth`: `scripts/staging/logica.mts:29`. Admin y login comprobados por PM: `pruebas-pm-r1.txt:16`. |
| CA-8 | **CUMPLE según enmienda** | Destino explícito y entorno del hijo filtrado: `scripts/staging/migrar.mts:19`, `:31`. Migración pendiente aplicada y verificada en staging: `pruebas-pm-r3.txt:15`. |
| CA-9 | **CUMPLE en el diff y salidas revisadas** | Fixtures ficticios: `tests/unidad/staging.test.ts:45`. Contraseña enmascarada en comando mostrado: `scripts/staging/logica.mts:625`. Comprobación de salida del PM: `pruebas-pm-r2.txt:7`. |
| CA-10 | **CUMPLE** | Entornos y prohibiciones: `docs/pm/contexto.md:45`. Procedimiento de refresco y migración: `README.md:125`. |

La revisión estática permite comprobar destinos, guardas, parametrización, exclusiones y documentación. Persistencia, rollback efectivo, login y migraciones requieren ejecución; para ellos se utiliza la evidencia del PM, sin atribuirla a esta sesión.

### Tabla de decisión de guardas

`—` significa que la condición no cambia el rechazo.

| Variables completas | Mismo origen | Ref ≠ host staging | Ref = prod | `--si` | Resultado |
| -- | -- | -- | -- | -- | -- |
| No | — | — | — | — | Rechaza antes de red |
| Sí | Sí | — | — | — | Rechaza antes de red |
| Sí | No | Sí | — | — | Rechaza antes de red |
| Sí | — | — | Sí | — | Rechaza antes de red |
| Sí | No | No | No | No | Lee y muestra plan; sale 1 sin escribir |
| Sí | No | No | No | Sí | Valida datos y fotos; después escribe |

Las condiciones invalidantes se acumulan y no se neutralizan entre sí (`scripts/staging/logica.mts:158`, `:177`, `:210`). Host SQL fuera de allowlist también rechaza. Migrar exige las variables de la enmienda y no requiere `--si`.

## Confirmación de defectos anteriores

| ID | Estado | Evidencia |
| -- | ------ | --------- |
| T-008-D01 | **FIXED** | `%3F`, `%23`, `%25`, doble codificación y traversal codificado rechazados localmente. Allowlist y endpoint final: `scripts/staging/logica.mts:252`, `:287`. |
| T-008-D02 | **FIXED por enmienda del contrato** | Migrar requiere únicamente las variables utilizadas: `scripts/staging/logica.mts:93`; enmienda en `docs/pm/tareas/T-008/brief-dev.md`, sección «Enmienda de CA-8». |
| T-008-D03 | **FIXED** | Hosts manipulados rechazados en ambos modos; usuario y contraseña recuperados correctamente de la URL final en comprobaciones locales. `scripts/staging/logica.mts:117`, `:596`. |
| T-008-D04 | **FIXED** | Límites ±(2^53−1), ±2^53, ±(2^53+1) y extremos bigint comprobados localmente en PK, FK y otra columna. Detección antes de fotos/SQL y aplicada a verificación: `scripts/staging/copiar.mts:260`, `:268`, `:156`, `:221`. |

D04 se cierra conforme a la decisión de **abortar**, no conservar números inseguros como texto. El diagnóstico muestra el ID tal como llegó a JavaScript, que puede estar redondeado; el test lo hace explícito (`tests/unidad/staging.test.ts:417`).

## Defectos

### T-008-D05 — El reajuste de identidad aborta la copia cuando todos los IDs de una tabla son negativos

- **Severidad / Prioridad:** **S2 / P2**.
- **Área:** db / identidades.
- **Ubicación:** `scripts/staging/logica.mts:571`.
- **Pasos / condición:**
  1. Una tabla copiada contiene filas válidas cuyo máximo ID es `-1` o menor.
  2. Por ejemplo, `autos` contiene un registro con `id = -1`, cargado mediante `OVERRIDING SYSTEM VALUE`.
  3. Ejecutar la copia confirmada.
- **Esperado:** conservar los IDs válidos y dejar la secuencia preparada para generar un ID sin colisión, cumpliendo CA-1 y CA-6.
- **Obtenido:** el reajuste calcula `max(id) + 1`. Con máximo `-1`, intenta `setval(..., 0, false)`, fuera del mínimo de la secuencia. La copia aborta y revierte el SQL.
- **Evidencia:**
  - `autos.id` es `bigint generated always as identity`; no tiene restricción que prohíba IDs negativos explícitos (`supabase/migrations/0001_esquema_inicial.sql:78`).
  - El propio código reconoce que cero no es válido para esta secuencia (`scripts/staging/logica.mts:564`).
  - La guarda numérica acepta correctamente `-1`.
  - Reproducción local de construcción del SQL:

    ```text
    Guardia de enteros: []
    Valor solicitado a setval: 0
    ```

    Sentencia generada:

    ```sql
    select setval(
      pg_get_serial_sequence('"public"."autos"', 'id'),
      coalesce((select max("id") from "public"."autos"), 0) + 1,
      false
    )
    ```

  - Es una contradicción determinista entre el valor construido y el mínimo de la secuencia. **No se ejecutó el rechazo en PostgreSQL desde esta sesión.**
- **Sugerencia:** calcular el próximo valor respetando también el mínimo de la secuencia; añadir casos con máximo negativo, cero, positivo y tabla vacía, incluyendo ejecución sobre PostgreSQL real.
- **Introducido por:** este cambio, desde r1; no por el fix de D04.

## Evaluación de los tests del dev

- **No hay mocks de la capa de datos.** Las pruebas SQL inspeccionan construcción de sentencias. Las pruebas de Storage utilizan el SDK real con HTTP sustituido para observar el endpoint, sin acreditar persistencia (`tests/unidad/staging.test.ts:159`).
- **D04 tiene regresiones pertinentes:** parte de JSON numérico real para PK/FK y verifica diagnóstico; incluye enteros seguros, negativos, arreglos y secuencias textuales (`tests/unidad/staging.test.ts:409`).
- La entrega registra **cinco fallos al neutralizar el fix** y 91 tests aprobados al restaurarlo. Esa ejecución es evidencia del dev; no se repitió la mutación en este sandbox (`docs/pm/tareas/T-008/entrega-dev.md`, sección «Las regresiones fallan sin el fix»).
- **Hueco que permite D05:** el test de `setval` compara una cadena SQL, pero no evalúa el resultado con máximo negativo (`tests/unidad/staging.test.ts:549`).
- El orden «rechazo numérico antes de escritura» se confirmó estáticamente; los tests puros no ejecutan esa rama completa del runner (`scripts/staging/copiar.mts:258`).

## Riesgos y preguntas (sin evidencia suficiente para defecto)

- **Storage no comparte rollback con SQL.** El PM confirma esta reserva de diseño; pueden quedar fotos actualizadas tras un rollback (`pruebas-pm-r3.txt:13`).
- **Lecturas sin snapshot común:** cambios concurrentes entre páginas o tablas pueden producir una copia de momentos diferentes (`scripts/staging/copiar.mts:69`).
- **Futuras FKs y `CASCADE`:** podrían ampliar el truncado. Las relaciones actuales revisadas están contempladas (`scripts/staging/logica.mts:558`).
- **Conexión directa:** se acepta `db.<ref>.supabase.co` conservando usuario `postgres.<ref>`; la evidencia aportada cubre el pooler, no esa modalidad (`scripts/staging/logica.mts:121`, `:224`).
- La prueba de rollback del PM demuestra conservación de marca y conteos, pero no registra comparación exhaustiva de todas las filas y secuencias.
- Los puntos de UI, sesiones, CSP, hidratación, nuevos RPC y migraciones nuevas no aplican al diff.

## Pruebas a ejecutar por el PM

- **D05, PostgreSQL desechable:** ejecutar este caso mínimo; actualmente el `setval` debería fallar por solicitar cero:

  ```sql
  BEGIN;
  CREATE TEMP TABLE qa_t008_ids (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY
  );
  INSERT INTO qa_t008_ids OVERRIDING SYSTEM VALUE VALUES (-1);
  SELECT setval(
    pg_get_serial_sequence('qa_t008_ids', 'id'),
    (SELECT max(id) + 1 FROM qa_t008_ids),
    false
  );
  ROLLBACK;
  ```

  Tras corregirlo, comprobar máximo negativo, cero, positivo y tabla vacía, con inserción automática posterior sin colisión. Requiere escritura en una base real.

- **CA-5, fallo de fotos:** en un entorno aislado, inducir fallo de descarga y de subida; ejecutar `npm run staging:copiar -- --si`. Debe abortar antes de abrir la transacción SQL. No hay ejecución de esos fallos registrada.
- **CA-5, cobertura adicional:** repetir el fallo tardío comparando todas las filas y estados de secuencias antes/después mediante SQL independiente.
- **D04, integración:** preparar PK/FK seguras e inseguras en un origen desechable. La copia debe rechazar las inseguras antes de cualquier subida o SQL; `--verificar` debe salir con fallo.
- **Tras el fix:** `npm test` y gate completo, incorporando la regresión de D05.

Ninguna de estas pruebas debe preparar datos en producción.