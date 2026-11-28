/**
 * Detallarte HANDMADE — Servidor y panel de administración
 * ------------------------------------------------------------
 *  /admin                 Panel de administración (requiere usuario y contraseña)
 *  /admin/api/*           API del panel
 *
 *  Público (lo usa la web):
 *  GET  /js/config.js     Configuración, en el mismo formato que public/js/config.js
 *  GET  /js/data.js       Catálogo, en el mismo formato que public/js/data.js
 *  GET  /js/i18n.js       Traducciones, en el mismo formato que public/js/i18n.js
 *  GET  /api/content      Todo el contenido en JSON
 *  POST /api/encargos     Guarda un encargo hecho en la web
 *  POST /api/mensajes     Guarda un mensaje de contacto o una «idea propia»
 *  GET  /uploads/*        Imágenes subidas desde el panel
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { createStore } from './store.js';
import { createAuth, verifyPassword, hashPassword, rateLimit } from './auth.js';
import { buildFrontFile, FRONT_KEYS, FRONT_FILE_NAMES } from './front-files.js';
import { validateContent, ORDER_STATUSES } from './validate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(here, '..', '.env'));

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const FRONT_URL = (process.env.FRONT_URL || '').replace(/\/+$/, '');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || path.join(here, '..', 'uploads'));
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || FRONT_URL).split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[aviso] SESSION_SECRET no está definido: las sesiones se cerrarán al reiniciar el servidor.');
}
if (!ADMIN_PASSWORD) console.warn('[aviso] ADMIN_PASSWORD no está definido: solo podrán entrar los usuarios creados en el panel.');
if (PROD && ADMIN_PASSWORD && !ADMIN_PASSWORD.startsWith('scrypt$')) console.warn('[aviso] ADMIN_PASSWORD está en claro: usa «npm run hash-password» para guardarla cifrada.');

export function createApp({ store = createStore(), uploadsDir = UPLOADS_DIR } = {}) {
  const app = express();
  const auth = createAuth({ secret: SESSION_SECRET, secure: PROD });
  const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
  const publicLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 30 });
  fs.mkdirSync(uploadsDir, { recursive: true });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const publicBase = (req) => PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const content = () => store.get().content;

  /* ====================== PÚBLICO ====================== */

  app.get('/', (req, res) => res.redirect('/admin/'));
  app.get('/health', (req, res) => res.json({ ok: true }));

  // Archivos de datos para la web (mismo formato que los de public/js)
  for (const key of FRONT_KEYS) {
    app.get(`/js/${FRONT_FILE_NAMES[key]}`, (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.type('application/javascript').send(buildFrontFile(key, content()[key], store.get().updatedAt));
    });
  }
  app.get('/api/content', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ ...content(), updatedAt: store.get().updatedAt });
  });

  app.use('/uploads', express.static(uploadsDir, {
    maxAge: '30d', index: false, dotfiles: 'deny',
    setHeaders: (res) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); },
  }));

  // CORS para los formularios de la web
  const cors = (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const ok = ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin.replace(/\/+$/, ''));
      if (!ok) return res.status(403).json({ error: 'origin' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
  const publicJson = express.json({ limit: '200kb' });
  const limited = (req, res, next) => (publicLimit(req.ip) ? next() : res.status(429).json({ error: 'demasiadas peticiones' }));
  const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

  app.options(['/api/encargos', '/api/mensajes'], cors);

  app.post('/api/encargos', cors, limited, publicJson, (req, res) => {
    const b = req.body || {};
    const email = str(b.email, 200), telefono = str(b.telefono, 40), nombre = str(b.nombre, 120);
    if (!nombre || (!email && !telefono)) return res.status(400).json({ error: 'faltan datos de contacto' });
    const items = Array.isArray(b.items) ? b.items.slice(0, 50).map((it) => ({
      productId: str(it.productId, 80), name: str(it.name, 200), qty: Math.max(1, Math.min(99, Number(it.qty) || 1)),
      price: Number(it.price) || 0, options: str(typeof it.options === 'string' ? it.options : JSON.stringify(it.options ?? ''), 3000),
    })) : [];
    const ref = /^DH-\d{8}-[A-Z0-9]{4}$/.test(b.ref) ? b.ref : newRef();
    const existing = store.get().orders.find((o) => o.ref === ref);
    if (existing) return res.json({ ok: true, ref, duplicate: true });
    const order = {
      id: crypto.randomUUID(), ref, createdAt: new Date().toISOString(), status: 'nuevo',
      nombre, email, telefono, direccion: str(b.direccion, 500), idioma: str(b.idioma, 20),
      items, subtotal: Number(b.subtotal) || null, descuento: str(b.descuento, 200), total: Number(b.total) || 0,
      notas: str(b.notas, 3000), texto: str(b.texto ?? b.text, 20000), adminNotes: '',
    };
    store.update('web', null, (s) => { s.orders.unshift(order); }, 'orders');
    res.status(201).json({ ok: true, ref });
  });

  app.post('/api/mensajes', cors, limited, publicJson, (req, res) => {
    const b = req.body || {};
    const nombre = str(b.nombre, 120), email = str(b.email, 200), mensaje = str(b.mensaje ?? b.idea ?? b.texto, 5000);
    if (!nombre || !email || !mensaje) return res.status(400).json({ error: 'faltan datos' });
    const extra = {};
    for (const [k, v] of Object.entries(b)) if (!['nombre', 'email', 'mensaje', 'idea', 'texto', 'tipo'].includes(k) && Object.keys(extra).length < 15) extra[str(k, 40)] = str(v, 1000);
    const msg = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), tipo: b.tipo === 'idea' ? 'idea' : 'contacto', nombre, email, telefono: str(b.telefono, 40), mensaje, extra, read: false, archived: false };
    store.update('web', null, (s) => { s.messages.unshift(msg); }, 'messages');
    res.status(201).json({ ok: true });
  });

  /* ====================== PANEL ====================== */

  const adminDir = path.join(here, '..', 'admin');
  app.use('/admin', (req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https: http:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get('/admin', (req, res, next) => (req.originalUrl === '/admin' ? res.redirect('/admin/') : next()));
  app.use('/admin', express.static(adminDir, { index: 'index.html' }));

  const api = express.Router();
  api.use(express.json({ limit: '20mb' }));

  // Protección CSRF: toda petición que cambia algo debe llevar la cabecera X-Admin
  // (un formulario o una web ajena no pueden añadirla) y la cookie es SameSite=Strict.
  api.use((req, res, next) => {
    if (req.method !== 'GET' && req.get('x-admin') !== '1') return res.status(403).json({ error: 'csrf' });
    next();
  });

  api.post('/login', (req, res) => {
    if (!loginLimit(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    const user = str(req.body?.user, 80), password = String(req.body?.password ?? '');
    const users = store.get().users;
    const stored = users.find((u) => u.user === user);
    const ok = stored ? verifyPassword(password, stored.hash) : (user === ADMIN_USER && ADMIN_PASSWORD && verifyPassword(password, ADMIN_PASSWORD));
    if (!ok) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    auth.issue(res, user);
    res.json({ ok: true, user });
  });
  api.post('/logout', (req, res) => { auth.clear(res); res.json({ ok: true }); });

  api.use((req, res, next) => {
    const user = auth.read(req);
    if (!user) return res.status(401).json({ error: 'Sesión caducada' });
    const known = user === ADMIN_USER || store.get().users.some((u) => u.user === user);
    if (!known) return res.status(401).json({ error: 'Usuario eliminado' });
    req.user = user;
    next();
  });

  api.get('/me', (req, res) => res.json({ user: req.user, frontUrl: FRONT_URL, publicUrl: publicBase(req), orderStatuses: ORDER_STATUSES }));

  api.get('/stats', (req, res) => {
    const s = store.get(), d = s.content.data || {};
    const fabrics = [...(d.fabrics || []), ...(d.sashFabrics || [])];
    res.json({
      products: (d.products || []).length,
      collections: (d.collections || []).length,
      fabrics: fabrics.length,
      fabricsLow: fabrics.filter((f) => f.status === 'ultimos').map((f) => f.name),
      fabricsOut: fabrics.filter((f) => f.status === 'agotada').map((f) => f.name),
      ordersNew: s.orders.filter((o) => o.status === 'nuevo').length,
      ordersOpen: s.orders.filter((o) => !['entregado', 'cancelado'].includes(o.status)).length,
      ordersTotal: s.orders.length,
      revenue: s.orders.filter((o) => o.status !== 'cancelado').reduce((a, o) => a + (Number(o.total) || 0), 0),
      messagesUnread: s.messages.filter((m) => !m.read).length,
      latestOrders: s.orders.slice(0, 5),
      history: s.history.slice(0, 10),
      updatedAt: s.updatedAt,
    });
  });

  /* ---- Contenido de la web ---- */
  api.get('/content', (req, res) => res.json({ content: content(), updatedAt: store.get().updatedAt }));

  /**
   * PUT /content  { path: ['data','products'], value, what, baseUpdatedAt }
   * Sustituye una parte del contenido. Si otra persona ha guardado mientras
   * tanto (baseUpdatedAt distinto) devuelve 409 para no pisar su cambio.
   */
  //   También admite varios cambios a la vez: { changes: [{ path, value }, …], what, baseUpdatedAt }
  api.put('/content', (req, res) => {
    const { what, baseUpdatedAt } = req.body || {};
    const changes = Array.isArray(req.body?.changes) ? req.body.changes : [{ path: req.body?.path, value: req.body?.value }];
    const validPath = (p) => Array.isArray(p) && p.length >= 1 && p.length <= 5 && ['config', 'data', 'i18n'].includes(p[0])
      && p.every((k) => typeof k === 'string' && /^[\w-]{1,60}$/.test(k) && !['__proto__', 'prototype', 'constructor'].includes(k));
    if (!changes.length || changes.length > 20 || !changes.every((ch) => validPath(ch?.path))) return res.status(400).json({ error: 'ruta no válida' });
    if (changes.some((ch) => ch.value === undefined)) return res.status(400).json({ error: 'falta el valor' });
    if (baseUpdatedAt && baseUpdatedAt !== store.get().updatedAt) return res.status(409).json({ error: 'Alguien ha guardado cambios mientras editabas. Recarga para ver la última versión.' });
    const next = structuredClone(content());
    for (const { path: p, value } of changes) {
      let node = next;
      for (const k of p.slice(0, -1)) {
        if (typeof node[k] !== 'object' || node[k] === null || !Object.hasOwn(node, k)) node[k] = {};
        node = node[k];
      }
      node[p[p.length - 1]] = value;
    }
    const errors = validateContent(next);
    if (errors.length) return res.status(422).json({ error: errors.join(' · '), errors });
    store.update(req.user, str(what, 200) || `Editado ${changes.map((ch) => ch.path.join(' › ')).join(', ')}`, (s) => { s.content = next; });
    res.json({ ok: true, updatedAt: store.get().updatedAt });
  });

  api.get('/export', (req, res) => {
    res.setHeader('Content-Disposition', `attachment; filename="detallarte-contenido-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ exportedAt: new Date().toISOString(), content: content() });
  });
  api.post('/import', (req, res) => {
    const c = req.body?.content;
    if (!c || typeof c !== 'object' || !c.config || !c.data || !c.i18n) return res.status(400).json({ error: 'El archivo no tiene config, data e i18n.' });
    const errors = validateContent(c);
    if (errors.length) return res.status(422).json({ error: errors.join(' · ') });
    store.update(req.user, 'Importado contenido desde archivo', (s) => { s.content = c; });
    res.json({ ok: true, updatedAt: store.get().updatedAt });
  });
  api.get('/download/:file', (req, res) => {
    const key = FRONT_KEYS.find((k) => FRONT_FILE_NAMES[k] === req.params.file);
    if (!key) return res.status(404).json({ error: 'archivo' });
    res.setHeader('Content-Disposition', `attachment; filename="${FRONT_FILE_NAMES[key]}"`);
    res.type('application/javascript').send(buildFrontFile(key, content()[key], store.get().updatedAt));
  });

  /* ---- Copias de seguridad ---- */
  api.get('/backups', (req, res) => res.json(store.listBackups()));
  api.get('/backups/:name', (req, res) => {
    try {
      const b = store.readBackup(req.params.name);
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}"`);
      res.json(b);
    } catch { res.status(404).json({ error: 'copia' }); }
  });
  api.post('/backups/:name/restore', (req, res) => {
    let b;
    try { b = store.readBackup(req.params.name); } catch { return res.status(404).json({ error: 'copia' }); }
    store.update(req.user, `Restaurada la copia ${req.params.name}`, (s) => { s.content = b.content; });
    res.json({ ok: true, updatedAt: store.get().updatedAt });
  });
  api.get('/history', (req, res) => res.json(store.get().history));

  /* ---- Encargos ---- */
  api.get('/orders', (req, res) => res.json(store.get().orders));
  api.post('/orders', (req, res) => {
    // encargo creado a mano desde el panel (p. ej. recibido por Instagram)
    const b = req.body || {};
    const order = {
      id: crypto.randomUUID(), ref: newRef(), createdAt: new Date().toISOString(), status: 'nuevo',
      nombre: str(b.nombre, 120), email: str(b.email, 200), telefono: str(b.telefono, 40), direccion: str(b.direccion, 500), idioma: 'es',
      items: [], total: Number(b.total) || 0, descuento: '', notas: str(b.notas, 3000), texto: str(b.texto, 20000), adminNotes: '', origen: str(b.origen, 60) || 'panel',
    };
    if (!order.nombre) return res.status(400).json({ error: 'Falta el nombre' });
    store.update(req.user, `Creado el encargo ${order.ref}`, (s) => { s.orders.unshift(order); }, 'orders');
    res.status(201).json(order);
  });
  api.patch('/orders/:id', (req, res) => {
    const o = store.get().orders.find((x) => x.id === req.params.id);
    if (!o) return res.status(404).json({ error: 'encargo' });
    const b = req.body || {};
    if (b.status !== undefined && !ORDER_STATUSES.includes(b.status)) return res.status(400).json({ error: 'estado' });
    store.update(req.user, b.status && b.status !== o.status ? `Encargo ${o.ref}: ${b.status}` : `Encargo ${o.ref} editado`, () => {
      if (b.status !== undefined && b.status !== o.status) { o.status = b.status; (o.log ??= []).push({ at: new Date().toISOString(), user: req.user, status: b.status }); }
      for (const k of ['adminNotes', 'nombre', 'email', 'telefono', 'direccion', 'notas']) if (b[k] !== undefined) o[k] = str(b[k], 5000);
      if (b.total !== undefined) o.total = Number(b.total) || 0;
      if (b.paid !== undefined) o.paid = !!b.paid;
    }, 'orders');
    res.json(o);
  });
  api.delete('/orders/:id', (req, res) => {
    const o = store.get().orders.find((x) => x.id === req.params.id);
    if (!o) return res.status(404).json({ error: 'encargo' });
    store.update(req.user, `Eliminado el encargo ${o.ref}`, (s) => { s.orders = s.orders.filter((x) => x.id !== o.id); }, 'orders');
    res.json({ ok: true });
  });

  /* ---- Mensajes ---- */
  api.get('/messages', (req, res) => res.json(store.get().messages));
  api.patch('/messages/:id', (req, res) => {
    const m = store.get().messages.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ error: 'mensaje' });
    store.update(req.user, null, () => {
      if (req.body?.read !== undefined) m.read = !!req.body.read;
      if (req.body?.archived !== undefined) m.archived = !!req.body.archived;
    }, 'messages');
    res.json(m);
  });
  api.delete('/messages/:id', (req, res) => {
    store.update(req.user, 'Eliminado un mensaje', (s) => { s.messages = s.messages.filter((x) => x.id !== req.params.id); }, 'messages');
    res.json({ ok: true });
  });

  /* ---- Imágenes ---- */
  const FOLDERS = ['productos', 'telas', 'colecciones', 'taller', 'otros'];
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 20 } });
  const listUploads = (req) => FOLDERS.flatMap((folder) => {
    const dir = path.join(uploadsDir, folder);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => !f.startsWith('.')).map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { folder, name, size: st.size, createdAt: st.mtime.toISOString(), url: `${publicBase(req)}/uploads/${folder}/${name}` };
    });
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  api.get('/uploads', (req, res) => res.json(listUploads(req)));
  api.post('/uploads', upload.array('files', 20), (req, res) => {
    const folder = FOLDERS.includes(req.body?.folder) ? req.body.folder : 'otros';
    const dir = path.join(uploadsDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    const saved = [], rejected = [];
    for (const f of req.files || []) {
      const ext = imageType(f.buffer);
      if (!ext) { rejected.push(f.originalname); continue; }
      const base = slug(path.parse(f.originalname).name) || 'imagen';
      const name = `${base}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(dir, name), f.buffer);
      saved.push({ folder, name, size: f.size, url: `${publicBase(req)}/uploads/${folder}/${name}` });
    }
    if (saved.length) store.update(req.user, `Subidas ${saved.length} imágenes a ${folder}`, () => {}, 'uploads');
    res.status(saved.length ? 201 : 400).json({ saved, rejected, error: saved.length ? undefined : 'Solo se admiten imágenes JPG, PNG, WebP o GIF.' });
  });
  api.delete('/uploads/:folder/:name', (req, res) => {
    const { folder, name } = req.params;
    if (!FOLDERS.includes(folder) || !/^[\w.-]+$/.test(name) || name.startsWith('.')) return res.status(400).json({ error: 'nombre' });
    const file = path.join(uploadsDir, folder, name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'imagen' });
    fs.unlinkSync(file);
    store.update(req.user, `Eliminada la imagen ${folder}/${name}`, () => {}, 'uploads');
    res.json({ ok: true });
  });

  /* ---- Usuarios ---- */
  api.get('/users', (req, res) => res.json({ envUser: ADMIN_PASSWORD ? ADMIN_USER : null, users: store.get().users.map((u) => ({ user: u.user, createdAt: u.createdAt })) }));
  api.post('/users', (req, res) => {
    const user = str(req.body?.user, 40), password = String(req.body?.password ?? '');
    if (!/^[\w.@-]{3,40}$/.test(user)) return res.status(400).json({ error: 'Usuario: 3 a 40 letras, números, punto, guion o @.' });
    if (password.length < 10) return res.status(400).json({ error: 'La contraseña debe tener al menos 10 caracteres.' });
    if (user === ADMIN_USER && ADMIN_PASSWORD) return res.status(400).json({ error: 'Ese usuario está definido en las variables de entorno.' });
    const existing = store.get().users.find((u) => u.user === user);
    if (existing && user !== req.user) return res.status(409).json({ error: 'Ya existe ese usuario.' });
    store.update(req.user, existing ? `Cambiada la contraseña de ${user}` : `Creado el usuario ${user}`, (s) => {
      if (existing) existing.hash = hashPassword(password);
      else s.users.push({ user, hash: hashPassword(password), createdAt: new Date().toISOString() });
    }, 'users');
    res.status(existing ? 200 : 201).json({ ok: true });
  });
  api.delete('/users/:user', (req, res) => {
    const name = req.params.user;
    if (name === req.user) return res.status(400).json({ error: 'No puedes eliminar tu propio usuario.' });
    const users = store.get().users;
    if (!users.some((u) => u.user === name)) return res.status(404).json({ error: 'usuario' });
    if (users.length === 1 && !ADMIN_PASSWORD) return res.status(400).json({ error: 'Debe quedar al menos un usuario.' });
    store.update(req.user, `Eliminado el usuario ${name}`, (s) => { s.users = s.users.filter((u) => u.user !== name); }, 'users');
    res.json({ ok: true });
  });

  api.use((req, res) => res.status(404).json({ error: 'no encontrado' }));
  app.use('/admin/api', api);

  // errores (JSON mal formado, imagen demasiado grande…)
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const status = err.status || err.statusCode || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'La imagen supera los 10 MB.' : status >= 500 ? 'Error del servidor' : err.message });
  });

  return app;
}

/* ---------------- utilidades ---------------- */

function newRef() {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from(crypto.randomBytes(4), (b) => abc[b % abc.length]).join('');
  return `DH-${date}-${code}`;
}

function slug(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
}

/** Tipo de imagen por su contenido (no por la extensión). */
function imageType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  return null;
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
  createApp().listen(PORT, () => {
    console.log(`Detallarte back en http://localhost:${PORT}  ·  panel: http://localhost:${PORT}/admin`);
  });
}
