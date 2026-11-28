/**
 * Almacén de datos en un archivo JSON (data/store.json).
 *
 * Estructura:
 *   content   → todo lo que muestra la web: { config, data, i18n }
 *   orders    → encargos recibidos desde la web
 *   messages  → mensajes de contacto e «ideas propias»
 *   users     → usuarios del panel (contraseña con scrypt)
 *   history   → registro de cambios
 *
 * Cada guardado es atómico (archivo temporal + rename) y antes de cada cambio
 * del contenido se guarda una copia en data/backups/ (se conservan las 50 últimas).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_BACKUPS = 50;
const MAX_HISTORY = 500;

export function createStore(dataDir = process.env.DATA_DIR || path.join(here, '..', 'data')) {
  const file = path.join(dataDir, 'store.json');
  const backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  let state;
  if (fs.existsSync(file)) {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
  } else {
    const seedFile = path.join(here, '..', 'data', 'seed.json');
    const seed = fs.existsSync(seedFile)
      ? JSON.parse(fs.readFileSync(seedFile, 'utf8'))
      : { config: {}, data: {}, i18n: { ui: {}, data: { en: {} } } };
    state = { content: seed, orders: [], messages: [], users: [], history: [], updatedAt: new Date().toISOString() };
  }
  state.orders ??= [];
  state.messages ??= [];
  state.users ??= [];
  state.history ??= [];
  write();

  function write() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  }

  function listBackups() {
    return fs.readdirSync(backupDir).filter((f) => f.endsWith('.json')).sort().reverse().map((name) => {
      const st = fs.statSync(path.join(backupDir, name));
      let reason = '';
      try { reason = JSON.parse(fs.readFileSync(path.join(backupDir, name), 'utf8')).reason || ''; } catch { /* copia dañada */ }
      return { name, size: st.size, createdAt: st.mtime.toISOString(), reason };
    });
  }

  function backup(reason) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(backupDir, `${stamp}.json`), JSON.stringify({ reason, createdAt: new Date().toISOString(), content: state.content }));
    const old = listBackups().slice(MAX_BACKUPS);
    for (const b of old) fs.unlinkSync(path.join(backupDir, b.name));
  }

  return {
    get: () => state,
    /**
     * Aplica un cambio. kind = 'content' (contenido de la web: hace copia antes),
     * u otro (encargos, mensajes, usuarios…). user/what → historial.
     */
    update(user, what, fn, kind = 'content') {
      if (kind === 'content') backup(what);
      const result = fn(state);
      if (kind === 'content') state.updatedAt = new Date().toISOString();
      if (what) {
        state.history.unshift({ at: new Date().toISOString(), user, what });
        state.history.length = Math.min(state.history.length, MAX_HISTORY);
      }
      write();
      return result;
    },
    listBackups,
    readBackup(name) {
      if (!/^[\w-]+\.json$/.test(name)) throw new Error('nombre');
      return JSON.parse(fs.readFileSync(path.join(backupDir, name), 'utf8'));
    },
  };
}
