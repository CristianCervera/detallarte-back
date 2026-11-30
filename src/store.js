/**
 * Almacén de datos sobre SQLite. Funciona igual en:
 *   - Cloudflare: el SQLite del Durable Object (ctx.storage.sql)
 *   - Node.js:    node:sqlite (ver src/sqlite-node.js)
 *
 * `sql` debe ofrecer exec(consulta, ...valores) → { toArray() } y transaction(fn).
 *
 * Tablas:
 *   kv        contenido de la web (config, data, i18n), fecha de modificación y clave de sesión
 *   backups   copia del contenido antes de cada cambio (las 50 últimas)
 *   history   registro de cambios
 *   orders    encargos            messages   mensajes de contacto e ideas
 *   users     usuarios del panel  images / image_chunks   imágenes subidas
 */
const MAX_BACKUPS = 50;
const MAX_HISTORY = 500;
const CHUNK = 1_000_000; // las filas del Durable Object admiten hasta 2 MB
const EMPTY = { config: {}, data: {}, i18n: { ui: {}, data: { en: {} } } };

export function createStore(sql, { seed } = {}) {
  for (const q of [
    'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, created TEXT NOT NULL, reason TEXT, content TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user TEXT, what TEXT)',
    'CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, ref TEXT UNIQUE, created TEXT NOT NULL, data TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, created TEXT NOT NULL, data TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS users (user TEXT PRIMARY KEY, data TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS images (folder TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created TEXT NOT NULL, PRIMARY KEY (folder, name))',
    'CREATE TABLE IF NOT EXISTS image_chunks (folder TEXT NOT NULL, name TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (folder, name, idx))',
  ]) sql.exec(q);

  const all = (q, ...p) => sql.exec(q, ...p).toArray();
  const one = (q, ...p) => all(q, ...p)[0];
  const now = () => new Date().toISOString();
  const kvGet = (k) => { const r = one('SELECT v FROM kv WHERE k = ?', k); return r ? JSON.parse(r.v) : undefined; };
  const kvSet = (k, v) => sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  const parse = (rows) => rows.map((r) => JSON.parse(r.data));

  if (kvGet('content') === undefined) {
    kvSet('content', seed || EMPTY);
    kvSet('updatedAt', now());
  }

  function addHistory(user, what) {
    sql.exec('INSERT INTO history (at, user, what) VALUES (?, ?, ?)', now(), user || '', what || '');
    sql.exec('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?)', MAX_HISTORY);
  }

  return {
    /* ---- contenido de la web ---- */
    getContent: () => ({ content: kvGet('content'), updatedAt: kvGet('updatedAt') }),
    /** Guarda el contenido (antes hace copia del anterior). Devuelve la nueva fecha. */
    saveContent(content, { user, what }) {
      return sql.transaction(() => {
        const prev = one('SELECT v FROM kv WHERE k = ?', 'content');
        if (prev) {
          sql.exec('INSERT INTO backups (created, reason, content) VALUES (?, ?, ?)', now(), what || '', prev.v);
          sql.exec('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT ?)', MAX_BACKUPS);
        }
        const at = now();
        kvSet('content', content);
        kvSet('updatedAt', at);
        addHistory(user, what);
        return at;
      });
    },
    listBackups: () => all('SELECT id, created, reason, length(content) AS size FROM backups ORDER BY id DESC')
      .map((r) => ({ name: String(r.id), createdAt: r.created, reason: r.reason, size: r.size })),
    readBackup(name) {
      const r = /^\d+$/.test(name) ? one('SELECT created, reason, content FROM backups WHERE id = ?', Number(name)) : null;
      return r ? { createdAt: r.created, reason: r.reason, content: JSON.parse(r.content) } : null;
    },

    /* ---- historial ---- */
    addHistory,
    listHistory: (limit = 100) => all('SELECT at, user, what FROM history ORDER BY id DESC LIMIT ?', limit),

    /* ---- encargos ---- */
    listOrders: () => parse(all('SELECT data FROM orders ORDER BY created DESC')),
    getOrder: (id) => parse(all('SELECT data FROM orders WHERE id = ?', id))[0],
    findOrderByRef: (ref) => parse(all('SELECT data FROM orders WHERE ref = ?', ref))[0],
    putOrder: (o) => sql.exec('INSERT INTO orders (id, ref, created, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', o.id, o.ref, o.createdAt, JSON.stringify(o)),
    deleteOrder: (id) => sql.exec('DELETE FROM orders WHERE id = ?', id),

    /* ---- mensajes ---- */
    listMessages: () => parse(all('SELECT data FROM messages ORDER BY created DESC')),
    getMessage: (id) => parse(all('SELECT data FROM messages WHERE id = ?', id))[0],
    putMessage: (m) => sql.exec('INSERT INTO messages (id, created, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', m.id, m.createdAt, JSON.stringify(m)),
    deleteMessage: (id) => sql.exec('DELETE FROM messages WHERE id = ?', id),

    /* ---- usuarios ---- */
    listUsers: () => parse(all('SELECT data FROM users ORDER BY user')),
    getUser: (user) => parse(all('SELECT data FROM users WHERE user = ?', user))[0],
    putUser: (u) => sql.exec('INSERT INTO users (user, data) VALUES (?, ?) ON CONFLICT(user) DO UPDATE SET data = excluded.data', u.user, JSON.stringify(u)),
    deleteUser: (user) => sql.exec('DELETE FROM users WHERE user = ?', user),

    /** Clave para firmar la sesión: se crea sola la primera vez y se guarda. */
    secret() {
      let s = kvGet('sessionSecret');
      if (!s) {
        s = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
        kvSet('sessionSecret', s);
      }
      return s;
    },

    /* ---- imágenes ---- */
    listImages: () => all('SELECT folder, name, type, size, created FROM images ORDER BY created DESC'),
    putImage(folder, name, type, bytes) {
      sql.transaction(() => {
        sql.exec('DELETE FROM image_chunks WHERE folder = ? AND name = ?', folder, name);
        for (let i = 0, idx = 0; i < bytes.length; i += CHUNK, idx++) {
          const part = bytes.slice(i, i + CHUNK);
          sql.exec('INSERT INTO image_chunks (folder, name, idx, data) VALUES (?, ?, ?, ?)', folder, name, idx, part.buffer);
        }
        sql.exec('INSERT INTO images (folder, name, type, size, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(folder, name) DO UPDATE SET type = excluded.type, size = excluded.size, created = excluded.created', folder, name, type, bytes.length, now());
      });
    },
    getImage(folder, name) {
      const meta = one('SELECT type, size FROM images WHERE folder = ? AND name = ?', folder, name);
      if (!meta) return null;
      const bytes = new Uint8Array(meta.size);
      let pos = 0;
      for (const r of all('SELECT data FROM image_chunks WHERE folder = ? AND name = ? ORDER BY idx', folder, name)) {
        const part = new Uint8Array(r.data);
        bytes.set(part, pos);
        pos += part.length;
      }
      return { type: meta.type, bytes };
    },
    deleteImage(folder, name) {
      sql.transaction(() => {
        sql.exec('DELETE FROM image_chunks WHERE folder = ? AND name = ?', folder, name);
        sql.exec('DELETE FROM images WHERE folder = ? AND name = ?', folder, name);
      });
    },
  };
}
