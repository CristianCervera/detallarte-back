/**
 * Comprobaciones del contenido antes de guardarlo, para que un error en el
 * panel no deje la web sin funcionar.
 */
export const ORDER_STATUSES = ['nuevo', 'confirmado', 'en confección', 'listo', 'enviado', 'entregado', 'cancelado'];

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

export function validateContent(c) {
  const errors = [];
  const err = (m) => { if (errors.length < 20) errors.push(m); };
  if (!c || typeof c !== 'object') return ['Contenido vacío'];
  const { config, data, i18n } = c;
  if (!config || typeof config !== 'object' || Array.isArray(config)) err('La configuración no es válida');
  if (!i18n || typeof i18n !== 'object') err('Las traducciones no son válidas');
  if (!data || typeof data !== 'object') return [...errors, 'El catálogo no es válido'];

  const list = (name, { hex = false, required = true } = {}) => {
    const arr = data[name];
    if (arr === undefined && !required) return [];
    if (!Array.isArray(arr)) { err(`«${name}» debe ser una lista`); return []; }
    const seen = new Set();
    arr.forEach((x, i) => {
      if (!x || typeof x !== 'object') return err(`${name}: el elemento ${i + 1} no es válido`);
      if (typeof x.id !== 'string' || !ID.test(x.id)) err(`${name}: identificador no válido «${x.id ?? ''}» (solo minúsculas, números y guiones)`);
      else if (seen.has(x.id)) err(`${name}: el identificador «${x.id}» está repetido`);
      seen.add(x.id);
      if (!String(x.name ?? '').trim()) err(`${name}: falta el nombre de «${x.id}»`);
      if (hex && x.hex !== undefined && !HEX.test(x.hex)) err(`${name}: color no válido en «${x.id}»`);
    });
    return arr;
  };

  for (const n of ['fabrics', 'sashFabrics', 'charms']) list(n, { required: n !== 'sashFabrics' });
  for (const n of ['threadColors', 'towelColors', 'biasColors', 'zipperColors', 'zipPullers', 'handleColors']) list(n, { hex: true, required: false });
  if (data.ribbons !== undefined) {
    if (typeof data.ribbons !== 'object' || Array.isArray(data.ribbons)) err('«ribbons» no es válido');
    else for (const [k, arr] of Object.entries(data.ribbons)) {
      if (!Array.isArray(arr)) err(`Cintas «${k}»: debe ser una lista`);
      else arr.forEach((x) => { if (!x || !ID.test(x.id || '') || (x.hex && !HEX.test(x.hex))) err(`Cintas «${k}»: color no válido «${x?.id ?? ''}»`); });
    }
  }

  const collections = list('collections');
  const lines = new Map();
  for (const col of collections) {
    if (!Array.isArray(col.lines)) { err(`La colección «${col.name}» no tiene lista de líneas`); continue; }
    const seen = new Set();
    for (const l of col.lines) {
      if (!l || !ID.test(l.id || '')) err(`Colección «${col.name}»: línea con identificador no válido`);
      else if (seen.has(l.id)) err(`Colección «${col.name}»: la línea «${l.id}» está repetida`);
      else { seen.add(l.id); lines.set(`${col.id}/${l.id}`, true); }
    }
  }

  const products = list('products');
  for (const p of products) {
    if (!collections.some((c2) => c2.id === p.collection)) err(`Producto «${p.name}»: la colección «${p.collection ?? ''}» no existe`);
    else if (p.line && !lines.has(`${p.collection}/${p.line}`)) err(`Producto «${p.name}»: la línea «${p.line}» no existe en «${p.collection}»`);
    if (typeof p.price !== 'number' || !Number.isFinite(p.price) || p.price < 0) err(`Producto «${p.name}»: el precio debe ser un número`);
    if (p.dims !== undefined && (!Array.isArray(p.dims) || !p.dims.every((d) => Array.isArray(d) && d.length === 2))) err(`Producto «${p.name}»: la ficha técnica no es válida`);
  }
  return errors;
}
