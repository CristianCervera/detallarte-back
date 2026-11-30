/**
 * Detallarte HANDMADE — Back en Cloudflare Workers (plan gratuito)
 * ------------------------------------------------------------
 * - public/        → página del panel (/admin), archivos estáticos
 * - Este Worker    → /api/*, /admin/api/*, /js/*, /uploads/*, /health
 * - Durable Object → base de datos SQLite (contenido, encargos, mensajes,
 *   usuarios, copias e imágenes). Cloudflare la crea sola al publicar.
 *
 * Variables (Worker › Settings › Variables and Secrets):
 *   ADMIN_PASSWORD (secreto, obligatorio), ADMIN_USER, FRONT_URL,
 *   y opcionales SESSION_SECRET, PUBLIC_URL, ALLOWED_ORIGINS.
 */
import { DurableObject } from 'cloudflare:workers';
import { createHandler } from './app.js';
import { createStore } from './store.js';
import seed from '../data/seed.json' with { type: 'json' };

export class Backend extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = {
      exec: (q, ...p) => ctx.storage.sql.exec(q, ...p),
      transaction: (fn) => ctx.storage.transactionSync(fn),
    };
    this.handle = createHandler({
      store: createStore(sql, { seed }),
      config: {
        adminUser: env.ADMIN_USER,
        adminPassword: env.ADMIN_PASSWORD,
        sessionSecret: env.SESSION_SECRET,
        frontUrl: env.FRONT_URL,
        publicUrl: env.PUBLIC_URL,
        allowedOrigins: env.ALLOWED_ORIGINS,
      },
    });
  }

  fetch(request) {
    return this.handle(request, { ip: request.headers.get('x-dh-ip') || '' });
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // las imágenes no cambian nunca (nombre único): se guardan en la caché de Cloudflare
    const isImage = request.method === 'GET' && url.pathname.startsWith('/uploads/');
    const cache = caches.default;
    if (isImage) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
    // IP real de la visita (para limitar intentos); la pone Cloudflare, no la clienta
    const headers = new Headers(request.headers);
    headers.set('x-dh-ip', request.headers.get('cf-connecting-ip') || '');
    const stub = env.BACKEND.get(env.BACKEND.idFromName('detallarte'));
    const res = await stub.fetch(new Request(request, { headers }));
    if (isImage && res.ok) ctx.waitUntil(cache.put(request, res.clone()));
    // imagen borrada desde el panel: se quita también de la caché
    const del = request.method === 'DELETE' && url.pathname.match(/^\/admin\/api\/uploads\/([^/]+)\/([^/]+)$/);
    if (del && res.ok) await cache.delete(new Request(`${url.origin}/uploads/${del[1]}/${del[2]}`));
    return res;
  },
};
