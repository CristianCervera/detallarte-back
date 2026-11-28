/**
 * Autenticación del panel: contraseñas con scrypt y sesión en una cookie
 * firmada (HMAC-SHA256), HttpOnly y SameSite=Strict.
 */
import crypto from 'node:crypto';

const COOKIE = 'dh_admin';
const MAX_AGE = 12 * 60 * 60; // 12 horas

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (!stored) return false;
  if (!stored.startsWith('scrypt$')) {
    // contraseña en claro (variable de entorno): comparación en tiempo constante
    const a = crypto.createHash('sha256').update(String(password)).digest();
    const b = crypto.createHash('sha256').update(stored).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const [, saltHex, keyHex] = stored.split('$');
  const key = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

export function createAuth({ secret, secure }) {
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const attrs = `Path=/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  function issue(res, user) {
    const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + MAX_AGE * 1000 })).toString('base64url');
    res.setHeader('Set-Cookie', `${COOKIE}=${payload}.${sign(payload)}; ${attrs}; Max-Age=${MAX_AGE}`);
  }

  function clear(res) {
    res.setHeader('Set-Cookie', `${COOKIE}=; ${attrs}; Max-Age=0`);
  }

  function read(req) {
    const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    if (!raw) return null;
    const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
    if (!payload || !sig) return null;
    const expected = sign(payload);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
      return data.exp > Date.now() ? data.u : null;
    } catch { return null; }
  }

  return { issue, clear, read };
}

/** Limitador sencillo en memoria: máximo de peticiones por ventana (ms) y clave. */
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n += 1;
    return h.n <= max;
  };
}
