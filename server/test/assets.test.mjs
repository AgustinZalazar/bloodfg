// Pictures of a document: what is accepted, who may read and add them, and what the AIs get.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startServer } from '../src/server.mjs';
import { loadWasmEngine } from '../src/engine.mjs';
import { sniff } from '../src/assets.mjs';
import { findBrowser } from '../src/render.mjs';
import { bearer, raw, serve, session, tmp } from './helpers.mjs';
import { decode, encode } from './png.mjs';

const createEngine = await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));
const red = encode(40, 20, () => [255, 0, 0]);
const add = async (app, body, headers = {}) => { const r = await fetch(app.url + `/api/images?p=${app.project}`, { method: 'POST', body, headers: { cookie: app.cookie, origin: app.url, 'x-name': encodeURIComponent('mi foto\n.png'), ...headers } }); return { status: r.status, ...await r.json() }; };

test('only real PNG, JPEG and WebP files, by their bytes', () => {
  assert.deepEqual(sniff(red), { ext: 'png', w: 40, h: 20 });
  const jpg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc400040000ffc00011080014002803012200021101031101', 'hex');
  assert.deepEqual(sniff(jpg), { ext: 'jpg', w: 40, h: 20 });
  const webp = (kind, hex) => { const b = Buffer.alloc(40); b.write('RIFF', 0); b.write(`WEBP${kind}`, 8); Buffer.from(hex, 'hex').copy(b, 20); return b; };
  assert.deepEqual(sniff(webp('VP8X', '10000000270000130000')), { ext: 'webp', w: 40, h: 20 });
  assert.deepEqual(sniff(webp('VP8 ', '0000009d012a28001400')), { ext: 'webp', w: 40, h: 20 });
  assert.deepEqual(sniff(webp('VP8L', '2f27c00400')), { ext: 'webp', w: 40, h: 20 });
  for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('<html><script>'), Buffer.from('GIF89a'), Buffer.alloc(0), red.subarray(0, 14), jpg.subarray(0, 12), Buffer.from([0xFF, 0xD8, 0xFF])]) assert.equal(sniff(bad), null);
});

test('adding and reading: only the editor page', async t => {
  const dataDir = tmp();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const app = await serve(t, { createEngine, dataDir });
  const one = await add(app, red);
  assert.ok(one.ok); assert.match(one.id, /^[0-9a-f]{32}$/); assert.deepEqual([one.w, one.h, one.name], [40, 20, 'mi foto .png']);
  assert.equal((await add(app, red)).id, one.id, 'the same file is stored once');
  assert.equal((await add(app, '<svg onload="x()"/>', { 'content-type': 'image/png' })).error.code, 'bad_value');
  const huge = Buffer.from(red); huge.writeUInt32BE(60_000, 16);
  assert.equal((await add(app, huge)).error.code, 'limit');
  assert.equal((await add(app, Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await add(app, red, { cookie: 'x=1' })).status, 401);
  assert.equal((await add(app, red, { origin: 'http://evil.example' })).status, 403);

  const own = `/p/${app.project}`, get = (p, headers = { cookie: app.cookie }) => raw(app.port, { path: own + p, headers: { host: `127.0.0.1:${app.port}`, ...headers } });
  const got = await get(`/assets/${one.id}`);
  assert.deepEqual([got.status, got.headers['content-type'], got.headers['x-content-type-options']], [200, 'image/png', 'nosniff']);
  assert.match(got.headers['content-security-policy'], /sandbox/);
  assert.equal((await get(`/assets/${one.id}`, {})).status, 404);
  for (const p of ['/assets/index.json', '/assets/../document.json', '/assets/..%2fdocument.json', `/assets/${one.id}.png`, '/assets/__proto__', '/assets/']) assert.equal((await get(p)).status, 404, p);

  fs.writeFileSync(path.join(dataDir, 'projects', app.project, 'assets', `${'a'.repeat(32)}.png`), '<html>'); // not an image: ignored, not deleted
  await app.close();
  const again = await startServer({ port: 0, createEngine, dataDir, adapters: [] });
  t.after(() => again.close());
  const cookie = (await fetch(again.url)).headers.getSetCookie()[0].split(';')[0];
  assert.equal((await fetch(`${again.url}${own}/assets/${one.id}`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${again.url}${own}/assets/${'a'.repeat(32)}`, { headers: { cookie } })).status, 404);
});

test('an AI sees the images and can only use those', { skip: !findBrowser() && 'no Chrome or Edge here' }, async t => {
  const app = await serve(t, { createEngine }), s = await session(app);
  const ask = async (where, body) => (await fetch(app.url + where, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: JSON.stringify(body) })).json();
  assert.deepEqual(await ask('/api/images', {}), { ok: true, images: [], picture: '' });
  const { id } = await add(app, red);
  const list = await ask('/api/images', {});
  assert.deepEqual(list.images, [{ id, name: 'mi foto .png', w: 40, h: 20 }]);
  const sheet = decode(list.picture);
  assert.equal(sheet.at(Math.round(sheet.w / 2), Math.round(sheet.h * 0.47)), '#ff0000');
  const draw = image => bearer(app, s.token, { cmd: 'apply', target: s.draft, ops: [{ op: 'create', node: { id: 'p', type: 'rect', w: 100, h: 100, image, fill: '' } }] });
  assert.match((await draw('b'.repeat(32))).error.message, /list_images/);
  assert.ok((await draw(id)).ok);
  const { images } = await ask('/api/render', { id: 'p' }), pic = decode(images[0].png);
  for (const [x, y] of [[2, 2], [pic.w - 3, pic.h - 3]]) assert.equal(pic.at(x, y), '#ff0000', 'cover fills the box');
});
