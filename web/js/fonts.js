// The fonts that come with bloodfg (web/fonts): loading them for the canvas and embedding them in an export.
import { FONTS } from './fonts-data.js';
import { embedImages } from './images.js';

export { FONTS };
const byName = new Map(FONTS.map(f => [f.name, f]));
export const stack = name => (byName.has(name) ? `'${name}', ` : '') + 'Arial, Helvetica, sans-serif';

const faces = f => [400, 700].flatMap(weight => [['', f.latin], ['-ext', f.ext]].map(([part, range]) => ({ weight, range, file: `/fonts/${f.slug}-${weight}${part}.woff2` })));
const loaded = new Map(); // name -> true, or the promise of it

/** Loads a font the first time. `true` when it can already be used, otherwise a promise. */
export function load(name) {
  const f = byName.get(name);
  if (!f) return true;
  if (!loaded.has(name)) {
    loaded.set(name, Promise.all(faces(f).map(async ({ weight, range, file }) => {
      const face = new FontFace(name, `url(${file})`, { weight: String(weight), unicodeRange: range });
      document.fonts.add(await face.load());
    })).catch(e => console.warn(`Font ${name}:`, e.message)).then(() => { loaded.set(name, true); return true; }));
  }
  return loaded.get(name);
}

/** The exported page with its fonts and images inside, so it looks the same on any computer. `read(path)` returns `{ type, base64 }` or null. */
export async function embed(page, read) {
  const html = await embedImages(page, read);
  const used = FONTS.filter(f => html.includes(`font-family:'${f.name}'`)); // a text cannot contain this: its quotes are escaped
  if (!used.length) return html;
  const more = /[\u0100-\u024f\u1e00-\u1eff]/.test(html), rules = [];
  for (const f of used) for (const { weight, range, file } of faces(f)) {
    if (file.includes('-ext.') && !more) continue;
    rules.push(`@font-face{font-family:'${f.name}';font-weight:${weight};unicode-range:${range};src:url(data:font/woff2;base64,${(await read(file)).base64}) format('woff2')}`);
  }
  return html.replace('</head>', () => `<style>\n/* ${used.map(f => f.name).join(', ')}: SIL Open Font License 1.1, https://openfontlicense.org */\n${rules.join('\n')}\n</style>\n</head>`);
}
export async function readFile(file) {
  const r = await fetch(file);
  if (!r.ok) return null;
  const bytes = new Uint8Array(await r.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { type: r.headers.get('content-type'), base64: btoa(s) };
}
