/**
 * Adaptador de node:sqlite con la misma forma que el SQLite de los Durable
 * Objects de Cloudflare: exec(consulta, ...valores) → { toArray() } y transaction(fn).
 */
import { DatabaseSync } from 'node:sqlite';

export function openSqlite(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  const cache = new Map();
  const prepare = (q) => { let st = cache.get(q); if (!st) { st = db.prepare(q); cache.set(q, st); } return st; };
  const norm = (v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v);
  return {
    exec(query, ...params) {
      const st = prepare(query);
      const values = params.map(norm);
      const rows = /^\s*(select|with|pragma)\b/i.test(query) || /\breturning\b/i.test(query) ? st.all(...values) : (st.run(...values), []);
      return { toArray: () => rows };
    },
    transaction(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
}
