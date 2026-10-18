import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  TABLAS,
  armarComandoMigrar,
  armarInsert,
  armarSetval,
  armarSqlCopia,
  armarTruncate,
  citarIdent,
  compararTabla,
  describirInseguro,
  enParalelo,
  enteroSeguroDeTexto,
  enterosInseguros,
  entornoHijo,
  fetchSoloSubida,
  filtrarHuerfanos,
  leerPaginado,
  nombreSecuenciaSeguro,
  parsearArgs,
  recolectarFotos,
  reescribirFilas,
  reescribirUrl,
  siguienteValor,
  urlDbStaging,
  urlDeProd,
  urlPublicaObjeto,
  urlSubida,
  verificarPeticionSubida,
  validarEntornos,
  type ConfigStaging,
  type Entorno,
  type EspecTabla,
  type Fila,
} from '@/scripts/staging/logica.mts';

/**
 * Lógica pura de `npm run staging:copiar` y `staging:migrar`. Lo que necesita
 * una base real (transacción, rollback, setval efectivo) lo verifica el PM
 * contra staging; acá no hay ningún doble de `pg` ni de supabase-js.
 */

const PROD = 'https://prodrefaaaaaaaaaaaaa.supabase.co';
const STAGING = 'https://stagrefbbbbbbbbbbbbb.supabase.co';
const MARCA = '/storage/v1/object/public/fotos';

// Valor ficticio con caracteres que obligan a codificar la URL de conexión.
const CLAVE_FICTICIA = 'clave de prueba/@:';

const ENV_PROD: Entorno = {
  NEXT_PUBLIC_SUPABASE_URL: PROD,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-de-prueba',
};
const ENV_STAGING: Entorno = {
  NEXT_PUBLIC_SUPABASE_URL: STAGING,
  STAGING_PROJECT_REF: 'stagrefbbbbbbbbbbbbb',
  STAGING_SERVICE_ROLE_KEY: 'service-de-prueba',
  STAGING_DB_PASSWORD: CLAVE_FICTICIA,
  STAGING_DB_HOST: 'aws-0-us-east-1.pooler.supabase.com',
};

const espec = (nombre: string): EspecTabla => TABLAS.find((t) => t.nombre === nombre)!;

describe('urlDeProd', () => {
  it('reconoce una URL del bucket de prod y saca el objeto y la URL de descarga', () => {
    expect(urlDeProd(`${PROD}${MARCA}/miembros/uuid.jpg?t=17`, PROD)).toEqual({
      objeto: 'miembros/uuid.jpg',
      descarga: `${PROD}${MARCA}/miembros/uuid.jpg`,
    });
  });

  it('acepta las rutas que arma el panel (<carpeta>/<id>/<uuid>.<ext>)', () => {
    const ruta = 'auto/12/0b6c3f1e-9a4d-4c2b-8f7e-1d2c3b4a5f6e.webp';
    expect(urlDeProd(`${PROD}${MARCA}/${ruta}`, PROD)?.objeto).toBe(ruta);
    // un carácter permitido llegado codificado decodifica al mismo objeto
    expect(urlDeProd(`${PROD}${MARCA}/auto/a%2Eb.jpg`, PROD)?.objeto).toBe('auto/a.b.jpg');
  });

  it('acepta el host en mayúsculas: el origen se normaliza igual que en lib/storage.ts', () => {
    expect(urlDeProd(`https://PRODREFAAAAAAAAAAAAA.supabase.co${MARCA}/a.jpg`, PROD)?.objeto).toBe('a.jpg');
  });

  it('no toma como de prod otro origen, aunque lleve la marca', () => {
    expect(urlDeProd(`https://externo.example${MARCA}/miembros/victima.jpg`, PROD)).toBeNull();
    expect(urlDeProd(`${STAGING}${MARCA}/a.jpg`, PROD)).toBeNull();
    expect(urlDeProd(`http://prodrefaaaaaaaaaaaaa.supabase.co${MARCA}/a.jpg`, PROD)).toBeNull();
    expect(urlDeProd(`https://prodrefaaaaaaaaaaaaa.supabase.co:8443${MARCA}/a.jpg`, PROD)).toBeNull();
    // userinfo: el host real es externo.example
    expect(urlDeProd(`https://prodrefaaaaaaaaaaaaa.supabase.co@externo.example${MARCA}/a.jpg`, PROD)).toBeNull();
  });

  it('exige la marca al principio del path y el bucket fotos', () => {
    expect(urlDeProd(`${PROD}/otra/cosa${MARCA}/a.jpg`, PROD)).toBeNull();
    expect(urlDeProd(`${PROD}/storage/v1/object/public/otro/a.jpg`, PROD)).toBeNull();
    // `..` literal: el parser lo resuelve y el path ya no empieza con la marca
    expect(urlDeProd(`${PROD}${MARCA}/../../secreto`, PROD)).toBeNull();
  });

  it('ignora null, vacíos, relativas, basura y no-strings', () => {
    for (const v of [null, undefined, '', '/images/logo.png', 'no es url', 42, {}]) {
      expect(urlDeProd(v, PROD)).toBeNull();
    }
  });

  it('aborta con una ruta de prod que podría salirse de la carpeta', () => {
    expect(() => urlDeProd(`${PROD}${MARCA}/..%2F..%2Fsecreto`, PROD)).toThrow(/insegura/);
    expect(() => urlDeProd(`${PROD}${MARCA}/a%2F%2Fb.jpg`, PROD)).toThrow(/insegura/);
    expect(() => urlDeProd(`${PROD}${MARCA}/a%5Cb.jpg`, PROD)).toThrow(/insegura/);
    expect(() => urlDeProd(`${PROD}${MARCA}/`, PROD)).toThrow(/insegura/);
    expect(() => urlDeProd(`${PROD}${MARCA}/%E0%A4%A`, PROD)).toThrow(/mal codificada/);
  });
});

// T-008-D01: el nombre decodificado vuelve a una URL al subir. Todo carácter
// fuera de [A-Za-z0-9._-] cambiaría el objeto o el bucket de destino.
describe('urlDeProd — allowlist del objeto (D01)', () => {
  const casos: Array<[string, string]> = [
    ['%3F (query en la subida)', 'a%3Fb.jpg'],
    ['%23 (fragmento en la subida)', 'a%23b.jpg'],
    ['%25 (porcentaje literal)', 'a%25b.jpg'],
    ['doble codificación de ..', '%252e%252e/otro/victima.jpg'],
    ['doble codificación de /', 'a%252Fb.jpg'],
    ['espacio', 'mi%20foto.jpg'],
    ['barra codificada hacia arriba', '..%2Fotro%2Fvictima.jpg'],
    ['carácter no ASCII', 'fot%C3%B3.jpg'],
    ['dos puntos', 'a%3Ab.jpg'],
  ];
  it.each(casos)('frena la copia con %s', (_, ruta) => {
    expect(() => urlDeProd(`${PROD}${MARCA}/${ruta}`, PROD)).toThrow(/insegura/);
  });
});

describe('urlSubida y verificarPeticionSubida (D01)', () => {
  it('la subida apunta a /storage/v1/object/fotos/<mismo objeto> en staging', () => {
    expect(urlSubida(STAGING, 'auto/12/x.jpg')).toBe(`${STAGING}/storage/v1/object/fotos/auto/12/x.jpg`);
    expect(urlPublicaObjeto(STAGING, 'auto/12/x.jpg')).toBe(`${STAGING}${MARCA}/auto/12/x.jpg`);
  });

  it('se niega a armar URLs de objetos fuera de la allowlist', () => {
    for (const o of ['a?b.jpg', 'a#b.jpg', '%2e%2e/otro/v.jpg', '../otro/v.jpg', 'a//b', '']) {
      expect(() => urlSubida(STAGING, o)).toThrow(/no permitido/);
    }
  });

  it('bloquea la petición si la URL final no es exactamente la esperada', () => {
    const base = `${STAGING}/storage/v1/object/fotos/`;
    // lo que armaría el SDK concatenando un nombre crudo
    expect(() => verificarPeticionSubida(`${base}a?b.jpg`, 'POST', STAGING, 'a.jpg')).toThrow(/bloqueada/);
    expect(() => verificarPeticionSubida(`${base}%2e%2e/otro/victima.jpg`, 'POST', STAGING, 'victima.jpg')).toThrow(/bloqueada/);
    expect(() => verificarPeticionSubida(`${base}a.jpg`, 'PUT', STAGING, 'a.jpg')).toThrow(/bloqueada/);
    expect(() => verificarPeticionSubida(`${PROD}/storage/v1/object/fotos/a.jpg`, 'POST', STAGING, 'a.jpg')).toThrow(/bloqueada/);
    expect(() => verificarPeticionSubida(`${base}b.jpg`, 'POST', STAGING, 'a.jpg')).toThrow(/bloqueada/);
    expect(() => verificarPeticionSubida(`${base}a.jpg`, 'POST', STAGING, 'a.jpg')).not.toThrow();
  });

  // HTTP falso (externo): se prueba la URL que arma el SDK real de Storage,
  // no una copia de su lógica.
  function fetchQueAnota(pedidos: string[]): typeof fetch {
    return async (input, init) => {
      pedidos.push(`${init?.method ?? 'GET'} ${input instanceof Request ? input.url : String(input)}`);
      return new Response(JSON.stringify({ Id: 'x', Key: 'fotos/x' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
  }

  it('deja pasar la subida legítima que arma supabase-js', async () => {
    const pedidos: string[] = [];
    const objeto = 'auto/12/0b6c3f1e.webp';
    const db = createClient(STAGING, 'service-de-prueba', {
      auth: { persistSession: false },
      global: { fetch: fetchSoloSubida(STAGING, objeto, fetchQueAnota(pedidos)) },
    });
    const { error } = await db.storage.from('fotos').upload(objeto, new ArrayBuffer(1), { upsert: true, contentType: 'image/webp' });
    expect(error).toBeNull();
    expect(pedidos).toEqual([`POST ${STAGING}/storage/v1/object/fotos/${objeto}`]);
  });

  it('bloquea antes de salir la subida que el SDK desviaría', async () => {
    const pedidos: string[] = [];
    const db = createClient(STAGING, 'service-de-prueba', {
      auth: { persistSession: false },
      global: { fetch: fetchSoloSubida(STAGING, 'a.jpg', fetchQueAnota(pedidos)) },
    });
    const { error } = await db.storage.from('fotos').upload('a?b.jpg', new ArrayBuffer(1), { upsert: true });
    expect(error).not.toBeNull();
    expect(pedidos).toEqual([]);
  });
});

describe('reescribirUrl', () => {
  it('cambia solo el origen de una URL de prod, conservando path y query', () => {
    expect(reescribirUrl(`${PROD}${MARCA}/noticias/x.webp?t=1730`, PROD, STAGING)).toBe(
      `${STAGING}${MARCA}/noticias/x.webp?t=1730`,
    );
  });

  it('deja byte a byte igual lo que no es de prod', () => {
    const ajenas = [
      'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
      'https://img.youtube.com/vi/abc/hqdefault.jpg',
      `https://externo.example${MARCA}/miembros/victima.jpg`,
      'HTTPS://ejemplo.com/Foto%20Rara.JPG',
      '/images/logo.png',
      'basura',
    ];
    for (const u of ajenas) expect(reescribirUrl(u, PROD, STAGING)).toBe(u);
    expect(reescribirUrl(null, PROD, STAGING)).toBeNull();
  });
});

describe('recolectarFotos y reescribirFilas', () => {
  const datos = {
    miembros: [
      { id: 1, foto_url: `${PROD}${MARCA}/miembros/a.jpg?t=1` },
      { id: 2, foto_url: 'https://res.cloudinary.com/x.jpg' },
    ],
    logros: [{ id: 1, miembro_id: 1, foto_url: `${PROD}${MARCA}/miembros/a.jpg` }],
    auto_fotos: [{ id: 1, auto_id: 1, url: `${PROD}${MARCA}/autos/1.jpg` }],
    producto_fotos: [{ id: 1, producto_id: 1, url: `${PROD}${MARCA}/productos/1.jpg` }],
    noticias: [
      { id: 1, imagen_portada_url: null, cuerpo: `ver ${PROD}${MARCA}/noticias/n.jpg` },
      { id: 2, imagen_portada_url: `${PROD}${MARCA}/noticias/n.jpg` },
    ],
  };

  it('junta las fotos de prod de las cinco columnas, sin repetir', () => {
    expect(recolectarFotos(datos, PROD).map((f) => f.objeto)).toEqual([
      'miembros/a.jpg',
      'autos/1.jpg',
      'productos/1.jpg',
      'noticias/n.jpg',
    ]);
  });

  it('reescribe solo las columnas de foto y no muta la entrada', () => {
    const salida = reescribirFilas(datos, PROD, STAGING);
    expect(salida.miembros[0].foto_url).toBe(`${STAGING}${MARCA}/miembros/a.jpg?t=1`);
    expect(salida.miembros[1].foto_url).toBe('https://res.cloudinary.com/x.jpg');
    expect(salida.auto_fotos[0].url).toBe(`${STAGING}${MARCA}/autos/1.jpg`);
    expect(salida.noticias[0].imagen_portada_url).toBeNull();
    expect(salida.noticias[0].cuerpo).toBe(datos.noticias[0].cuerpo);
    expect(datos.miembros[0].foto_url).toBe(`${PROD}${MARCA}/miembros/a.jpg?t=1`);
  });
});

describe('validarEntornos', () => {
  it('con todo bien arma la conexión al pooler de staging', () => {
    const r = validarEntornos(ENV_PROD, ENV_STAGING, 'copiar');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.prod).toEqual({ origen: PROD, ref: 'prodrefaaaaaaaaaaaaa', anonKey: 'anon-de-prueba' });
    expect(r.config.staging.origen).toBe(STAGING);
    expect(r.config.staging.db).toEqual({
      host: 'aws-0-us-east-1.pooler.supabase.com',
      port: 5432,
      user: 'postgres.stagrefbbbbbbbbbbbbb',
      password: CLAVE_FICTICIA,
      database: 'postgres',
    });
  });

  // Tabla de decisión de CA-4 (guardas 1–4). Cada fila rompe una sola condición.
  const casos: Array<[string, Entorno, Entorno, RegExp]> = [
    ['mismo origen', ENV_PROD, { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: PROD }, /mismo que el de prod/],
    ['mismo origen con otra grafía', ENV_PROD, { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: `${PROD.toUpperCase()}/` }, /mismo que el de prod/],
    ['ref distinto del host', ENV_PROD, { ...ENV_STAGING, STAGING_PROJECT_REF: 'otroref' }, /no coincide con la URL de staging/],
    ['host de staging que no es <ref>.supabase.co', ENV_PROD, { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: 'https://stagrefbbbbbbbbbbbbb.evil.co' }, /no coincide con la URL de staging/],
    ['ref de staging = ref de prod', ENV_PROD, { ...ENV_STAGING, STAGING_PROJECT_REF: 'prodrefaaaaaaaaaaaaa' }, /es el ref de prod/],
    ['host SQL de prod', ENV_PROD, { ...ENV_STAGING, STAGING_DB_HOST: 'db.prodrefaaaaaaaaaaaaa.supabase.co' }, /menciona el ref de prod/],
    ['URL de staging inválida', ENV_PROD, { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: 'no-es-url' }, /no es una URL válida/],
    ['URL de prod inválida', { ...ENV_PROD, NEXT_PUBLIC_SUPABASE_URL: 'ftp://x' }, ENV_STAGING, /no es una URL válida/],
  ];
  it.each(casos)('rechaza: %s', (_, prod, staging, mensaje) => {
    const r = validarEntornos(prod, staging, 'copiar');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join('\n')).toMatch(mensaje);
  });

  // T-008-D03: allowlists de lo que termina en la conexión SQL o en URLs.
  const hostsInvalidos = [
    'aws-0-us-east-1.pooler.supabase.com/otra',
    'aws-0-us-east-1.pooler.supabase.com?user=postgres.prodrefaaaaaaaaaaaaa',
    'aws-0-us-east-1.pooler.supabase.com:5432/postgres?user=postgres.%70rodrefaaaaaaaaaaaaa&x=',
    'aws-0-us-east-1.pooler.supabase.com#x',
    'postgres.prodrefaaaaaaaaaaaaa@aws-0-us-east-1.pooler.supabase.com',
    'aws-0-us-east-1.pooler.supabase.com:6543',
    'aws-0-us-east-1.pooler.supabase.co%6d',
    'aws-0-us-east-1.pooler.supabase.com.evil.example',
    'pooler.evil.example',
    'localhost',
    'db.otrorefcccccccccccccc.supabase.co',
    'AWS-0-US-EAST-1.POOLER.SUPABASE.COM',
  ];
  it.each(hostsInvalidos)('rechaza STAGING_DB_HOST %s', (host) => {
    const r = validarEntornos(ENV_PROD, { ...ENV_STAGING, STAGING_DB_HOST: host }, 'copiar');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join('\n')).toMatch(/STAGING_DB_HOST no es un host aceptado/);
  });

  it('acepta el pooler de cualquier región y la conexión directa del propio proyecto', () => {
    for (const host of ['aws-1-sa-east-1.pooler.supabase.com', 'db.stagrefbbbbbbbbbbbbb.supabase.co']) {
      expect(validarEntornos(ENV_PROD, { ...ENV_STAGING, STAGING_DB_HOST: host }, 'copiar').ok).toBe(true);
    }
  });

  it.each(['stagref', 'stagrefbbbbbbbbbbbbb1', 'Stagrefbbbbbbbbbbbbb', 'stagref-bbbbbbbbbbbb', 'stagrefbbbbbbbbbbbb2'])(
    'rechaza STAGING_PROJECT_REF inválido: %s',
    (ref) => {
      const r = validarEntornos(ENV_PROD, { ...ENV_STAGING, STAGING_PROJECT_REF: ref }, 'copiar');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errores.join('\n')).toMatch(/no es un ref de Supabase válido/);
    },
  );

  it('exige https://<ref>.supabase.co en las dos URLs (sin http ni puerto)', () => {
    const malas = [
      'http://stagrefbbbbbbbbbbbbb.supabase.co',
      'https://stagrefbbbbbbbbbbbbb.supabase.co:8443',
      'https://stagrefbbbbbbbbbbbbb.supabase.co.evil.example',
    ];
    for (const url of malas) {
      expect(validarEntornos(ENV_PROD, { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: url }, 'copiar').ok).toBe(false);
    }
    const r = validarEntornos({ ...ENV_PROD, NEXT_PUBLIC_SUPABASE_URL: 'https://sitio-propio.example' }, ENV_STAGING, 'copiar');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join('\n')).toMatch(/tiene que ser https:\/\/<ref>\.supabase\.co/);
  });

  it('rechaza cada variable faltante o en blanco de copiar, nombrando el archivo', () => {
    for (const v of Object.keys(ENV_PROD)) {
      for (const valor of [undefined, '  ']) {
        const r = validarEntornos({ ...ENV_PROD, [v]: valor }, ENV_STAGING, 'copiar');
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.errores).toEqual([`Falta ${v} en .env.local (prod).`]);
      }
    }
    for (const v of Object.keys(ENV_STAGING)) {
      const r = validarEntornos(ENV_PROD, { ...ENV_STAGING, [v]: undefined }, 'copiar');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errores).toEqual([`Falta ${v} en .env.staging.local.`]);
    }
  });

  it('no mezcla los archivos: la variable de prod no cubre la que falta en staging', () => {
    const stagingSinUrl = { ...ENV_STAGING, NEXT_PUBLIC_SUPABASE_URL: undefined };
    const r = validarEntornos(ENV_PROD, stagingSinUrl, 'copiar');
    expect(r.ok).toBe(false);
  });

  it('migrar no exige anon key ni service role, pero sí las guardas 1–4', () => {
    const prodSoloUrl = { NEXT_PUBLIC_SUPABASE_URL: PROD };
    const stagingSinService = { ...ENV_STAGING, STAGING_SERVICE_ROLE_KEY: undefined };
    expect(validarEntornos(prodSoloUrl, stagingSinService, 'migrar').ok).toBe(true);
    expect(validarEntornos({}, stagingSinService, 'migrar').ok).toBe(false);
    expect(validarEntornos(prodSoloUrl, { ...stagingSinService, STAGING_PROJECT_REF: 'prodrefaaaaaaaaaaaaa' }, 'migrar').ok).toBe(false);
    expect(validarEntornos(prodSoloUrl, { ...stagingSinService, STAGING_DB_PASSWORD: '' }, 'migrar').ok).toBe(false);
  });
});

describe('parsearArgs', () => {
  it('acepta solo los argumentos de la lista', () => {
    expect([...parsearArgs(['--si'], ['--si', '--verificar']).flags]).toEqual(['--si']);
    expect(parsearArgs([], ['--si']).flags.has('--si')).toBe(false);
    expect(parsearArgs(['--yes'], ['--si']).errores).toHaveLength(1);
    expect(parsearArgs(['--linked'], ['--dry-run']).errores[0]).toMatch(/desconocido: --linked/);
  });
});

describe('filtrarHuerfanos', () => {
  it('descarta hijos sin padre, informa cuántos y conserva los récords del equipo', () => {
    const { datos, descartadas } = filtrarHuerfanos({
      miembros: [{ id: 1 }, { id: 2 }],
      logros: [
        { id: 10, miembro_id: 1 },
        { id: 11, miembro_id: 3 }, // miembro invisible
        { id: 12, miembro_id: null }, // no admite nulo
      ],
      records: [
        { id: 20, miembro_id: null }, // del equipo
        { id: 21, miembro_id: 2 },
        { id: 22, miembro_id: 9 },
      ],
      autos: [{ id: 5 }],
      auto_fotos: [{ id: 30, auto_id: 5 }, { id: 31, auto_id: 6 }],
      productos: [],
      producto_fotos: [{ id: 40, producto_id: 1 }],
    });
    expect(datos.logros.map((f) => f.id)).toEqual([10]);
    expect(datos.records.map((f) => f.id)).toEqual([20, 21]);
    expect(datos.auto_fotos.map((f) => f.id)).toEqual([30]);
    expect(datos.producto_fotos).toEqual([]);
    expect(datos.miembros).toHaveLength(2);
    expect(descartadas).toEqual({ logros: 2, records: 1, auto_fotos: 1, producto_fotos: 1 });
  });

  it('compara ids aunque lleguen como texto (bigint) y no rompe con tablas ausentes', () => {
    const { datos, descartadas } = filtrarHuerfanos({ miembros: [{ id: '7' }], logros: [{ id: 1, miembro_id: 7 }] });
    expect(datos.logros).toHaveLength(1);
    expect(datos.noticias).toEqual([]);
    expect(descartadas).toEqual({});
  });
});

// T-008-D04: un bigint por encima de 2^53 − 1 llega redondeado a JS. Se aborta
// antes de escribir nada (decisión del PM), no se copia como texto.
describe('enterosInseguros (D04)', () => {
  const MAX = Number.MAX_SAFE_INTEGER; // 2^53 − 1

  it('2^53 − 1 pasa', () => {
    const datos = { miembros: [{ id: MAX, orden: MAX }], logros: [{ id: 1, miembro_id: MAX }] };
    expect(enterosInseguros(datos)).toEqual([]);
  });

  it('2^53 + 1 en la pk aborta, nombrando tabla, columna e id', () => {
    const miembros = JSON.parse('[{"id":9007199254740993,"nombre":"A"}]') as Fila[];
    const hallados = enterosInseguros({ miembros });
    expect(hallados).toEqual([{ tabla: 'miembros', columna: 'id', id: '9007199254740992' }]);
    expect(describirInseguro(hallados[0])).toMatch(/^miembros\.id \(id 9007199254740992\): entero fuera del rango seguro/);
  });

  it('2^53 + 1 en una FK aborta, con el id de la fila hija', () => {
    const logros = JSON.parse('[{"id":5,"miembro_id":9007199254740993}]') as Fila[];
    expect(enterosInseguros({ miembros: [{ id: 1 }], logros })).toEqual([
      { tabla: 'logros', columna: 'miembro_id', id: '5' },
    ]);
  });

  it('también en cualquier otro entero (orden) y en negativos fuera de rango', () => {
    const autos = JSON.parse('[{"id":1,"orden":-9007199254740993},{"id":2,"orden":1e300}]') as Fila[];
    expect(enterosInseguros({ autos })).toEqual([
      { tabla: 'autos', columna: 'orden', id: '1' },
      { tabla: 'autos', columna: 'orden', id: '2' },
    ]);
  });

  it('un negativo seguro, los decimales, el texto y los nulos pasan', () => {
    const datos = {
      autos: [{ id: 1, orden: -42, precio: 12345.67, anio: '2024', version: null, activo: true }],
      productos: [{ id: 1, orden: -MAX, tallas: ['S', 'M'], precio: 0.5 }],
    };
    expect(enterosInseguros(datos)).toEqual([]);
  });

  it('mira adentro de arreglos', () => {
    expect(enterosInseguros({ miembros: [{ id: 1, logros: [1, 2 ** 53] }] })).toEqual([
      { tabla: 'miembros', columna: 'logros', id: '1' },
    ]);
  });

  it('mismo criterio para los bigint que pg devuelve como texto (secuencias en --verificar)', () => {
    expect(enteroSeguroDeTexto('9007199254740991')).toBe(true);
    expect(enteroSeguroDeTexto('-42')).toBe(true);
    expect(enteroSeguroDeTexto('9007199254740993')).toBe(false);
    expect(enteroSeguroDeTexto('-9007199254740993')).toBe(false);
    for (const v of ['', '1.5', 'abc', null, 7]) expect(enteroSeguroDeTexto(v)).toBe(false);
  });
});

describe('leerPaginado', () => {
  const tabla = Array.from({ length: 2500 }, (_, i) => ({ id: i + 1 }));

  it('pide rangos consecutivos hasta una página vacía', async () => {
    const pedidos: Array<[number, number]> = [];
    const filas = await leerPaginado(async (desde, hasta) => {
      pedidos.push([desde, hasta]);
      return tabla.slice(desde, hasta + 1);
    }, 1000);
    expect(filas).toHaveLength(2500);
    expect(filas.at(-1)).toEqual({ id: 2500 });
    expect(pedidos).toEqual([[0, 999], [1000, 1999], [2000, 2999], [2500, 3499]]);
  });

  it('no corta antes si el servidor devuelve menos de lo pedido (max_rows menor)', async () => {
    const filas = await leerPaginado(async (desde, hasta) => tabla.slice(desde, Math.min(hasta + 1, desde + 300)), 1000);
    expect(filas.map((f) => f.id)).toEqual(tabla.map((f) => f.id));
  });

  it('una tabla vacía es una sola lectura', async () => {
    let llamadas = 0;
    expect(await leerPaginado(async () => (llamadas++, []))).toEqual([]);
    expect(llamadas).toBe(1);
  });

  it('propaga el error de una página', async () => {
    await expect(leerPaginado(async () => { throw new Error('401'); })).rejects.toThrow('401');
  });
});

describe('citarIdent', () => {
  it('cita y escapa comillas dobles', () => {
    expect(citarIdent('autos')).toBe('"autos"');
    expect(citarIdent('a"b')).toBe('"a""b"');
    expect(citarIdent('x"; drop table admins; --')).toBe('"x""; drop table admins; --"');
    expect(() => citarIdent('')).toThrow();
  });
});

describe('armarInsert', () => {
  it('conserva los id con overriding system value y parametriza todos los valores', () => {
    const [s, ...resto] = armarInsert(espec('autos'), [
      { id: 7, marca: "O'Neil", precio: 10 },
      { id: 9, marca: 'x); drop table admins; --', precio: 20 },
    ]);
    expect(resto).toEqual([]);
    expect(s.text).toBe(
      'insert into "public"."autos" ("id", "marca", "precio") overriding system value values ($1, $2, $3), ($4, $5, $6)',
    );
    expect(s.values).toEqual([7, "O'Neil", 10, 9, 'x); drop table admins; --', 20]);
  });

  it('no usa overriding en tablas sin identidad', () => {
    const [s] = armarInsert(espec('secciones'), [{ clave: 'equipo', activa: true }]);
    expect(s.text).toBe('insert into "public"."secciones" ("clave", "activa") values ($1, $2)');
  });

  it('cita columnas raras que vengan de la respuesta', () => {
    const [s] = armarInsert(espec('noticias'), [{ id: 1, 'ti"tulo': 'x' }]);
    expect(s.text).toContain('("id", "ti""tulo")');
  });

  it('parte en lotes para no pasar el tope de parámetros', () => {
    const filas: Fila[] = Array.from({ length: 7 }, (_, i) => ({ id: i, a: i, b: i }));
    const lotes = armarInsert(espec('miembros'), filas, 6); // 2 filas por lote
    expect(lotes).toHaveLength(4);
    expect(lotes.map((l) => l.values.length)).toEqual([6, 6, 6, 3]);
    expect(lotes[3].text).toMatch(/values \(\$1, \$2, \$3\)$/);
  });

  it('sin filas no arma nada y con columnas desparejas se niega', () => {
    expect(armarInsert(espec('autos'), [])).toEqual([]);
    expect(() => armarInsert(espec('autos'), [{ id: 1, a: 1 }, { id: 2, b: 1 }])).toThrow(/mismas columnas/);
  });
});

describe('armarTruncate y armarSetval', () => {
  it('vacía las diez tablas de contenido reiniciando identidades, sin admins', () => {
    const sql = armarTruncate();
    expect(sql).toBe(
      'truncate table "public"."secciones", "public"."ajustes", "public"."miembros", "public"."logros", ' +
        '"public"."records", "public"."autos", "public"."auto_fotos", "public"."productos", ' +
        '"public"."producto_fotos", "public"."noticias" restart identity cascade',
    );
    expect(sql).not.toMatch(/admins|auth\./);
  });

  it('deja la secuencia en max(id) + 1, y en 1 si la tabla está vacía', () => {
    expect(armarSetval(espec('logros'))).toBe(
      `select setval(pg_get_serial_sequence('"public"."logros"', 'id'), ` +
        `coalesce((select max("id") from "public"."logros"), 0) + 1, false)`,
    );
  });
});

describe('armarSqlCopia', () => {
  const datos = {
    secciones: [{ clave: 'equipo', activa: true }],
    miembros: [{ id: 3, nombre: 'A' }],
    logros: [{ id: 4, miembro_id: 3 }],
    noticias: [{ id: 8, titulo: 'N' }],
  };
  const sql = armarSqlCopia(datos);

  it('truncate primero, inserts de padres antes que hijos, setval al final', () => {
    expect(sql[0].text).toMatch(/^truncate table/);
    const inserts = sql.filter((s) => s.text.startsWith('insert')).map((s) => s.text.split('"')[3]);
    expect(inserts).toEqual(['secciones', 'miembros', 'logros', 'noticias']);
    const ultimaInsert = sql.findLastIndex((s) => s.text.startsWith('insert'));
    expect(sql.slice(ultimaInsert + 1).every((s) => s.text.startsWith('select setval'))).toBe(true);
  });

  it('un setval por cada tabla con identidad, también las vacías', () => {
    const setvals = sql.filter((s) => s.text.startsWith('select setval')).map((s) => s.text.split('"')[3]);
    expect(setvals).toEqual(TABLAS.filter((t) => t.identidad).map((t) => t.nombre));
    expect(setvals).toHaveLength(8);
  });

  it('no abre ni cierra la transacción (lo hace el runner) y no toca admins', () => {
    expect(sql.some((s) => /^(begin|commit)/.test(s.text))).toBe(false);
    expect(sql.some((s) => /admins|auth\./.test(s.text))).toBe(false);
  });
});

describe('armarComandoMigrar', () => {
  const r = validarEntornos(ENV_PROD, ENV_STAGING, 'migrar');
  const config = (r as { ok: true; config: ConfigStaging }).config;

  it('usa --db-url de staging con la clave codificada y nunca el proyecto linkeado', () => {
    const { comando, args } = armarComandoMigrar(config, new Set());
    expect(comando).toBe('npx');
    expect(args).toEqual([
      'supabase', 'db', 'push', '--db-url',
      'postgresql://postgres.stagrefbbbbbbbbbbbbb:clave%20de%20prueba%2F%40%3A@aws-0-us-east-1.pooler.supabase.com:5432/postgres',
    ]);
    expect(args.join(' ')).not.toMatch(/--linked|prodref/);
  });

  it('muestra la URL sin la contraseña y pasa --dry-run', () => {
    const { args, mostrar } = armarComandoMigrar(config, new Set(['--dry-run', '--linked']));
    expect(args.at(-1)).toBe('--dry-run');
    expect(args).not.toContain('--linked');
    expect(mostrar).toContain('postgres.stagrefbbbbbbbbbbbbb:***@');
    expect(mostrar).not.toMatch(/clave/);
    expect(urlDbStaging(config.staging.db, true)).not.toMatch(/clave/);
  });

  it('el proceso hijo no hereda variables SUPABASE_* ni PG*', () => {
    expect(
      entornoHijo({
        PATH: '/bin',
        SUPABASE_ACCESS_TOKEN: 't',
        supabase_db_password: 'p',
        PGUSER: 'postgres.prodrefaaaaaaaaaaaaa',
        PGHOST: 'x',
        PGSERVICE: 's',
      }),
    ).toEqual({ PATH: '/bin' });
  });

  it('el usuario efectivo de la URL final es postgres.<ref de staging>, sin parámetros (D03)', () => {
    const u = new URL(armarComandoMigrar(config, new Set()).args[4]);
    expect(decodeURIComponent(u.username)).toBe('postgres.stagrefbbbbbbbbbbbbb');
    expect(u.hostname).toBe('aws-0-us-east-1.pooler.supabase.com');
    expect(decodeURIComponent(u.password)).toBe(CLAVE_FICTICIA);
    expect(u.search).toBe('');
    expect(u.hash).toBe('');
  });

  it('urlDbStaging se niega a armar una URL que el parser leería distinto, aunque se saltee la guarda (D03)', () => {
    const malos = [
      'aws-0-us-east-1.pooler.supabase.com:5432/postgres?user=postgres.prodrefaaaaaaaaaaaaa&x=',
      'aws-0-us-east-1.pooler.supabase.com/otra',
      'aws-0-us-east-1.pooler.supabase.com#x',
      'postgres.prodrefaaaaaaaaaaaaa@evil.example',
    ];
    for (const host of malos) {
      expect(() => urlDbStaging({ ...config.staging.db, host })).toThrow(/no coincide/);
    }
    expect(() => urlDbStaging({ ...config.staging.db, user: 'postgres.x?user=y' })).not.toThrow();
    expect(decodeURIComponent(new URL(urlDbStaging({ ...config.staging.db, user: 'postgres.x?user=y' })).username)).toBe(
      'postgres.x?user=y',
    );
  });
});

describe('compararTabla y siguienteValor (modo --verificar)', () => {
  it('detecta filas que faltan, sobran o difieren, ignorando columnas nuevas de staging', () => {
    const esperadas = [{ id: 1, a: [1, 2] }, { id: 2, a: null }, { id: 3, a: 'x' }];
    const reales = [{ id: 1, a: [1, 2], nueva: true }, { id: 2, a: 'cambio' }, { id: 4, a: 'x' }];
    expect(compararTabla('id', esperadas, reales)).toEqual({ faltan: ['3'], sobran: ['4'], distintas: ['2'] });
    expect(compararTabla('id', esperadas.slice(0, 1), reales.slice(0, 1))).toEqual({ faltan: [], sobran: [], distintas: [] });
  });

  it('solo interpola nombres de secuencia public.<identificador simple>', () => {
    expect(nombreSecuenciaSeguro('public.pilotos_id_seq')).toBe(true);
    for (const n of ['public.x; drop table admins', '"public"."x"', 'otro.x_seq', null, 7]) {
      expect(nombreSecuenciaSeguro(n)).toBe(false);
    }
  });

  it('calcula el próximo valor de la secuencia', () => {
    expect(siguienteValor(10, false)).toBe(10);
    expect(siguienteValor(10, true)).toBe(11);
  });
});

describe('enParalelo', () => {
  it('procesa todo con concurrencia acotada', async () => {
    let enVuelo = 0;
    let maximo = 0;
    const hechos: number[] = [];
    await enParalelo([1, 2, 3, 4, 5, 6], 2, async (n) => {
      maximo = Math.max(maximo, ++enVuelo);
      await new Promise((r) => setTimeout(r, 1));
      hechos.push(n);
      enVuelo--;
    });
    expect(hechos.sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(maximo).toBe(2);
  });

  it('el primer error corta: no arranca más trabajo y se propaga', async () => {
    const hechos: number[] = [];
    await expect(
      enParalelo([1, 2, 3, 4, 5], 1, async (n) => {
        if (n === 2) throw new Error('foto rota');
        hechos.push(n);
      }),
    ).rejects.toThrow('foto rota');
    expect(hechos).toEqual([1]);
  });
});
