#!/usr/bin/env node
/**
 * Importa el contenido actual de la web (config.js, data.js, i18n.js).
 *
 *   npm run import-front -- ../detallarte/public/js            → reemplaza el contenido de la web en el almacén
 *   npm run import-front -- ../detallarte/public/js --seed     → actualiza data/seed.json (contenido inicial)
 *
 * Los encargos, mensajes y usuarios no se tocan.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFrontDir } from '../src/front-files.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
if (!dir) { console.error('Uso: npm run import-front -- <carpeta public/js de la web> [--seed]'); process.exit(1); }
const content = readFrontDir(path.resolve(dir));
for (const k of ['config', 'data', 'i18n']) if (!content[k]) { console.error(`No se ha encontrado ${k}.js en ${dir}`); process.exit(1); }

if (process.argv.includes('--seed')) {
  const file = path.join(here, '..', 'data', 'seed.json');
  fs.writeFileSync(file, JSON.stringify(content, null, 2) + '\n');
  console.log('Contenido inicial actualizado en', file);
} else {
  const { createStore } = await import('../src/store.js');
  const store = createStore();
  store.update('import', 'Importación desde archivos de la web', (s) => { s.content = content; });
  console.log('Contenido importado:', content.data.products.length, 'productos,', content.data.fabrics.length, 'telas');
}
