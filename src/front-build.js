/**
 * Genera config.js / data.js / i18n.js con el mismo formato que los de la web
 * (public/js/ del repositorio detallarte).
 */
export const FRONT_FILE_NAMES = { config: 'config.js', data: 'data.js', i18n: 'i18n.js' };
export const FRONT_GLOBALS = { config: 'DETALLARTE_CONFIG', data: 'DETALLARTE_DATA', i18n: 'DETALLARTE_I18N' };
export const FRONT_KEYS = Object.keys(FRONT_FILE_NAMES);

const HEADERS = {
  config: 'Configuración general',
  data: 'Catálogo: telas, colecciones, productos, charms',
  i18n: 'Traducciones (inglés)',
};

export function buildFrontFile(key, value, updatedAt = new Date()) {
  const when = new Date(updatedAt).toISOString();
  return `/**\n * Detallarte HANDMADE — ${HEADERS[key]}\n * ------------------------------------------------------------\n * Archivo generado por el panel de administración (detallarte-back).\n * Última modificación: ${when}\n * Los cambios se hacen desde /admin: si se edita a mano se sobrescribirá.\n */\nwindow.${FRONT_GLOBALS[key]} = ${JSON.stringify(value, null, 2)};\n`;
}
