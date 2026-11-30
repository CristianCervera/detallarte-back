import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-back-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASSWORD ||= 'clave-de-prueba';
process.env.SESSION_SECRET = 'secreto-de-prueba';
process.env.FRONT_URL ||= 'https://web.example';

const { createNodeServer, configFromEnv } = await import('../src/server.js');

let server, base, cookie = '';
before(async () => {
  // TEST_URL=http://127.0.0.1:8787 → prueba un servidor ya arrancado (p. ej. wrangler dev)
  if (process.env.TEST_URL) { base = process.env.TEST_URL; return; }
  server = createNodeServer({ dataDir: process.env.DATA_DIR, config: configFromEnv() });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const call = (method, url, body, headers = {}) => fetch(base + url, {
  method,
  headers: { 'content-type': 'application/json', 'x-admin': '1', cookie, ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});

test('el panel pide sesión', async () => {
  assert.equal((await call('GET', '/admin/api/content')).status, 401);
  assert.equal((await call('POST', '/admin/api/login', { user: 'admin', password: 'mal' })).status, 401);
});

test('inicio de sesión y protección CSRF', async () => {
  const r = await call('POST', '/admin/api/login', { user: 'admin', password: process.env.ADMIN_PASSWORD });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/admin/api/me')).status, 200);
  const noHeader = await call('PUT', '/admin/api/content', { path: ['config', 'brand'], value: 'x' }, { 'x-admin': '' });
  assert.equal(noHeader.status, 403);
});

test('edita el catálogo y lo publica como data.js', async () => {
  const { content, updatedAt } = await (await call('GET', '/admin/api/content')).json();
  const products = content.data.products;
  products[0].price = 99;
  const r = await call('PUT', '/admin/api/content', { changes: [{ path: ['data', 'products'], value: products }], baseUpdatedAt: updatedAt });
  assert.equal(r.status, 200);
  // con la versión antigua → conflicto
  assert.equal((await call('PUT', '/admin/api/content', { path: ['config', 'brand'], value: 'x', baseUpdatedAt: updatedAt })).status, 409);

  const js = await (await fetch(base + '/js/data.js')).text();
  const sandbox = { window: {} };
  vm.runInNewContext(js, sandbox);
  assert.equal(sandbox.window.DETALLARTE_DATA.products[0].price, 99);
  for (const f of ['config.js', 'i18n.js']) assert.equal((await fetch(`${base}/js/${f}`)).status, 200);
});

test('rechaza contenido que rompería la web', async () => {
  const { content } = await (await call('GET', '/admin/api/content')).json();
  const products = content.data.products;
  products[1].collection = 'no-existe';
  const r = await call('PUT', '/admin/api/content', { path: ['data', 'products'], value: products });
  assert.equal(r.status, 422);
  assert.equal((await call('PUT', '/admin/api/content', { path: ['data', '__proto__'], value: 1 })).status, 400);
});

test('recibe encargos y mensajes desde la web', async () => {
  const r = await call('POST', '/api/encargos', { nombre: 'Ana', email: 'ana@example.com', total: 45, items: [{ productId: 'calm-saco', name: 'Saco', qty: 1, price: 45 }] }, { origin: process.env.FRONT_URL });
  assert.equal(r.status, 201);
  assert.equal((await call('POST', '/api/encargos', { nombre: 'X', email: 'x@x.com' }, { origin: 'https://otra.example' })).status, 403);
  assert.equal((await call('POST', '/api/mensajes', { nombre: 'Ana', email: 'ana@example.com', mensaje: 'Hola' })).status, 201);

  const orders = await (await call('GET', '/admin/api/orders')).json();
  assert.equal(orders.length, 1);
  const p = await call('PATCH', `/admin/api/orders/${orders[0].id}`, { status: 'confirmado' });
  assert.equal((await p.json()).status, 'confirmado');
  assert.equal((await call('PATCH', `/admin/api/orders/${orders[0].id}`, { status: 'inventado' })).status, 400);
  assert.equal((await (await call('GET', '/admin/api/messages')).json()).length, 1);
});

test('sube imágenes y rechaza lo que no lo es', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex');
  const fd = new FormData();
  fd.append('folder', 'telas');
  fd.append('files', new Blob([png], { type: 'image/png' }), 'Mi Tela Nueva.png');
  const r = await fetch(base + '/admin/api/uploads', { method: 'POST', headers: { 'x-admin': '1', cookie }, body: fd });
  assert.equal(r.status, 201);
  const { saved } = await r.json();
  assert.match(saved[0].name, /^mi-tela-nueva-[0-9a-f]{6}\.png$/);
  const img = await fetch(`${base}/uploads/telas/${saved[0].name}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
  const list = await (await call('GET', '/admin/api/uploads')).json();
  assert.equal(list.length, 1);
  assert.equal((await call('DELETE', `/admin/api/uploads/telas/${saved[0].name}`)).status, 200);
  assert.equal((await fetch(`${base}/uploads/telas/${saved[0].name}`)).status, 404);

  const bad = new FormData();
  bad.append('files', new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }), 'x.svg');
  assert.equal((await fetch(base + '/admin/api/uploads', { method: 'POST', headers: { 'x-admin': '1', cookie }, body: bad })).status, 400);
});

test('copias de seguridad y restauración', async () => {
  const backups = await (await call('GET', '/admin/api/backups')).json();
  assert.ok(backups.length >= 1);
  const r = await call('POST', `/admin/api/backups/${backups[backups.length - 1].name}/restore`);
  assert.equal(r.status, 200);
  const { content } = await (await call('GET', '/admin/api/content')).json();
  assert.notEqual(content.data.products[0].price, 99);
});

test('imagen grande en varios trozos', async () => {
  const big = Buffer.alloc(2_500_000, 7); big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  const fd = new FormData();
  fd.append('folder', 'productos');
  fd.append('files', new Blob([big], { type: 'image/jpeg' }), 'grande.jpg');
  const { saved } = await (await fetch(base + '/admin/api/uploads', { method: 'POST', headers: { 'x-admin': '1', cookie }, body: fd })).json();
  const back = Buffer.from(await (await fetch(`${base}/uploads/productos/${saved[0].name}`)).arrayBuffer());
  assert.ok(back.equals(big));
});

test('el panel se sirve con cabeceras de seguridad', async () => {
  const r = await fetch(base + '/admin/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await r.text(), /Panel de administración/);
  assert.equal((await fetch(base + '/admin/../src/app.js')).status, 404);
});

test('usuarios del panel', async () => {
  assert.equal((await call('POST', '/admin/api/users', { user: 'mama', password: 'corta' })).status, 400);
  assert.equal((await call('POST', '/admin/api/users', { user: 'mama', password: 'una-clave-larga' })).status, 201);
  const r = await call('POST', '/admin/api/login', { user: 'mama', password: 'una-clave-larga' });
  assert.equal(r.status, 200);
});
