import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import WebSocket from 'ws';
import { bearer, client, raw, serve, session, tmp } from './helpers.mjs';
import { resolveStatic } from '../src/static.mjs';
import { loadWasmEngine } from '../src/engine.mjs';

const create = (id, target) => ({ cmd: 'apply', target, label: 'x', ops: [{ op: 'create', node: { id, type: 'frame' } }] });

test('Host, Origin and cookie are checked on HTTP', async t => {
  const app = await serve(t);
  const host = `127.0.0.1:${app.port}`;
  assert.equal((await raw(app.port, { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await raw(app.port, { headers: { host: '127.0.0.1:1' } })).status, 403);
  assert.equal((await raw(app.port, { headers: { host: `localhost:${app.port}` } })).status, 200);
  const page = await raw(app.port, { headers: { host } });
  assert.match(page.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const post = headers => raw(app.port, { method: 'POST', path: `/api/engine?p=${app.project}`, headers: { host, ...headers }, body: '{"cmd":"doc"}' });
  const { cookie } = app, origin = app.url;
  assert.equal((await post({ cookie })).status, 403, 'no Origin');
  assert.equal((await post({ cookie, origin: 'http://evil.example' })).status, 403);
  assert.equal((await post({ cookie, origin: 'null' })).status, 403);
  assert.equal((await post({ cookie, origin, host: 'evil.example' })).status, 403);
  assert.equal((await post({ origin })).status, 401, 'no cookie');
  assert.equal((await post({ origin, cookie: cookie.slice(0, -2) })).status, 401);
  assert.equal((await post({ authorization: 'Bearer nope' })).status, 401);
  assert.equal((await post({ authorization: `Bearer ${cookie.split('=')[1]}` })).status, 401, 'the browser token is not an agent token');
  assert.equal((await post({ cookie, origin })).status, 200);
});

test('Host, Origin and cookie are checked on WebSocket', async t => {
  const app = await serve(t);
  const open = headers => new Promise(r => {
    const ws = new WebSocket(app.url.replace('http', 'ws') + '/ws', { headers });
    ws.on('open', () => { ws.terminate(); r(101); });
    ws.on('unexpected-response', (_q, s) => { s.resume(); r(s.statusCode); }); ws.on('error', () => {});
  });
  const { cookie } = app, origin = app.url;
  assert.deepEqual(await Promise.all([open({ cookie, origin }), open({ cookie }), open({ cookie, origin: 'http://evil.example' }), open({ origin }), open({ cookie, origin, host: 'evil.example' })]), [101, 403, 403, 401, 403]);
});

test('a session token only reaches its own draft', async t => {
  const app = await serve(t);
  const a = await session(app), b = await session(app);
  assert.equal((await bearer(app, a.token, create('mine', a.draft))).ok, true);
  assert.equal((await bearer(app, a.token, { cmd: 'draft_diff', id: a.draft })).added[0], 'mine');
  for (const req of [
    create('no', 'main'), create('no', undefined), create('no', b.draft), create('no', [a.draft]), { cmd: 'doc' }, { cmd: 'doc', target: b.draft },
    { cmd: 'resolve', target: 'main' }, { cmd: 'export_html', target: 'main', id: 'x' }, { cmd: 'draft_diff', id: b.draft }, { cmd: 'draft_diff', id: b.draft, target: a.draft },
    ...['undo', 'redo', 'draft_new', 'draft_list', 'draft_accept', 'draft_discard', 'save', 'load', 'constructor'].map(cmd => ({ cmd, id: a.draft, target: a.draft })), null, [],
  ]) assert.equal((await bearer(app, a.token, req)).status, 403, JSON.stringify(req));
  const again = await fetch(app.url + '/api/mcp-session', { method: 'POST', headers: { authorization: `Bearer ${a.token}` } });
  assert.equal(again.status, 404, 'a session cannot create sessions');
  const c = await client(t, app);
  assert.deepEqual((await c.cmd({ cmd: 'doc' })).nodes, []);
  assert.equal((await c.cmd({ cmd: 'draft_accept', id: a.draft })).ok, true);
  assert.equal((await bearer(app, a.token, { cmd: 'doc', target: a.draft })).status, 401, 'ends with its draft');
});

test('static files cannot leave web/', async t => {
  const dir = tmp(), web = path.join(dir, 'web');
  fs.mkdirSync(web); fs.mkdirSync(path.join(dir, 'webx'));
  for (const f of ['secret.txt', 'webx/s.txt', 'web/home.html', 'web/index.html', 'web/.env', 'web/ok.js']) fs.writeFileSync(path.join(dir, f), 'x');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = await serve(t, { webDir: web });
  const get = async p => (await raw(app.port, { path: p, headers: { host: `127.0.0.1:${app.port}` } })).status;
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/..\\secret.txt', '/../webx/s.txt', '/.env', '/%00', '/%', '/ok.js::$DATA', '/C:/Windows/win.ini', '//127.0.0.1/c$/x', '/nope.js']) assert.equal(await get(p), 404, p);
  assert.equal(await get('/ok.js?v=1'), 200);
  fs.symlinkSync(path.join(dir, 'webx'), path.join(web, 'link'), 'junction');
  assert.equal(resolveStatic(web, '/link/s.txt'), null);
});

test('main is saved and comes back; drafts are not saved', async t => {
  const dataDir = tmp();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const one = await serve(t, { dataDir }), { file } = one;
  const c = await client(t, one);
  await c.cmd(create('kept'));
  assert.equal((await c.until(m => m.t === 'changed')).target, 'main');
  await new Promise(r => setTimeout(r, 600));
  assert.equal(JSON.parse(fs.readFileSync(file)).nodes[0].id, 'kept', 'debounced save');
  await c.cmd(create('late'));
  await one.close();
  assert.deepEqual(fs.readdirSync(dataDir), ['projects']); assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['document.json', 'project.json']);
  const two = await serve(t, { dataDir });
  assert.deepEqual((await (await client(t, two)).cmd({ cmd: 'doc' })).nodes.map(n => n.id), ['kept', 'late']);
  await two.close();
  fs.writeFileSync(file, '{broken');
  const three = await serve(t, { dataDir });
  const { error } = await (await client(t, three)).cmd({ cmd: 'doc' });
  assert.equal(error.code, 'project_damaged'); assert.match(error.message, /Cannot open the saved document/);
  await three.close();
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken', 'the file is left alone');
});

test('an engine crash is reported and main recovers', async t => {
  const app = await serve(t);
  const c = await client(t, app), other = await client(t, app);
  await c.cmd(create('safe'));
  await new Promise(r => setTimeout(r, 500));
  const s = await session(app);
  assert.equal((await c.cmd({ cmd: 'trap' })).error.code, 'engine_crash');
  assert.match((await other.until(m => m.t === 'error')).error.message, /restarted from the last save/);
  assert.deepEqual((await c.cmd({ cmd: 'doc' })).nodes.map(n => n.id), ['safe']);
  assert.deepEqual((await c.cmd({ cmd: 'draft_list' })).drafts.map(d => d.id), [s.draft], 'drafts too');
  assert.equal((await bearer(app, s.token, { cmd: 'doc', target: s.draft })).status, 200, 'an AI connected by hand goes on');
});

test('bad messages get an answer', async t => {
  const c = await client(t, await serve(t));
  for (const m of [{ t: 'cmd' }, { t: 'cmd', req: 'x' }, { t: 'what' }, { t: 'agent_stop' }, { t: 'agent_run', provider: 'zzz' }]) assert.equal((await c.send(m)).error.code, 'bad_request');
  c.ws.send('not json');
  await c.until(m => m.t === 'res' && m.rid === null);
});

test('without the wasm it stops with a clear message', async () => {
  await assert.rejects(loadWasmEngine(path.resolve('no-such-folder/engine.wasm')), /The engine is not built/);
  const r = spawnSync(process.execPath, ['server/src/mcp-config.mjs'], { env: { ...process.env, PORT: '45999' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bloodfg is not running/);
});
