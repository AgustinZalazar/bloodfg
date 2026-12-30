// The canvas and the exported HTML must look the same. Both are drawn by an installed browser and
// compared pixel by pixel; edges may differ a little because each one smooths them its own way.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../../server/src/server.mjs';
import { EngineHost, loadWasmEngine } from '../../server/src/engine.mjs';
import { DesignRenderer, findBrowser } from '../../server/src/render.mjs';
import { FONTS, embed } from '../js/fonts.js';
import { decode, encode } from '../../server/test/png.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-parity-')), web = path.join(ROOT, 'web');
const PICTURE = 'c'.repeat(32), picture = encode(300, 200, (x, y) => (Math.hypot(x - 150, y - 100) < 60 ? [240, 200, 40] : [x * 0.8, 90, y])); // a disc on a soft background
const read = async f => (f.startsWith('/assets/') ? { type: 'image/png', base64: picture.toString('base64') } : { type: 'font/woff2', base64: fs.readFileSync(path.join(web, f)).toString('base64') });
const renderer = new DesignRenderer(web, id => (id === PICTURE ? { type: 'image/png', body: picture } : null)), create = await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));
const keep = process.env.PARITY_OUT; // a folder to look at the pictures
test.after(async () => { await renderer.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); });

const W = 700, H = 500;
/**
 * Draws the children of a 700x500 frame both ways and returns the share of pixels that clearly differ.
 * `drift`: rows that the text of a page may be off, because browsers round the ascent of a font there.
 */
async function compare(name, nodes, tokens = {}, drift = 0) {
  const engine = new EngineHost(create);
  const ops = [...Object.entries(tokens).map(([k, value]) => ({ op: 'token_set', name: k, value })), { op: 'create', node: { id: 'root', type: 'frame', w: W, h: H, fill: '#f4f1ea' } },
    ...nodes.map(n => ({ op: 'create', node: { parent: 'root', ...n } }))];
  const r = engine.call({ cmd: 'apply', ops });
  assert.ok(r.ok, r.error?.message);
  const doc = engine.call({ cmd: 'doc' }), res = engine.call({ cmd: 'resolve' }), html = path.join(dir, `${name}.html`), shot = path.join(dir, `${name}.png`);
  fs.writeFileSync(html, await embed(engine.call({ cmd: 'export_html', id: 'root' }).html, read));
  const [[canvas]] = await Promise.all([renderer.render(doc.nodes, res.nodes, 'root'), new Promise((ok, bad) => execFile(findBrowser(), [
    '--headless=new', '--no-first-run', '--hide-scrollbars', '--disable-lcd-text', '--force-device-scale-factor=2', `--user-data-dir=${path.join(dir, `profile-${name}`)}`, `--window-size=${W},${H}`, `--screenshot=${shot}`, pathToFileURL(html).href,
  ], { timeout: 30_000 }, e => (e && !fs.existsSync(shot) ? bad(e) : ok())))]);
  const a = decode(canvas.png), b = decode(fs.readFileSync(shot).toString('base64'));
  assert.deepEqual([a.w, a.h, canvas.scale], [W * 2, H * 2, 2]);
  if (keep) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, `${name}-canvas.png`), Buffer.from(canvas.png, 'base64')); fs.copyFileSync(shot, path.join(keep, `${name}-html.png`)); }
  let off = 0;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const p = a.px(x, y);
    let least = 255;
    for (let d = -drift; d <= drift && least > 48; d++) {
      const q = b.px(x, Math.min(b.h - 1, Math.max(0, y + d)));
      least = Math.min(least, Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2])));
    }
    if (least > 48) off++;
  }
  return off / (a.w * a.h);
}
const skip = !findBrowser() && 'no Chrome or Edge here';
const same = (name, nodes, tokens, most = 0.001, drift = 0) => test(`canvas and HTML look the same: ${name}`, { skip }, async () => {
  const off = await compare(name, nodes, tokens, drift);
  assert.ok(off <= most, `${(off * 100).toFixed(3)}% of the pixels differ`);
});

same('icons', [
  ...['search', 'house', 'settings', 'heart', 'calendar', 'shopping-cart', 'triangle-exclamation-point', 'ellipsis'].map((icon, i) => ({ type: 'icon', icon, x: 20 + i * 80, y: 20, w: 48, h: 48 })),
  { type: 'icon', icon: 'star', x: 20, y: 100, w: 160, h: 80, fill: '$c', strokeW: 1 }, { type: 'icon', icon: 'star', x: 200, y: 100, w: 80, h: 160, fill: '#0000ff80', strokeW: 3 },
  { id: 'b', type: 'frame', name: 'Button', x: 300, y: 100, w: 200, h: 48, layout: 'row', gap: 8, align: 'center', justify: 'center', fill: '#222222', radius: 8 },
  { type: 'icon', icon: 'plus', parent: 'b', fill: '#ffffff', w: 20, h: 20 }, { type: 'text', parent: 'b', text: 'Agregar', fill: '#ffffff' },
], { c: '#cc3300' });

same('gradients', [
  { type: 'rect', x: 20, y: 20, w: 200, h: 100, gradient: '135 #ff0000 #0000ff' }, { type: 'rect', x: 240, y: 20, w: 200, h: 100, radius: 20, gradient: '90 $a@20 #ffffff $a@80' },
  { type: 'ellipse', x: 460, y: 20, w: 200, h: 100, gradient: '-30 #00ff00 #222222' }, { type: 'rect', x: 20, y: 140, w: 100, h: 300, fill: '#ffcc00', gradient: '180 #ff000000 #0000ffff' },
  { type: 'rect', x: 140, y: 140, w: 300, h: 300, fill: '', gradient: '200 #000000cc@10 #ffffff00@70', stroke: '#222222', strokeW: 6 }, { type: 'rect', x: 460, y: 140, w: 200, h: 300, gradient: '0 #000000@50 #ffffff@50', opacity: 0.5 },
], { a: '#cc3300' });
same('shadows', [
  { type: 'rect', x: 40, y: 40, w: 160, h: 100, fill: '#ffffff', shadow: '0 8 24 0 #0000003f' }, { type: 'rect', x: 260, y: 40, w: 160, h: 100, radius: 24, fill: '#ffffff', shadow: '0 1 3 0 #0f172a40, 10 24 40 -8 #ff000080' },
  { type: 'ellipse', x: 480, y: 40, w: 160, h: 100, fill: '#ffffff', shadow: '-12 12 0 6 #0000ff' }, { type: 'rect', x: 40, y: 220, w: 160, h: 100, fill: '', stroke: '#222222', shadow: '0 0 30 10 #cc330099' },
  { id: 'clip', type: 'frame', x: 260, y: 220, w: 160, h: 120, radius: 20, fill: '#ddeeff' }, { type: 'rect', parent: 'clip', x: 30, y: 30, w: 100, h: 70, fill: '#ffffff', shadow: '0 10 40 10 #000000aa' },
  { type: 'rect', x: 480, y: 220, w: 160, h: 100, radius: 8, fill: '#ffffff80', opacity: 0.6, shadow: '20 20 10 0 #000000' }, { type: 'rect', x: 40, y: 400, w: 600, h: 20, radius: 10, fill: '#ffffff', shadow: '0 30 30 -10 #00000099' },
]);

same('images', [
  { type: 'rect', x: 20, y: 20, w: 300, h: 200, image: PICTURE }, { type: 'rect', x: 340, y: 20, w: 120, h: 200, radius: 24, image: PICTURE, stroke: '#222222', strokeW: 4 },
  { type: 'ellipse', x: 480, y: 20, w: 200, h: 200, image: PICTURE, opacity: 0.6 }, { type: 'rect', x: 20, y: 240, w: 200, h: 240, image: PICTURE, fit: 'contain', fill: '#ccddee', radius: 12 },
  { type: 'frame', x: 240, y: 240, w: 440, h: 240, radius: 30, image: PICTURE, gradient: '180 #00000000 #000000cc', shadow: '0 8 20 0 #00000066' },
], {}, 0.002);

const SAMPLE = 'Office fjord -> != 12:30 Ñandú “Łódź” café';
same('fonts', FONTS.flatMap(({ name }, i) => [
  { type: 'text', x: 20, y: 12 + i * 60, text: `${name}: ${SAMPLE}`, font: name, fontSize: 20 }, { type: 'text', x: 20, y: 40 + i * 60, text: SAMPLE, font: name, fontSize: 14, fontWeight: 700, sizeW: 'fixed', w: 640, textAlign: 'right' },
]), {}, 0.002, 1);

test('every character of every font is as wide in the engine as in the browser', { skip }, async () => {
  const engine = new EngineHost(create), texts = [];
  for (const { name, latin, ext } of FONTS) {
    const all = [...`${latin},${ext}`.matchAll(/U\+(\w+)(?:-(\w+))?/g)].flatMap(([, a, b = a]) => Array.from({ length: parseInt(b, 16) - parseInt(a, 16) + 1 }, (_, i) => String.fromCodePoint(parseInt(a, 16) + i)))
      .filter(c => !/[\s\p{M}\p{C}]/u.test(c));
    assert.ok(all.length > 300 && all.includes('ñ') && all.includes('ł') && all.includes('€'), name);
    for (const weight of [400, 700]) for (let i = 0; i < all.length; i += 12) texts.push({ font: name, weight, text: all.slice(i, i + 12).join('') });
    texts.push({ font: name, weight: 400, text: 'a Ж → ✓' });
  }
  const ids = [];
  for (let i = 0; i < texts.length; i += 400) {
    const r = engine.call({ cmd: 'apply', ops: texts.slice(i, i + 400).map(t => ({ op: 'create', node: { type: 'text', text: t.text, font: t.font, fontWeight: t.weight, fontSize: 40 } })) });
    assert.ok(r.ok, r.error?.message); ids.push(...r.ids);
  }
  const res = engine.call({ cmd: 'resolve' }).nodes, width = new Map(res.map(n => [n.id, n.w]));
  await renderer.render(engine.call({ cmd: 'doc' }).nodes, res); // loads the fonts
  const real = await (await renderer.page).evaluate(`(async () => {
    const { stack } = await import('/js/fonts.js'), x = document.createElement('canvas').getContext('2d');
    x.fontKerning = 'none'; x.textRendering = 'optimizeSpeed';
    return ${JSON.stringify(texts)}.map(t => { x.font = t.weight + ' 40px ' + stack(t.font); return x.measureText(t.text).width; });
  })()`);
  const wrong = texts.map((t, i) => ({ ...t, engine: width.get(ids[i]), browser: real[i] })).filter(t => t.text !== 'a Ж → ✓' && Math.abs(t.engine - t.browser) > 0.05);
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${texts.length} differ`);
});
