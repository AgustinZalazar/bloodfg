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
import { decode } from '../../server/test/png.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-parity-')), web = path.join(ROOT, 'web');
const renderer = new DesignRenderer(web), create = await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));
const keep = process.env.PARITY_OUT; // a folder to look at the pictures
test.after(async () => { await renderer.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); });

const W = 700, H = 500;
/** Draws the children of a 700x500 frame both ways and returns the share of pixels that clearly differ. */
async function compare(name, nodes, tokens = {}) {
  const engine = new EngineHost(create);
  const ops = [...Object.entries(tokens).map(([k, value]) => ({ op: 'token_set', name: k, value })), { op: 'create', node: { id: 'root', type: 'frame', w: W, h: H, fill: '#f4f1ea' } },
    ...nodes.map(n => ({ op: 'create', node: { parent: 'root', ...n } }))];
  const r = engine.call({ cmd: 'apply', ops });
  assert.ok(r.ok, r.error?.message);
  const doc = engine.call({ cmd: 'doc' }), res = engine.call({ cmd: 'resolve' }), html = path.join(dir, `${name}.html`), shot = path.join(dir, `${name}.png`);
  fs.writeFileSync(html, engine.call({ cmd: 'export_html', id: 'root' }).html);
  const [[canvas]] = await Promise.all([renderer.render(doc.nodes, res.nodes, 'root'), new Promise((ok, bad) => execFile(findBrowser(), [
    '--headless=new', '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2', `--user-data-dir=${path.join(dir, `profile-${name}`)}`, `--window-size=${W},${H}`, `--screenshot=${shot}`, pathToFileURL(html).href,
  ], { timeout: 30_000 }, e => (e && !fs.existsSync(shot) ? bad(e) : ok())))]);
  const a = decode(canvas.png), b = decode(fs.readFileSync(shot).toString('base64'));
  assert.deepEqual([a.w, a.h, canvas.scale], [W * 2, H * 2, 2]);
  if (keep) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, `${name}-canvas.png`), Buffer.from(canvas.png, 'base64')); fs.copyFileSync(shot, path.join(keep, `${name}-html.png`)); }
  let off = 0;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const p = a.px(x, y), q = b.px(x, y);
    if (Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2])) > 48) off++;
  }
  return off / (a.w * a.h);
}
const skip = !findBrowser() && 'no Chrome or Edge here';
const same = (name, nodes, tokens, most = 0.001) => test(`canvas and HTML look the same: ${name}`, { skip }, async () => {
  const off = await compare(name, nodes, tokens);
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
