/**
 * npm run staging:migrar [-- --dry-run]
 *
 * Aplica las migraciones pendientes **solo a staging** con
 * `npx supabase db push --db-url <staging>`. Nunca usa el proyecto linkeado
 * (prod): la URL se arma desde `.env.staging.local` y pasa las guardas 1–4.
 */
import { spawnSync } from 'node:child_process';
import { ARCHIVO_PROD, ARCHIVO_STAGING, cargarEntornos } from './entornos.mts';
import { ARGS_MIGRAR, armarComandoMigrar, entornoHijo, parsearArgs, validarEntornos } from './logica.mts';

const { flags, errores } = parsearArgs(process.argv.slice(2), ARGS_MIGRAR);
if (errores.length) {
  for (const e of errores) console.error(e);
  process.exit(2);
}

const { prod, staging } = cargarEntornos();
const guardas = validarEntornos(prod, staging, 'migrar');
if (!guardas.ok) {
  console.error(`No se ejecutó nada. Revisá ${ARCHIVO_PROD} y ${ARCHIVO_STAGING}:`);
  for (const e of guardas.errores) console.error(`  - ${e}`);
  process.exit(1);
}

const { comando, args, mostrar } = armarComandoMigrar(guardas.config, flags);
console.log(`Destino: staging (${guardas.config.staging.origen})`);
console.log(`> ${mostrar}`);

// Sin shell: la contraseña viaja como argumento, nunca interpolada en un comando.
const r = spawnSync(comando, args, { stdio: 'inherit', env: entornoHijo(process.env) });
if (r.error) {
  console.error(`No se pudo ejecutar ${comando}: ${r.error.message}`);
  process.exit(1);
}
process.exit(r.status ?? 1);
