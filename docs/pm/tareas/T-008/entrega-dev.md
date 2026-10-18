# Entrega T-008 — ronda 1

**Estado:** LISTA PARA QA

## Qué hice
- Lógica pura (sin red, sin archivos, sin `process.env`): tablas y FKs, guardas, reescritura de URLs, huérfanos, paginación, SQL, comando de migrar y comparación de `--verificar` — `scripts/staging/logica.mts:29` (`TABLAS`), `:139` (`validarEntornos`), `:230` (`urlDeProd`), `:265` (`reescribirUrl`), `:311` (`filtrarHuerfanos`), `:348` (`leerPaginado`), `:391` (`armarInsert`), `:424` (`armarTruncate`), `:432` (`armarSetval`), `:442` (`armarSqlCopia`), `:469` (`armarComandoMigrar`), `:508` (`compararTabla`)
- Carga de `.env.local` y `.env.staging.local` por separado con `dotenv.parse`; no escribe en `process.env` — `scripts/staging/entornos.mts`
- Runner `npm run staging:copiar` — `scripts/staging/copiar.mts`: args validados antes de leer cualquier archivo (`:202`), guardas (`:207-211`), lectura de prod por REST GET con anon key paginada (`:65`), huérfanos + fotos + reescritura (`:214-217`), `--verificar` (`:134`), plan y salida 1 sin `--si` (`:224-227`), fotos antes de la base (`:229-240`, la conexión SQL recién en `:243`), una transacción en una conexión con rollback (`:93`)
- Runner `npm run staging:migrar` — `scripts/staging/migrar.mts`: guardas 1–4 y `spawnSync('npx', ['supabase','db','push','--db-url', <staging>])` sin shell
- `pg` y `@types/pg` como devDependencies; scripts npm — `package.json`
- `allowImportingTsExtensions: true` para que tsc acepte `import './logica.mts'` (Node lo exige) — `tsconfig.json:9`
- 48 pruebas de unidad — `tests/unidad/staging.test.ts`
- Docs: sección *Staging* (solo nombres) en `.env.example`; sección *Entornos* y regla 4 ampliada en `docs/pm/contexto.md`; sección *Entorno de pruebas* en `README.md`

## Trazabilidad
| CA | Cómo se cumple | Test / evidencia |
| -- | -------------- | ---------------- |
| CA-1 | Lectura anon paginada de las 10 tablas, huérfanos descartados e informados, `truncate` + `insert … overriding system value` con los mismos `id`, padres antes que hijos | `staging.test.ts` › "filtrarHuerfanos › descarta hijos sin padre…", "leerPaginado › …", "armarInsert › conserva los id con overriding system value…", "armarSqlCopia › truncate primero, inserts de padres antes que hijos…". **Solo contra staging (PM):** `npm run staging:copiar -- --si && npm run staging:copiar -- --verificar` (compara fila a fila por pk prod-anon vs staging) |
| CA-2 | Criterio de `rutaEnBucket`: origen exacto + prefijo `/storage/v1/object/public/fotos/`; se reescribe solo el origen; ruta insegura aborta | `staging.test.ts` › "urlDeProd › …" (7 casos: mayúsculas, puerto, `@`, `..`, `%2F..`, otro origen, basura), "reescribirUrl › deja byte a byte igual lo que no es de prod", "recolectarFotos y reescribirFilas › …". **Solo contra staging (PM):** `npm run staging:copiar -- --verificar` (falla si queda una URL de prod; GET a cada foto de staging exige 200) |
| CA-3 | Prod: solo `createClient(prodUrl, anonKey)` + `.select()` (GET) y `fetch(urlPublica)` sin headers. No hay variable de escritura de prod ni `pg` hacia prod: el único `pg.Client` usa `config.staging.db` (`user = postgres.<STAGING_PROJECT_REF>`) | Revisión: `copiar.mts:54` (`cliente`), `:60` (`clientePg`), `:65`, `:83`, `:214`; `logica.mts:139` solo lee `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` de prod |
| CA-4 | `validarEntornos` (1–4) corre antes de cualquier red; `--si` (5) se exige antes de la primera subida; sin `--si` imprime origen → destino, filas por tabla, huérfanos y fotos, y sale 1 | `staging.test.ts` › "validarEntornos › rechaza: %s" (tabla de decisión, 8 filas), "…rechaza cada variable faltante o en blanco…", "…no mezcla los archivos…", "parsearArgs › …". Evidencia local (sale antes de leer `.env*`): `node scripts/staging/copiar.mts --nada` → exit 2 |
| CA-5 | Todas las fotos (`enParalelo`, el primer error corta) antes de `connect`; `begin` → todas las sentencias → `commit`, `rollback` ante cualquier error, en la misma conexión | `staging.test.ts` › "enParalelo › el primer error corta…", "armarSqlCopia › no abre ni cierra la transacción…". **Solo contra staging (PM):** forzar un fallo a mitad (p. ej. agregar temporalmente en staging un `check` que rechace una fila de `noticias`), correr `npm run staging:copiar -- --si` → debe salir 1 con "se hizo rollback" y `--verificar` debe mostrar staging igual que antes |
| CA-6 | `truncate … restart identity cascade` + inserts con `id` fijos ⇒ mismo resultado; fotos con `upsert`; `setval(…, coalesce(max(id),0)+1, false)` en las 8 tablas con identidad | `staging.test.ts` › "armarTruncate y armarSetval › …", "armarSqlCopia › un setval por cada tabla con identidad, también las vacías". **Solo contra staging (PM):** correr `--si` dos veces, `--verificar` (incluye chequeo de secuencias: próximo > max(id)) y crear un registro desde el panel de staging |
| CA-7 | `TABLAS` es una lista cerrada sin `admins` ni `auth`; el `truncate` solo nombra esas 10 (sus FKs entrantes son solo entre ellas) | `staging.test.ts` › "armarTruncate… › vacía las diez tablas de contenido…, sin admins", "armarSqlCopia › …no toca admins". **Solo contra staging (PM):** tras copiar, entrar a `/admin` del preview de staging |
| CA-8 | `--db-url` armada solo desde `.env.staging.local` tras guardas 1–4; args extra de lista cerrada (`--dry-run`); el hijo no hereda `SUPABASE_*`; contraseña redactada al mostrar | `staging.test.ts` › "armarComandoMigrar › …" (3 casos), "validarEntornos › migrar no exige anon key ni service role, pero sí las guardas 1–4". **Solo contra staging (PM):** `npm run staging:migrar -- --dry-run` y luego `npm run staging:migrar` |
| CA-9 | `.env.example` solo con nombres comentados; la service key se llama `STAGING_SERVICE_ROLE_KEY` (sin `NEXT_PUBLIC_`); en tests solo valores ficticios | `git diff origin/main -- .env.example`; pre-commit global de secretos pasó |
| CA-10 | `contexto.md` › *Entornos* (dos entornos, staging primero con `staging:migrar`, después prod por Oliver, agentes sin scripts ni `db push` ni `.env*`) y regla 4; `README.md` › *Entorno de pruebas* | `git diff origin/main -- docs/pm/contexto.md README.md` |

## Commits
```
434db8a docs(db): documentar los dos entornos y el flujo staging → prod (T-008)
2f207da feat(db): copiar prod a staging y migrar staging (T-008)
c57dc40 docs(pm): brief T-008 — entorno de pruebas
```
(`c57dc40` es el brief del PM; más el commit de esta entrega.)

## Verificación (salida real, recortada)
```
$ npx next typegen && npx tsc --noEmit
✓ Types generated successfully
tsc: 0 errores (exit 0)

$ npm run lint
> eslint
lint exit=0   (0 errores, 0 warnings)

$ npm test
 Test Files  12 passed (12)
      Tests  284 passed (284)     ← 48 nuevas en staging.test.ts
```
Los scripts **no** se corrieron contra ningún entorno. Solo se ejecutaron los caminos que salen antes de leer `.env*` (argumento inválido → exit 2), para comprobar que Node 26 carga el grafo de módulos `.mts`.

## Migraciones
Ninguna

## Decisiones tomadas
- `.mts` + `allowImportingTsExtensions` en `tsconfig.json` — porque Node (strip-only) exige la extensión en los imports y `.mts` fuerza ESM sin depender de la detección; alternativa descartada: un solo archivo con runner y lógica (los tests importarían un módulo con efectos). Toca `tsconfig.json`, que no estaba en *Archivos probables*.
- Lectura de prod con supabase-js (`.select().order().range()`, GET) en vez de `fetch` crudo — porque maneja igual las claves legacy (JWT) y las nuevas `sb_publishable_`; sigue siendo REST GET con la anon key.
- Conexión `pg` como objeto (`host/port/user/password/database` + `ssl: { rejectUnauthorized: false }`) en vez del string `postgresql://…` — equivalente a la URL del brief y evita codificar la contraseña. En `staging:migrar` sí se arma la URL (la pide el CLI), con `encodeURIComponent`.
- `secciones` y `ajustes` también se truncan y se insertan — porque CA-1 pide "exactamente las filas de prod"; un upsert dejaría claves que solo existan en staging. Alternativa descartada: `insert … on conflict do update`.
- `setval(seq, coalesce(max(id),0)+1, false)` — mismo efecto que "a max(id)" y no falla con la tabla vacía (`setval(…, 0)` es error).
- La paginación corta con una página **vacía**, no con una corta — si `max_rows` del servidor es menor que 1000, una página corta no significa fin. Cuesta un GET extra por tabla.
- Una URL de prod con ruta insegura (`..%2F`, `//`, `\`, mal codificada) **aborta** la copia en vez de dejarse igual — porque CA-2 exige que toda URL de prod quede en staging y subirla podría escribir en otra ruta.
- Guarda extra dentro de la 4: `STAGING_DB_HOST` no puede mencionar el ref de prod (p. ej. `db.<ref-prod>.supabase.co`) — refuerza CA-3 sin costo.
- La guarda 3 exige que el host de staging sea exactamente `<STAGING_PROJECT_REF>.supabase.co`; un dominio propio fallaría (hoy no hay).
- `staging:migrar` solo acepta `--dry-run` como argumento extra y le pasa al hijo el entorno sin variables `SUPABASE_*` — para que nada (token, ref o contraseña de otro proyecto en la shell) pueda redirigir el push.
- Sin `--si` el script **sí lee prod** (GET anon) para mostrar filas y fotos, como pide CA-4; no escribe nada y sale 1.
- `--verificar` (solo lectura): lee staging por REST con la service key (GET) y compara fila a fila por pk solo las columnas que vinieron de prod; GET a cada foto de staging exige 200; secuencias en una transacción `read only`.
- Las fotos se vuelven a subir en cada corrida (`upsert`), sin saltear las que ya existen — más simple e idempotente; más lento si hay muchas.

## Fuera de alcance que vi (no tocado)
- `truncate … cascade` vaciaría también cualquier tabla futura de staging que tenga FK hacia una tabla de contenido (hoy no hay ninguna). Si aparece una, conviene sumarla a `TABLAS` o quitar el `cascade` — `scripts/staging/logica.mts:424`
- `npx supabase` no está en devDependencies: `staging:migrar` lo baja/pide confirmar en la primera corrida, igual que el `npx supabase db push` actual.
- `README.md` está desactualizado fuera de esta tarea: *Publicar contenido* explica cargar por el panel de Supabase y *Pendiente* dice "Backoffice: login, CRUDs…", que ya existen — `README.md:62`, `README.md:166`
- `contexto.md` › *Pruebas* sigue diciendo que `test:seguridad` corre contra prod; con staging podría correr ahí primero — `docs/pm/contexto.md`
- La migración `0007` aborta sin `app.admin_email`; no afecta a staging (ya la tiene aplicada), pero un entorno nuevo desde cero la necesita — `supabase/migrations/0007_promover_admin.sql`

## Preguntas / bloqueos
- Ninguna.
