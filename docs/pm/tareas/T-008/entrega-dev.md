# Entrega T-008 — ronda 2

**Estado:** LISTA PARA QA

## Defecto → fix → test
| Defecto | Fix | Test (falla sin el fix) |
| ------- | --- | ----------------------- |
| **T-008-D01** (S1) — el objeto decodificado llegaba crudo a `.upload()` | Clase: **rutas de objetos y URLs de storage**. (1) Allowlist del objeto ya decodificado: segmentos `[A-Za-z0-9._-]+` separados por `/`, sin `.`, `..` ni vacíos; si no pasa, la copia se frena antes de escribir — `scripts/staging/logica.mts:250`, `:252`, `:322`. (2) Descarga, subida y reescritura se arman con la API `URL` desde el objeto validado y se comprueba el resultado (mismo origen, path exacto, sin query ni fragmento) — `logica.mts:262` (`armarUrlObjeto`), `:272`, `:278`, `:352`. (3) Cada foto se sube con un cliente de Storage cuyo `fetch` solo deja pasar `POST <staging>/storage/v1/object/fotos/<mismo objeto>`: valida la URL **final** que arma el SDK — `logica.mts:287`, `:301`; `scripts/staging/copiar.mts:91-99` | `tests/unidad/staging.test.ts` › "urlDeProd — allowlist del objeto (D01) › frena la copia con %s" (`%3F`, `%23`, `%25`, `%252e%252e`, `%252F`, espacio, `..%2F`, no ASCII, `:`); "urlSubida y verificarPeticionSubida (D01) › …" (5 casos, dos con el **SDK real** de supabase-js y HTTP falso: la subida legítima pasa con la URL exacta; `a?b.jpg` se bloquea antes de salir) |
| **T-008-D03** (S1) — variables interpoladas en la cadena de conexión sin validar | Clase: **todo valor de entorno que termina en la conexión SQL o en una URL**. `STAGING_PROJECT_REF` `^[a-z]{20}$`; `STAGING_DB_HOST` `^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$` o `db.<ref>.supabase.co` exacto; las dos `NEXT_PUBLIC_SUPABASE_URL` tienen que ser `https://<ref>.supabase.co` (sin http ni puerto), así la guarda 4 siempre se puede evaluar — `logica.mts:117-122`, `:141`, `:154`. `pg` sigue recibiendo un objeto (sin strings). La `--db-url` del CLI se arma con la API `URL` y se comprueba después: `hostname`, `username = postgres.<ref>`, puerto, base, contraseña (`encodeURIComponent`) que vuelve igual, sin `search` ni `hash` — `logica.mts:550`. El CLI no hereda `PG*` ni `SUPABASE_*` — `:596`. Punto 3 (otras interpolaciones): `--verificar` interpolaba el nombre de secuencia devuelto por la base; ahora solo si es `public.<identificador simple>`, y la tabla va con `citarIdent` — `logica.mts:647`, `copiar.mts:198-210`. REST: `from()` recibe solo nombres de la lista fija `TABLAS` | `staging.test.ts` › "validarEntornos › rechaza STAGING_DB_HOST %s" (12 hosts: `/`, `?user=`, el de QA con `%70`, `#`, `@`, `:6543`, `%`, otro dominio, `localhost`, `db.` de otro ref, mayúsculas); "› rechaza STAGING_PROJECT_REF inválido: %s" (5); "› exige https://<ref>.supabase.co en las dos URLs…"; "armarComandoMigrar › el usuario efectivo de la URL final es postgres.<ref de staging>, sin parámetros (D03)"; "› urlDbStaging se niega a armar una URL que el parser leería distinto, aunque se saltee la guarda (D03)"; "› el proceso hijo no hereda variables SUPABASE_* ni PG*"; "compararTabla y siguienteValor › solo interpola nombres de secuencia public.<identificador simple>" |
| **T-008-D02** — migrar no exige anon key ni service role | Sin cambio de código: **CA-8 enmendado por el PM** (brief §7) | Prueba de la enmienda: `staging.test.ts` › "validarEntornos › migrar no exige anon key ni service role, pero sí las guardas 1–4" (`:350`), sin modificar |

### Las regresiones fallan sin el fix
Puse temporalmente la `logica.mts` de la ronda 1 (`cp` de una copia en el scratchpad, sin stash), corrí el archivo de pruebas nuevo y restauré (`cmp` idéntico):

```
$ npx vitest run tests/unidad/staging.test.ts   # con logica.mts de r1
     × reconoce una URL del bucket de prod y saca el objeto y la URL de descarga 5ms
     × frena la copia con %3F (query en la subida) 1ms
     × frena la copia con %23 (fragmento en la subida) 0ms
     × frena la copia con %25 (porcentaje literal) 0ms
     × frena la copia con doble codificación de .. 0ms
     × frena la copia con doble codificación de / 0ms
     × frena la copia con espacio 0ms
     × frena la copia con carácter no ASCII 0ms
     × frena la copia con dos puntos 0ms
     × la subida apunta a /storage/v1/object/fotos/<mismo objeto> en staging 0ms
     × se niega a armar URLs de objetos fuera de la allowlist 0ms
     × bloquea la petición si la URL final no es exactamente la esperada 0ms
     × deja pasar la subida legítima que arma supabase-js 0ms
     × bloquea antes de salir la subida que el SDK desviaría 0ms
     × rechaza: ref distinto del host 0ms
     × rechaza: host de staging que no es <ref>.supabase.co 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com/otra 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com?user=postgres.prodrefaaaaaaaaaaaaa 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com:5432/postgres?user=postgres.%70rodrefaaaaaaaaaaaaa&x= 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com#x 0ms
     × rechaza STAGING_DB_HOST postgres.prodrefaaaaaaaaaaaaa@aws-0-us-east-1.pooler.supabase.com 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com:6543 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.co%6d 0ms
     × rechaza STAGING_DB_HOST aws-0-us-east-1.pooler.supabase.com.evil.example 0ms
     × rechaza STAGING_DB_HOST pooler.evil.example 0ms
     × rechaza STAGING_DB_HOST localhost 0ms
     × rechaza STAGING_DB_HOST db.otrorefcccccccccccccc.supabase.co 0ms
     × rechaza STAGING_DB_HOST AWS-0-US-EAST-1.POOLER.SUPABASE.COM 0ms
     × rechaza STAGING_PROJECT_REF inválido: stagref 0ms
     × rechaza STAGING_PROJECT_REF inválido: stagrefbbbbbbbbbbbbb1 1ms
     × rechaza STAGING_PROJECT_REF inválido: Stagrefbbbbbbbbbbbbb 0ms
     × rechaza STAGING_PROJECT_REF inválido: stagref-bbbbbbbbbbbb 0ms
     × rechaza STAGING_PROJECT_REF inválido: stagrefbbbbbbbbbbbb2 0ms
     × exige https://<ref>.supabase.co en las dos URLs (sin http ni puerto) 0ms
     × el proceso hijo no hereda variables SUPABASE_* ni PG* 0ms
     × urlDbStaging se niega a armar una URL que el parser leería distinto, aunque se saltee la guarda (D03) 0ms
     × solo interpola nombres de secuencia public.<identificador simple> 0ms
      Tests  37 failed | 47 passed (84)
```
Con el fix: `Tests  84 passed (84)`.

Notas sobre esa salida:
- "reconoce una URL del bucket…" falla por un cambio de forma: `UrlDeProd` ya no tiene `path`.
- "rechaza: ref distinto del host" y "rechaza: host de staging que no es <ref>.supabase.co" fallan porque cambió el texto del mensaje. Las demás fallas son las regresiones de D01 y D03.
- "el usuario efectivo…" **pasa** también con r1: es la propiedad positiva con una configuración válida. La regresión de D03 sobre el usuario es "urlDbStaging se niega…".

## Commits
```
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
      Tests  320 passed (320)     ← 84 en staging.test.ts (48 en r1)
```
Los scripts no se corrieron contra ningún entorno. Solo se probaron los caminos que salen antes de leer `.env*` (argumento inválido → exit 2).

## Migraciones
Ninguna

## Decisiones tomadas
- Validar la URL final de subida con un `fetch` propio (`global.fetch`) del cliente de supabase-js. Así se mantiene el camino de subida que el PM ya verificó con 21 fotos en r1, pero se comprueba la URL que de verdad sale. Alternativa descartada: reimplementar la subida con `fetch` directo a la API de Storage, con más superficie (headers y formato de clave).
- La allowlist se aplica al objeto **decodificado**, como pide el brief. Un carácter permitido que llega codificado (`%2E`, `%41`) se acepta: la URL de staging se rearma canónica desde el objeto. Un `%2E` como segmento completo lo normaliza el parser `URL` antes de llegar (`fotos/%2E/a.jpg` → `fotos/a.jpg`), igual que hace `fetch` al bajarla. Por eso no hay caso de prueba para eso.
- Agregué la exigencia `https://<ref>.supabase.co` para la URL de **prod**. Sin eso la guarda 4 se salteaba en silencio con un dominio propio (`refProd = null`).
- `entornoHijo` también saca `PG*` (`PGUSER`, `PGHOST`, `PGSERVICE`…): el CLI de Postgres los lee como valores por defecto.
- Ajusté en `.env.example` el formato esperado de `STAGING_PROJECT_REF` y `STAGING_DB_HOST` (solo nombres, sin valores).

## Fuera de alcance que vi (no tocado)
- Con `STAGING_DB_HOST = db.<ref>.supabase.co`, que la allowlist acepta, el usuario sigue siendo `postgres.<ref>`, como exige el brief. En la conexión directa (sin pooler) Supabase espera `postgres`, así que probablemente falle la autenticación. No es un riesgo de seguridad, pero esa opción no sirve en la práctica: usar el pooler.
- Los defectos de r1 cambian el camino de subida. La copia que corrió el PM en r1 (`pruebas-pm-r1.txt`) no cubre este HEAD: hay que volver a correr `npm run staging:copiar -- --si` y `-- --verificar`.
- Siguen vigentes los hallazgos de r1: `cascade` frente a FKs futuras (`logica.mts`, `armarTruncate`), `npx supabase` fuera de devDependencies y README desactualizado.

## Preguntas / bloqueos
- Ninguna.
