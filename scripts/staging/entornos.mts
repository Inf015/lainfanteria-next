/**
 * Carga los dos `.env` **por separado** con `dotenv.parse`. No toca
 * `process.env`: prod y staging usan los mismos nombres de variables, y
 * cargarlos ahí haría que una pise a la otra sin avisar.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import type { Entorno } from './logica.mts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));

export const ARCHIVO_PROD = '.env.local';
export const ARCHIVO_STAGING = '.env.staging.local';

/** Un archivo que no existe se trata como vacío: la guarda 1 avisa qué falta. */
function leer(nombre: string): Entorno {
  const ruta = `${RAIZ}${nombre}`;
  if (!existsSync(ruta)) return {};
  return parse(readFileSync(ruta));
}

export function cargarEntornos(): { prod: Entorno; staging: Entorno } {
  return { prod: leer(ARCHIVO_PROD), staging: leer(ARCHIVO_STAGING) };
}
