// Generates everything the bundled fonts need, from an empty folder where the packages
// @fontsource/<slug> were extracted as <slug>/ (they are only read, nothing in them runs):
//   node scripts/make-fonts.mjs <folder>
// Writes web/fonts/*.woff2 (unchanged copies), web/js/fonts-data.js, engine/fonts.blood and
// licenses/fonts/*.txt. The advance widths come from the font files, so the engine measures
// what the browser draws; web/test/parity.test.mjs checks it against a real browser.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS = [
  ['Inter', 'inter'], ['DM Sans', 'dm-sans'], ['Space Grotesk', 'space-grotesk'], ['Bricolage Grotesque', 'bricolage-grotesque'],
  ['Fraunces', 'fraunces'], ['Playfair Display', 'playfair-display'], ['Lora', 'lora'], ['JetBrains Mono', 'jetbrains-mono'],
];
/** The characters with a width of their own: [first, past the last]. Any other one is drawn and measured in Arial. */
const BLOCKS = [[0x20, 0x250], [0x1E00, 0x1F00], [0x2010, 0x2050], [0x20A0, 0x20C0], [0x2100, 0x2130], [0x2190, 0x21A0], [0x2210, 0x2220]];
const SIZE = BLOCKS.reduce((n, [a, b]) => n + b - a, 0);
const NONE = 65535;
const UNIT = 256000; // a multiple of every unitsPerEm used, and of Arial's 2048
/** Drawn with no width whatever the font says. */
const INVISIBLE = new Set([0xAD]);

const TAGS = 'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.match(/.{4} ?/g).map(t => t.slice(0, 4));

/** The tables of a WOFF2 file that hold metrics, and which characters it has. */
function read(file) {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`${file} is not WOFF2`);
  let at = 48;
  const base128 = () => { let v = 0; for (let i = 0; i < 5; i++) { const c = b[at++]; v = v * 128 + (c & 127); if (!(c & 128)) return v; } throw new Error('bad number'); };
  const list = [];
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const flags = b[at++], tag = (flags & 63) === 63 ? b.toString('latin1', at, at += 4) : TAGS[flags & 63], version = flags >> 6;
    const size = base128(), changed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    list.push({ tag, changed, size: changed ? base128() : size });
  }
  const data = zlib.brotliDecompressSync(b.subarray(at, at + b.readUInt32BE(20))), t = {};
  let from = 0;
  for (const { tag, changed, size } of list) { t[tag] = data.subarray(from, from += size); t[tag].changed = changed; }
  const count = t.hhea.readUInt16BE(34), long = t.hmtx.changed ? 1 : 0; // the changed form: a byte of flags, then only the advances
  const advance = g => { const k = Math.min(g, count - 1); return long ? t.hmtx.readUInt16BE(1 + k * 2) : t.hmtx.readUInt16BE(k * 4); };
  const swap = t.GSUB ? substitutes(t.GSUB) : g => g;
  const typo = t['OS/2'].readUInt16BE(62) & 128;
  return {
    upem: t.head.readUInt16BE(18), advance, glyphs: new Map([...characters(t.cmap)].map(([c, g]) => [c, swap(g)])),
    ascent: typo ? t['OS/2'].readInt16BE(68) : t.hhea.readInt16BE(4), descent: -(typo ? t['OS/2'].readInt16BE(70) : t.hhea.readInt16BE(6)),
  };
}

/** The one-to-one glyph changes that a browser always makes, with ligatures and kerning off. Fraunces has some. */
function substitutes(g) {
  const u16 = at => g.readUInt16BE(at), list = at => Array.from({ length: u16(at) }, (_, i) => u16(at + 2 + i * 2));
  const scripts = u16(4), features = u16(6), lookups = u16(8), found = {};
  for (let i = 0; i < u16(scripts); i++) found[g.toString('latin1', scripts + 2 + i * 6, scripts + 6 + i * 6)] = scripts + u16(scripts + 6 + i * 6);
  const script = found.latn ?? found.DFLT;
  if (!script || !u16(script)) return x => x;
  const lang = script + u16(script), own = [u16(lang + 2), ...list(lang + 4)].filter(i => i !== 0xFFFF), use = new Set();
  for (const i of own) if (['rvrn', 'ccmp', 'rlig', 'rclt'].includes(g.toString('latin1', features + 2 + i * 6, features + 6 + i * 6))) for (const l of list(features + u16(features + 6 + i * 6) + 2)) use.add(l);
  const steps = [];
  for (const l of [...use].sort((a, b) => a - b)) {
    const at = lookups + u16(lookups + 2 + l * 2), step = new Map();
    for (let from of list(at + 4)) {
      let type = u16(at);
      from += at;
      if (type === 7) { type = u16(from + 2); from += g.readUInt32BE(from + 4); }
      if (type !== 1) continue;
      const cover = from + u16(from + 2), covered = [];
      if (u16(cover) === 1) covered.push(...list(cover + 2));
      else for (let r = 0; r < u16(cover + 2); r++) for (let x = u16(cover + 4 + r * 6); x <= u16(cover + 6 + r * 6); x++) covered.push(x);
      covered.forEach((x, k) => { if (!step.has(x)) step.set(x, u16(from) === 1 ? (x + u16(from + 4)) & 0xFFFF : u16(from + 6 + k * 2)); });
    }
    if (step.size) steps.push(step);
  }
  return x => steps.reduce((now, step) => step.get(now) ?? now, x);
}

function characters(c) {
  const map = new Map();
  for (let i = 0; i < c.readUInt16BE(2); i++) {
    const s = c.subarray(c.readUInt32BE(8 + i * 8)), format = s.readUInt16BE(0);
    if (format === 12) {
      for (let k = 0; k < s.readUInt32BE(12); k++) for (let a = s.readUInt32BE(16 + k * 12), z = s.readUInt32BE(20 + k * 12), g = s.readUInt32BE(24 + k * 12); a <= z; a++, g++) map.set(a, g);
    } else if (format === 4) {
      const n = s.readUInt16BE(6) / 2;
      for (let k = 0; k < n; k++) {
        const end = s.readUInt16BE(14 + k * 2), start = s.readUInt16BE(16 + n * 2 + k * 2), delta = s.readUInt16BE(16 + n * 4 + k * 2), spot = 16 + n * 6 + k * 2, off = s.readUInt16BE(spot);
        for (let a = start; a <= end && a < 0xFFFF; a++) {
          const raw = off ? s.readUInt16BE(spot + off + (a - start) * 2) : a, g = off && !raw ? 0 : (raw + delta) & 0xFFFF;
          if (g) map.set(a, g);
        }
      }
    }
  }
  return map;
}

const dir = path.resolve(process.argv[2]), out = path.join(ROOT, 'web/fonts'), legal = path.join(ROOT, 'licenses/fonts');
for (const d of [out, legal]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
const codes = BLOCKS.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));
/** `U+20-7E,U+A0` for CSS. */
const ranges = set => {
  const list = [];
  for (const c of [...set].sort((a, b) => a - b)) if (list.at(-1)?.[1] === c - 1) list.at(-1)[1] = c; else list.push([c, c]);
  const hex = v => v.toString(16).toUpperCase();
  return list.map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`)).join();
};
const widths = [], faces = [], data = [];
let version = '';
for (const [name, slug] of FONTS) {
  const pack = path.join(dir, slug), info = JSON.parse(fs.readFileSync(path.join(pack, 'package.json'), 'utf8'));
  const text = fs.readFileSync(path.join(pack, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n');
  if (info.license !== 'OFL-1.1' || !text.includes('SIL Open Font License, Version 1.1')) throw new Error(`${name}: check the license`);
  fs.writeFileSync(path.join(legal, `${slug}.txt`), text);
  version += `${version && ', '}${slug} ${info.version}`;
  const at = widths.length;
  let same, latin, ext;
  for (const weight of [400, 700]) {
    const files = ['latin', 'latin-ext'].map(set => path.join(pack, 'files', `${slug}-${set}-${weight}-normal.woff2`)), [a, b] = files.map(read);
    files.forEach((f, i) => fs.copyFileSync(f, path.join(out, `${slug}-${weight}${i ? '-ext' : ''}.woff2`)));
    const has = codes.filter(c => a.glyphs.has(c)), more = codes.filter(c => b.glyphs.has(c) && !a.glyphs.has(c));
    const now = JSON.stringify([a.upem, a.ascent, a.descent, b.upem, has, more]);
    if (a.upem !== b.upem || UNIT % a.upem || (same && same !== now)) throw new Error(`${name}: its files do not agree`);
    same = now; latin = has; ext = more;
    for (const c of codes) widths.push(INVISIBLE.has(c) ? 0 : a.glyphs.has(c) ? a.advance(a.glyphs.get(c)) : b.glyphs.has(c) ? b.advance(b.glyphs.get(c)) : NONE);
    if (weight === 400) faces.push(`        "${name}" => Face { at: ${at}, step: ${UNIT / a.upem}, unit: ${UNIT}.0, ascent: ${(a.ascent / a.upem).toFixed(6)}, descent: ${(a.descent / a.upem).toFixed(6)} }`);
  }
  data.push(`  { name: '${name}', slug: '${slug}', latin: '${ranges(latin)}', ext: '${ranges(ext)}' },`);
}

const rows = [];
for (let i = 0; i < widths.length; i += 24) rows.push(`    ${widths.slice(i, i + 24).join(', ')},`);
let before = 0;
const slots = BLOCKS.map(([a, b]) => { const s = `    if c >= 0x${a.toString(16)} && c < 0x${b.toString(16)} { return c - 0x${a.toString(16)} + ${before} }`; before += b - a; return s; });
fs.writeFileSync(path.join(ROOT, 'engine/fonts.blood'), `// Generated by scripts/make-fonts.mjs from the fonts in web/fonts (SIL Open Font License: see licenses/fonts).
namespace bloodfg

pub const FONT_NAMES: str = "${FONTS.map(f => f[0]).join(', ')}"

/// Metrics of a font. \`at\` is where its widths start in WIDTHS, regular and then bold; one font
/// unit is \`step\` of the \`unit\` parts of an em. Ascent and descent are in em.
pub struct Face { pub at: u64, pub step: u64, pub unit: f64, pub ascent: f64, pub descent: f64 }

/// \`.None\` for Arial and for names that are not in the set.
pub fn bundled(name: str) -> Option<Face> {
    .Some(match name {
${faces.join('\n')}
        _ => { return .None }
    })
}

priv fn slot(c: u32) -> u32 {
${slots.join('\n')}
    ${NONE}
}

/// Width of a character in \`face.unit\`, or \`.None\` when the font lacks it and Arial draws it.
pub fn Face.width(f: Face, c: u32, bold: bool) -> Option<u64> {
    let i = slot(c)
    if i == ${NONE} { return .None }
    let w = WIDTHS[f.at + i.to_u64() + (if bold { ${SIZE} } else { 0 })]
    if w == ${NONE} { .None } else { .Some(w.to_u64() * f.step) }
}

priv const WIDTHS: [u16; ${widths.length}] = [
${rows.join('\n')}
]
`);
fs.writeFileSync(path.join(ROOT, 'web/js/fonts-data.js'), `// Generated by scripts/make-fonts.mjs. The characters that each file of web/fonts draws; the rest are drawn in Arial.
export const FONTS = [
${data.join('\n')}
];
`);
console.log(`${FONTS.length} fonts, ${SIZE} characters each (${version})`);
