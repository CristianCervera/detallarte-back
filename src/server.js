/**
 * Detallarte HANDMADE — Back en Node.js
 * ------------------------------------------------------------
 * Misma API que en Cloudflare (src/app.js), con la base de datos en
 * DATA_DIR/detallarte.sqlite y la página del panel servida desde public/.
 *
 *   npm start   →  http://localhost:3000/admin
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from './app.js';
import { createStore } from './store.js';
import { openSqlite } from './sqlite-node.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');
const MAX_BODY = 30 * 1024 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

/** Cabeceras de public/_headers (las mismas que aplica Cloudflare). */
function readHeaderRules() {
  const file = path.join(PUBLIC_DIR, '_headers');
  if (!fs.existsSync(file)) return [];
  const rules = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push({ re: new RegExp('^' + line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'), headers: {} });
    else if (rules.length) { const i = line.indexOf(':'); rules[rules.length - 1].headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
  return rules;
}

export function createNodeServer({ dataDir = process.env.DATA_DIR || path.join(here, '..', 'data'), config = configFromEnv(), trustProxy = !!process.env.TRUST_PROXY } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const seedFile = path.join(here, '..', 'data', 'seed.json');
  const seed = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, 'utf8')) : undefined;
  const sql = openSqlite(path.join(dataDir, 'detallarte.sqlite'));
  const store = createStore(sql, { seed });
  const handle = createHandler({ store, config });
  const headerRules = readHeaderRules();

  function serveStatic(req, res, pathname) {
    if (pathname === '/admin') { res.writeHead(301, { location: '/admin/' }); return res.end(); }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return false; }
    let file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR) || path.basename(file).startsWith('_')) return false;
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' };
    for (const rule of headerRules) if (rule.re.test(pathname)) Object.assign(headers, rule.headers);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
    return true;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const proto = trustProxy && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : 'http';
      const url = new URL(req.url, `${proto}://${req.headers.host || 'localhost'}`);
      const isApi = /^\/(api|admin\/api|js|uploads)\//.test(url.pathname) || url.pathname === '/health' || url.pathname === '/';
      if (!isApi && (req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, url.pathname)) return;

      // cuerpo de la petición (con límite)
      let body;
      if (!['GET', 'HEAD'].includes(req.method)) {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > MAX_BODY) { res.writeHead(413, { 'content-type': 'application/json' }); return res.end('{"error":"Demasiados datos"}'); }
          chunks.push(c);
        }
        body = Buffer.concat(chunks);
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const ip = trustProxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress || '';

      const response = await handle(new Request(url, { method: req.method, headers, body }), { ip });
      const out = {};
      response.headers.forEach((v, k) => { out[k] = v; });
      res.writeHead(response.status, out);
      res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":"Error del servidor"}');
    }
  });
  server.on('close', () => sql.close());
  return server;
}

export function configFromEnv(env = process.env) {
  return {
    adminUser: env.ADMIN_USER,
    adminPassword: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    frontUrl: env.FRONT_URL,
    publicUrl: env.PUBLIC_URL,
    allowedOrigins: env.ALLOWED_ORIGINS,
    secureCookies: env.NODE_ENV === 'production',
  };
}

/** Carga un archivo .env sencillo (CLAVE=valor) sin dependencias. */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadDotEnv(path.join(here, '..', '.env'));
  if (!process.env.ADMIN_PASSWORD) console.warn('[aviso] ADMIN_PASSWORD no está definido: solo podrán entrar los usuarios creados en el panel.');
  const port = Number(process.env.PORT) || 3000;
  createNodeServer({ config: configFromEnv() }).listen(port, () => {
    console.log(`Detallarte back en http://localhost:${port}  ·  panel: http://localhost:${port}/admin`);
  });
}
