#!/usr/bin/env node
/**
 * Actualiza data/seed.json (contenido inicial del panel) con el contenido
 * actual de la web (config.js, data.js, i18n.js):
 *
 *   npm run import-front -- ../detallarte/public/js
 *
 * El contenido inicial solo se usa la primera vez que arranca el servidor.
 * Para sustituir el contenido de un panel ya en marcha, usa en el panel
 * «Publicar y copias › Importar contenido» con el archivo data/seed.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFrontDir } from '../src/front-files.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
if (!dir) { console.error('Uso: npm run import-front -- <carpeta public/js de la web>'); process.exit(1); }
const content = readFrontDir(path.resolve(dir));
for (const k of ['config', 'data', 'i18n']) if (!content[k]) { console.error(`No se ha encontrado ${k}.js en ${dir}`); process.exit(1); }
const file = path.join(here, '..', 'data', 'seed.json');
fs.writeFileSync(file, JSON.stringify(content, null, 2) + '\n');
console.log(`Contenido inicial actualizado en ${file}: ${content.data.products.length} productos, ${content.data.fabrics.length} telas`);
