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
