/**
 * npm run staging:copiar [-- --si | --verificar]
 *
 * Copia el contenido público de prod a staging, fotos incluidas.
 *
 * - Prod: solo lecturas. REST `GET` con la anon key (RLS deja ver únicamente lo
 *   publicado) y descargas públicas de fotos. Este script no tiene ninguna
 *   credencial de escritura de prod ni arma una conexión SQL a prod.
 * - Staging: fotos al bucket con la service role key y después todo el SQL en
 *   una sola transacción. Si una foto falla se aborta antes de tocar la base.
 *
 * Sin `--si` solo muestra qué va a hacer y sale con código 1.
 * `--verificar` compara prod con staging, en solo lectura.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import pg from 'pg';
import { ARCHIVO_PROD, ARCHIVO_STAGING, cargarEntornos } from './entornos.mts';
import {
  BUCKET_FOTOS,
  TABLAS,
  armarSqlCopia,
  citarIdent,
  compararTabla,
  describirInseguro,
  enParalelo,
  enteroSeguroDeTexto,
  enterosInseguros,
  fetchSoloSubida,
  filtrarHuerfanos,
  leerPaginado,
  nombreSecuenciaSeguro,
  parsearArgs,
  recolectarFotos,
  reescribirFilas,
  siguienteValor,
  urlDeProd,
  validarEntornos,
  type ConfigStaging,
  type DatosPorTabla,
  type UrlDeProd,
} from './logica.mts';

const CONCURRENCIA_FOTOS = 4;

/** Corta `main` con un código de salida. Se usa `exitCode` y no `process.exit` para no truncar la salida. */
class Salida extends Error {
  readonly codigo: number;
  readonly lineas: string[];
  constructor(codigo: number, lineas: string[]) {
    super(lineas.join('\n'));
    this.codigo = codigo;
    this.lineas = lineas;
  }
}

function salir(codigo: number, ...lineas: string[]): never {
  throw new Salida(codigo, lineas);
}

function cliente(url: string, clave: string, fetchPropio?: typeof fetch): SupabaseClient {
  return createClient(url, clave, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(fetchPropio ? { global: { fetch: fetchPropio } } : {}),
  });
}

function clientePg(config: ConfigStaging): pg.Client {
  return new pg.Client({ ...config.staging.db, ssl: { rejectUnauthorized: false } });
}

/** Lee todas las tablas por REST (GET), paginado. */
async function leerTablas(db: SupabaseClient): Promise<DatosPorTabla> {
  const datos: DatosPorTabla = {};
  for (const espec of TABLAS) {
    datos[espec.nombre] = await leerPaginado(async (desde, hasta) => {
      const { data, error } = await db
        .from(espec.nombre)
        .select('*')
        .order(espec.pk, { ascending: true })
        .range(desde, hasta);
      if (error) throw new Error(`No se pudo leer ${espec.nombre}: ${error.message}`);
      return data ?? [];
    });
  }
  return datos;
}

/**
 * Baja de prod sin clave y sube a staging en la misma ruta, con upsert. El
 * cliente de Storage es uno por foto y su `fetch` solo deja pasar
 * `POST <staging>/storage/v1/object/fotos/<objeto>`: si el SDK armara otra
 * URL, la subida se bloquea antes de salir.
 */
async function copiarFoto(config: ConfigStaging, foto: UrlDeProd): Promise<void> {
  const res = await fetch(foto.descarga);
  if (!res.ok) throw new Error(`No se pudo bajar ${foto.descarga}: HTTP ${res.status}`);
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
  const cuerpo = await res.arrayBuffer();
  const staging = cliente(
    config.staging.origen,
    config.staging.serviceKey,
    fetchSoloSubida(config.staging.origen, foto.objeto, fetch),
  );
  const { error } = await staging.storage
    .from(BUCKET_FOTOS)
    .upload(foto.objeto, cuerpo, { upsert: true, contentType });
  if (error) throw new Error(`No se pudo subir ${foto.objeto} a staging: ${error.message}`);
}

async function escribirEnStaging(config: ConfigStaging, datos: DatosPorTabla): Promise<void> {
  const sentencias = armarSqlCopia(datos);
  const db = clientePg(config);
  await db.connect();
  try {
    await db.query('begin');
    try {
      for (const s of sentencias) await db.query(s.text, s.values);
      await db.query('commit');
    } catch (e) {
      // Si la conexión se cayó, Postgres ya descartó la transacción: el error que importa es el original.
      await db.query('rollback').catch(() => {});
      throw e;
    }
  } finally {
    await db.end();
  }
}

function imprimirPlan(
  config: ConfigStaging,
  datos: DatosPorTabla,
  descartadas: Record<string, number>,
  fotos: UrlDeProd[],
): void {
  console.log(`Origen (prod, solo lectura): ${config.prod.origen}`);
  console.log(`Destino (staging):           ${config.staging.origen}`);
  console.log('Filas por tabla:');
  for (const espec of TABLAS) {
    console.log(`  ${espec.nombre.padEnd(15)} ${datos[espec.nombre].length}`);
  }
  const huerfanos = Object.entries(descartadas);
  console.log(
    huerfanos.length
      ? `Huérfanos descartados: ${huerfanos.map(([t, n]) => `${t} ${n}`).join(', ')}`
      : 'Huérfanos descartados: ninguno',
  );
  console.log(`Fotos a copiar: ${fotos.length}`);
}

/** Solo lectura: filas, fotos y secuencias de staging contra lo que se espera de prod. */
async function verificar(config: ConfigStaging, esperado: DatosPorTabla): Promise<boolean> {
  const staging = cliente(config.staging.origen, config.staging.serviceKey);
  const reales = await leerTablas(staging);
  let ok = true;

  const inseguros = enterosInseguros(reales);
  for (const e of inseguros) console.log(`FALLA staging ${describirInseguro(e)}`);
  ok &&= inseguros.length === 0;

  for (const espec of TABLAS) {
    const { faltan, sobran, distintas } = compararTabla(espec.pk, esperado[espec.nombre], reales[espec.nombre]);
    const bien = !faltan.length && !sobran.length && !distintas.length;
    ok &&= bien;
    console.log(
      `${bien ? 'OK   ' : 'FALLA'} ${espec.nombre.padEnd(15)} prod ${esperado[espec.nombre].length} / staging ${reales[espec.nombre].length}` +
        (faltan.length ? ` · faltan ${faltan.join(',')}` : '') +
        (sobran.length ? ` · sobran ${sobran.join(',')}` : '') +
        (distintas.length ? ` · distintas ${distintas.join(',')}` : ''),
    );
  }

  const enStaging: UrlDeProd[] = [];
  for (const espec of TABLAS) {
    for (const fila of reales[espec.nombre]) {
      for (const col of espec.fotos) {
        const donde = `${espec.nombre}.${col} id ${String(fila[espec.pk])}`;
        try {
          if (urlDeProd(fila[col], config.prod.origen)) {
            ok = false;
            console.log(`FALLA ${donde} sigue apuntando a prod`);
          }
          const propia = urlDeProd(fila[col], config.staging.origen);
          if (propia) enStaging.push(propia);
        } catch (e) {
          ok = false;
          console.log(`FALLA ${donde}: ${(e as Error).message}`);
        }
      }
    }
  }
  let rotas = 0;
  await enParalelo(enStaging, CONCURRENCIA_FOTOS, async (foto) => {
    const res = await fetch(foto.descarga);
    await res.body?.cancel();
    if (res.status !== 200) {
      rotas++;
      console.log(`FALLA foto ${foto.descarga}: HTTP ${res.status}`);
    }
  });
  ok &&= rotas === 0;
  console.log(`${rotas ? 'FALLA' : 'OK   '} fotos en staging: ${enStaging.length - rotas}/${enStaging.length} responden 200`);

  const db = clientePg(config);
  await db.connect();
  try {
    await db.query('begin transaction read only');
    for (const espec of TABLAS.filter((t) => t.identidad)) {
      const tabla = `${citarIdent('public')}.${citarIdent(espec.nombre)}`;
      const { rows: [seq] } = await db.query<{ nombre: string; max: string }>(
        `select pg_get_serial_sequence($1, $2) as nombre, (select coalesce(max(${citarIdent(espec.pk)}), 0) from ${tabla}) as max`,
        [tabla, espec.pk],
      );
      if (!nombreSecuenciaSeguro(seq.nombre)) {
        ok = false;
        console.log(`FALLA secuencia ${espec.nombre}: nombre inesperado ${JSON.stringify(seq.nombre)}`);
        continue;
      }
      const { rows: [estado] } = await db.query<{ last_value: string; is_called: boolean }>(
        `select last_value, is_called from ${seq.nombre}`,
      );
      if (!enteroSeguroDeTexto(estado.last_value) || !enteroSeguroDeTexto(seq.max)) {
        ok = false;
        console.log(`FALLA secuencia ${espec.nombre}: last_value ${estado.last_value} / max(id) ${seq.max} fuera del rango seguro`);
        continue;
      }
      const proximo = siguienteValor(Number(estado.last_value), estado.is_called);
      const bien = proximo > Number(seq.max);
      ok &&= bien;
      console.log(`${bien ? 'OK   ' : 'FALLA'} secuencia ${espec.nombre}: max(id) ${seq.max}, próximo ${proximo}`);
    }
    await db.query('rollback');
  } finally {
    await db.end();
  }
  return ok;
}

function prepararDatos(config: ConfigStaging, crudo: DatosPorTabla) {
  const { datos, descartadas } = filtrarHuerfanos(crudo);
  const fotos = recolectarFotos(datos, config.prod.origen);
  const final = reescribirFilas(datos, config.prod.origen, config.staging.origen);
  return { datos, descartadas, fotos, final };
}

async function main(): Promise<void> {
  // Los argumentos se validan antes de leer cualquier archivo.
  const { flags, errores: erroresArgs } = parsearArgs(process.argv.slice(2), ['--si', '--verificar']);
  if (erroresArgs.length) salir(2, ...erroresArgs);
  if (flags.has('--si') && flags.has('--verificar')) salir(2, 'Usá --si o --verificar, no los dos.');

  const { prod, staging } = cargarEntornos();
  const guardas = validarEntornos(prod, staging, 'copiar');
  if (!guardas.ok) {
    salir(1, `No se escribió nada. Revisá ${ARCHIVO_PROD} y ${ARCHIVO_STAGING}:`, ...guardas.errores.map((e) => `  - ${e}`));
  }
  const { config } = guardas;

  const crudo = await leerTablas(cliente(config.prod.origen, config.prod.anonKey));
  // D04: antes de cualquier otra cosa. Con un entero redondeado ni los huérfanos ni el SQL son confiables.
  const inseguros = enterosInseguros(crudo);

  if (flags.has('--verificar')) {
    for (const e of inseguros) console.log(`FALLA prod ${describirInseguro(e)}`);
    const ok = inseguros.length === 0 && (await verificar(config, prepararDatos(config, crudo).final));
    salir(ok ? 0 : 1, ok ? 'Staging coincide con prod.' : 'Staging NO coincide con prod.');
  }

  if (inseguros.length) {
    salir(1, 'No se escribió nada: hay enteros que no se pueden copiar sin perder precisión.', ...inseguros.map((e) => `  - ${describirInseguro(e)}`));
  }
  const { datos, descartadas, fotos, final } = prepararDatos(config, crudo);

  imprimirPlan(config, datos, descartadas, fotos);
  if (!flags.has('--si')) {
    salir(1, '', 'No se escribió nada. Para copiar: npm run staging:copiar -- --si');
  }

  // Fotos primero: si una falla, la base de staging queda como estaba.
  let hechas = 0;
  try {
    await enParalelo(fotos, CONCURRENCIA_FOTOS, async (foto) => {
      await copiarFoto(config, foto);
      hechas++;
    });
  } catch (e) {
    salir(1, `Abortado antes de tocar la base de staging (${hechas}/${fotos.length} fotos subidas):`, `  ${(e as Error).message}`);
  }
  console.log(`Fotos copiadas: ${hechas}/${fotos.length}`);

  try {
    await escribirEnStaging(config, final);
  } catch (e) {
    salir(1, 'Falló la escritura en staging; se hizo rollback y la base quedó como estaba:', `  ${(e as Error).message}`);
  }
  console.log('Copia terminada. Comprobala con: npm run staging:copiar -- --verificar');
}

main().catch((e: unknown) => {
  if (e instanceof Salida) {
    for (const l of e.lineas) console.error(l);
    process.exitCode = e.codigo;
    return;
  }
  console.error(`Error: ${(e as Error)?.message ?? String(e)}`);
  process.exitCode = 1;
});
