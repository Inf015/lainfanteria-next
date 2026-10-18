/**
 * Lógica pura del entorno de pruebas (staging): sin red, sin archivos, sin
 * `process.env`. Los runners (`copiar.mts`, `migrar.mts`) hacen la E/S y le
 * piden a este módulo todas las decisiones, así las guardas, la reescritura de
 * URLs y el SQL se prueban sin tocar ningún Supabase.
 */

export type Fila = Record<string, unknown>;
export type Entorno = Record<string, string | undefined>;
export type DatosPorTabla = Record<string, Fila[]>;

export interface EspecTabla {
  nombre: string;
  /** Columna por la que se ordena la lectura paginada y se compara. */
  pk: string;
  /** `id bigint generated always as identity`: exige `overriding system value` y `setval`. */
  identidad: boolean;
  /** Columnas que pueden guardar la URL de una foto. */
  fotos: string[];
  /** FK hacia otra tabla copiada. `opcional`: un nulo es válido (récord del equipo). */
  padre?: { columna: string; tabla: string; opcional?: boolean };
}

/**
 * Las tablas de contenido, en orden de inserción (padres antes que hijos).
 * Las FKs salen de las migraciones 0001, 0011 y 0013. `admins` y todo `auth`
 * quedan afuera a propósito: el admin de staging tiene que seguir entrando.
 */
export const TABLAS: readonly EspecTabla[] = [
  { nombre: 'secciones', pk: 'clave', identidad: false, fotos: [] },
  { nombre: 'ajustes', pk: 'clave', identidad: false, fotos: [] },
  { nombre: 'miembros', pk: 'id', identidad: true, fotos: ['foto_url'] },
  {
    nombre: 'logros', pk: 'id', identidad: true, fotos: ['foto_url'],
    padre: { columna: 'miembro_id', tabla: 'miembros' },
  },
  {
    nombre: 'records', pk: 'id', identidad: true, fotos: [],
    padre: { columna: 'miembro_id', tabla: 'miembros', opcional: true },
  },
  { nombre: 'autos', pk: 'id', identidad: true, fotos: [] },
  {
    nombre: 'auto_fotos', pk: 'id', identidad: true, fotos: ['url'],
    padre: { columna: 'auto_id', tabla: 'autos' },
  },
  { nombre: 'productos', pk: 'id', identidad: true, fotos: [] },
  {
    nombre: 'producto_fotos', pk: 'id', identidad: true, fotos: ['url'],
    padre: { columna: 'producto_id', tabla: 'productos' },
  },
  { nombre: 'noticias', pk: 'id', identidad: true, fotos: ['imagen_portada_url'] },
];

export const BUCKET_FOTOS = 'fotos';
/** Mismo prefijo que `MARCA_PUBLICA` en `lib/storage.ts`. */
export const MARCA_PUBLICA = `/storage/v1/object/public/${BUCKET_FOTOS}/`;

// ---------------------------------------------------------------------------
// Argumentos
// ---------------------------------------------------------------------------

export function parsearArgs(
  argv: readonly string[],
  permitidos: readonly string[],
): { flags: Set<string>; errores: string[] } {
  const flags = new Set<string>();
  const errores: string[] = [];
  for (const arg of argv) {
    if (permitidos.includes(arg)) flags.add(arg);
    else errores.push(`Argumento desconocido: ${arg}. Permitidos: ${permitidos.join(', ') || 'ninguno'}.`);
  }
  return { flags, errores };
}

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

export type Modo = 'copiar' | 'migrar';

const REQUERIDAS: Record<Modo, { prod: string[]; staging: string[] }> = {
  copiar: {
    prod: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'],
    staging: [
      'NEXT_PUBLIC_SUPABASE_URL',
      'STAGING_PROJECT_REF',
      'STAGING_SERVICE_ROLE_KEY',
      'STAGING_DB_PASSWORD',
      'STAGING_DB_HOST',
    ],
  },
  // Migrar no lee prod: su URL solo está para compararla.
  migrar: {
    prod: ['NEXT_PUBLIC_SUPABASE_URL'],
    staging: ['NEXT_PUBLIC_SUPABASE_URL', 'STAGING_PROJECT_REF', 'STAGING_DB_PASSWORD', 'STAGING_DB_HOST'],
  },
};

export interface ConfigStaging {
  prod: { origen: string; ref: string | null; anonKey: string };
  staging: {
    origen: string;
    ref: string;
    serviceKey: string;
    db: { host: string; port: number; user: string; password: string; database: string };
  };
}

export type ResultadoGuardas =
  | { ok: true; config: ConfigStaging }
  | { ok: false; errores: string[] };

/** Origen normalizado (`new URL().origin`: host en minúsculas, sin puerto por defecto) o `null`. */
export function origenDe(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Ref del proyecto a partir de `https://<ref>.supabase.co`, o `null` si el host no tiene esa forma. */
export function refDeOrigen(origen: string): string | null {
  const host = new URL(origen).hostname;
  const partes = host.split('.');
  if (partes.length !== 3 || partes[1] !== 'supabase' || partes[2] !== 'co') return null;
  return partes[0] || null;
}

/**
 * Las guardas 1–4 de CA-4. Corre antes de cualquier lectura o escritura y
 * devuelve **todos** los errores juntos para no tener que arreglarlos de a uno.
 * Prod y staging llegan como dos objetos separados (cada `.env` parseado por su
 * lado): nunca se mezclan ni pasan por `process.env`.
 */
export function validarEntornos(prod: Entorno, staging: Entorno, modo: Modo): ResultadoGuardas {
  const errores: string[] = [];
  const req = REQUERIDAS[modo];

  // 1. Falta alguna variable
  for (const v of req.prod) {
    if (!prod[v]?.trim()) errores.push(`Falta ${v} en .env.local (prod).`);
  }
  for (const v of req.staging) {
    if (!staging[v]?.trim()) errores.push(`Falta ${v} en .env.staging.local.`);
  }
  if (errores.length) return { ok: false, errores };

  const origenProd = origenDe(prod.NEXT_PUBLIC_SUPABASE_URL);
  const origenStaging = origenDe(staging.NEXT_PUBLIC_SUPABASE_URL);
  if (!origenProd) errores.push('NEXT_PUBLIC_SUPABASE_URL de .env.local no es una URL válida.');
  if (!origenStaging) errores.push('NEXT_PUBLIC_SUPABASE_URL de .env.staging.local no es una URL válida.');
  if (!origenProd || !origenStaging) return { ok: false, errores };

  const refStaging = staging.STAGING_PROJECT_REF!.trim();
  const refProd = refDeOrigen(origenProd);
  const dbHost = staging.STAGING_DB_HOST!.trim();

  // 2. Mismo origen
  if (origenStaging === origenProd) {
    errores.push(`El origen de staging es el mismo que el de prod (${origenProd}).`);
  }

  // 3. El ref no coincide con el host de la URL de staging
  const refHostStaging = refDeOrigen(origenStaging);
  if (refHostStaging !== refStaging) {
    errores.push(
      `STAGING_PROJECT_REF (${refStaging}) no coincide con el host de la URL de staging (${new URL(origenStaging).hostname}).`,
    );
  }

  // 4. El ref de staging es el de prod (y, por las dudas, el host SQL apunta a prod)
  if (refProd && refStaging === refProd) {
    errores.push(`STAGING_PROJECT_REF es el ref de prod (${refProd}).`);
  }
  if (refProd && dbHost.toLowerCase().includes(refProd.toLowerCase())) {
    errores.push(`STAGING_DB_HOST (${dbHost}) menciona el ref de prod: tiene que ser el pooler de staging.`);
  }

  if (errores.length) return { ok: false, errores };

  return {
    ok: true,
    config: {
      prod: { origen: origenProd, ref: refProd, anonKey: prod.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '' },
      staging: {
        origen: origenStaging,
        ref: refStaging,
        serviceKey: staging.STAGING_SERVICE_ROLE_KEY?.trim() ?? '',
        db: {
          host: dbHost,
          port: 5432,
          // Pooler en modo sesión: el usuario lleva el ref y es lo que elige el proyecto.
          user: `postgres.${refStaging}`,
          password: staging.STAGING_DB_PASSWORD!,
          database: 'postgres',
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// URLs de fotos
// ---------------------------------------------------------------------------

export interface UrlDeProd {
  /** Nombre del objeto dentro del bucket, decodificado (lo que espera Storage al subir). */
  objeto: string;
  /** URL pública de descarga en prod, sin query ni fragmento. */
  descarga: string;
  /** Path tal cual viene (codificado), para reescribir sin alterar nada más. */
  path: string;
}

/**
 * Si la URL es del bucket `fotos` de prod devuelve su objeto; si no, `null`.
 *
 * Mismo criterio que `rutaEnBucket` en `lib/storage.ts`: el origen tiene que
 * ser exactamente el de prod y el path empezar con la marca. Buscar la marca
 * dentro del texto no alcanza: una URL ajena que la lleve en otro origen no es
 * nuestra y no se toca.
 *
 * Tira error si la URL es de prod pero su ruta no es segura (`..`, segmentos
 * vacíos, barra invertida): mejor abortar que subir a otra ruta del bucket.
 */
export function urlDeProd(url: unknown, origenProd: string): UrlDeProd | null {
  if (typeof url !== 'string' || !url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null; // relativas y basura: no son nuestras
  }
  if (parsed.origin !== origenProd) return null;
  if (!parsed.pathname.startsWith(MARCA_PUBLICA)) return null;

  const codificado = parsed.pathname.slice(MARCA_PUBLICA.length);
  let objeto: string;
  try {
    objeto = decodeURIComponent(codificado);
  } catch {
    throw new Error(`Ruta de foto mal codificada: ${url}`);
  }
  const segmentos = objeto.split('/');
  if (
    !objeto ||
    objeto.includes('\\') ||
    [...objeto].some((c) => c.charCodeAt(0) < 0x20) ||
    segmentos.some((s) => s === '' || s === '.' || s === '..')
  ) {
    throw new Error(`Ruta de foto insegura, no se copia: ${url}`);
  }
  return { objeto, descarga: `${origenProd}${parsed.pathname}`, path: parsed.pathname };
}

/**
 * Cambia el origen de prod por el de staging en una URL del bucket de prod.
 * Path, query (`?t=` del cache-buster) y fragmento quedan iguales. Cualquier
 * otro valor —Cloudinary, YouTube, cargadas a mano, `null`— vuelve idéntico.
 */
export function reescribirUrl<T>(url: T, origenProd: string, origenStaging: string): T | string {
  const deProd = urlDeProd(url, origenProd);
  if (!deProd) return url;
  const parsed = new URL(url as string);
  return `${origenStaging}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/** Fotos de prod referenciadas por las filas, sin repetir, en orden de aparición. */
export function recolectarFotos(datos: DatosPorTabla, origenProd: string): UrlDeProd[] {
  const vistas = new Map<string, UrlDeProd>();
  for (const espec of TABLAS) {
    for (const fila of datos[espec.nombre] ?? []) {
      for (const col of espec.fotos) {
        const f = urlDeProd(fila[col], origenProd);
        if (f && !vistas.has(f.objeto)) vistas.set(f.objeto, f);
      }
    }
  }
  return [...vistas.values()];
}

/** Copia de los datos con las URLs de prod apuntando a staging. No muta la entrada. */
export function reescribirFilas(datos: DatosPorTabla, origenProd: string, origenStaging: string): DatosPorTabla {
  const salida: DatosPorTabla = {};
  for (const [tabla, filas] of Object.entries(datos)) {
    const espec = TABLAS.find((t) => t.nombre === tabla);
    salida[tabla] = filas.map((fila) => {
      const copia = { ...fila };
      for (const col of espec?.fotos ?? []) {
        if (col in copia) copia[col] = reescribirUrl(copia[col], origenProd, origenStaging);
      }
      return copia;
    });
  }
  return salida;
}

// ---------------------------------------------------------------------------
// Huérfanos
// ---------------------------------------------------------------------------

/**
 * Descarta las filas hijas cuyo padre no vino (p. ej. un logro de un miembro
 * que la anon key no ve). Se recorre en el orden de `TABLAS`, así un padre
 * descartado arrastra a sus hijos. Devuelve cuántas se descartaron por tabla.
 */
export function filtrarHuerfanos(datos: DatosPorTabla): {
  datos: DatosPorTabla;
  descartadas: Record<string, number>;
} {
  const salida: DatosPorTabla = {};
  const descartadas: Record<string, number> = {};
  for (const espec of TABLAS) {
    const filas = datos[espec.nombre] ?? [];
    if (!espec.padre) {
      salida[espec.nombre] = filas;
      continue;
    }
    const { columna, tabla, opcional } = espec.padre;
    const pkPadre = TABLAS.find((t) => t.nombre === tabla)!.pk;
    const ids = new Set((salida[tabla] ?? []).map((p) => String(p[pkPadre])));
    const quedan = filas.filter((f) => {
      const ref = f[columna];
      if (ref === null || ref === undefined) return !!opcional;
      return ids.has(String(ref));
    });
    salida[espec.nombre] = quedan;
    if (quedan.length !== filas.length) descartadas[espec.nombre] = filas.length - quedan.length;
  }
  return { datos: salida, descartadas };
}

// ---------------------------------------------------------------------------
// Paginación
// ---------------------------------------------------------------------------

export const TAM_PAGINA = 1000;

/**
 * Lee todas las filas pidiendo páginas de `tam`. Se corta recién con una
 * página **vacía**, no con una corta: si el servidor tiene un tope menor que
 * `tam` (PostgREST `max_rows`), una página corta no significa que terminó.
 */
export async function leerPaginado(
  leerPagina: (desde: number, hasta: number) => Promise<Fila[]>,
  tam: number = TAM_PAGINA,
): Promise<Fila[]> {
  const todas: Fila[] = [];
  for (;;) {
    const pagina = await leerPagina(todas.length, todas.length + tam - 1);
    if (pagina.length === 0) return todas;
    todas.push(...pagina);
  }
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

export interface Sentencia {
  text: string;
  values: unknown[];
}

/** Identificador citado: `"a""b"`. Los nombres de columna vienen de la respuesta de prod. */
export function citarIdent(nombre: string): string {
  if (!nombre || nombre.includes('\u0000')) throw new Error(`Identificador inválido: ${JSON.stringify(nombre)}`);
  return `"${nombre.replace(/"/g, '""')}"`;
}

function tablaCitada(nombre: string): string {
  return `${citarIdent('public')}.${citarIdent(nombre)}`;
}

function literal(texto: string): string {
  return `'${texto.replace(/'/g, "''")}'`;
}

/** Tope de parámetros por sentencia, lejos del máximo de Postgres (65535). */
export const MAX_PARAMS = 10000;

/**
 * `insert … overriding system value values (…)`, partido en lotes para no
 * pasar `maxParams`. Todos los valores van como parámetros (`$n`); solo los
 * identificadores entran al texto, citados.
 */
export function armarInsert(espec: EspecTabla, filas: Fila[], maxParams: number = MAX_PARAMS): Sentencia[] {
  if (filas.length === 0) return [];
  const columnas = Object.keys(filas[0]);
  if (columnas.length === 0) throw new Error(`${espec.nombre}: filas sin columnas.`);
  const firma = [...columnas].sort().join(',');
  for (const f of filas) {
    if (Object.keys(f).sort().join(',') !== firma) {
      throw new Error(`${espec.nombre}: las filas no tienen todas las mismas columnas.`);
    }
  }

  const porLote = Math.max(1, Math.floor(maxParams / columnas.length));
  const cabecera =
    `insert into ${tablaCitada(espec.nombre)} (${columnas.map(citarIdent).join(', ')})` +
    (espec.identidad ? ' overriding system value' : '') +
    ' values ';

  const sentencias: Sentencia[] = [];
  for (let i = 0; i < filas.length; i += porLote) {
    const lote = filas.slice(i, i + porLote);
    const values: unknown[] = [];
    const tuplas = lote.map((fila) => {
      const marcas = columnas.map((c) => {
        values.push(fila[c]);
        return `$${values.length}`;
      });
      return `(${marcas.join(', ')})`;
    });
    sentencias.push({ text: cabecera + tuplas.join(', '), values });
  }
  return sentencias;
}

export function armarTruncate(tablas: readonly EspecTabla[] = TABLAS): string {
  return `truncate table ${tablas.map((t) => tablaCitada(t.nombre)).join(', ')} restart identity cascade`;
}

/**
 * Deja la secuencia de identidad lista para dar `max(id) + 1`. Con la tabla
 * vacía queda en 1: `setval(…, 0)` sería un error (el mínimo es 1).
 */
export function armarSetval(espec: EspecTabla): string {
  const tabla = tablaCitada(espec.nombre);
  const pk = citarIdent(espec.pk);
  return (
    `select setval(pg_get_serial_sequence(${literal(tabla)}, ${literal(espec.pk)}), ` +
    `coalesce((select max(${pk}) from ${tabla}), 0) + 1, false)`
  );
}

/** Todo lo que corre dentro de la transacción, en orden. El runner pone `begin`/`commit`. */
export function armarSqlCopia(datos: DatosPorTabla): Sentencia[] {
  const sentencias: Sentencia[] = [{ text: armarTruncate(), values: [] }];
  for (const espec of TABLAS) {
    sentencias.push(...armarInsert(espec, datos[espec.nombre] ?? []));
  }
  for (const espec of TABLAS) {
    if (espec.identidad) sentencias.push({ text: armarSetval(espec), values: [] });
  }
  return sentencias;
}

// ---------------------------------------------------------------------------
// Migrar
// ---------------------------------------------------------------------------

export function urlDbStaging(db: ConfigStaging['staging']['db'], redactada = false): string {
  const clave = redactada ? '***' : encodeURIComponent(db.password);
  return `postgresql://${encodeURIComponent(db.user)}:${clave}@${db.host}:${db.port}/${db.database}`;
}

export const ARGS_MIGRAR = ['--dry-run'] as const;

/**
 * `npx supabase db push --db-url <staging>`. Con `--db-url` el CLI no usa el
 * proyecto linkeado (prod). Los argumentos extra salen de una lista cerrada:
 * nada de `--linked`, `--local` ni otro `--db-url`.
 */
export function armarComandoMigrar(
  config: ConfigStaging,
  flags: ReadonlySet<string>,
): { comando: string; args: string[]; mostrar: string } {
  const extra = [...flags].filter((f) => (ARGS_MIGRAR as readonly string[]).includes(f));
  const base = ['supabase', 'db', 'push'];
  return {
    comando: 'npx',
    args: [...base, '--db-url', urlDbStaging(config.staging.db), ...extra],
    mostrar: ['npx', ...base, '--db-url', urlDbStaging(config.staging.db, true), ...extra].join(' '),
  };
}

/**
 * Entorno del proceso hijo sin variables `SUPABASE_*` heredadas de la shell
 * (token, ref o contraseña de otro proyecto): la única fuente es `--db-url`.
 */
export function entornoHijo<T extends Entorno>(env: T): T {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !k.toUpperCase().startsWith('SUPABASE_'))) as T;
}

// ---------------------------------------------------------------------------
// Verificación (solo lectura)
// ---------------------------------------------------------------------------

function estable(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(estable).join(',')}]`;
  if (valor && typeof valor === 'object') {
    const o = valor as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${estable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(valor ?? null);
}

/**
 * Compara lo esperado (prod reescrito) con lo que hay en staging, por pk. Solo
 * se comparan las columnas que vinieron de prod: si staging ya tiene una
 * migración más, su columna nueva no cuenta como diferencia.
 */
export function compararTabla(
  pk: string,
  esperadas: Fila[],
  reales: Fila[],
): { faltan: string[]; sobran: string[]; distintas: string[] } {
  const porPk = new Map(reales.map((r) => [String(r[pk]), r]));
  const esperadasPk = new Set(esperadas.map((e) => String(e[pk])));
  const faltan: string[] = [];
  const distintas: string[] = [];
  for (const e of esperadas) {
    const clave = String(e[pk]);
    const r = porPk.get(clave);
    if (!r) {
      faltan.push(clave);
      continue;
    }
    const recorte = Object.fromEntries(Object.keys(e).map((k) => [k, r[k]]));
    if (estable(recorte) !== estable(e)) distintas.push(clave);
  }
  const sobran = [...porPk.keys()].filter((k) => !esperadasPk.has(k));
  return { faltan, sobran, distintas };
}

/** Próximo valor que va a dar una secuencia según `last_value` / `is_called`. */
export function siguienteValor(lastValue: number, isCalled: boolean): number {
  return isCalled ? lastValue + 1 : lastValue;
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Corre `fn` sobre cada item con a lo sumo `concurrencia` en vuelo. El primer error corta todo. */
export async function enParalelo<T>(
  items: readonly T[],
  concurrencia: number,
  fn: (item: T, i: number) => Promise<void>,
): Promise<void> {
  let siguiente = 0;
  let fallo: unknown = null;
  const trabajador = async () => {
    while (fallo === null && siguiente < items.length) {
      const i = siguiente++;
      try {
        await fn(items[i], i);
      } catch (e) {
        fallo ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrencia, items.length) }, trabajador));
  if (fallo !== null) throw fallo;
}
