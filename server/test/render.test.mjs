import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { findBrowser, tilesFor } from '../src/render.mjs';
import { bearer, serve, session } from './helpers.mjs';

const wasm = { createEngine: undefined };
const skip = !findBrowser() && 'no Chrome or Edge here';
const look = async (app, token, body = {}) => (await fetch(app.url + '/api/render', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();

/** Pixels of an 8-bit RGB or RGBA PNG. */
export function decode(base64) {
  const b = Buffer.from(base64, 'base64');
  assert.equal(b.subarray(1, 4).toString(), 'PNG');
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = b[25] === 6 ? 4 : 3, idat = [];
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) if (b.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)));
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * n), row = w * n;
  for (let y = 0; y < h; y++) for (let i = 0; i < row; i++) {
    const f = raw[y * (row + 1)], a = i >= n ? px[y * row + i - n] : 0, u = y ? px[(y - 1) * row + i] : 0, c = y && i >= n ? px[(y - 1) * row + i - n] : 0;
    const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
    px[y * row + i] = raw[y * (row + 1) + 1 + i] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
  }
  return { w, h, at: (x, y) => '#' + px.subarray((y * w + x) * n, (y * w + x) * n + 3).toString('hex') };
}

// A temp folder of its own, so that what other tests leave there does not count.
const own = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-render-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = own;
test.after(() => fs.rmSync(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('a picture of the draft is what the canvas shows, and content stays data', { skip }, async t => {
  const app = await serve(t, wasm), s = await session(app);
  const evil = '</script><img src=x onerror="fetch(\'http://127.0.0.1:1/\')">${alert(1)}\'"`\u2028';
  assert.match((await look(app, s.token)).error.message, /empty/);
  assert.equal((await bearer(app, s.token, { cmd: 'apply', target: s.draft, ops: [
    { op: 'token_set', name: 'red', value: '#ff0000' },
    { op: 'create', node: { id: 'f', type: 'frame', name: evil, x: 50, y: 50, w: 200, h: 100, fill: '$red' } },
    { op: 'create', node: { id: 'r', type: 'rect', parent: 'f', x: 100, y: 0, w: 400, h: 50, fill: '#0000ff' } },
    { op: 'create', node: { id: 't', type: 'text', parent: 'f', text: evil, y: 60 } },
    { op: 'create', node: { id: 'h', type: 'rect', visible: false } },
  ] })).ok, true);
  const r = await look(app, s.token, { id: 'f' });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(r.images.length, 1);
  const p = decode(r.images[0].png);
  assert.deepEqual([p.w, p.h, p.at(20, 20), p.at(300, 20)], [400, 200, '#ff0000', '#0000ff']);
  const start = performance.now(), page = await look(app, s.token), again = performance.now() - start;
  const q = decode(page.images[0].png), z = page.images[0].scale;
  assert.equal(q.at(5, 5), '#b4b6b3'); assert.equal(q.at(Math.round(260 * z), Math.round(40 * z)), '#b4b6b3', 'the child is clipped');
  assert.ok(again < 3000, `a warm browser is quick: ${again} ms`);
  assert.match((await look(app, s.token, { id: 'h' })).error.message, /hidden/);
  assert.equal((await look(app, s.token, { id: 'zz' })).error.code, 'unknown_node');
  assert.equal((await look(app, 'nope')).error.code, 'unauthorized');
});

test('closing the server leaves no browser and no profile behind', { skip }, async t => {
  const mine = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('bloodfg-view-')), before = new Set(mine());
  const app = await serve(t, wasm), s = await session(app);
  await bearer(app, s.token, { cmd: 'apply', target: s.draft, ops: [{ op: 'create', node: { type: 'rect' } }] });
  assert.equal((await look(app, s.token)).ok, true);
  await app.close();
  assert.deepEqual(mine().filter(f => !before.has(f)), []);
});

test('without a browser the message says what to do', async t => {
  process.env.BLOODFG_BROWSER = ''; t.after(() => { delete process.env.BLOODFG_BROWSER; });
  const app = await serve(t, wasm), s = await session(app);
  await bearer(app, s.token, { cmd: 'apply', target: s.draft, ops: [{ op: 'create', node: { type: 'rect' } }] });
  const { error } = await look(app, s.token);
  assert.equal(error.code, 'no_picture'); assert.match(error.message, /neither Chrome nor Edge.*inspect_layout/);
});

test('a picture has a size limit', () => {
  const size = b => tilesFor({ x: 0, y: 0, ...b }).map(t => [Math.round(t.w * t.scale), Math.round(t.h * t.scale)]);
  assert.deepEqual(size({ w: 390, h: 844 }), [[693, 1500]]);
  assert.deepEqual(size({ w: 1440, h: 900 }), [[1400, 875]]);
  assert.equal(size({ w: 1440, h: 3600 }).length, 3);
  for (const b of [{ w: 1440, h: 90000 }, { w: 50000, h: 20 }, { w: 1e6, h: 1e6 }, { w: 1, h: 1 }]) {
    const l = size(b); assert.ok(l.length <= 3 && l.every(([w, h]) => w <= 1400 && h <= 1500), JSON.stringify([b, l]));
  }
});
