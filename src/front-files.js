/**
 * Lectura y generación de los archivos de datos de la web:
 *   public/js/config.js  → window.DETALLARTE_CONFIG
 *   public/js/data.js    → window.DETALLARTE_DATA
 *   public/js/i18n.js    → window.DETALLARTE_I18N
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const FILES = { config: 'config.js', data: 'data.js', i18n: 'i18n.js' };
const GLOBALS = { config: 'DETALLARTE_CONFIG', data: 'DETALLARTE_DATA', i18n: 'DETALLARTE_I18N' };

/** Ejecuta los archivos de la web en un entorno aislado y devuelve sus datos. */
export function readFrontDir(dir) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  const out = {};
  for (const [key, file] of Object.entries(FILES)) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) continue;
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: file, timeout: 2000 });
    // JSON ida y vuelta: objetos «normales» fuera del contexto aislado
    out[key] = JSON.parse(JSON.stringify(sandbox.window[GLOBALS[key]] ?? null));
  }
  return out;
}

const HEADERS = {
  config: 'Configuración general',
  data: 'Catálogo: telas, colecciones, productos, charms',
  i18n: 'Traducciones (inglés)',
};

/** Genera el contenido de config.js / data.js / i18n.js a partir de los datos. */
export function buildFrontFile(key, value, updatedAt = new Date()) {
  const when = new Date(updatedAt).toISOString();
  return `/**\n * Detallarte HANDMADE — ${HEADERS[key]}\n * ------------------------------------------------------------\n * Archivo generado por el panel de administración (detallarte-back).\n * Última modificación: ${when}\n * Los cambios se hacen desde /admin: si se edita a mano se sobrescribirá.\n */\nwindow.${GLOBALS[key]} = ${JSON.stringify(value, null, 2)};\n`;
}

export const FRONT_KEYS = Object.keys(FILES);
export const FRONT_FILE_NAMES = FILES;
