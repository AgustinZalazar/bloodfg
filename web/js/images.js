// The pictures of a document: preparing and sending files, loading them for the canvas, embedding them in an export.
import { state, project, doc, apply, select, readOnly, sayReadOnly, notify, fail } from './store.js';
import { newId } from './tree.js';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'];
const MAX_SIDE = 2400;
const loaded = new Map(); // address -> the image, null when it cannot be shown, or the promise of either

/** Images belong to a project: this says whose are drawn from now on. */
let folder = '/assets/';
export const imagesFrom = path => { folder = path; };

export function loadImage(id) {
  const url = folder + id;
  if (!loaded.has(url)) {
    const img = new Image();
    img.src = url;
    loaded.set(url, img.decode().then(() => img, () => null).then(r => { loaded.set(url, r); return r; }));
  }
  return loaded.get(url);
}

/** Like CSS `center / cover` or `contain`. `outline` adds the shape of the node to the path. */
export function drawImage(ctx, img, r, fit, outline) {
  const s = Math[fit === 'contain' ? 'min' : 'max'](r.w / img.naturalWidth, r.h / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s;
  if (!(w > 0 && h > 0)) return;
  ctx.save();
  ctx.beginPath(); outline(); ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
  ctx.restore();
}

/** Decodes the file here and writes it again: smaller, upright and without the place where a photo was taken. */
async function prepare(file) {
  const img = await createImageBitmap(file), k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return new Promise((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('empty'))), 'image/webp', 0.9));
}

/** @returns the stored image `{ id, name, w, h }`, or null after telling the person why not */
export async function upload(file) {
  if (!TYPES.includes(file.type)) { notify('Solo se pueden usar imágenes PNG, JPEG, WebP, AVIF o GIF.', { bad: true }); return null; }
  let body;
  try { body = await prepare(file); } catch { notify('Esa imagen no se puede leer.', { bad: true }); return null; }
  try {
    const r = await (await fetch(`/api/images?p=${project}`, { method: 'POST', body, headers: { 'x-name': encodeURIComponent(file.name.slice(0, 120)) } })).json();
    if (r.ok) return r;
    fail(r.error);
  } catch { notify('No se pudo guardar la imagen.', { bad: true }); }
  return null;
}

export function chooseFile() {
  return new Promise(done => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = TYPES.join();
    input.addEventListener('change', () => done(input.files[0] || null));
    input.addEventListener('cancel', () => done(null));
    input.click();
  });
}

/** Files dropped or pasted on the canvas become rectangles with the picture. `spot(event)` says where. */
export function initImages(stage, { spot, middle }) {
  const files = t => [...(t?.files || [])];
  addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = stage.contains(e.target) ? 'copy' : 'none'; } });
  addEventListener('drop', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); // or the browser would leave the page to open the file
    if (stage.contains(e.target)) place(files(e.dataTransfer), spot(e));
  });
  addEventListener('paste', e => {
    const list = files(e.clipboardData);
    if (!list.length || e.clipboardData.getData('text/plain') || document.activeElement?.matches('input, textarea') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    place(list, { parent: '', at: { x: 0, y: 0 }, w: middle() });
  });
}

async function place(files, { parent, index, at, w }) {
  if (!files.length || !doc()) return;
  if (readOnly()) return sayReadOnly();
  const ops = [];
  for (const file of files.slice(0, 20)) {
    const im = await upload(file);
    if (!im) continue;
    const k = Math.min(1, 480 / Math.max(im.w, im.h)), W = Math.max(1, Math.round(im.w * k)), H = Math.max(1, Math.round(im.h * k)), shift = ops.length * 24;
    ops.push({ op: 'create', index, node: { id: newId(), type: 'rect', parent, name: im.name.replace(/\.\w+$/, '') || 'Imagen', image: im.id, fill: '', w: W, h: H, x: Math.round(w.x - at.x - W / 2 + shift), y: Math.round(w.y - at.y - H / 2 + shift) } });
  }
  if (!ops.length || state.view !== 'main') return;
  const r = await apply(ops, ops.length > 1 ? 'Poner imágenes' : 'Poner imagen');
  if (r.ok) select(ops.map(o => o.node.id));
}

/** The exported page uses `var(--img-<id>)`; here it gets the values. `read(path)` returns `{ type, base64 }` or null. */
export async function embedImages(html, read) {
  const ids = [...new Set([...html.matchAll(/var\(--img-([0-9a-f]{32}),none\)/g)].map(m => m[1]))], rules = [];
  for (const id of ids) {
    const f = await read(folder + id);
    if (f) rules.push(`--img-${id}:url(data:${f.type};base64,${f.base64})`);
  }
  return rules.length ? html.replace('</head>', () => `<style>\n:root{${rules.join(';\n')}}\n</style>\n</head>`) : html;
}
