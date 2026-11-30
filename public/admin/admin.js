/**
 * Detallarte HANDMADE — Panel de administración
 * Sin dependencias: rutas con #/…, cada vista edita una copia de los datos
 * y la guarda con PUT /admin/api/content.
 */
(() => {
  'use strict';

  /* ===================== UTILIDADES ===================== */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const money = (n) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);
  const date = (s) => (s ? new Date(s).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const getIn = (obj, path) => path.reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const setIn = (obj, path, value) => {
    let o = obj;
    path.slice(0, -1).forEach((k) => { if (typeof o[k] !== 'object' || o[k] === null) o[k] = {}; o = o[k]; });
    o[path[path.length - 1]] = value;
  };

  let ME = null; // { user, frontUrl, publicUrl, orderStatuses }
  let C = null; // contenido de la web { config, data, i18n }
  let UPDATED = null;
  let dirty = false;

  async function api(method, url, body, { raw = false } = {}) {
    const opts = { method, headers: { 'x-admin': '1', accept: 'application/json' }, credentials: 'same-origin' };
    if (body instanceof FormData) opts.body = body;
    else if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch('/admin/api' + url, opts);
    if (r.status === 401 && url !== '/login') { showLogin(); throw new Error('Sesión caducada'); }
    if (raw) return r;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status, data: j });
    return j;
  }

  let toastTimer;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ''; }, err ? 6000 : 2600);
  }

  function setDirty(v) {
    dirty = v;
    const el = $('#unsaved');
    if (el) el.hidden = !v;
  }
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  /** Guarda uno o varios cambios en el contenido de la web. */
  async function save(changes, what) {
    try {
      const r = await api('PUT', '/content', { changes, what, baseUpdatedAt: UPDATED });
      UPDATED = r.updatedAt;
      changes.forEach((ch) => setIn(C, ch.path, clone(ch.value)));
      setDirty(false);
      toast('Guardado ✓');
      return true;
    } catch (e) {
      toast(e.message, true);
      return false;
    }
  }

  /** URL para ver una imagen: las rutas relativas son de la web (FRONT_URL). */
  function imgUrl(src) {
    if (!src) return '';
    if (/^(https?:)?\/\//.test(src) || src.startsWith('data:')) return src;
    return ME.frontUrl ? `${ME.frontUrl}/${src.replace(/^\/+/, '')}` : src;
  }
  const thumb = (src, cls = 'thumb') => (src ? `<img class="${cls}" src="${esc(imgUrl(src))}" alt="" loading="lazy">` : `<span class="${cls}"></span>`);

  function confirmBox(text) { return window.confirm(text); }

  /* ===================== DIÁLOGO ===================== */
  const dialog = $('#dialog');
  function openDialog(html) {
    $('#dialog-body').innerHTML = html;
    dialog.showModal();
    return $('#dialog-body');
  }
  const closeDialog = () => dialog.close();
  dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-close]')) closeDialog(); });

  /** Selector de imágenes: subidas al servidor o imágenes que ya usa la web. */
  function pickImage({ folder = 'productos' } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); closeDialog(); } };
      dialog.addEventListener('close', () => { if (!done) { done = true; resolve(null); } }, { once: true });
      const body = openDialog(`
        <div class="dialog-head"><h2>Elegir imagen</h2><button class="btn small" data-close>Cerrar</button></div>
        <div class="tabs"><button class="active" data-tab="up">Subidas</button><button data-tab="web">Imágenes de la web</button><button data-tab="url">Ruta o URL</button></div>
        <div data-pane="up">
          <div class="toolbar">
            <select id="pk-folder">${FOLDERS.map((f) => `<option ${f === folder ? 'selected' : ''}>${f}</option>`).join('')}</select>
            <label class="btn primary">Subir imagen<input type="file" id="pk-file" accept="image/jpeg,image/png,image/webp,image/gif" hidden multiple></label>
          </div>
          <div class="gallery" id="pk-up"><p class="muted">Cargando…</p></div>
        </div>
        <div data-pane="web" hidden><div class="gallery" id="pk-web"></div></div>
        <div data-pane="url" hidden>
          <label>Ruta dentro de la web (p. ej. <code>assets/img/productos/foto.jpg</code>) o URL completa<input id="pk-url"></label>
          <p><button class="btn primary" id="pk-url-ok">Usar esta imagen</button></p>
        </div>`);
      $$('[data-tab]', body).forEach((b) => b.addEventListener('click', () => {
        $$('[data-tab]', body).forEach((x) => x.classList.toggle('active', x === b));
        $$('[data-pane]', body).forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      }));
      const fig = (src, label) => `<figure class="pickable" data-src="${esc(src)}">${thumb(src, '')}<figcaption>${esc(label)}</figcaption></figure>`;
      const loadUp = async () => {
        const list = await api('GET', '/uploads');
        $('#pk-up', body).innerHTML = list.length ? list.map((u) => fig(u.url, `${u.folder}/${u.name}`)).join('') : '<p class="muted">Aún no hay imágenes subidas.</p>';
      };
      loadUp().catch((e) => toast(e.message, true));
      $('#pk-web', body).innerHTML = webImages().map((src) => fig(src, src.replace(/^assets\/img\//, ''))).join('') || '<p class="muted">Sin imágenes.</p>';
      body.addEventListener('click', (e) => { const f = e.target.closest('figure.pickable'); if (f) finish(f.dataset.src); });
      $('#pk-file', body).addEventListener('change', async (e) => {
        try {
          toast('Subiendo…');
          const r = await api('POST', '/uploads', await uploadForm($('#pk-folder', body).value, e.target.files));
          if (r.saved.length === 1) return finish(r.saved[0].url);
          toast(`${r.saved.length} imágenes subidas`);
          loadUp();
        } catch (err) { toast(err.message, true); }
      });
      $('#pk-url-ok', body).addEventListener('click', () => { const v = $('#pk-url', body).value.trim(); if (v) finish(v); });
    });
  }
  const FOLDERS = ['productos', 'telas', 'colecciones', 'taller', 'otros'];

  /** Reduce las fotos grandes (p. ej. del móvil) a 2000 px como máximo antes de subirlas. */
  async function prepareImages(files) {
    const out = [];
    for (const f of files) {
      if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 1_200_000) { out.push(f); continue; }
      try {
        const bmp = await createImageBitmap(f);
        const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * scale);
        c.height = Math.round(bmp.height * scale);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        const type = f.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'; // webp conserva la transparencia
        const blob = await new Promise((r) => c.toBlob(r, type, 0.86));
        out.push(blob && blob.size < f.size ? new File([blob], f.name.replace(/\.\w+$/, type === 'image/jpeg' ? '.jpg' : '.webp'), { type }) : f);
      } catch { out.push(f); }
    }
    return out;
  }
  async function uploadForm(folder, files) {
    const fd = new FormData();
    fd.append('folder', folder);
    for (const f of await prepareImages([...files])) fd.append('files', f);
    return fd;
  }

  /** Todas las rutas de imagen que aparecen en el contenido (assets/img/… o /uploads/…). */
  function webImages() {
    const set = new Set();
    const walk = (v) => {
      if (typeof v === 'string') { if (/\.(jpe?g|png|webp|gif)$/i.test(v) && /(^assets\/|\/uploads\/)/.test(v)) set.add(v); }
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(C.data); walk(C.config);
    return [...set].sort();
  }

  /** Lee el tamaño real de una imagen (para art.w / art.h). */
  function imageSize(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = imgUrl(src);
    });
  }

  /* ===================== EDITOR DE LISTAS =====================
   * Tabla editable genérica: columnas = [{ key, label, type, options, en }]
   * type: text | number | color | select | checkbox | image | en (traducción)
   */
  function listEditor(root, { items, columns, newItem, onChange, folder }) {
    function render() {
      root.innerHTML = `<div class="table-wrap"><table>
        <thead><tr>${columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}<th></th></tr></thead>
        <tbody>${items.map((it, i) => `<tr data-i="${i}">${columns.map((c) => `<td>${cell(c, it)}</td>`).join('')}
          <td class="row-actions">
            <button class="btn small icon" data-act="up" title="Subir" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn small icon" data-act="down" title="Bajar" ${i === items.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn small icon danger" data-act="del" title="Eliminar">✕</button>
          </td></tr>`).join('')}</tbody>
      </table></div>
      ${items.length ? '' : '<p class="empty">No hay elementos.</p>'}
      <p><button class="btn" data-act="add">+ Añadir</button></p>`;
    }
    function cell(c, it) {
      const v = it[c.key];
      const a = `data-k="${c.key}"`;
      switch (c.type) {
        case 'number': return `<input type="number" step="any" ${a} value="${esc(v ?? '')}" style="width:${c.width || 90}px">`;
        case 'color': return `<input type="color" ${a} value="${esc(/^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff')}">`;
        case 'checkbox': return `<input type="checkbox" ${a} ${v ? 'checked' : ''}>`;
        case 'select': return `<select ${a}>${c.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(v ?? '') === val ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
        case 'image': return `<button class="thumb-btn" ${a} data-img title="Cambiar imagen">${thumb(v)}</button>`;
        default: return `<input ${a} value="${esc(v ?? '')}" ${c.placeholder ? `placeholder="${esc(c.placeholder)}"` : ''} style="min-width:${c.width || 120}px">`;
      }
    }
    root.addEventListener('input', (e) => {
      const el = e.target.closest('[data-k]'); if (!el) return;
      const it = items[+el.closest('tr').dataset.i];
      const c = columns.find((x) => x.key === el.dataset.k);
      if (c.type === 'checkbox') { if (el.checked) it[c.key] = true; else delete it[c.key]; }
      else if (c.type === 'number') it[c.key] = el.value === '' ? undefined : Number(el.value);
      else it[c.key] = el.value;
      if (c.key === 'name' && it._new) {
        it.id = slug(el.value);
        const idEl = $('[data-k="id"]', el.closest('tr')); if (idEl) idEl.value = it.id;
      }
      if (c.key === 'id') delete it._new;
      onChange();
    });
    root.addEventListener('click', async (e) => {
      const img = e.target.closest('[data-img]');
      if (img) {
        const it = items[+img.closest('tr').dataset.i];
        const src = await pickImage({ folder });
        if (src) { it[img.dataset.k] = src; render(); onChange(); }
        return;
      }
      const b = e.target.closest('[data-act]'); if (!b) return;
      const act = b.dataset.act;
      if (act === 'add') { items.push({ ...newItem(), _new: true }); render(); onChange(); const rows = $$('tbody tr', root); $('input', rows[rows.length - 1])?.focus(); return; }
      const i = +b.closest('tr').dataset.i;
      if (act === 'del' && confirmBox(`¿Eliminar «${items[i].name || items[i].id}»?`)) items.splice(i, 1);
      if (act === 'up' && i > 0) [items[i - 1], items[i]] = [items[i], items[i - 1]];
      if (act === 'down' && i < items.length - 1) [items[i + 1], items[i]] = [items[i], items[i + 1]];
      render(); onChange();
    });
    render();
    return { render };
  }

  /** Une la traducción al inglés (_en) a cada elemento de una lista y la separa al guardar. */
  function withEn(list, enMap = {}, field = 'name') {
    return clone(list || []).map((x) => ({ ...x, _en: typeof enMap[x.id] === 'object' ? enMap[x.id]?.[field] ?? '' : enMap[x.id] ?? '' }));
  }
  function splitEn(items, prevEn = {}) {
    const en = {};
    const clean = items.map((x) => {
      const { _en, _new, ...rest } = x;
      Object.keys(rest).forEach((k) => rest[k] === undefined && delete rest[k]);
      if (_en && String(_en).trim()) en[rest.id] = String(_en).trim();
      else if (prevEn[rest.id] && typeof prevEn[rest.id] === 'object') en[rest.id] = prevEn[rest.id];
      return rest;
    });
    return { clean, en };
  }

  /* ===================== RUTAS ===================== */
  const views = {};
  const TITLES = {
    resumen: 'Resumen', encargos: 'Encargos', mensajes: 'Mensajes', productos: 'Productos', colecciones: 'Colecciones y líneas',
    telas: 'Telas', opciones: 'Colores, cintas y charms', configuracion: 'Configuración', traducciones: 'Textos en inglés',
    imagenes: 'Imágenes', publicar: 'Publicar y copias', usuarios: 'Usuarios',
  };
  let currentHash = location.hash;

  async function route() {
    if (dirty && location.hash !== currentHash) {
      if (!confirmBox('Hay cambios sin guardar. ¿Salir sin guardar?')) { history.replaceState(null, '', currentHash); return; }
      setDirty(false);
    }
    currentHash = location.hash;
    const [name = 'resumen', ...params] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').map(decodeURIComponent);
    const view = views[name] ? name : 'resumen';
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === view));
    $('#sidebar').classList.remove('open');
    $('#page-title').textContent = TITLES[view];
    $('#page-actions').innerHTML = '';
    // vista nueva en cada ruta: así no se acumulan los eventos de la anterior
    const old = $('#view');
    const el = old.cloneNode(false);
    old.replaceWith(el);
    el.innerHTML = '<p class="muted">Cargando…</p>';
    try { await views[view](el, ...params); } catch (e) { el.innerHTML = `<div class="card"><p class="form-error">${esc(e.message)}</p></div>`; }
    el.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    refreshBadges();
  }
  window.addEventListener('hashchange', route);

  function actions(html) { $('#page-actions').innerHTML = html; return $('#page-actions'); }
  const saveBar = (label = 'Guardar cambios') => `<span class="unsaved" id="unsaved" hidden>Cambios sin guardar</span><button class="btn primary" id="save">${label}</button>`;

  async function refreshBadges() {
    try {
      const s = await api('GET', '/stats');
      const set = (id, n) => { const b = $(id); b.hidden = !n; b.textContent = n; };
      set('#badge-orders', s.ordersNew);
      set('#badge-messages', s.messagesUnread);
    } catch { /* sin conexión */ }
  }

  /* ===================== RESUMEN ===================== */
  views.resumen = async (el) => {
    const s = await api('GET', '/stats');
    el.innerHTML = `
      <div class="grid stats">
        <a class="stat" href="#/encargos"><b>${s.ordersNew}</b><span>Encargos nuevos</span></a>
        <a class="stat" href="#/encargos"><b>${s.ordersOpen}</b><span>Encargos en curso</span></a>
        <a class="stat" href="#/encargos"><b>${money(s.revenue)}</b><span>Total encargado (sin cancelados)</span></a>
        <a class="stat" href="#/mensajes"><b>${s.messagesUnread}</b><span>Mensajes sin leer</span></a>
        <a class="stat" href="#/productos"><b>${s.products}</b><span>Productos en ${s.collections} colecciones</span></a>
        <a class="stat" href="#/telas"><b>${s.fabrics}</b><span>Telas</span></a>
      </div>
      <div class="grid two" style="margin-top:18px">
        <div class="card"><h2>Últimos encargos <a href="#/encargos" class="btn small">Ver todos</a></h2>
          ${s.latestOrders.length ? `<ul class="list-plain">${s.latestOrders.map((o) => `<li><a href="#/encargos/${o.id}">${esc(o.ref)}</a> · ${esc(o.nombre)} · ${money(o.total)} ${statusPill(o.status)}<br><small>${date(o.createdAt)}</small></li>`).join('')}</ul>` : '<p class="muted">Todavía no hay encargos guardados.</p>'}
        </div>
        <div class="card"><h2>Telas</h2>
          ${s.fabricsOut.length ? `<p><span class="pill bad">Agotadas</span> ${s.fabricsOut.map(esc).join(', ')}</p>` : ''}
          ${s.fabricsLow.length ? `<p><span class="pill warn">Últimos metros</span> ${s.fabricsLow.map(esc).join(', ')}</p>` : ''}
          ${!s.fabricsOut.length && !s.fabricsLow.length ? '<p class="muted">Todas las telas están disponibles.</p>' : ''}
          <a class="btn small" href="#/telas">Gestionar telas</a>
        </div>
        <div class="card"><h2>Últimos cambios</h2>
          ${s.history.length ? `<ul class="list-plain">${s.history.map((h) => `<li>${esc(h.what)}<br><small>${esc(h.user)} · ${date(h.at)}</small></li>`).join('')}</ul>` : '<p class="muted">Sin cambios todavía.</p>'}
        </div>
        <div class="card"><h2>Publicación</h2>
          <p>Última modificación del contenido: <b>${date(s.updatedAt)}</b></p>
          <p class="muted">La web lee el contenido de este servidor (<code>/js/config.js</code>, <code>/js/data.js</code>, <code>/js/i18n.js</code>) o puedes descargar los archivos desde <a href="#/publicar">Publicar y copias</a>.</p>
        </div>
      </div>`;
  };

  /* ===================== ENCARGOS ===================== */
  const STATUS_CLASS = { nuevo: '', confirmado: 'warn', 'en confección': 'warn', listo: 'ok', enviado: 'ok', entregado: 'grey', cancelado: 'bad' };
  const statusPill = (s) => `<span class="pill ${STATUS_CLASS[s] ?? ''}">${esc(s)}</span>`;

  views.encargos = async (el, id) => {
    if (id) return orderDetail(el, id);
    const orders = await api('GET', '/orders');
    actions('<button class="btn primary" id="new-order">+ Encargo manual</button>');
    $('#new-order').addEventListener('click', newOrderDialog);
    el.innerHTML = `
      <div class="toolbar">
        <input type="search" id="q" placeholder="Buscar por referencia, nombre, email o teléfono">
        <select id="st"><option value="">Todos los estados</option><option value="abiertos">En curso</option>${ME.orderStatuses.map((s) => `<option>${esc(s)}</option>`).join('')}</select>
      </div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Referencia</th><th>Fecha</th><th>Clienta</th><th>Piezas</th><th class="num">Total</th><th>Estado</th></tr></thead>
        <tbody id="rows"></tbody></table></div><p class="empty" id="none" hidden>No hay encargos.</p></div>
      <p class="hint">Los encargos llegan aquí cuando la web los envía a <code>POST /api/encargos</code>. También puedes añadirlos a mano (por ejemplo, los que te llegan por Instagram).</p>`;
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase(), st = $('#st').value;
      const list = orders.filter((o) => (!st || (st === 'abiertos' ? !['entregado', 'cancelado'].includes(o.status) : o.status === st))
        && (!q || [o.ref, o.nombre, o.email, o.telefono].join(' ').toLowerCase().includes(q)));
      $('#rows').innerHTML = list.map((o) => `<tr class="clickable" data-id="${o.id}">
        <td><b>${esc(o.ref)}</b>${o.paid ? ' <span class="pill ok">pagado</span>' : ''}</td><td>${date(o.createdAt)}</td>
        <td>${esc(o.nombre)}<br><small>${esc(o.email || o.telefono)}</small></td>
        <td>${o.items?.length ? o.items.reduce((a, it) => a + (it.qty || 1), 0) : '—'}</td>
        <td class="num">${money(o.total)}</td><td>${statusPill(o.status)}</td></tr>`).join('');
      $('#none').hidden = list.length > 0;
    };
    $('#q').addEventListener('input', draw);
    $('#st').addEventListener('change', draw);
    $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/encargos/${tr.dataset.id}`; });
    draw();
  };

  function newOrderDialog() {
    const body = openDialog(`
      <div class="dialog-head"><h2>Nuevo encargo manual</h2><button class="btn small" data-close>Cerrar</button></div>
      <form id="no-form" class="form-grid">
        <label>Nombre *<input name="nombre" required></label>
        <label>Email<input name="email" type="email"></label>
        <label>Teléfono<input name="telefono"></label>
        <label>Origen<select name="origen"><option>instagram</option><option>whatsapp</option><option>email</option><option>en persona</option><option>otro</option></select></label>
        <label>Total (€)<input name="total" type="number" step="0.01"></label>
        <label class="full">Dirección<input name="direccion"></label>
        <label class="full">Qué ha pedido<textarea name="texto" rows="6"></textarea></label>
        <label class="full">Notas<textarea name="notas"></textarea></label>
        <p class="full"><button class="btn primary">Crear encargo</button></p>
      </form>`);
    $('#no-form', body).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const o = await api('POST', '/orders', Object.fromEntries(new FormData(e.target)));
        closeDialog();
        location.hash = `#/encargos/${o.id}`;
      } catch (err) { toast(err.message, true); }
    });
  }

  async function orderDetail(el, id) {
    const o = (await api('GET', '/orders')).find((x) => x.id === id);
    if (!o) { el.innerHTML = '<div class="card"><p>Encargo no encontrado.</p><a href="#/encargos">Volver</a></div>'; return; }
    $('#page-title').textContent = `Encargo ${o.ref}`;
    actions('<a class="btn" href="#/encargos">← Encargos</a><button class="btn danger" id="del">Eliminar</button>');
    const phone = String(o.telefono || '').replace(/\D/g, '');
    el.innerHTML = `
      <div class="grid two">
        <div class="card"><h2>Clienta</h2>
          <dl class="kv">
            <dt>Nombre</dt><dd>${esc(o.nombre)}</dd>
            <dt>Email</dt><dd>${o.email ? `<a href="mailto:${esc(o.email)}?subject=${encodeURIComponent('Tu encargo ' + o.ref + ' · Detallarte')}">${esc(o.email)}</a>` : '—'}</dd>
            <dt>Teléfono</dt><dd>${o.telefono ? `${esc(o.telefono)} · <a target="_blank" rel="noopener" href="https://wa.me/${phone.length === 9 ? '34' + phone : phone}">WhatsApp</a>` : '—'}</dd>
            <dt>Dirección</dt><dd>${esc(o.direccion || '—')}</dd>
            <dt>Idioma</dt><dd>${esc(o.idioma || '—')}</dd>
            <dt>Recibido</dt><dd>${date(o.createdAt)}${o.origen ? ` · ${esc(o.origen)}` : ''}</dd>
          </dl>
        </div>
        <div class="card"><h2>Gestión</h2>
          <div class="form-grid">
            <label>Estado<select id="o-status">${ME.orderStatuses.map((s) => `<option ${s === o.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
            <label>Total (€)<input id="o-total" type="number" step="0.01" value="${esc(o.total)}"></label>
            <label class="inline full"><input type="checkbox" id="o-paid" ${o.paid ? 'checked' : ''}> Pagado</label>
            <label class="full">Notas internas<textarea id="o-notes" rows="4">${esc(o.adminNotes || '')}</textarea></label>
          </div>
          <p><button class="btn primary" id="o-save">Guardar</button></p>
          ${o.log?.length ? `<h3>Historial</h3><ul class="list-plain">${o.log.map((l) => `<li>${statusPill(l.status)} <small>${esc(l.user)} · ${date(l.at)}</small></li>`).join('')}</ul>` : ''}
        </div>
      </div>
      ${o.items?.length ? `<div class="card"><h2>Piezas</h2><div class="table-wrap"><table><thead><tr><th>Pieza</th><th>Opciones</th><th class="num">Cant.</th><th class="num">Precio</th></tr></thead><tbody>
        ${o.items.map((it) => `<tr><td><b>${esc(it.name)}</b><br><small>${esc(it.productId)}</small></td><td><small>${esc(it.options)}</small></td><td class="num">${esc(it.qty)}</td><td class="num">${money(it.price)}</td></tr>`).join('')}
        </tbody></table></div>
        <dl class="kv" style="margin-top:12px">${o.subtotal ? `<dt>Subtotal</dt><dd>${money(o.subtotal)}</dd>` : ''}${o.descuento ? `<dt>Descuento</dt><dd>${esc(o.descuento)}</dd>` : ''}<dt>Total</dt><dd><b>${money(o.total)}</b></dd></dl></div>` : ''}
      ${o.notas ? `<div class="card"><h2>Notas de la clienta</h2><pre class="text">${esc(o.notas)}</pre></div>` : ''}
      ${o.texto ? `<div class="card"><h2>Encargo completo</h2><pre class="text">${esc(o.texto)}</pre></div>` : ''}`;
    $('#o-save').addEventListener('click', async () => {
      try {
        await api('PATCH', `/orders/${o.id}`, { status: $('#o-status').value, total: $('#o-total').value, paid: $('#o-paid').checked, adminNotes: $('#o-notes').value });
        toast('Encargo guardado ✓');
        route();
      } catch (e) { toast(e.message, true); }
    });
    $('#del').addEventListener('click', async () => {
      if (!confirmBox(`¿Eliminar el encargo ${o.ref}? No se puede deshacer.`)) return;
      await api('DELETE', `/orders/${o.id}`);
      toast('Encargo eliminado');
      location.hash = '#/encargos';
    });
  }

  /* ===================== MENSAJES ===================== */
  views.mensajes = async (el) => {
    let msgs = await api('GET', '/messages');
    let showArchived = false;
    const draw = () => {
      const list = msgs.filter((m) => !!m.archived === showArchived);
      el.innerHTML = `<div class="toolbar"><label class="inline"><input type="checkbox" id="arch" ${showArchived ? 'checked' : ''}> Ver archivados</label></div>
        ${list.length ? list.map((m) => `<div class="card msg ${m.read ? 'read' : ''}" data-id="${m.id}">
          <h2><span>${m.tipo === 'idea' ? '<span class="pill">Idea propia</span>' : '<span class="pill grey">Contacto</span>'} ${esc(m.nombre)}</span><small>${date(m.createdAt)}</small></h2>
          <p><a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.telefono ? ` · ${esc(m.telefono)}` : ''}</p>
          <pre class="text">${esc(m.mensaje)}</pre>
          ${Object.keys(m.extra || {}).length ? `<dl class="kv" style="margin-top:10px">${Object.entries(m.extra).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
          <p class="actions" style="margin-top:12px">
            <a class="btn small primary" href="mailto:${esc(m.email)}?subject=${encodeURIComponent('Re: tu mensaje a Detallarte')}">Responder</a>
            <button class="btn small" data-act="read">${m.read ? 'Marcar como no leído' : 'Marcar como leído'}</button>
            <button class="btn small" data-act="archive">${m.archived ? 'Desarchivar' : 'Archivar'}</button>
            <button class="btn small danger" data-act="delete">Eliminar</button>
          </p></div>`).join('') : '<div class="card empty">No hay mensajes.</div>'}
        <p class="hint">Los mensajes llegan cuando la web los envía a <code>POST /api/mensajes</code>.</p>`;
      $('#arch').addEventListener('change', (e) => { showArchived = e.target.checked; draw(); });
    };
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const card = b.closest('[data-id]'); const m = msgs.find((x) => x.id === card.dataset.id);
      try {
        if (b.dataset.act === 'delete') {
          if (!confirmBox('¿Eliminar este mensaje?')) return;
          await api('DELETE', `/messages/${m.id}`);
          msgs = msgs.filter((x) => x !== m);
        } else {
          const patch = b.dataset.act === 'read' ? { read: !m.read } : { archived: !m.archived, read: true };
          Object.assign(m, await api('PATCH', `/messages/${m.id}`, patch));
        }
        draw(); refreshBadges();
      } catch (err) { toast(err.message, true); }
    });
    draw();
  };

  /* ===================== PRODUCTOS ===================== */
  const productPhoto = (p) => p.art?.src || p.realPhotos?.[0] || p.models?.[0]?.photo || Object.values(p.photos || {})[0] || '';
  const collectionName = (id) => C.data.collections.find((c) => c.id === id)?.name || id;
  const lineName = (cid, lid) => C.data.collections.find((c) => c.id === cid)?.lines.find((l) => l.id === lid)?.name || lid;
  const enProducts = () => C.i18n?.data?.en?.products || {};

  views.productos = async (el, id) => {
    if (id) return productEditor(el, id === 'nuevo' ? null : id);
    actions('<a class="btn primary" href="#/productos/nuevo">+ Nuevo producto</a>');
    el.innerHTML = `
      <div class="toolbar">
        <input type="search" id="q" placeholder="Buscar producto">
        <select id="col"><option value="">Todas las colecciones</option>${C.data.collections.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
      </div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th></th><th>Producto</th><th>Colección · línea</th><th class="num">Precio</th><th>Opciones</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>
      <p class="hint">El orden de esta lista es el orden en que aparecen los productos en la web. Usa ↑ ↓ para cambiarlo.</p>`;
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase(), col = $('#col').value;
      const prods = C.data.products;
      $('#rows').innerHTML = prods.map((p, i) => ({ p, i })).filter(({ p }) => (!col || p.collection === col) && (!q || `${p.name} ${p.id} ${p.short}`.toLowerCase().includes(q)))
        .map(({ p, i }) => `<tr data-i="${i}">
          <td>${thumb(productPhoto(p))}</td>
          <td><a href="#/productos/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b></a><br><small>${esc(p.id)}</small></td>
          <td>${esc(collectionName(p.collection))}<br><small>${esc(lineName(p.collection, p.line))}</small></td>
          <td class="num">${money(p.price)}${p.packOf ? `<br><small>pack de ${p.packOf}</small>` : ''}</td>
          <td>${p.isNew ? '<span class="pill">NEW</span> ' : ''}${p.embroidery ? '<span class="pill grey">bordado</span> ' : ''}${enProducts()[p.id] ? '' : '<span class="pill warn" title="Sin traducción al inglés">sin EN</span>'}</td>
          <td class="row-actions">
            <button class="btn small icon" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn small icon" data-act="down" ${i === prods.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn small" data-act="dup">Duplicar</button>
            <button class="btn small danger" data-act="del">Eliminar</button>
          </td></tr>`).join('');
    };
    $('#q').addEventListener('input', draw);
    $('#col').addEventListener('change', draw);
    $('#rows').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const i = +b.closest('tr').dataset.i;
      const prods = clone(C.data.products), p = prods[i];
      if (b.dataset.act === 'dup') { location.hash = `#/productos/nuevo?copia=${encodeURIComponent(p.id)}`; return; }
      if (b.dataset.act === 'del') {
        if (!confirmBox(`¿Eliminar «${p.name}»? Se quitará de la web (queda una copia de seguridad).`)) return;
        prods.splice(i, 1);
        const en = clone(enProducts()); delete en[p.id];
        if (await save([{ path: ['data', 'products'], value: prods }, { path: ['i18n', 'data', 'en', 'products'], value: en }], `Eliminado el producto «${p.name}»`)) draw();
        return;
      }
      const j = b.dataset.act === 'up' ? i - 1 : i + 1;
      [prods[i], prods[j]] = [prods[j], prods[i]];
      if (await save([{ path: ['data', 'products'], value: prods }], `Reordenados los productos (${p.name})`)) draw();
    });
    draw();
  };

  const EMB_OPTIONS = [
    ['false', 'Sin bordado'],
    ['initials', 'Iniciales (precio por inicial de Configuración)'],
    ['flat', 'Iniciales o nombre a precio fijo'],
    ['custom', 'Personalizado (texto libre, sin coste extra)'],
  ];

  async function productEditor(el, id) {
    const copyOf = new URLSearchParams(location.hash.split('?')[1] || '').get('copia');
    const isNew = !id;
    const orig = isNew ? null : C.data.products.find((p) => p.id === id);
    if (!isNew && !orig) { el.innerHTML = '<div class="card"><p>Producto no encontrado.</p><a href="#/productos">Volver</a></div>'; return; }
    const src = copyOf ? C.data.products.find((p) => p.id === copyOf) : orig;
    const P = src ? clone(src) : { id: '', collection: C.data.collections[0]?.id, line: C.data.collections[0]?.lines[0]?.id, name: '', short: '', description: '', price: 0, dims: [], shape: { type: 'pouch', w: 220, h: 150 }, embroidery: false };
    if (copyOf) { P.id = `${P.id}-copia`; P.name = `${P.name} (copia)`; }
    const EN = clone(enProducts()[src?.id] || {});
    $('#page-title').textContent = isNew ? 'Nuevo producto' : P.name;
    actions(`<a class="btn" href="#/productos">← Productos</a>${ME.frontUrl && !isNew ? `<a class="btn" target="_blank" rel="noopener" href="${esc(ME.frontUrl)}/#/producto/${esc(P.id)}">Ver en la web ↗</a>` : ''}${saveBar()}`);

    const ribbonGroups = Object.keys(C.data.ribbons || {});
    const field = (k, label, opts = {}) => {
      const v = P[k];
      if (opts.type === 'textarea') return `<label class="${opts.full ? 'full' : ''}">${label}<textarea data-f="${k}" rows="${opts.rows || 3}">${esc(v ?? '')}</textarea>${opts.hint ? `<span class="hint">${opts.hint}</span>` : ''}</label>`;
      return `<label class="${opts.full ? 'full' : ''}">${label}<input data-f="${k}" ${opts.type ? `type="${opts.type}" step="any"` : ''} value="${esc(v ?? '')}" ${opts.ro ? 'readonly' : ''} ${opts.ph ? `placeholder="${esc(opts.ph)}"` : ''}>${opts.hint ? `<span class="hint">${opts.hint}</span>` : ''}</label>`;
    };
    const check = (k, label, hint = '') => `<label class="inline" title="${esc(hint)}"><input type="checkbox" data-b="${k}" ${P[k] ? 'checked' : ''}> ${label}</label>`;

    function render() {
      const col = C.data.collections.find((c) => c.id === P.collection);
      el.innerHTML = `
        <div class="tabs"><button class="active" data-tab="main">Datos</button><button data-tab="opts">Personalización</button><button data-tab="photos">Fotos</button><button data-tab="en">Inglés</button><button data-tab="json">Avanzado</button></div>

        <div data-pane="main">
          <div class="card"><div class="form-grid">
            ${field('name', 'Nombre *')}
            ${field('id', 'Identificador *', { ro: !isNew, hint: isNew ? 'Se usa en la dirección: #/producto/identificador' : 'No se puede cambiar (los encargos y enlaces lo usan). Duplica el producto si necesitas otro.' })}
            <label>Colección<select data-f="collection">${C.data.collections.map((c) => `<option value="${esc(c.id)}" ${c.id === P.collection ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
            <label>Línea<select data-f="line">${(col?.lines || []).map((l) => `<option value="${esc(l.id)}" ${l.id === P.line ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
            ${field('price', 'Precio (€) *', { type: 'number' })}
            ${field('priceNote', 'Nota bajo el precio', { ph: 'Ej. Sujeto a personalización' })}
            ${field('packOf', 'Precio por pack de… (unidades)', { type: 'number', hint: 'Vacío si se vende por unidad' })}
            <div class="checks full">${check('isNew', 'Etiqueta NEW')}</div>
            ${field('short', 'Frase corta', { full: true })}
            ${field('description', 'Descripción', { type: 'textarea', full: true, rows: 5 })}
            ${field('notesHint', 'Texto de ayuda en las notas del encargo', { full: true })}
          </div></div>
          <div class="card"><h2>Ficha técnica <small>(medidas, cierre, interior…)</small></h2><div id="dims"></div></div>
        </div>

        <div data-pane="opts" hidden>
          <div class="card"><h2>Telas</h2><div class="form-grid">
            <div class="checks full">${check('fixedFabric', 'Sin elección de tela (tela fija)')}</div>
            <label>Muestrario<select data-f="fabricList"><option value="">Telas generales</option><option value="sash" ${P.fabricList === 'sash' ? 'selected' : ''}>Telas de fajín</option></select></label>
          </div>
          <h3 style="margin-top:14px">Zonas de tela de la pieza</h3><p class="hint">Cada zona permite elegir una tela (exterior, interior, bolsillo, volante…). Vacío = una sola tela.</p><div id="slots"></div></div>
          <div class="card"><h2>Bordado</h2><div class="form-grid">
            <label>Tipo<select data-emb>${EMB_OPTIONS.map(([v, l]) => `<option value="${v}" ${String(P.embroidery ?? false) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            ${P.embroidery === 'flat' ? field('embPrice', 'Precio del bordado (€)', { type: 'number' }) + field('embMax', 'Máximo de letras', { type: 'number' }) : ''}
            ${P.embroidery === 'custom' ? field('embLabel', 'Título del campo', { ph: 'Ej. Iniciales' }) + field('embPlaceholder', 'Ejemplo en el campo', { ph: 'Ej. J & B' }) + field('embSample', 'Texto de muestra') : ''}
            ${P.embroidery ? field('maxThreads', 'Máximo de colores de hilo', { type: 'number' }) : ''}
          </div></div>
          <div class="card"><h2>Detalles y acabados</h2>
            <div class="checks">
              <label class="inline"><input type="checkbox" data-ruffle ${P.ruffle ? 'checked' : ''}> Volantes opcionales (+${money(C.config.ruffles?.price)})</label>
              ${check('zipper', 'Color de cremallera y cursor')}
              ${check('towel', 'Color de la toalla / rizo')}
              ${check('bias', 'Color del bies')}
              ${check('handles', 'Color de las asas')}
              <label class="inline"><input type="checkbox" data-nocharms ${P.charms === false ? 'checked' : ''}> Sin charms</label>
            </div>
            <h3 style="margin-top:14px">Cintas</h3>
            <div class="checks">${ribbonGroups.map((g) => `<label class="inline"><input type="checkbox" data-ribbon="${esc(g)}" ${(P.ribbon || []).includes(g) ? 'checked' : ''}> ${esc(g)}</label>`).join('') || '<span class="muted">No hay cintas definidas.</span>'}</div>
          </div>
        </div>

        <div data-pane="photos" hidden>
          <div class="card"><h2>Foto principal</h2>
            <div class="img-field">${thumb(P.art?.src, 'thumb lg')}<div>
              <p>${P.art?.src ? `<code>${esc(P.art.src)}</code>` : '<span class="muted">Sin foto: la web dibuja una ilustración con la tela elegida.</span>'}</p>
              ${P.art?.mask ? '<p class="hint">Esta foto tiene máscara de tela: la web la «viste» con la tela elegida. Si la cambias por otra, la vista previa mostrará la foto tal cual (hasta preparar su máscara).</p>' : ''}
              <p class="actions"><button class="btn" id="art-pick">${P.art?.src ? 'Cambiar foto' : 'Añadir foto'}</button>${P.art ? '<button class="btn danger" id="art-del">Quitar foto</button>' : ''}</p>
              <div class="checks">${check('noPreview', 'Enseñar la foto tal cual (sin pintar la tela ni el bordado)')}</div>
            </div></div>
          </div>
          <div class="card"><h2>Fotos reales adicionales <small>(botón «Foto real»: exterior, interior…)</small></h2><div id="real"></div></div>
          <div class="card"><h2>Modelos <small>(diseños diferentes de la misma pieza)</small></h2><div id="models"></div></div>
        </div>

        <div data-pane="en" hidden>
          <div class="card"><p class="hint">Si un texto se deja vacío, la versión inglesa de la web muestra el texto en español.</p><div class="form-grid">
            <label class="full">Name<input data-en="name" value="${esc(EN.name ?? '')}" placeholder="${esc(P.name)}"></label>
            <label class="full">Short<input data-en="short" value="${esc(EN.short ?? '')}" placeholder="${esc(P.short)}"></label>
            <label class="full">Description<textarea data-en="description" rows="5" placeholder="${esc(P.description)}">${esc(EN.description ?? '')}</textarea></label>
            ${P.priceNote ? `<label class="full">Price note<input data-en="priceNote" value="${esc(EN.priceNote ?? '')}" placeholder="${esc(P.priceNote)}"></label>` : ''}
          </div></div>
          <div class="card"><h2>Technical sheet</h2><div id="dims-en"></div></div>
        </div>

        <div data-pane="json" hidden>
          <div class="card"><h2>Producto completo (JSON)</h2>
            <p class="hint">Aquí están todos los campos, incluidos los de la ilustración (<code>shape</code>) y de la foto (<code>art</code>: máscaras, zona del bordado…). Edita con cuidado y pulsa «Aplicar».</p>
            <textarea class="code" id="json">${esc(JSON.stringify(P, null, 2))}</textarea>
            <p class="actions"><button class="btn" id="json-apply">Aplicar JSON</button></p>
          </div>
        </div>`;

      const pairs = (rows) => rows.map(([k, v]) => ({ k, v }));
      P.dims ??= [];
      const dims = pairs(P.dims);
      listEditor($('#dims', el), { items: dims, columns: [{ key: 'k', label: 'Dato', width: 160 }, { key: 'v', label: 'Valor', width: 260 }], newItem: () => ({ k: '', v: '' }), onChange: () => { P.dims = dims.map((d) => [d.k || '', d.v || '']); changed(); } });
      const dimsEn = P.dims.map((d, i) => ({ es: `${d[0]}: ${d[1]}`, k: EN.dims?.[i]?.[0] ?? '', v: EN.dims?.[i]?.[1] ?? '' }));
      listEditor($('#dims-en', el), { items: dimsEn, columns: [{ key: 'es', label: 'Español', width: 200 }, { key: 'k', label: 'Label', width: 140 }, { key: 'v', label: 'Value', width: 220 }], newItem: () => ({ es: '', k: '', v: '' }), onChange: () => { EN.dims = dimsEn.map((d) => [d.k || '', d.v || '']); if (EN.dims.every((d) => !d[0] && !d[1])) delete EN.dims; changed(); } });
      const slots = clone(P.slots || []);
      listEditor($('#slots', el), { items: slots, columns: [{ key: 'id', label: 'Id', width: 100 }, { key: 'label', label: 'Nombre en la web', width: 200 }], newItem: () => ({ id: '', label: 'Tela ' }), onChange: () => { if (slots.length) P.slots = slots.map(({ _new, ...s }) => s); else delete P.slots; changed(); } });
      const real = (P.realPhotos || []).map((src) => ({ src }));
      listEditor($('#real', el), { items: real, folder: 'productos', columns: [{ key: 'src', label: 'Foto', type: 'image' }, { key: 'src', label: 'Ruta', width: 320 }], newItem: () => ({ src: '' }), onChange: () => { const l = real.map((r) => r.src).filter(Boolean); if (l.length) P.realPhotos = l; else delete P.realPhotos; changed(); } });
      const models = clone(P.models || []);
      listEditor($('#models', el), { items: models, folder: 'productos', columns: [{ key: 'photo', label: 'Foto', type: 'image' }, { key: 'id', label: 'Id', width: 90 }, { key: 'name', label: 'Nombre', width: 180 }], newItem: () => ({ id: '', name: 'Modelo ', photo: '' }), onChange: () => { if (models.length) P.models = models.map(({ _new, ...m }) => m); else delete P.models; changed(); } });

      $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
        $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === b));
        $$('[data-pane]', el).forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
        if (b.dataset.tab === 'json') $('#json', el).value = JSON.stringify(P, null, 2);
        activeTab = b.dataset.tab;
      }));
      if (activeTab !== 'main') $(`[data-tab="${activeTab}"]`, el).click();

      $('#art-pick', el).addEventListener('click', async () => {
        const s = await pickImage({ folder: 'productos' });
        if (!s) return;
        const size = await imageSize(s);
        const prevEmb = P.art?.emb;
        P.art = { src: s, w: size?.w || 900, h: size?.h || 1200 };
        if (prevEmb && size && src?.art && src.art.w === size.w && src.art.h === size.h) P.art.emb = prevEmb;
        changed(); render();
      });
      $('#art-del', el)?.addEventListener('click', () => { delete P.art; changed(); render(); });
      $('#json-apply', el).addEventListener('click', () => {
        try {
          const v = JSON.parse($('#json', el).value);
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Debe ser un objeto { … }');
          if (!isNew && v.id !== P.id) throw new Error('El identificador no se puede cambiar');
          Object.keys(P).forEach((k) => delete P[k]);
          Object.assign(P, v);
          changed(); render(); toast('JSON aplicado (falta guardar)');
        } catch (e) { toast('JSON no válido: ' + e.message, true); }
      });
    }
    let activeTab = 'main';
    const changed = () => setDirty(true);

    el.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.f) {
        const k = t.dataset.f;
        const num = ['price', 'packOf', 'embPrice', 'embMax', 'maxThreads'].includes(k);
        const v = num ? (t.value === '' ? undefined : Number(t.value)) : t.value;
        if (v === undefined || (v === '' && k !== 'name' && k !== 'short' && k !== 'description')) delete P[k]; else P[k] = v;
        if (k === 'name' && isNew && !idTouched) { P.id = slug(t.value); const idEl = $('[data-f="id"]', el); if (idEl) idEl.value = P.id; }
        if (k === 'id') idTouched = true;
        if (k === 'collection') { P.line = C.data.collections.find((c) => c.id === P.collection)?.lines[0]?.id; render(); }
        changed();
      } else if (t.dataset.en) {
        if (t.value.trim()) EN[t.dataset.en] = t.value; else delete EN[t.dataset.en];
        changed();
      }
    });
    el.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.b) { if (t.checked) P[t.dataset.b] = true; else delete P[t.dataset.b]; changed(); }
      else if (t.matches('[data-emb]')) { P.embroidery = t.value === 'false' ? false : t.value; changed(); render(); }
      else if (t.matches('[data-ruffle]')) { if (t.checked) P.ruffle = 'optional'; else delete P.ruffle; changed(); }
      else if (t.matches('[data-nocharms]')) { if (t.checked) P.charms = false; else delete P.charms; changed(); }
      else if (t.dataset.ribbon) {
        const set = new Set(P.ribbon || []);
        if (t.checked) set.add(t.dataset.ribbon); else set.delete(t.dataset.ribbon);
        if (set.size) P.ribbon = [...set]; else delete P.ribbon;
        changed();
      }
    });
    let idTouched = !!copyOf;

    $('#save').addEventListener('click', async () => {
      if (!P.name?.trim()) return toast('Falta el nombre', true);
      if (!/^[a-z0-9][a-z0-9-]*$/.test(P.id || '')) return toast('El identificador solo puede tener minúsculas, números y guiones', true);
      if (isNew && C.data.products.some((p) => p.id === P.id)) return toast('Ya existe un producto con ese identificador', true);
      if (typeof P.price !== 'number') return toast('Falta el precio', true);
      const prods = clone(C.data.products);
      if (isNew) {
        const after = copyOf ? prods.findIndex((p) => p.id === copyOf) : -1;
        if (after >= 0) prods.splice(after + 1, 0, P); else prods.push(P);
      } else prods[prods.findIndex((p) => p.id === id)] = P;
      const en = clone(enProducts());
      if (Object.keys(EN).length) en[P.id] = EN; else delete en[P.id];
      const ok = await save([{ path: ['data', 'products'], value: prods }, { path: ['i18n', 'data', 'en', 'products'], value: en }], `${isNew ? 'Creado' : 'Editado'} el producto «${P.name}»`);
      if (ok && isNew) location.hash = `#/productos/${encodeURIComponent(P.id)}`;
      else if (ok) $('#page-title').textContent = P.name;
    });
    render();
  }

  /* ===================== COLECCIONES ===================== */
  views.colecciones = async (el) => {
    const cols = clone(C.data.collections);
    const enC = clone(C.i18n?.data?.en?.collections || {});
    const enL = clone(C.i18n?.data?.en?.lines || {});
    const photos = clone(C.config.photos || {});
    actions(saveBar());
    const changed = () => setDirty(true);

    function render() {
      el.innerHTML = cols.map((c, i) => {
        const count = C.data.products.filter((p) => p.collection === c.id).length;
        return `<div class="card" data-c="${i}">
          <h2><span>${esc(c.name || 'Nueva colección')} <small>· ${count} productos</small></span>
            <span class="actions"><button class="btn small icon" data-cact="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn small icon" data-cact="down" ${i === cols.length - 1 ? 'disabled' : ''}>↓</button><button class="btn small danger" data-cact="del">Eliminar</button></span></h2>
          <div class="form-grid">
            <label>Nombre<input data-cf="name" value="${esc(c.name)}"></label>
            <label>Identificador<input data-cf="id" value="${esc(c.id)}" ${count ? 'readonly title="Tiene productos: no se puede cambiar"' : ''}></label>
            <label class="full">Frase<input data-cf="tagline" value="${esc(c.tagline)}"></label>
            <label class="full">Introducción<textarea data-cf="intro" rows="3">${esc(c.intro)}</textarea></label>
            <label class="full">Tagline (EN)<input data-cen="tagline" value="${esc(enC[c.id]?.tagline ?? '')}" placeholder="${esc(c.tagline)}"></label>
            <label class="full">Intro (EN)<textarea data-cen="intro" rows="3" placeholder="${esc(c.intro)}">${esc(enC[c.id]?.intro ?? '')}</textarea></label>
            <div class="full img-field">${thumb(photos[c.id])}<button class="btn small" data-cact="photo">Imagen de la colección</button>${photos[c.id] ? '<button class="btn small danger" data-cact="nophoto">Quitar</button>' : ''}</div>
          </div>
          <h3 style="margin-top:16px">Líneas</h3>
          <div data-lines="${i}"></div>
        </div>`;
      }).join('') + '<p><button class="btn" id="add-col">+ Nueva colección</button></p>';

      cols.forEach((c, i) => {
        const items = c.lines.map((l) => ({ ...l, _enName: enL[l.id]?.name ?? '', _enDesc: enL[l.id]?.desc ?? '' }));
        listEditor($(`[data-lines="${i}"]`, el), {
          items,
          columns: [{ key: 'name', label: 'Nombre', width: 170 }, { key: 'id', label: 'Id', width: 110 }, { key: 'desc', label: 'Descripción', width: 240 }, { key: '_enName', label: 'Name (EN)', width: 130 }, { key: '_enDesc', label: 'Desc. (EN)', width: 200 }, { key: 'comingSoon', label: 'Próximamente', type: 'checkbox' }],
          newItem: () => ({ id: '', name: '', desc: '' }),
          onChange: () => {
            c.lines = items.map(({ _enName, _enDesc, _new, ...l }) => {
              const e = {}; if (_enName) e.name = _enName; if (_enDesc) e.desc = _enDesc;
              if (l.id) { if (Object.keys(e).length) enL[l.id] = e; else delete enL[l.id]; }
              return l;
            });
            changed();
          },
        });
      });
      $('#add-col', el).addEventListener('click', () => { cols.push({ id: '', name: '', tagline: '', intro: '', lines: [] }); changed(); render(); });
    }
    el.addEventListener('input', (e) => {
      const card = e.target.closest('[data-c]'); if (!card) return;
      const c = cols[+card.dataset.c];
      if (e.target.dataset.cf) {
        const k = e.target.dataset.cf;
        c[k] = e.target.value;
        if (k === 'name' && !c._idTouched && !C.data.collections.some((x) => x.id === c.id)) { c.id = slug(e.target.value); $('[data-cf="id"]', card).value = c.id; }
        if (k === 'id') c._idTouched = true;
        changed();
      } else if (e.target.dataset.cen) {
        enC[c.id] ??= {};
        if (e.target.value.trim()) enC[c.id][e.target.dataset.cen] = e.target.value; else delete enC[c.id][e.target.dataset.cen];
        changed();
      }
    });
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-cact]'); if (!b) return;
      const i = +b.closest('[data-c]').dataset.c, c = cols[i];
      const act = b.dataset.cact;
      if (act === 'del') {
        if (C.data.products.some((p) => p.collection === c.id)) return toast('Esta colección tiene productos: muévelos o elimínalos antes.', true);
        if (!confirmBox(`¿Eliminar la colección «${c.name}»?`)) return;
        cols.splice(i, 1);
      }
      if (act === 'up') [cols[i - 1], cols[i]] = [cols[i], cols[i - 1]];
      if (act === 'down') [cols[i + 1], cols[i]] = [cols[i], cols[i + 1]];
      if (act === 'photo') { const s = await pickImage({ folder: 'colecciones' }); if (!s) return; photos[c.id] = s; }
      if (act === 'nophoto') delete photos[c.id];
      changed(); render();
    });
    $('#save').addEventListener('click', () => {
      const clean = cols.map(({ _idTouched, ...c }) => c);
      save([
        { path: ['data', 'collections'], value: clean },
        { path: ['i18n', 'data', 'en', 'collections'], value: enC },
        { path: ['i18n', 'data', 'en', 'lines'], value: enL },
        { path: ['config', 'photos'], value: photos },
      ], 'Editadas las colecciones');
    });
    render();
  };

  /* ===================== TELAS ===================== */
  const STATUS_OPTS = [['disponible', 'Disponible'], ['ultimos', 'Últimos metros'], ['agotada', 'Agotada']];
  views.telas = async (el, tab = 'fabrics') => {
    const TABS = { fabrics: ['Telas generales', 'fabrics'], sashFabrics: ['Telas de fajín', 'sashFabrics'] };
    if (!TABS[tab]) tab = 'fabrics';
    const [, enKey] = TABS[tab];
    const items = withEn(C.data[tab], C.i18n?.data?.en?.[enKey]);
    actions(saveBar());
    el.innerHTML = `<div class="tabs">${Object.entries(TABS).map(([k, [l]]) => `<button class="${k === tab ? 'active' : ''}" data-go="${k}">${l}</button>`).join('')}</div>
      <div class="card" id="list"></div>
      <p class="hint">Cada tela es una foto cuadrada, de frente y bien iluminada: la web la repite sobre las piezas. «Tamaño» = tamaño del estampado sobre la pieza (más pequeño = estampado más pequeño). «Tono» se usa mientras carga la foto.</p>`;
    $$('[data-go]', el).forEach((b) => b.addEventListener('click', () => { location.hash = `#/telas/${b.dataset.go}`; }));
    listEditor($('#list', el), {
      items, folder: 'telas',
      columns: [
        { key: 'tile', label: 'Foto', type: 'image' },
        { key: 'name', label: 'Nombre', width: 190 },
        { key: '_en', label: 'Nombre (EN)', width: 160 },
        { key: 'id', label: 'Id', width: 140 },
        { key: 'status', label: 'Estado', type: 'select', options: STATUS_OPTS },
        { key: 'tone', label: 'Tono', type: 'color' },
        { key: 'tileSize', label: 'Tamaño', type: 'number', width: 70 },
        ...(tab === 'sashFabrics' ? [{ key: 'reversible', label: 'Reversible', type: 'checkbox' }] : []),
      ],
      newItem: () => ({ id: '', name: '', status: 'disponible', tone: '#dddddd', tile: '', tileSize: 150 }),
      onChange: () => setDirty(true),
    });
    $('#save').addEventListener('click', () => {
      const { clean, en } = splitEn(items);
      if (clean.some((f) => !f.tile)) return toast('Todas las telas necesitan foto', true);
      save([{ path: ['data', tab], value: clean }, { path: ['i18n', 'data', 'en', enKey], value: en }], `Editadas las ${TABS[tab][0].toLowerCase()}`);
    });
  };

  /* ===================== COLORES, CINTAS Y CHARMS ===================== */
  views.opciones = async (el, tab = 'threadColors') => {
    const color = [{ key: 'hex', label: 'Color', type: 'color' }, { key: 'name', label: 'Nombre', width: 170 }, { key: '_en', label: 'Nombre (EN)', width: 150 }, { key: 'id', label: 'Id', width: 110 }];
    const ribbonTabs = Object.keys(C.data.ribbons || {}).map((g) => [`ribbon-${g}`, { label: `Cinta ${g}`, path: ['data', 'ribbons', g], en: ['ribbons', g], cols: color }]);
    const TABS = Object.fromEntries([
      ['threadColors', { label: 'Hilos de bordado', path: ['data', 'threadColors'], en: ['threads'], cols: color }],
      ['towelColors', { label: 'Toallas / rizo', path: ['data', 'towelColors'], en: ['towels'], cols: color }],
      ['biasColors', { label: 'Bies', path: ['data', 'biasColors'], en: ['bias'], cols: color }],
      ['zipperColors', { label: 'Cremalleras', path: ['data', 'zipperColors'], en: ['zippers'], cols: color }],
      ['zipPullers', { label: 'Cursores', path: ['data', 'zipPullers'], en: ['pullers'], cols: color }],
      ['handleColors', { label: 'Asas', path: ['data', 'handleColors'], en: ['handles'], cols: color }],
      ...ribbonTabs,
      ['charms', { label: 'Charms', path: ['data', 'charms'], en: ['charms'], cols: [{ key: 'name', label: 'Nombre', width: 200 }, { key: '_en', label: 'Nombre (EN)', width: 170 }, { key: 'id', label: 'Id', width: 100 }, { key: 'price', label: 'Precio €', type: 'number', width: 70 }, { key: 'icon', label: 'Icono', type: 'select', options: ['heart', 'star', 'moon', 'pearl', 'bow', 'pompom', 'letter', 'tag'].map((x) => [x, x]) }] }],
      ['embroideryFonts', { label: 'Letras del bordado', path: ['data', 'embroideryFonts'], en: ['fonts'], cols: [{ key: 'name', label: 'Nombre', width: 150 }, { key: '_en', label: 'Nombre (EN)', width: 130 }, { key: 'id', label: 'Id', width: 90 }, { key: 'css', label: 'Fuente (CSS)', width: 260 }, { key: 'scale', label: 'Escala', type: 'number', width: 70 }] }],
    ]);
    if (!TABS[tab]) tab = 'threadColors';
    const T = TABS[tab];
    const items = withEn(getIn(C, T.path), getIn(C.i18n?.data?.en || {}, T.en) || {});
    actions(saveBar());
    el.innerHTML = `<div class="tabs">${Object.entries(TABS).map(([k, t]) => `<button class="${k === tab ? 'active' : ''}" data-go="${k}">${esc(t.label)}</button>`).join('')}</div>
      <div class="card" id="list"></div>
      ${tab.startsWith('ribbon-') ? '<p class="hint">Para que un producto ofrezca este tipo de cinta, márcalo en el producto › Personalización › Cintas.</p>' : ''}
      <p class="card"><button class="btn small" id="new-ribbon">+ Nuevo tipo de cinta</button></p>`;
    $$('[data-go]', el).forEach((b) => b.addEventListener('click', () => { location.hash = `#/opciones/${b.dataset.go}`; }));
    $('#new-ribbon', el).addEventListener('click', async () => {
      const name = slug(prompt('Nombre del tipo de cinta (p. ej. «organza»):') || '');
      if (!name) return;
      if (C.data.ribbons?.[name]) return toast('Ya existe', true);
      if (await save([{ path: ['data', 'ribbons', name], value: [] }], `Nuevo tipo de cinta «${name}»`)) location.hash = `#/opciones/ribbon-${name}`;
    });
    listEditor($('#list', el), { items, columns: T.cols, newItem: () => (tab === 'charms' ? { id: '', name: '', price: 0, icon: 'heart' } : tab === 'embroideryFonts' ? { id: '', name: '', css: "'Comic Sans MS', cursive", scale: 0.82 } : { id: '', name: '', hex: '#ffffff' }), onChange: () => setDirty(true) });
    $('#save').addEventListener('click', () => {
      const { clean, en } = splitEn(items);
      save([{ path: T.path, value: clean }, { path: ['i18n', 'data', 'en', ...T.en], value: en }], `Editado: ${T.label}`);
    });
  };

  /* ===================== CONFIGURACIÓN ===================== */
  const CONFIG_LABELS = {
    brand: 'Nombre de la marca', orderEmail: 'Email que recibe encargos y mensajes', formEndpoint: 'Servicio de envío de formularios',
    contact: 'Contacto público', email: 'Email', whatsapp: 'WhatsApp (34600000000, vacío = oculto)', location: 'Ubicación',
    instagram: 'Instagram', user: 'Usuario (sin @)', feedUrl: 'URL del feed JSON (Behold.so)', posts: 'Publicaciones concretas (una URL por línea)',
    photos: 'Fotografías del sitio', hero: 'Portada', taller: 'Taller', telas: 'Telas',
    mostVisited: 'Artículo «más visitado» mientras no haya visitas', currency: 'Moneda',
    embroidery: 'Bordado', pricePerInitial: 'Precio por inicial (€)', maxInitials: 'Máximo de iniciales', namePriceIncluded: 'Nombre de bebé con bordado incluido',
    ruffles: 'Volantes', price: 'Precio (€)', pack: 'Descuento por pack', discountPercent: 'Descuento (%)', discountMode: 'Cómo se aplica',
    club: 'Club Detallarte', firstOrder: 'Primera compra', minTotal: 'Pedido mínimo (€)', minItems: 'Mínimo de piezas',
  };
  const label = (k) => CONFIG_LABELS[k] || k;

  views.configuracion = async (el) => {
    const cfg = clone(C.config);
    actions(saveBar());
    const productOpts = C.data.products.map((p) => [p.id, p.name]);
    function fieldFor(path, v) {
      const k = path[path.length - 1], p = esc(JSON.stringify(path));
      if (path[0] === 'photos') return `<div class="img-field">${thumb(v)}<input data-p="${p}" value="${esc(v)}"><button class="btn small" data-pick="${p}">Elegir</button></div>`;
      if (k === 'mostVisited') return `<select data-p="${p}">${productOpts.map(([id, n]) => `<option value="${esc(id)}" ${id === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
      if (k === 'discountMode') return `<select data-p="${p}"><option value="total" ${v === 'total' ? 'selected' : ''}>total</option><option value="cheapest" ${v === 'cheapest' ? 'selected' : ''}>al artículo más barato</option><option value="additional" ${v === 'additional' ? 'selected' : ''}>a todos menos el más caro</option>${!['total', 'cheapest', 'additional'].includes(v) ? `<option selected>${esc(v)}</option>` : ''}</select>`;
      if (typeof v === 'boolean') return `<input type="checkbox" data-p="${p}" data-t="bool" ${v ? 'checked' : ''}>`;
      if (typeof v === 'number') return `<input type="number" step="any" data-p="${p}" data-t="num" value="${v}">`;
      if (Array.isArray(v)) return `<textarea data-p="${p}" data-t="lines" rows="3">${esc(v.join('\n'))}</textarea>`;
      return `<input data-p="${p}" value="${esc(v)}">`;
    }
    function block(obj, path = []) {
      return Object.entries(obj).map(([k, v]) => {
        const pth = [...path, k];
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          return `<fieldset class="full"><legend>${esc(label(k))}</legend><div class="form-grid">${block(v, pth)}</div>
            ${k === 'photos' ? '<p class="hint full">Las imágenes de cada colección se cambian también desde Colecciones. Vacío = imagen provisional.</p>' : ''}</fieldset>`;
        }
        return `<label class="${Array.isArray(v) ? 'full' : ''}">${esc(label(k))}${fieldFor(pth, v)}</label>`;
      }).join('');
    }
    const render = () => { el.innerHTML = `<div class="card"><div class="form-grid">${block(cfg)}</div></div>
      <div class="card"><h2>Configuración completa (JSON)</h2><p class="hint">Para añadir opciones nuevas que la web necesite.</p><textarea class="code" id="json">${esc(JSON.stringify(cfg, null, 2))}</textarea><p><button class="btn" id="json-apply">Aplicar JSON</button></p></div>`; };
    el.addEventListener('input', (e) => {
      const t = e.target; if (!t.dataset.p) return;
      const path = JSON.parse(t.dataset.p);
      const v = t.dataset.t === 'bool' ? t.checked : t.dataset.t === 'num' ? Number(t.value) : t.dataset.t === 'lines' ? t.value.split('\n').map((s) => s.trim()).filter(Boolean) : t.value;
      setIn(cfg, path, v);
      setDirty(true);
    });
    el.addEventListener('click', async (e) => {
      if (e.target.id === 'json-apply') {
        try {
          const v = JSON.parse($('#json', el).value);
          Object.keys(cfg).forEach((k) => delete cfg[k]); Object.assign(cfg, v);
          setDirty(true); render(); toast('JSON aplicado (falta guardar)');
        } catch (err) { toast('JSON no válido: ' + err.message, true); }
        return;
      }
      const b = e.target.closest('[data-pick]'); if (!b) return;
      const s = await pickImage({ folder: 'taller' });
      if (s) { setIn(cfg, JSON.parse(b.dataset.pick), s); setDirty(true); render(); }
    });
    $('#save').addEventListener('click', () => save([{ path: ['config'], value: cfg }], 'Editada la configuración'));
    render();
  };

  /* ===================== TEXTOS EN INGLÉS ===================== */
  views.traducciones = async (el) => {
    const rows = Object.entries(C.i18n?.ui || {}).map(([es, en]) => ({ es, en }));
    actions(saveBar());
    el.innerHTML = `
      <div class="toolbar"><input type="search" id="q" placeholder="Buscar texto"><label class="inline"><input type="checkbox" id="empty"> Solo sin traducir</label><button class="btn" id="add">+ Añadir texto</button></div>
      <p class="hint">Textos de la interfaz de la web. La columna izquierda es el texto en español exactamente como está en la web; los huecos como <code>{pct}</code> o <code>{name}</code> deben mantenerse. Los textos del catálogo (productos, telas…) se traducen en su propia sección.</p>
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Español</th><th>Inglés</th><th></th></tr></thead><tbody id="rows"></tbody></table></div><p class="muted" id="count"></p></div>`;
    const LIMIT = 150;
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase(), onlyEmpty = $('#empty').checked;
      const list = rows.map((r, i) => ({ r, i })).filter(({ r }) => (!onlyEmpty || !r.en) && (!q || `${r.es} ${r.en}`.toLowerCase().includes(q)));
      $('#rows').innerHTML = list.slice(0, LIMIT).map(({ r, i }) => `<tr data-i="${i}"><td style="width:48%"><textarea data-k="es" rows="${Math.min(4, Math.ceil(r.es.length / 60) || 1)}">${esc(r.es)}</textarea></td><td><textarea data-k="en" rows="${Math.min(4, Math.ceil(r.es.length / 60) || 1)}">${esc(r.en)}</textarea></td><td><button class="btn small icon danger" data-del>✕</button></td></tr>`).join('');
      $('#count').textContent = `${list.length} textos${list.length > LIMIT ? ` (se muestran ${LIMIT}: usa el buscador)` : ''}`;
    };
    $('#q').addEventListener('input', draw);
    $('#empty').addEventListener('change', draw);
    $('#add').addEventListener('click', () => { rows.unshift({ es: '', en: '' }); $('#q').value = ''; draw(); setDirty(true); $('#rows textarea')?.focus(); });
    $('#rows').addEventListener('input', (e) => { const i = +e.target.closest('tr').dataset.i; rows[i][e.target.dataset.k] = e.target.value; setDirty(true); });
    $('#rows').addEventListener('click', (e) => { if (!e.target.closest('[data-del]')) return; rows.splice(+e.target.closest('tr').dataset.i, 1); setDirty(true); draw(); });
    $('#save').addEventListener('click', () => {
      const ui = {};
      for (const r of rows) if (r.es.trim()) ui[r.es] = r.en;
      save([{ path: ['i18n', 'ui'], value: ui }], 'Editados los textos en inglés');
    });
    draw();
  };

  /* ===================== IMÁGENES ===================== */
  views.imagenes = async (el) => {
    let list = await api('GET', '/uploads');
    let folder = '';
    const used = new Set(webImages());
    el.innerHTML = `
      <div class="dropzone" id="drop">Arrastra aquí las fotos o <label class="link">elígelas<input type="file" id="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden></label>
        <p><label class="inline">Carpeta <select id="up-folder">${FOLDERS.map((f) => `<option>${f}</option>`).join('')}</select></label></p>
        <p class="hint">JPG, PNG, WebP o GIF. Las fotos grandes se reducen solas a 2000 px antes de subirlas.</p></div>
      <div class="toolbar"><select id="f"><option value="">Todas las carpetas</option>${FOLDERS.map((f) => `<option>${f}</option>`).join('')}</select></div>
      <div class="gallery" id="gal"></div>
      <div class="card" style="margin-top:20px"><h2>Imágenes que usa la web</h2><p class="hint">Fotos guardadas en la web (<code>assets/img/</code>) o aquí, que aparecen en productos, telas o configuración.</p><div class="gallery" id="web"></div></div>`;
    const draw = () => {
      const l = list.filter((u) => !folder || u.folder === folder);
      $('#gal').innerHTML = l.length ? l.map((u) => `<figure>${thumb(u.url, '')}<figcaption><span>${esc(u.folder)}/${esc(u.name)}</span><small>${Math.round(u.size / 1024)} KB${used.has(u.url) ? ' · <b>en uso</b>' : ''}</small>
        <span class="actions"><button class="btn small" data-copy="${esc(u.url)}">Copiar URL</button><button class="btn small danger" data-del="${esc(u.folder)}/${esc(u.name)}">✕</button></span></figcaption></figure>`).join('') : '<p class="muted">No hay imágenes subidas.</p>';
    };
    $('#web').innerHTML = [...used].map((s) => `<figure>${thumb(s, '')}<figcaption>${esc(s)}</figcaption></figure>`).join('');
    async function upload(files) {
      try {
        toast('Subiendo…');
        const r = await api('POST', '/uploads', await uploadForm($('#up-folder').value, files));
        toast(`${r.saved.length} imágenes subidas${r.rejected.length ? ` · rechazadas: ${r.rejected.join(', ')}` : ''}`, !!r.rejected.length);
        list = await api('GET', '/uploads'); draw();
      } catch (e) { toast(e.message, true); }
    }
    $('#file').addEventListener('change', (e) => upload(e.target.files));
    const drop = $('#drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files); });
    $('#f').addEventListener('change', (e) => { folder = e.target.value; draw(); });
    $('#gal').addEventListener('click', async (e) => {
      const c = e.target.closest('[data-copy]');
      if (c) { await navigator.clipboard?.writeText(c.dataset.copy); toast('URL copiada'); return; }
      const d = e.target.closest('[data-del]'); if (!d) return;
      const url = list.find((u) => `${u.folder}/${u.name}` === d.dataset.del)?.url;
      if (!confirmBox(used.has(url) ? 'Esta imagen se está usando en la web. ¿Eliminarla igualmente?' : '¿Eliminar esta imagen?')) return;
      try { await api('DELETE', `/uploads/${d.dataset.del}`); list = list.filter((u) => `${u.folder}/${u.name}` !== d.dataset.del); draw(); } catch (err) { toast(err.message, true); }
    });
    draw();
  };

  /* ===================== PUBLICAR Y COPIAS ===================== */
  views.publicar = async (el) => {
    const [backups, hist] = await Promise.all([api('GET', '/backups'), api('GET', '/history')]);
    const base = ME.publicUrl;
    el.innerHTML = `
      <div class="card"><h2>Conectar la web con este panel</h2>
        <p>Para que los cambios se vean en la web al momento, en <code>public/index.html</code> de la web cambia estas tres líneas:</p>
        <pre class="text">&lt;script src="${esc(base)}/js/config.js"&gt;&lt;/script&gt;
&lt;script src="${esc(base)}/js/data.js"&gt;&lt;/script&gt;
&lt;script src="${esc(base)}/js/i18n.js"&gt;&lt;/script&gt;</pre>
        <p class="hint">Si prefieres seguir publicando los archivos en la propia web, descárgalos aquí y sustituye los de <code>public/js/</code>.</p>
        <p class="actions"><a class="btn" href="/admin/api/download/config.js">Descargar config.js</a><a class="btn" href="/admin/api/download/data.js">Descargar data.js</a><a class="btn" href="/admin/api/download/i18n.js">Descargar i18n.js</a></p>
      </div>
      <div class="card"><h2>Exportar e importar</h2>
        <p class="actions"><a class="btn" href="/admin/api/export">Exportar todo el contenido (JSON)</a>
        <label class="btn">Importar contenido (JSON)<input type="file" id="imp" accept="application/json,.json" hidden></label></p>
        <p class="hint">Importar sustituye todo el contenido de la web (productos, telas, configuración y textos). Antes se guarda una copia automática.</p>
      </div>
      <div class="card"><h2>Copias de seguridad automáticas</h2>
        <p class="hint">Se guarda una copia antes de cada cambio (las 50 últimas).</p>
        ${backups.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Antes de…</th><th></th></tr></thead><tbody>
        ${backups.map((b) => `<tr><td>${date(b.createdAt)}</td><td>${esc(b.reason)}</td><td class="row-actions"><a class="btn small" href="/admin/api/backups/${encodeURIComponent(b.name)}">Descargar</a><button class="btn small" data-restore="${esc(b.name)}">Restaurar</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Todavía no hay copias.</p>'}
      </div>
      <div class="card"><h2>Historial de cambios</h2>
        ${hist.length ? `<ul class="list-plain">${hist.slice(0, 100).map((h) => `<li>${esc(h.what)} <small>· ${esc(h.user)} · ${date(h.at)}</small></li>`).join('')}</ul>` : '<p class="muted">Sin cambios.</p>'}
      </div>`;
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-restore]'); if (!b) return;
      if (!confirmBox('¿Restaurar esta copia? El contenido actual se guardará antes como otra copia.')) return;
      try { const r = await api('POST', `/backups/${encodeURIComponent(b.dataset.restore)}/restore`); await reloadContent(r.updatedAt); toast('Copia restaurada ✓'); route(); } catch (err) { toast(err.message, true); }
    });
    $('#imp').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        if (!confirmBox('¿Sustituir todo el contenido de la web por el del archivo?')) return;
        await api('POST', '/import', { content: j.content || j });
        await reloadContent(); toast('Contenido importado ✓'); route();
      } catch (err) { toast(err.message, true); }
    });
  };

  /* ===================== USUARIOS ===================== */
  views.usuarios = async (el) => {
    const u = await api('GET', '/users');
    el.innerHTML = `
      <div class="card"><h2>Usuarios del panel</h2><ul class="list-plain">
        ${u.envUser ? `<li><b>${esc(u.envUser)}</b> <span class="pill grey">variables de entorno</span> <small>La contraseña se cambia en el servidor (ADMIN_PASSWORD).</small></li>` : ''}
        ${u.users.map((x) => `<li><b>${esc(x.user)}</b> <small>· desde ${date(x.createdAt)}</small> ${x.user === ME.user ? '<span class="pill">tú</span>' : `<button class="btn small danger" data-del="${esc(x.user)}">Eliminar</button>`}</li>`).join('')}
      </ul></div>
      <div class="grid two">
        <form class="card" id="add"><h2>Añadir usuario</h2><div class="form-grid">
          <label>Usuario<input name="user" required autocomplete="off"></label>
          <label>Contraseña (mín. 10)<input name="password" type="password" minlength="10" required autocomplete="new-password"></label></div>
          <p><button class="btn primary">Añadir</button></p></form>
        ${u.users.some((x) => x.user === ME.user) ? `<form class="card" id="pw"><h2>Cambiar mi contraseña</h2>
          <label>Nueva contraseña (mín. 10)<input name="password" type="password" minlength="10" required autocomplete="new-password"></label>
          <p><button class="btn primary">Cambiar</button></p></form>` : ''}
      </div>`;
    $('#add').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('POST', '/users', Object.fromEntries(new FormData(e.target))); toast('Usuario añadido ✓'); route(); } catch (err) { toast(err.message, true); }
    });
    $('#pw')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('POST', '/users', { user: ME.user, password: new FormData(e.target).get('password') }); toast('Contraseña cambiada ✓'); e.target.reset(); } catch (err) { toast(err.message, true); }
    });
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del]'); if (!b) return;
      if (!confirmBox(`¿Eliminar el usuario ${b.dataset.del}?`)) return;
      try { await api('DELETE', `/users/${encodeURIComponent(b.dataset.del)}`); route(); } catch (err) { toast(err.message, true); }
    });
  };

  /* ===================== ARRANQUE ===================== */
  async function reloadContent() {
    const r = await api('GET', '/content');
    C = r.content; UPDATED = r.updatedAt;
  }

  function showLogin() {
    $('#app').hidden = true;
    $('#login').hidden = false;
    setDirty(false);
    $('#login-form [name=user]').focus();
  }

  async function start() {
    try {
      ME = await api('GET', '/me');
    } catch { showLogin(); return; }
    await reloadContent();
    $('#login').hidden = true;
    $('#app').hidden = false;
    $('#who').textContent = `Conectada como ${ME.user}`;
    if (ME.frontUrl) { const a = $('#front-link'); a.href = ME.frontUrl; a.hidden = false; }
    route();
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-error', e.target);
    err.textContent = '';
    try {
      await api('POST', '/login', Object.fromEntries(new FormData(e.target)));
      e.target.reset();
      start();
    } catch (ex) { err.textContent = ex.message; }
  });
  $('#logout').addEventListener('click', async () => {
    if (dirty && !confirmBox('Hay cambios sin guardar. ¿Cerrar sesión igualmente?')) return;
    await api('POST', '/logout').catch(() => {});
    showLogin();
  });
  $('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

  start();
})();
