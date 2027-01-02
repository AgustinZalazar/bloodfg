// The pictures of a project: files in its assets folder, named after a hash of their content. Only
// PNG, JPEG and WebP, recognized by their bytes and never by a name or a header.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fail } from './engine.mjs';

export const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_SIDE = 10_000, MAX_PIXELS = 40_000_000, MAX_IMAGES = 500, MAX_TOTAL = 500 * 1024 * 1024;
const ID = /^[0-9a-f]{32}$/;
/** @type {Record<string, string>} */
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** Format and size in pixels, or null. @param {Buffer} b @returns {{ ext: string, w: number, h: number } | null} */
export function sniff(b) {
  try {
    if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && b.toString('latin1', 12, 16) === 'IHDR') return { ext: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xFF && b[1] === 0xD8) {
      for (let at = 2; at < b.length;) {
        if (b[at] !== 0xFF) return null;
        const mark = b[at + 1];
        if (mark === 0xFF) { at++; continue; }
        if (mark >= 0xC0 && mark <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(mark)) return { ext: 'jpg', h: b.readUInt16BE(at + 5), w: b.readUInt16BE(at + 7) };
        if (mark === 0xD9 || mark === 0xDA) return null;
        at += 2 + b.readUInt16BE(at + 2);
      }
      return null;
    }
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const kind = b.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { ext: 'webp', w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
      if (kind === 'VP8L' && b[20] === 0x2F) { const v = b.readUInt32LE(21); return { ext: 'webp', w: (v & 0x3FFF) + 1, h: ((v >>> 14) & 0x3FFF) + 1 }; }
      if (kind === 'VP8 ') return { ext: 'webp', w: b.readUInt16LE(26) & 0x3FFF, h: b.readUInt16LE(28) & 0x3FFF };
    }
  } catch { /* cut short */ }
  return null;
}

/** @typedef {{ id: string, name: string, ext: string, w: number, h: number, bytes: number }} Image */
export class Assets {
  /** @param {string} dataDir */
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'assets');
    this.index = path.join(this.dir, 'index.json');
    /** @type {Map<string, Image>} */
    this.images = new Map();
    let names = {};
    try { names = JSON.parse(fs.readFileSync(this.index, 'utf8')); } catch { /* only the names are lost */ }
    // The files are the truth: whatever is not a good image of ours is ignored, and nothing is deleted.
    for (const f of fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []) {
      const [id, ext, more] = f.split('.');
      if (!ID.test(id) || !Object.hasOwn(TYPES, ext ?? '') || more !== undefined) continue;
      try {
        const file = fs.readFileSync(path.join(this.dir, f)), kind = sniff(file);
        if (kind?.ext === ext) this.images.set(id, { id, name: label(names?.[id]), ...kind, bytes: file.length });
      } catch { /* unreadable */ }
    }
  }

  /** @param {Buffer} bytes @param {unknown} name */
  add(bytes, name) {
    const kind = sniff(bytes);
    if (!kind) return fail('bad_value', 'That is not a PNG, JPEG or WebP image.');
    if (!(kind.w >= 1 && kind.h >= 1 && kind.w <= MAX_SIDE && kind.h <= MAX_SIDE && kind.w * kind.h <= MAX_PIXELS)) return fail('limit', `The image is ${kind.w}x${kind.h}; the limit is ${MAX_SIDE} px per side and ${MAX_PIXELS / 1e6} megapixels.`);
    const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32), old = this.images.get(id);
    if (old) return { ok: true, ...old };
    const total = [...this.images.values()].reduce((n, i) => n + i.bytes, 0);
    if (this.images.size >= MAX_IMAGES || total + bytes.length > MAX_TOTAL) return fail('limit', `The document already has its limit of ${MAX_IMAGES} images or ${MAX_TOTAL / 1048576} MB.`);
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, `${id}.${kind.ext}`);
    fs.writeFileSync(`${file}.tmp`, bytes);
    fs.renameSync(`${file}.tmp`, file);
    const image = { id, name: label(name), ...kind, bytes: bytes.length };
    this.images.set(id, image);
    fs.writeFileSync(this.index, JSON.stringify(Object.fromEntries([...this.images].map(([k, v]) => [k, v.name])), null, 1));
    return { ok: true, ...image };
  }

  /** @returns {Image[]} the newest last */
  list() { return [...this.images.values()]; }
  /** @param {string} id */
  has(id) { return this.images.has(id); }

  /** What an AI painted a picture with, to paint it again in other colors. It is only a help: without it, only that is lost. @param {string} id @param {any} recipe */
  keepRecipe(id, recipe) {
    if (!this.images.has(id)) return;
    try { fs.writeFileSync(path.join(this.dir, `${id}.paint.json`), JSON.stringify(recipe)); } catch (e) { console.error(/** @type {Error} */ (e).message); }
  }
  /** @param {unknown} id @returns {any} */
  recipe(id) {
    if (typeof id !== 'string' || !ID.test(id)) return null;
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.paint.json`), 'utf8')); } catch { return null; }
  }

  /** @param {string} id @returns {{ type: string, body: Buffer } | null} */
  read(id) {
    const i = this.images.get(id);
    try { return i ? { type: TYPES[i.ext], body: fs.readFileSync(path.join(this.dir, `${id}.${i.ext}`)) } : null; } catch { return null; }
  }
}
/** One image without reading the others, for a project that is not open. @param {string} projectDir @param {string} id @returns {{ type: string, body: Buffer } | null} */
export function readImage(projectDir, id) {
  if (!ID.test(id)) return null;
  for (const ext of Object.keys(TYPES)) {
    let body;
    try { body = fs.readFileSync(path.join(projectDir, 'assets', `${id}.${ext}`)); } catch { continue; }
    return sniff(body)?.ext === ext ? { type: TYPES[ext], body } : null;
  }
  return null;
}
const label = (/** @type {unknown} */ s) => (typeof s === 'string' ? s.replace(/[\p{C}]/gu, ' ').trim().slice(0, 120) : '') || 'image';

/** A sheet of thumbnails, numbered, as a document for the renderer. @param {Image[]} images */
export function sheet(images) {
  const base = { parent: '', stroke: '', strokeW: 0, radius: 0, opacity: 1, clipRect: null, fill: '#ffffff' };
  const res = images.flatMap((im, i) => {
    const x = (i % 4) * 320, y = Math.floor(i / 4) * 340;
    return [
      { ...base, id: `i${i}`, type: 'rect', name: '', x, y, w: 300, h: 300, image: im.id, fit: 'contain' },
      { ...base, id: `t${i}`, type: 'text', name: '', x, y: y + 302, w: 300, h: 26, fill: '#111111', fontSize: 20, fontWeight: 700, lines: [{ text: String(i + 1), x, y: y + 322 }] },
    ];
  });
  return { nodes: res.map(({ id, type, parent, name }) => ({ id, type, parent, name })), res };
}
