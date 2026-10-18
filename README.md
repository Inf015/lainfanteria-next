# La Infantería Motorsport

[![CI](https://github.com/Inf015/lainfanteria-next/actions/workflows/ci.yml/badge.svg)](https://github.com/Inf015/lainfanteria-next/actions/workflows/ci.yml)

Sitio de La Infantería Motorsport — taller de alto rendimiento y equipo de
competición en República Dominicana.

Next.js 16 (App Router) + TypeScript + Supabase. Migrado desde un proyecto
Blazor Server que sigue disponible como referencia.

## Desarrollo

```bash
npm install
cp .env.example .env.local   # y completar con los valores reales
npm run dev                  # http://localhost:3000
```

## Estructura

```
app/            Páginas (App Router). Cada una con su CSS Module.
components/     Navbar y Footer, usados desde el layout.
lib/            Cliente de Supabase, queries y tipos.
supabase/       Migraciones de base de datos.
public/images/  Imágenes estáticas del sitio.
```

## Base de datos

Las migraciones se aplican con el CLI de Supabase, nunca a mano desde el panel:

```bash
npx supabase db push
```

Diez tablas: `secciones`, `ajustes`, `miembros`, `logros`, `records`, `autos`,
`auto_fotos`, `productos`, `producto_fotos`, `noticias`.

`logros` es el palmarés (puestos: campeón, 1.º, 2.º, 3.º) y `records` son las
marcas y los hitos: un título con tiempo y velocidad **opcionales**; sin
ninguna cifra es un hito («Primer dominicano en…»). Solo suman como récord
nacional los de alcance `nacional` que siguen vigentes. Un récord puede no
tener miembro: ésos son del equipo, se cargan desde el panel de miembros
(«Récords del equipo») y se muestran en «Sobre nosotros».

RLS está activo en todas. La anon key **solo lee** lo publicado; no puede
escribir nada.

### Secciones

La tabla `secciones` es el interruptor del sitio: cada fila tiene un booleano
`activa`. El navbar solo muestra las activas, las páginas devuelven 404 si la
suya está apagada, y los bloques de la home desaparecen. Se cambia desde el
panel de Supabase sin tocar código ni desplegar.

### Ajustes

`ajustes` guarda el número de WhatsApp y los datos de contacto del footer. Los
campos vacíos simplemente no se muestran.

## Publicar contenido

Todo se carga desde el panel de Supabase, sin código. Los cambios aparecen en
el sitio en menos de un minuto (`revalidate = 60` en `app/layout.tsx`).

Para un auto con fotos:

1. **Storage** → bucket `fotos` → subir las imágenes y copiar sus URLs
2. **Table Editor** → `autos` → nueva fila, anotar el `id`
3. **Table Editor** → `auto_fotos` → una fila por foto, con `auto_id` y `url`.
   Marcar `es_principal` en **una sola** — es la que sale en la tarjeta

## Pruebas

```bash
npm test               # unitarias: rápidas, sin red
npm run test:seguridad # invariantes de RLS contra el Supabase real
npm run test:humo      # sitio desplegado de punta a punta
npm run test:navegador # interacción real en un navegador (Playwright)
npm run test:todo      # unidad + seguridad + humo (navegador queda aparte)
```

Las suites están separadas a propósito: `npm test` corre en milisegundos y
sirve mientras se programa; las demás necesitan red, credenciales o un
navegador real.

**`tests/navegador`** cubre lo que ninguna de las otras puede: comportamiento
que depende de verdad de un navegador (scroll, animación, foco, tiempo). Hoy
es el carrusel de pilotos de la portada — se quedó quieto una vez porque
`scrollTo({ behavior: 'smooth' })` no arranca la animación cuando el paso lo
dispara un temporizador, y ninguna prueba lo detectó porque Vitest corre sobre
Node/jsdom, que no implementa scroll ni layout.

```bash
npx playwright install chromium  # una vez, baja el navegador fuera del repo
npm run test:navegador
```

No hace falta levantar el sitio a mano: Playwright compila (`next build`) y
arranca (`next start`) el sitio solo, en un puerto dedicado, y lo apaga al
terminar.

**`tests/seguridad`** es la más importante. Comprueba que la *base* rechaza, no
que la aplicación se porte bien: aunque el panel tenga un bug, Postgres tiene que
seguir diciendo que no. Solo intenta escrituras que deben fallar, así que es
segura de correr contra producción, y después verifica que los datos no cambiaron.

Dos trampas que estas pruebas ya contemplan, porque hacen que una prueba pase por
el motivo equivocado:

- Un `PATCH` con cuerpo vacío devuelve `204` sin llegar a la base.
- Un `UPDATE` sin `WHERE` devuelve `400` por una protección de PostgREST, antes
  de evaluar permisos.

Por eso las pruebas mandan datos reales, con filtro, y exigen el código `42501`
—permiso denegado— y no un rechazo cualquiera.

**`tests/humo`** corre contra producción por defecto; para apuntar a local:

```bash
SITIO=http://localhost:3000 npm run test:humo
```

## Entorno de pruebas

Hay dos proyectos de Supabase: **prod** (el sitio real) y **staging** (para
probar sin tocar datos reales). Los previews de Vercel apuntan a staging.

Las credenciales de staging van en `.env.staging.local` (nombres en
`.env.example`); `.env.local` sigue siendo el de prod.

**Refrescar staging con el contenido de prod** (lo público: lo que ve la anon
key, fotos incluidas):

```bash
npm run staging:copiar              # muestra qué va a hacer; no escribe nada
npm run staging:copiar -- --si      # copia (pisa el contenido de staging)
npm run staging:copiar -- --verificar  # compara prod y staging, solo lectura
```

Prod solo se lee. En staging se reemplazan las diez tablas de contenido en una
sola transacción (si algo falla, queda como estaba); usuarios y `admins` no se
tocan, así que el admin de staging sigue entrando. Correrlo de nuevo da el
mismo resultado.

**Migraciones:** primero a staging, después a prod.

```bash
npm run staging:migrar -- --dry-run # qué aplicaría
npm run staging:migrar              # db push solo contra staging
npx supabase db push                # prod (proyecto linkeado), cuando staging está bien
```

## Deploy

Vercel, conectado al repositorio: cada push a `main` despliega solo.

Variables de entorno a cargar en *Project Settings → Environment Variables*:

| Variable | Dónde sale |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API |

## Pendiente

- Backoffice: login, CRUDs y subida de fotos desde el sitio
- Páginas públicas de Merch y Noticias (sus secciones están apagadas)
- Datos de contacto reales en `ajustes`
- Portal de pilotos y sistema de resultados, pospuestos del diseño original
