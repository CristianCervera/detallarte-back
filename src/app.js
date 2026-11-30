/**
 * Detallarte HANDMADE — API del servidor y del panel de administración
 * ------------------------------------------------------------
 * Usa solo APIs web estándar (Request/Response, WebCrypto), así que funciona
 * igual en Cloudflare Workers (src/worker.js) y en Node.js (src/server.js).
 *
 *  Público (lo usa la web):
 *  GET  /js/config.js     Configuración, en el mismo formato que public/js/config.js
 *  GET  /js/data.js       Catálogo, en el mismo formato que public/js/data.js
 *  GET  /js/i18n.js       Traducciones, en el mismo formato que public/js/i18n.js
 *  GET  /api/content      Todo el contenido en JSON
 *  POST /api/encargos     Guarda un encargo hecho en la web
 *  POST /api/mensajes     Guarda un mensaje de contacto o una «idea propia»
 *  GET  /uploads/*        Imágenes subidas desde el panel
 *
 *  Panel: /admin/api/*  (la página del panel son archivos estáticos de public/admin)
 */
import { validateContent, ORDER_STATUSES } from './validate.js';
import { buildFrontFile, FRONT_KEYS, FRONT_FILE_NAMES } from './front-build.js';
import { createAuth, verifyPassword, hashPassword, rateLimit } from './auth.js';

const FOLDERS = ['productos', 'telas', 'colecciones', 'taller', 'otros'];
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_CONTENT = 1_900_000; // tamaño máximo del contenido en JSON (filas de 2 MB)

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const trimSlash = (s) => String(s || '').trim().replace(/\/+$/, '');

async function readJson(request, limit) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'Demasiados datos');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'JSON no válido'); }
}

/**
 * config: { adminUser, adminPassword, sessionSecret, frontUrl, publicUrl, allowedOrigins, secureCookies }
 */
export function createHandler({ store, config = {} }) {
  const ADMIN_USER = config.adminUser || 'admin';
  const ADMIN_PASSWORD = config.adminPassword || '';
  const FRONT_URL = trimSlash(config.frontUrl);
  const PUBLIC_URL = trimSlash(config.publicUrl);
  const ALLOWED = String(config.allowedOrigins || FRONT_URL).split(',').map(trimSlash).filter(Boolean);
  const auth = createAuth(() => config.sessionSecret || store.secret());
  const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
  const publicLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 30 });

  return async function handle(request, { ip = '' } = {}) {
    const url = new URL(request.url);
    try {
      return await route(request, url, ip);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Error del servidor' }, 500);
    }
  };

  async function route(request, url, ip) {
    const { pathname: p } = url;
    const m = request.method;
    const base = PUBLIC_URL || url.origin;

    if (p === '/health') return json({ ok: true });

    /* ---------- archivos de datos para la web ---------- */
    const file = FRONT_KEYS.find((k) => p === `/js/${FRONT_FILE_NAMES[k]}`);
    if (file && m === 'GET') {
      const { content, updatedAt } = store.getContent();
      return new Response(buildFrontFile(file, content[file], updatedAt), {
        headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' },
      });
    }
    if (p === '/api/content' && m === 'GET') {
      const { content, updatedAt } = store.getContent();
      return json({ ...content, updatedAt }, 200, { 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' });
    }

    /* ---------- imágenes subidas ---------- */
    if (p.startsWith('/uploads/') && (m === 'GET' || m === 'HEAD')) {
      const [, , folder, name] = p.split('/');
      const img = FOLDERS.includes(folder) && name ? store.getImage(folder, decodeURIComponent(name)) : null;
      if (!img) return json({ error: 'imagen' }, 404);
      return new Response(m === 'HEAD' ? null : img.bytes, {
        headers: {
          'content-type': img.type, 'content-length': String(img.bytes.length), 'cache-control': 'public, max-age=31536000, immutable',
          'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'x-content-type-options': 'nosniff',
        },
      });
    }

    /* ---------- formularios de la web ---------- */
    if (p === '/api/encargos' || p === '/api/mensajes') {
      const origin = request.headers.get('origin');
      const cors = {};
      if (origin) {
        // por defecto solo se aceptan envíos de la propia web (mismo dominio) o de FRONT_URL
        const allowed = ALLOWED.length ? ALLOWED : [url.origin];
        if (!allowed.includes(trimSlash(origin)) && trimSlash(origin) !== url.origin) return json({ error: 'origin' }, 403);
        Object.assign(cors, { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' });
      }
      if (m === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (m !== 'POST') return json({ error: 'método' }, 405, cors);
      if (!publicLimit(ip)) return json({ error: 'demasiadas peticiones' }, 429, cors);
      const b = await readJson(request, 200_000);
      const res = p === '/api/encargos' ? newOrder(b) : newMessage(b);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    }

    if (p === '/' && m === 'GET') return Response.redirect(`${url.origin}/admin/`, 302);
    if (p.startsWith('/admin/api/')) return admin(request, url, ip, base);
    return json({ error: 'no encontrado' }, 404);
  }

  function newOrder(b) {
    const email = str(b.email, 200), telefono = str(b.telefono, 40), nombre = str(b.nombre, 120);
    if (!nombre || (!email && !telefono)) return json({ error: 'faltan datos de contacto' }, 400);
    const items = Array.isArray(b.items) ? b.items.slice(0, 50).map((it) => ({
      productId: str(it?.productId, 80), name: str(it?.name, 200), qty: Math.max(1, Math.min(99, Number(it?.qty) || 1)),
      price: Number(it?.price) || 0, options: str(typeof it?.options === 'string' ? it.options : JSON.stringify(it?.options ?? ''), 3000),
    })) : [];
    const ref = /^DH-\d{8}-[A-Z0-9]{4}$/.test(b.ref) ? b.ref : newRef();
    if (store.findOrderByRef(ref)) return json({ ok: true, ref, duplicate: true });
    store.putOrder({
      id: crypto.randomUUID(), ref, createdAt: new Date().toISOString(), status: 'nuevo',
      nombre, email, telefono, direccion: str(b.direccion, 500), idioma: str(b.idioma, 20),
      items, subtotal: Number(b.subtotal) || null, descuento: str(b.descuento, 200), total: Number(b.total) || 0,
      notas: str(b.notas, 3000), texto: str(b.texto ?? b.text, 20000), adminNotes: '',
    });
    return json({ ok: true, ref }, 201);
  }

  function newMessage(b) {
    const nombre = str(b.nombre, 120), email = str(b.email, 200), mensaje = str(b.mensaje ?? b.idea ?? b.texto, 5000);
    if (!nombre || !email || !mensaje) return json({ error: 'faltan datos' }, 400);
    const extra = {};
    for (const [k, v] of Object.entries(b)) {
      if (!['nombre', 'email', 'telefono', 'mensaje', 'idea', 'texto', 'tipo'].includes(k) && Object.keys(extra).length < 15) extra[str(k, 40)] = str(v, 1000);
    }
    store.putMessage({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), tipo: b.tipo === 'idea' ? 'idea' : 'contacto', nombre, email, telefono: str(b.telefono, 40), mensaje, extra, read: false, archived: false });
    return json({ ok: true }, 201);
  }

  /* ====================== API DEL PANEL ====================== */
  async function admin(request, url, ip, base) {
    const m = request.method;
    const r = url.pathname.slice('/admin/api'.length);
    const seg = r.split('/').filter(Boolean).map(decodeURIComponent);
    const secure = url.protocol === 'https:' || config.secureCookies;

    // CSRF: lo que cambia algo debe llevar la cabecera X-Admin (una web ajena no puede
    // añadirla) y la cookie es SameSite=Strict.
    if (m !== 'GET' && request.headers.get('x-admin') !== '1') return json({ error: 'csrf' }, 403);

    if (r === '/login' && m === 'POST') {
      if (!loginLimit(ip)) return json({ error: 'Demasiados intentos. Espera unos minutos.' }, 429);
      const b = await readJson(request, 10_000);
      const user = str(b.user, 80), password = String(b.password ?? '');
      const stored = store.getUser(user);
      const ok = stored ? await verifyPassword(password, stored.hash) : (user === ADMIN_USER && !!ADMIN_PASSWORD && await verifyPassword(password, ADMIN_PASSWORD));
      if (!ok) return json({ error: 'Usuario o contraseña incorrectos' }, 401);
      return json({ ok: true, user }, 200, { 'set-cookie': await auth.cookie(user, secure) });
    }
    if (r === '/logout' && m === 'POST') return json({ ok: true }, 200, { 'set-cookie': auth.clearCookie(secure) });

    const user = await auth.read(request);
    if (!user) return json({ error: 'Sesión caducada' }, 401);
    if (!((user === ADMIN_USER && ADMIN_PASSWORD) || store.getUser(user))) return json({ error: 'Usuario eliminado' }, 401);

    /* ---- sesión y resumen ---- */
    if (r === '/me' && m === 'GET') return json({ user, frontUrl: FRONT_URL || url.origin, publicUrl: base, orderStatuses: ORDER_STATUSES });
    if (r === '/stats' && m === 'GET') {
      const { content, updatedAt } = store.getContent();
      const d = content.data || {};
      const orders = store.listOrders(), messages = store.listMessages();
      const fabrics = [...(d.fabrics || []), ...(d.sashFabrics || [])];
      return json({
        products: (d.products || []).length, collections: (d.collections || []).length, fabrics: fabrics.length,
        fabricsLow: fabrics.filter((f) => f.status === 'ultimos').map((f) => f.name),
        fabricsOut: fabrics.filter((f) => f.status === 'agotada').map((f) => f.name),
        ordersNew: orders.filter((o) => o.status === 'nuevo').length,
        ordersOpen: orders.filter((o) => !['entregado', 'cancelado'].includes(o.status)).length,
        ordersTotal: orders.length,
        revenue: orders.filter((o) => o.status !== 'cancelado').reduce((a, o) => a + (Number(o.total) || 0), 0),
        messagesUnread: messages.filter((x) => !x.read).length,
        latestOrders: orders.slice(0, 5), history: store.listHistory(10), updatedAt,
      });
    }

    /* ---- contenido de la web ---- */
    if (r === '/content' && m === 'GET') { const c = store.getContent(); return json({ content: c.content, updatedAt: c.updatedAt }); }
    if (r === '/content' && m === 'PUT') {
      // { path: ['data','products'], value } o { changes: [{ path, value }, …] }, what, baseUpdatedAt
      const b = await readJson(request, 20_000_000);
      const changes = Array.isArray(b.changes) ? b.changes : [{ path: b.path, value: b.value }];
      const validPath = (pth) => Array.isArray(pth) && pth.length >= 1 && pth.length <= 5 && ['config', 'data', 'i18n'].includes(pth[0])
        && pth.every((k) => typeof k === 'string' && /^[\w-]{1,60}$/.test(k) && !['__proto__', 'prototype', 'constructor'].includes(k));
      if (!changes.length || changes.length > 20 || !changes.every((ch) => validPath(ch?.path))) return json({ error: 'ruta no válida' }, 400);
      if (changes.some((ch) => ch.value === undefined)) return json({ error: 'falta el valor' }, 400);
      const cur = store.getContent();
      // si otra persona ha guardado mientras tanto, no se pisa su cambio
      if (b.baseUpdatedAt && b.baseUpdatedAt !== cur.updatedAt) return json({ error: 'Alguien ha guardado cambios mientras editabas. Recarga para ver la última versión.' }, 409);
      const next = structuredClone(cur.content);
      for (const { path: pth, value } of changes) {
        let node = next;
        for (const k of pth.slice(0, -1)) {
          if (typeof node[k] !== 'object' || node[k] === null || !Object.hasOwn(node, k)) node[k] = {};
          node = node[k];
        }
        node[pth[pth.length - 1]] = value;
      }
      return saveContent(next, user, str(b.what, 200) || `Editado ${changes.map((ch) => ch.path.join(' › ')).join(', ')}`);
    }
    if (r === '/export' && m === 'GET') {
      return json({ exportedAt: new Date().toISOString(), content: store.getContent().content }, 200, { 'content-disposition': `attachment; filename="detallarte-contenido-${new Date().toISOString().slice(0, 10)}.json"` });
    }
    if (r === '/import' && m === 'POST') {
      const c = (await readJson(request, 20_000_000)).content;
      if (!c || typeof c !== 'object' || !c.config || !c.data || !c.i18n) return json({ error: 'El archivo no tiene config, data e i18n.' }, 400);
      return saveContent(c, user, 'Importado contenido desde archivo');
    }
    if (seg[0] === 'download' && seg.length === 2 && m === 'GET') {
      const key = FRONT_KEYS.find((k) => FRONT_FILE_NAMES[k] === seg[1]);
      if (!key) return json({ error: 'archivo' }, 404);
      const { content, updatedAt } = store.getContent();
      return new Response(buildFrontFile(key, content[key], updatedAt), { headers: { 'content-type': 'application/javascript; charset=utf-8', 'content-disposition': `attachment; filename="${seg[1]}"`, 'cache-control': 'no-store' } });
    }

    /* ---- copias e historial ---- */
    if (r === '/backups' && m === 'GET') return json(store.listBackups());
    if (seg[0] === 'backups' && seg.length === 2 && m === 'GET') {
      const b = store.readBackup(seg[1]);
      return b ? json(b, 200, { 'content-disposition': `attachment; filename="detallarte-copia-${seg[1]}.json"` }) : json({ error: 'copia' }, 404);
    }
    if (seg[0] === 'backups' && seg[2] === 'restore' && m === 'POST') {
      const b = store.readBackup(seg[1]);
      if (!b) return json({ error: 'copia' }, 404);
      return saveContent(b.content, user, `Restaurada la copia del ${b.createdAt.slice(0, 16).replace('T', ' ')}`);
    }
    if (r === '/history' && m === 'GET') return json(store.listHistory(200));

    /* ---- encargos ---- */
    if (r === '/orders' && m === 'GET') return json(store.listOrders());
    if (r === '/orders' && m === 'POST') {
      const b = await readJson(request, 100_000);
      const order = {
        id: crypto.randomUUID(), ref: newRef(), createdAt: new Date().toISOString(), status: 'nuevo',
        nombre: str(b.nombre, 120), email: str(b.email, 200), telefono: str(b.telefono, 40), direccion: str(b.direccion, 500), idioma: 'es',
        items: [], total: Number(b.total) || 0, descuento: '', notas: str(b.notas, 3000), texto: str(b.texto, 20000), adminNotes: '', origen: str(b.origen, 60) || 'panel',
      };
      if (!order.nombre) return json({ error: 'Falta el nombre' }, 400);
      store.putOrder(order);
      store.addHistory(user, `Creado el encargo ${order.ref}`);
      return json(order, 201);
    }
    if (seg[0] === 'orders' && seg.length === 2) {
      const o = store.getOrder(seg[1]);
      if (!o) return json({ error: 'encargo' }, 404);
      if (m === 'DELETE') { store.deleteOrder(o.id); store.addHistory(user, `Eliminado el encargo ${o.ref}`); return json({ ok: true }); }
      if (m === 'PATCH') {
        const b = await readJson(request, 100_000);
        if (b.status !== undefined && !ORDER_STATUSES.includes(b.status)) return json({ error: 'estado' }, 400);
        const changedStatus = b.status !== undefined && b.status !== o.status;
        if (changedStatus) { o.status = b.status; (o.log ??= []).push({ at: new Date().toISOString(), user, status: b.status }); }
        for (const k of ['adminNotes', 'nombre', 'email', 'telefono', 'direccion', 'notas']) if (b[k] !== undefined) o[k] = str(b[k], 5000);
        if (b.total !== undefined) o.total = Number(b.total) || 0;
        if (b.paid !== undefined) o.paid = !!b.paid;
        store.putOrder(o);
        store.addHistory(user, changedStatus ? `Encargo ${o.ref}: ${o.status}` : `Encargo ${o.ref} editado`);
        return json(o);
      }
    }

    /* ---- mensajes ---- */
    if (r === '/messages' && m === 'GET') return json(store.listMessages());
    if (seg[0] === 'messages' && seg.length === 2) {
      const msg = store.getMessage(seg[1]);
      if (!msg) return json({ error: 'mensaje' }, 404);
      if (m === 'DELETE') { store.deleteMessage(msg.id); return json({ ok: true }); }
      if (m === 'PATCH') {
        const b = await readJson(request, 10_000);
        if (b.read !== undefined) msg.read = !!b.read;
        if (b.archived !== undefined) msg.archived = !!b.archived;
        store.putMessage(msg);
        return json(msg);
      }
    }

    /* ---- imágenes ---- */
    if (r === '/uploads' && m === 'GET') {
      return json(store.listImages().map((i) => ({ folder: i.folder, name: i.name, size: i.size, createdAt: i.created, url: `${base}/uploads/${i.folder}/${encodeURIComponent(i.name)}` })));
    }
    if (r === '/uploads' && m === 'POST') {
      let form;
      try { form = await request.formData(); } catch { return json({ error: 'Formulario no válido' }, 400); }
      const folder = FOLDERS.includes(form.get('folder')) ? form.get('folder') : 'otros';
      const saved = [], rejected = [];
      for (const f of form.getAll('files').slice(0, 20)) {
        if (typeof f === 'string') continue;
        const bytes = new Uint8Array(await f.arrayBuffer());
        const kind = bytes.length <= MAX_IMAGE ? imageType(bytes) : null;
        if (!kind) { rejected.push(f.name); continue; }
        const name = `${slug(String(f.name).replace(/\.[^.]*$/, '')) || 'imagen'}-${randomHex(3)}.${kind.ext}`;
        store.putImage(folder, name, kind.type, bytes);
        saved.push({ folder, name, size: bytes.length, url: `${base}/uploads/${folder}/${name}` });
      }
      if (saved.length) store.addHistory(user, `Subidas ${saved.length} imágenes a ${folder}`);
      return json({ saved, rejected, error: saved.length ? undefined : 'Solo se admiten imágenes JPG, PNG, WebP o GIF de hasta 10 MB.' }, saved.length ? 201 : 400);
    }
    if (seg[0] === 'uploads' && seg.length === 3 && m === 'DELETE') {
      const [, folder, name] = seg;
      if (!FOLDERS.includes(folder) || !store.getImage(folder, name)) return json({ error: 'imagen' }, 404);
      store.deleteImage(folder, name);
      store.addHistory(user, `Eliminada la imagen ${folder}/${name}`);
      return json({ ok: true });
    }

    /* ---- usuarios ---- */
    if (r === '/users' && m === 'GET') {
      return json({ envUser: ADMIN_PASSWORD ? ADMIN_USER : null, users: store.listUsers().map((u) => ({ user: u.user, createdAt: u.createdAt })) });
    }
    if (r === '/users' && m === 'POST') {
      const b = await readJson(request, 10_000);
      const name = str(b.user, 40), password = String(b.password ?? '');
      if (!/^[\w.@-]{3,40}$/.test(name)) return json({ error: 'Usuario: 3 a 40 letras, números, punto, guion o @.' }, 400);
      if (password.length < 10) return json({ error: 'La contraseña debe tener al menos 10 caracteres.' }, 400);
      if (name === ADMIN_USER && ADMIN_PASSWORD) return json({ error: 'Ese usuario está definido en la configuración del servidor.' }, 400);
      const existing = store.getUser(name);
      if (existing && name !== user) return json({ error: 'Ya existe ese usuario.' }, 409);
      store.putUser({ user: name, hash: await hashPassword(password), createdAt: existing?.createdAt || new Date().toISOString() });
      store.addHistory(user, existing ? `Cambiada la contraseña de ${name}` : `Creado el usuario ${name}`);
      return json({ ok: true }, existing ? 200 : 201);
    }
    if (seg[0] === 'users' && seg.length === 2 && m === 'DELETE') {
      const name = seg[1];
      if (name === user) return json({ error: 'No puedes eliminar tu propio usuario.' }, 400);
      if (!store.getUser(name)) return json({ error: 'usuario' }, 404);
      if (!ADMIN_PASSWORD && store.listUsers().length === 1) return json({ error: 'Debe quedar al menos un usuario.' }, 400);
      store.deleteUser(name);
      store.addHistory(user, `Eliminado el usuario ${name}`);
      return json({ ok: true });
    }

    return json({ error: 'no encontrado' }, 404);
  }

  function saveContent(content, user, what) {
    const errors = validateContent(content);
    if (errors.length) return json({ error: errors.join(' · '), errors }, 422);
    if (JSON.stringify(content).length > MAX_CONTENT) return json({ error: 'El contenido es demasiado grande.' }, 413);
    const updatedAt = store.saveContent(content, { user, what });
    return json({ ok: true, updatedAt });
  }
}

/* ---------------- utilidades ---------------- */

function randomHex(n) {
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newRef() {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return `DH-${date}-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => abc[b % abc.length]).join('')}`;
}

function slug(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
}

/** Tipo de imagen por su contenido (no por la extensión). */
function imageType(b) {
  if (b.length < 12) return null;
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a) return { ext: 'png', type: 'image/png' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  if (ascii(0, 4) === 'GIF8') return { ext: 'gif', type: 'image/gif' };
  return null;
}
