# T-008 — Entorno de pruebas: copiar prod a staging y migrar staging

| Campo | Valor |
| ----- | ----- |
| Rama | `oliver132123/entorno-staging` |
| Worktree | `/Users/oliverinfante/Code/lainfanteria-next-entorno-staging` |
| Base | `origin/main` |
| Tipo | feat |
| Migración | No |
| Ronda | 3 (última) — [`reporte-qa-r2.md`](reporte-qa-r2.md) |

**Antes de empezar leé `docs/pm/contexto.md` entero.** Sus reglas ganan sobre
este brief.

## 1. Por qué

Hoy la única base es la de producción: no hay dónde probar cambios sin tocar
datos reales. Oliver pidió un entorno de pruebas para hacer cambios con libertad.

El PM ya creó un segundo proyecto de Supabase, **staging**, con las migraciones
0001–0013 aplicadas, RLS verificado (`test:seguridad` 49/49) y un admin. Los
previews de Vercel van a apuntar a staging; eso lo configura el PM.

Staging está **vacío**. Falta lo que lo vuelve útil y repetible:

1. Un comando que copie el **contenido público** de prod a staging, fotos
   incluidas.
2. Un comando que aplique migraciones nuevas **a staging**. El flujo pasa a ser
   staging primero y prod después.
3. La documentación para agentes de que existen dos entornos.

## 2. Alcance

**Dentro:**
- **`npm run staging:copiar`**: copia de prod a staging, según la §4.
- **`npm run staging:migrar`**: `npx supabase db push --db-url <staging>` con la
  URL armada desde `.env.staging.local`. Nunca toca el proyecto linkeado
  (prod).
- Lógica pura separada del runner y con pruebas de unidad: reescritura de URLs,
  guardas, filtrado de huérfanos y armado del SQL.
- `pg` (y `@types/pg`) como **devDependency**. Hace falta para insertar con
  `overriding system value` (las PK son `generated always as identity`) y
  para el `setval`. PostgREST no permite ninguna de las dos cosas.
- Documentación:
  - `.env.example`: sección *staging*, **solo nombres** de variables.
  - `docs/pm/contexto.md`: entornos, regla de migraciones y qué puede o no
    hacer un agente con staging.
  - `README.md`: sección corta *Entorno de pruebas*.

**Fuera (no tocar aunque parezca relacionado):**
- Código de la app (`app/`, `lib/`, `middleware.ts`, `next.config.ts`,
  `lib/csp.ts`). Con las fotos copiadas y las URLs reescritas, la app no
  necesita cambios.
- Configuración de Vercel, creación de proyectos y claves: lo hace el PM.
- Copiar usuarios, `admins` o cualquier cosa de `auth` o `storage` que no
  sean los objetos de fotos referenciados.
- Purgar del bucket de staging los objetos que dejaron de estar referenciados.
- CI: los scripts no se corren en CI.
- Migraciones nuevas.

## 3. Archivos probables

- `scripts/staging/*.ts` (o `.mts`): runner y lógica pura. Node ≥ 22.18
  ejecuta TypeScript directo; si no te sirve, justificalo.
- `package.json`, `package-lock.json`
- `tests/unidad/staging.test.ts`
- `.env.example`, `docs/pm/contexto.md`, `README.md`

## 4. Diseño requerido

### Entradas

El runner **no** carga nada en `process.env`. Prod y staging usan los mismos
nombres de variables, así que cada archivo se parsea por separado con
`dotenv.parse`:

| Archivo | Variables que usa |
| ------- | ----------------- |
| `.env.local` (prod) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `.env.staging.local` | `NEXT_PUBLIC_SUPABASE_URL`, `STAGING_PROJECT_REF`, `STAGING_SERVICE_ROLE_KEY`, `STAGING_DB_PASSWORD`, `STAGING_DB_HOST` |

Conexión SQL a staging:
`postgresql://postgres.<STAGING_PROJECT_REF>:<STAGING_DB_PASSWORD>@<STAGING_DB_HOST>:5432/postgres`
con `ssl: { rejectUnauthorized: false }`. Es el pooler en modo sesión.

**No podés leer los `.env*` reales** (contexto.md, regla 5). Trabajá con estos
nombres y con `.env.example`. La corrida real contra staging la hace el PM en
el gate.

### Qué se copia

`secciones`, `ajustes`, `miembros`, `logros`, `records`, `autos`,
`auto_fotos`, `productos`, `producto_fotos`, `noticias`.

- **Lectura de prod solo por REST con la anon key**, paginada (PostgREST corta
  en 1000 filas). Por RLS, eso trae únicamente lo público, que es justo lo que
  se quiere: nada de miembros inactivos ni borradores.
- **Huérfanos:** una fila hija cuyo padre no vino (p. ej. un `logro` de un
  miembro invisible) se descarta y se informa cuántas por tabla. No rompe la
  copia.
- **Escritura en staging en una sola transacción SQL:**
  - `truncate … restart identity cascade` de las tablas de contenido.
  - `secciones` y `ajustes` se pisan con los valores de prod.
  - `insert … overriding system value` conservando los `id`.
  - `setval` de cada secuencia de identidad a `max(id)`.

### Fotos

Columnas:
- `miembros.foto_url`
- `logros.foto_url`
- `auto_fotos.url`
- `producto_fotos.url`
- `noticias.imagen_portada_url`

Una URL **de prod** cumple las dos condiciones: el origen es exactamente el de
`NEXT_PUBLIC_SUPABASE_URL` de prod, y el path empieza con
`/storage/v1/object/public/fotos/`. Es el mismo criterio que `rutaEnBucket`
en `lib/storage.ts`; leelo.

Para cada URL de prod:
1. Se descarga por la URL pública, sin clave.
2. Se sube al bucket `fotos` de staging en **la misma ruta** (service role,
   `upsert`, mismo content-type).
3. Se reescribe la URL con el origen de staging.

Cualquier otra URL (Cloudinary, YouTube, cargadas a mano) queda **igual**.

Todas las fotos se procesan **antes** de abrir la transacción. Si una falla,
se aborta sin tocar la base de staging.

## 5. Criterios de aceptación

- **CA-1 — Copia fiel.** Después de `npm run staging:copiar -- --si`, cada
  tabla de §4 en staging tiene exactamente las filas que la anon key ve en
  prod, menos los huérfanos informados, con los mismos `id` y FKs válidas.
- **CA-2 — Fotos.** Toda URL de prod en las filas copiadas apunta al origen de
  staging, y ese objeto responde 200 en staging. Las URLs que no son de prod
  quedan byte a byte iguales. Una URL ajena que lleve la marca
  `/storage/v1/object/public/fotos/` en otro origen **no** se toca (mismo
  ataque que documenta `lib/storage.ts`).
- **CA-3 — Prod intacto.** Contra prod solo hay lecturas: REST `GET` con la
  anon key y descargas públicas. Ningún código del script tiene una credencial
  de escritura de prod ni arma una conexión SQL a prod.
- **CA-4 — Guardas.** Sale con código ≠ 0, un mensaje claro y **sin escribir
  nada** si:
  1. falta alguna variable;
  2. el origen de staging es igual al de prod;
  3. `STAGING_PROJECT_REF` no coincide con el host de la URL de staging;
  4. el ref de staging es el de prod;
  5. no se pasó `--si`.

  Sin `--si` muestra qué va a hacer: origen → destino, filas por tabla, fotos a
  copiar.
- **CA-5 — Atomicidad.** Un error a mitad de los inserts deja la base de
  staging como estaba (rollback). Un error al bajar o subir una foto aborta
  antes de la transacción.
- **CA-6 — Idempotencia.** Correrlo dos veces da el mismo resultado, sin
  duplicados. Después de la copia, crear un registro desde el panel de staging
  no choca de PK (`setval`).
- **CA-7 — Exclusiones.** `admins` y `auth.*` no se tocan: el admin de staging
  sigue entrando al panel después de copiar.
- **CA-8 — Migrar.** `npm run staging:migrar` aplica las migraciones
  pendientes **solo** a staging, con las mismas guardas 1–4 de CA-4. Nunca
  usa el proyecto linkeado.
- **CA-9 — Sin secretos.** Ningún valor real en el repo. `.env.example` tiene
  solo nombres, y la service role key no aparece con prefijo `NEXT_PUBLIC_`.
- **CA-10 — Doc.** `contexto.md` dice:
  - que hay dos entornos;
  - que las migraciones van primero a staging (`staging:migrar`) y después a
    prod (Oliver);
  - que los agentes siguen sin `db push` a ningún entorno remoto y sin tocar
    `.env*`.

  El README explica cómo refrescar staging.

## 6. Pruebas requeridas

- [ ] **Unidad** (lógica pura, sin red): reescritura de URL (prod → staging;
  Cloudinary igual; marca en otro origen igual; `null` y basura), guardas de
  CA-4 (tabla de decisión), filtrado de huérfanos, armado del SQL (`overriding
  system value`, quoting de identificadores, `setval`) y paginación.
- [ ] **Nada de mocks de la capa de datos.** Lo que necesite base real lo
  verifica el PM contra staging. Si querés dejarle un modo de verificación (p.
  ej. `--verificar`, que compara conteos prod vs staging en solo lectura), es
  bienvenido.
- [ ] Seguridad y humo: nada nuevo.

## 7. Defectos a corregir (solo rondas de fix)

### Ronda 3 (última del límite de 3)

Leé `reporte-qa-r2.md`. D01, D02 y D03 quedaron FIXED: no los toques salvo que
el fix de abajo los afecte.

| ID | Sev | Resumen | Esperado |
| -- | --- | ------- | -------- |
| **T-008-D04** | S1/P2 | Un `bigint` fuera de `Number.MAX_SAFE_INTEGER` pierde precisión al pasar por `JSON.parse`: el INSERT lleva otro `id` y `--verificar` no lo detecta | Ver la **clase** abajo |

**La clase:** todo valor entero de la base que pasa por JavaScript como `number`
(PK, FK, `orden` y cualquier otro entero).

- **Decisión del PM:** **abortar, no representar como texto.** Antes de escribir
  nada (ni fotos ni SQL), si algún valor entero de las tablas copiadas no es
  `Number.isSafeInteger`, la copia termina con código ≠ 0. El mensaje dice qué
  tabla, qué columna y qué `id`. `--verificar` aplica la misma comprobación y
  da FALLA si la encuentra.
- **Por qué:** los `id` reales están en las decenas y una identidad no llega a
  2^53. Abortar convierte una corrupción silenciosa en un error visible con un
  cambio chico. Pasar todo a texto es un cambio grande para un caso que no
  ocurre.
- **Regresiones** que fallan sin el fix: `2^53 − 1` pasa; `2^53 + 1` aborta,
  también en una FK; un entero negativo seguro pasa.
- **No toques el resto del diseño.** Los riesgos que el reporte deja sin
  evidencia (rollback de storage, snapshot, `cascade`, conexión directa) quedan
  como reservas en el PR.

### Ronda 2

Ronda 2. Leé `reporte-qa-r1.md` entero. **Cortado por clase, no por
instancia** (README del kit): no arregles solo los ejemplos del reporte.

| ID | Sev | Resumen | Esperado |
| -- | --- | ------- | -------- |
| **T-008-D01** | S1/P1 | La ruta del objeto se decodifica y llega cruda a `.upload()`: `%3F`, `%23` y `%252e%252e` cambian el objeto o el bucket de destino | Ver la **clase** abajo |
| **T-008-D03** (del PM, sale del riesgo «sustitución del destino de migración» del reporte) | S1/P1 | `STAGING_DB_HOST` (y cualquier otra variable) se interpola en la cadena de conexión sin validar: `host…?user=postgres.<ref-prod>` podría cambiar el usuario y el proyecto efectivos | Ver la **clase** abajo |
| **T-008-D02** | — | `staging:migrar` no exige `NEXT_PUBLIC_SUPABASE_ANON_KEY` de prod ni `STAGING_SERVICE_ROLE_KEY` | **CA-8 enmendado por el PM** (abajo). No requiere cambio de código; dejá el test como está y nombralo como prueba de la enmienda |

**La clase de D01 y D03:** todo valor que viene de afuera (datos de prod,
variables de entorno) y termina dentro de una URL, una ruta de storage o una
cadena de conexión.

1. **Rutas de objetos** — Allowlist estricta del nombre del objeto **después**
   de decodificar: segmentos de `[A-Za-z0-9._-]+` separados por `/`, sin
   segmentos `.`, `..` ni vacíos. Todo lo demás frena la copia antes de
   escribir, como ya hace con las rutas inseguras. Además, verificá que la URL
   final que arma la subida apunte a `/storage/v1/object/fotos/<mismo objeto>`
   en el origen de staging.
2. **Conexión SQL** — **Nada de concatenar strings.** Pasale a `pg` y al CLI
   valores ya validados:
   - `STAGING_DB_HOST`: allowlist exacta
     `^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$` o `^db\.<ref>\.supabase\.co$`;
   - `STAGING_PROJECT_REF`: `^[a-z]{20}$`;
   - la contraseña, codificada con `encodeURIComponent` si va en una URL.

   Al CLI, la URL armada con la API `URL` y comprobada después de armarla:
   `hostname`, `username = postgres.<ref de staging>`, sin `search` ni
   `hash`.
3. **Revisá cualquier otra interpolación** del diff (URLs de REST, de storage,
   de descarga) con el mismo criterio.

Cada fix lleva su regresión, que falla sin el fix:
- `%3F`, `%23`, `%25` y doble codificación en rutas;
- host con `/`, `?`, `#`, `@`, `:` o `%`;
- host de otro dominio;
- ref inválido;
- usuario efectivo de la URL final.

**Enmienda de CA-8 (PM, 2026-10-18):** «`npm run staging:migrar` aplica las
migraciones pendientes **solo** a staging. Exige las variables que usa:
- de prod, `NEXT_PUBLIC_SUPABASE_URL`;
- de staging, `NEXT_PUBLIC_SUPABASE_URL`, `STAGING_PROJECT_REF`,
  `STAGING_DB_PASSWORD` y `STAGING_DB_HOST`.

Aplica las guardas 2–4 de CA-4 y nunca usa el proyecto linkeado.» Motivo:
exigir secretos que el comando no usa no protege nada y obliga a tenerlos a
mano sin necesidad.

## 8. Definición de hecho

- [ ] Todos los CA cumplidos, cada uno con su test o evidencia. Los que solo
  se pueden ejecutar contra staging (CA-1, 2, 5, 6, 7, 8) van marcados así en
  la trazabilidad, con el comando exacto para el PM.
- [ ] `npx next typegen && npx tsc --noEmit` limpio
- [ ] `npm run lint` limpio
- [ ] `npm test` verde
- [ ] Commits convencionales, archivos stageados por nombre, en la rama correcta
- [ ] Working tree limpio (`git status --short` vacío)
- [ ] `entrega-dev.md` escrita en esta carpeta y commiteada
- [ ] Sin push, sin PR, sin `db push`, sin correr los scripts contra ningún
  entorno remoto

---

## Formato de `entrega-dev.md`

Escribirla en `docs/pm/tareas/T-008/entrega-dev.md`. Es lo único que el PM y
QA van a leer de tu trabajo además del diff: sé preciso, sin marketing.

```markdown
# Entrega T-008 — ronda N

**Estado:** LISTA PARA QA | BLOQUEADA

## Qué hice
- <cambio> — `archivo:línea`

## Trazabilidad
| CA | Cómo se cumple | Test / evidencia |
| -- | -------------- | ---------------- |
| CA-1 | ... | `tests/unidad/x.test.ts` › "describe › it" |

## Commits
<salida de `git log --oneline <base>..HEAD`>

## Verificación (salida real, recortada)
<salida de tsc, lint y npm test — las últimas líneas con los totales>

## Migraciones
Ninguna

## Decisiones tomadas
- <decisión> — porque <razón>; alternativa descartada: <...>

## Fuera de alcance que vi (no tocado)
- <hallazgo> — `archivo:línea`

## Preguntas / bloqueos
- <si Estado = BLOQUEADA: qué necesitás decidido para seguir>
```
