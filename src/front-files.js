/**
 * Lee los archivos de datos de la web (solo Node.js, para importar):
 *   public/js/config.js  → window.DETALLARTE_CONFIG
 *   public/js/data.js    → window.DETALLARTE_DATA
 *   public/js/i18n.js    → window.DETALLARTE_I18N
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { FRONT_FILE_NAMES, FRONT_GLOBALS } from './front-build.js';

/** Ejecuta los archivos de la web en un entorno aislado y devuelve sus datos. */
export function readFrontDir(dir) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  const out = {};
  for (const [key, file] of Object.entries(FRONT_FILE_NAMES)) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) continue;
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: file, timeout: 2000 });
    out[key] = JSON.parse(JSON.stringify(sandbox.window[FRONT_GLOBALS[key]] ?? null));
  }
  return out;
}
