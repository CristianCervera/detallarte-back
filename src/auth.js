/**
 * Autenticación del panel con WebCrypto (funciona en Node.js y en Cloudflare):
 *   - contraseñas con PBKDF2-SHA256 (100 000 iteraciones)
 *   - sesión en una cookie firmada con HMAC-SHA256, HttpOnly y SameSite=Strict
 */
const enc = new TextEncoder();
const ITERATIONS = 100_000; // máximo que admite Cloudflare
const COOKIE = 'dh_admin';
const MAX_AGE = 12 * 60 * 60; // 12 horas

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Comparación en tiempo constante de dos cadenas. */
function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${hex(salt)}$${hex(await pbkdf2(String(password), salt, ITERATIONS))}`;
}

/** stored puede ser un hash pbkdf2$… o la contraseña en claro (variable de entorno). */
export async function verifyPassword(password, stored) {
  if (!stored) return false;
  if (stored.startsWith('pbkdf2$')) {
    const [, it, salt, h] = stored.split('$');
    return equal(hex(await pbkdf2(String(password), fromHex(salt), Math.min(Number(it), ITERATIONS))), h);
  }
  const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(String(s))));
  return equal(await sha(password), await sha(stored));
}

export function createAuth(getSecret) {
  let keyPromise;
  const key = () => (keyPromise ??= Promise.resolve(getSecret()).then((s) => crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])));
  const sign = async (payload) => b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await key(), enc.encode(payload))));
  const attrs = (secure) => `Path=/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  return {
    async cookie(user, secure) {
      const payload = b64url(enc.encode(JSON.stringify({ u: user, exp: Date.now() + MAX_AGE * 1000 })));
      return `${COOKIE}=${payload}.${await sign(payload)}; ${attrs(secure)}; Max-Age=${MAX_AGE}`;
    },
    clearCookie: (secure) => `${COOKIE}=; ${attrs(secure)}; Max-Age=0`,
    /** Usuario de la sesión o null. */
    async read(request) {
      const raw = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
      if (!raw) return null;
      const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
      if (!payload || !sig || !equal(sig, await sign(payload))) return null;
      try {
        const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
        return data.exp > Date.now() ? data.u : null;
      } catch { return null; }
    },
  };
}

/** Limitador en memoria: como máximo `max` peticiones por clave en cada ventana. */
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (key) => {
    const t = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.reset < t) { h = { n: 0, reset: t + windowMs }; hits.set(key, h); }
    h.n += 1;
    return h.n <= max;
  };
}
