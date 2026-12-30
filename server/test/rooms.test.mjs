// Several projects open in one server: what happens in one stays in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { alive, bearer, client, gone, here, raw, serve, session } from './helpers.mjs';
import { encode } from './png.mjs';

const cli = path.join(here, 'fake-cli.mjs');
const adapter = {
  id: 'fake', name: 'Fake AI', bin: 'node', loginHint: 'x', models: [], tested: true,
  command: ({ resume, mcp, file }) => ({ args: [cli, '--mcp', file('mcp.json', JSON.stringify({ mcpServers: { bloodfg: mcp } })), ...(resume ? ['--resume', resume] : [])] }),
  parse: m => ({ session: [{ session: m.id }], text: [{ text: m.text }], tool: [{ tool: m.tool, input: m.input }], done: [{ done: true }], error: [{ error: m.error }] })[m.kind] ?? [],
};
const keeper = { ...adapter, id: 'keeper', say: p => JSON.stringify(p), command: i => ({ args: [...adapter.command(i).args, '--keep'] }) };
const frame = (id, target) => ({ cmd: 'apply', target, label: 'x', ops: [{ op: 'create', node: { id, type: 'frame' } }] });
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 5000) => { for (const end = Date.now() + ms; !f(); await wait(20)) if (Date.now() > end) throw new Error('Timed out: ' + what); };
/** A server with the projects A and B, and an editor of each. */
async function two(t, o) {
  const app = await serve(t, o), home = await client(t, app, '');
  const [a, b] = [app.project, (await home.manage({ cmd: 'create', name: 'B' })).project.id];
  return { app, home, a, b, inA: await client(t, app, a), inB: await client(t, app, b) };
}
const ids = async c => (await c.cmd({ cmd: 'doc' })).nodes.map(n => n.id);
const agents = c => c.seen.filter(m => m.t === 'agent' || m.t === 'changed' || m.t === 'drafts');

test('each address has its project, and nothing else is an address', async t => {
  const { app, a, b, inA, inB } = await two(t);
  await inA.cmd(frame('onlyA'));
  await inB.cmd(frame('onlyB'));
  assert.deepEqual([await ids(inA), await ids(inB)], [['onlyA'], ['onlyB']]);
  await inA.until(m => m.t === 'changed');
  assert.equal(agents(inB).length, 1, 'only its own change');
  const head = { host: '127.0.0.1:' + app.port, cookie: app.cookie }, get = async p => { const r = await raw(app.port, { path: p, headers: head }); return [r.status, r.headers.location ?? '']; };
  assert.deepEqual(await get('/p/' + a), [200, '']);
  assert.deepEqual(await get('/'), [200, '']);
  assert.deepEqual(await get('/index.html'), [302, '/']);
  for (const id of ['p0000000000ff', '..', 'x', '%2e%2e', a.toUpperCase(), a + '%00']) assert.deepEqual(await get('/p/' + id), [302, '/?falta'], id);
  for (const p of ['document.json', 'project.json', '../document.json', 'assets/', 'assets/..%2fdocument.json', 'assets/../document.json', 'assets/index.json', 'thumb']) assert.equal((await get(`/p/${a}/${p}`))[0], 404, p);
  const post = (p, body) => raw(app.port, { method: 'POST', path: p, headers: { ...head, origin: app.url }, body: JSON.stringify(body) }).then(r => JSON.parse(r.text));
  assert.equal((await post('/api/engine?p=' + b, { cmd: 'doc' })).nodes[0].id, 'onlyB');
  for (const q of ['', '?p=', '?p=..%2f' + a, '?p=p0000000000ff', '?p=__proto__']) {
    assert.equal((await post('/api/engine' + q, { cmd: 'doc' })).error.code, 'unknown_project', q);
    assert.equal((await post('/api/images' + q, {})).error.code, 'unknown_project', q);
    assert.equal((await post('/api/thumb' + q, {})).error.code, 'unknown_project', q);
  }
  const ws = p => new Promise(r => { const s = new WebSocket(app.url.replace('http', 'ws') + '/ws?p=' + p, { headers: { cookie: app.cookie, origin: app.url } }); s.on('open', () => { s.terminate(); r(101); }); s.on('unexpected-response', (_q, x) => { x.resume(); r(x.statusCode); }); s.on('error', () => {}); });
  assert.deepEqual(await Promise.all(['..', 'x', '..%2f' + a, a].map(ws)), [404, 404, 404, 101]);
  const lost = await client(t, app, 'p0000000000ff');
  assert.equal((await lost.cmd({ cmd: 'doc' })).error.code, 'unknown_project');
  const none = await client(t, app, '');
  for (const m of [{ t: 'cmd', req: { cmd: 'doc' } }, { t: 'talks' }, { t: 'agent_run' }, { t: 'agent_stop' }]) assert.equal((await none.send(m)).error.code, 'unknown_project', 'the start screen has no document');
});

test('a session works in its project and draft, and nowhere else', async t => {
  const { app, a, b, inA, inB } = await two(t);
  await inB.cmd(frame('inB'));
  const image = encode(3, 3, () => [1, 2, 3]);
  const up = await fetch(app.url + '/api/images?p=' + b, { method: 'POST', headers: { cookie: app.cookie, origin: app.url }, body: image }).then(r => r.json());
  const ask = body => fetch(app.url + '/api/mcp-session', { method: 'POST', headers: { cookie: app.cookie, origin: app.url }, body: JSON.stringify(body) }).then(r => r.json());
  const s = await ask({ project: a });
  assert.equal(s.project.id, a);
  for (const q of ['', '?p=' + b]) {
    const r = await fetch(app.url + '/api/engine' + q, { method: 'POST', headers: { authorization: 'Bearer ' + s.token }, body: JSON.stringify(frame('new' + q.length, s.draft)) }).then(x => x.json());
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.deepEqual(await ids(inB), ['inB']);
  assert.ok((await inA.cmd({ cmd: 'doc', target: s.draft })).nodes.length === 2, 'its address says another project, its token does not');
  // The same id of draft in both projects: the token still means the one of A.
  await inB.cmd({ cmd: 'draft_new', id: s.draft, label: 'same' });
  assert.equal((await bearer(app, s.token, frame('again', s.draft))).ok, true);
  assert.deepEqual((await inB.cmd({ cmd: 'doc', target: s.draft })).nodes.map(n => n.id), ['inB']);
  const steal = { cmd: 'apply', target: s.draft, label: 'x', ops: [{ op: 'create', node: { type: 'rect', image: up.id } }] };
  assert.equal((await bearer(app, s.token, steal)).error.code, 'bad_value', 'images of another project do not exist for it');
  const list = await fetch(app.url + '/api/images?p=' + b, { method: 'POST', headers: { authorization: 'Bearer ' + s.token } }).then(r => r.json());
  assert.deepEqual(list.images, []);
  for (const p of ['/api/projects', '/api/mcp-session', '/api/thumb?p=' + a]) assert.equal((await fetch(app.url + p, { method: 'POST', headers: { authorization: 'Bearer ' + s.token }, body: '{"cmd":"list"}' })).status, 404, p);
  await inA.manage({ cmd: 'trash', id: a });
  assert.equal((await bearer(app, s.token, { cmd: 'doc', target: s.draft })).status, 401, 'it ends when its project goes to the trash');
});

test('mcp-config chooses the project by name or id, and lists them if it cannot', async t => {
  const { app, home, a, b } = await two(t);
  const run = (...args) => new Promise(done => {
    const c = spawn(process.execPath, ['server/src/mcp-config.mjs', ...args], { env: { ...process.env, PORT: String(app.port) } });
    let out = '', err = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('close', code => done({ code, out, err }));
  });
  const env = r => JSON.parse(r.out).mcpServers.bloodfg.env;
  const [none, byName, byId, wrong] = await Promise.all([run(), run('b'), run(b), run('zzz')]);
  assert.equal(none.code, 1);
  assert.ok([a, b, 'Say which project', 'npm run mcp-config'].every(x => none.err.includes(x)), none.err);
  assert.equal(wrong.code, 1); assert.match(wrong.err, /no project "zzz"/);
  for (const r of [byName, byId]) {
    assert.equal(r.code, 0, r.err);
    assert.equal((await bearer(app, env(r).BLOODFG_TOKEN, frame('ext', env(r).BLOODFG_DRAFT))).ok, true);
    assert.ok(app.work.rooms.get(b).openDrafts().some(d => d.id === env(r).BLOODFG_DRAFT));
  }
  await home.manage({ cmd: 'create', name: 'B' });
  assert.match((await run('B')).err, /There are 2 projects called "B"/);
  assert.equal((await session(app)).error.code, 'unknown_project');
});

test('an AI goes on when the person leaves, is heard only in its project, and its talk comes back', async t => {
  const { app, home, a, b, inA, inB } = await two(t, { adapters: [adapter] });
  const r = await inA.send({ t: 'agent_run', provider: 'fake', prompt: 'stream' });
  assert.equal(r.ok, true, JSON.stringify(r));
  await inA.until(m => m.ev?.k === 'start');
  inA.ws.terminate(); // the person goes to another project
  await home.until(m => m.t === 'project' && m.id === a && m.project.working === 1);
  await home.until(m => m.t === 'project' && m.id === a && m.project.working === 0 && m.project.drafts === 1);
  assert.deepEqual(agents(inB), [], 'the other project heard nothing');
  assert.ok(!home.seen.some(m => m.t === 'agent'));
  const back = await client(t, app, a), { talks } = await back.send({ t: 'talks' });
  assert.equal(talks.length, 1);
  assert.equal(talks[0].draft, r.draft);
  assert.deepEqual(talks[0].items.map(i => i.prompt ?? i.ev.k), ['stream', 'start', 'tool', 'text', 'done']);
  assert.ok(talks[0].items.every(i => i.run === r.run && i.at > 0));
  assert.equal((await back.cmd({ cmd: 'draft_accept', id: r.draft })).ok, true);
  assert.deepEqual((await back.send({ t: 'talks' })).talks, []);
  assert.equal((await ids(back)).length, 3);
  assert.deepEqual([(await inB.send({ t: 'talks' })).talks, await ids(inB)], [[], []]);
  assert.ok(app.work.rooms.has(b));
});

test('the CLI that is ready before a request only serves the project it was started for', async t => {
  const { app, a, b, inA, inB } = await two(t, { adapters: [keeper] });
  const ask = async (c, prompt) => {
    const r = await c.send({ t: 'agent_run', provider: 'keeper', prompt });
    assert.ok(r.ok, JSON.stringify(r));
    await c.ended(r.run);
    const info = JSON.parse(c.seen.find(m => m.run === r.run && m.ev?.k === 'text').ev.text);
    return { ...r, pid: info.pid, env: JSON.parse(fs.readFileSync(info.args[info.args.indexOf('--mcp') + 1], 'utf8')).mcpServers.bloodfg.env };
  };
  await inA.send({ t: 'agent_warm', provider: 'keeper' });
  await until(() => app.work.rooms.get(a)?.agents.spare?.conv.worker, 'ready');
  const ready = app.work.rooms.get(a).agents.spare;
  const other = await ask(inB, 'one');
  assert.equal(app.work.rooms.get(a).agents.spare, ready, 'the request of B did not take it');
  assert.notEqual(other.draft, ready.draft);
  const mine = await ask(inA, 'one');
  assert.equal(mine.draft, ready.draft);
  assert.notEqual(mine.pid, other.pid);
  for (const [run, project] of [[mine, a], [other, b]]) {
    const s = app.work.session(run.env.BLOODFG_TOKEN);
    assert.deepEqual([s.project.id, s.draft, run.env.BLOODFG_DRAFT], [project, run.draft, run.draft]);
  }
  // It ends with its project.
  await inB.send({ t: 'agent_warm', provider: 'keeper' });
  await until(() => app.work.rooms.get(b).agents.spare?.conv.worker, 'ready in B');
  await inB.manage({ cmd: 'trash', id: b });
  assert.ok(await gone([other.pid]));
  assert.equal(app.work.session(other.env.BLOODFG_TOKEN), null);
  assert.ok(alive(mine.pid), 'the other project keeps its own');
});

test('an engine that breaks only takes its project with it', async t => {
  const { app, home, a, inA, inB } = await two(t, { adapters: [adapter] });
  await inA.cmd(frame('safeA')); await inB.cmd(frame('safeB'));
  await wait(500);
  const r = await inB.send({ t: 'agent_run', provider: 'fake', prompt: 'hang' });
  const pids = (await inB.until(m => m.run === r.run && m.ev?.k === 'text')).ev.text.match(/\d+/g).map(Number);
  await inB.cmd({ cmd: 'draft_new', id: 'mine', label: 'x' });
  const heard = inB.seen.length;
  assert.equal((await inA.cmd({ cmd: 'trap' })).error.code, 'engine_crash');
  await inA.until(m => m.t === 'error');
  assert.deepEqual(await ids(inA), ['safeA'], 'back to its last save');
  assert.deepEqual(await ids(inB), ['safeB']);
  assert.equal((await inB.cmd({ cmd: 'draft_list' })).drafts.length, 2);
  assert.ok(pids.every(alive), 'the AI of the other project goes on');
  assert.deepEqual(inB.seen.slice(heard).filter(m => m.t !== 'res' && !(m.t === 'project' && m.id === a)), []);
  assert.equal((await home.manage({ cmd: 'list' })).projects.length, 2);
  await inB.send({ t: 'agent_stop', run: r.run });
  assert.ok(await gone(pids));
  assert.ok(app.url);
});

test('a project that nobody uses is closed, saved with its drafts; one with a run or a page is not', async t => {
  const { app, a, b, inA, inB } = await two(t, { closeMs: 250, adapters: [adapter] }), { rooms } = app.work;
  await inA.cmd(frame('kept'));
  await wait(700);
  assert.ok(rooms.has(a), 'its page is open');
  await inA.cmd(frame('last'));
  inA.ws.terminate();
  await until(() => !rooms.has(a), 'closed');
  assert.deepEqual(JSON.parse(fs.readFileSync(app.file, 'utf8')).nodes.map(n => n.id), ['kept', 'last']);
  const back = await client(t, app, a);
  assert.deepEqual(await ids(back), ['kept', 'last'], 'and it opens again');
  await inB.cmd({ cmd: 'draft_new', id: 'd', label: 'x' });
  const r = await back.send({ t: 'agent_run', provider: 'fake', prompt: 'hang' });
  await back.until(m => m.ev?.k === 'text');
  inB.ws.terminate(); back.ws.terminate();
  await wait(900);
  assert.ok(!rooms.has(b), 'its draft is on the disk'); assert.equal(app.work.view(app.work.disk.get(b)).drafts, 1, 'and it is counted there');
  assert.ok(rooms.has(a), 'an AI is working');
  const again = await client(t, app, a);
  await again.send({ t: 'agent_stop', run: r.run });
  await again.ended(r.run);
  await again.cmd({ cmd: 'draft_discard', id: r.draft });
  (await client(t, app, b)).ws.terminate();
  const last = await client(t, app, b); assert.deepEqual((await last.cmd({ cmd: 'draft_list' })).drafts.map(d => d.id), ['d']);
  await last.cmd({ cmd: 'draft_discard', id: 'd' });
  last.ws.terminate(); again.ws.terminate();
  await until(() => !rooms.size, 'both closed');
});

test('the start screen hears what happens, and a trashed project tells its pages', async t => {
  const { home, b, inB } = await two(t);
  await inB.cmd({ cmd: 'draft_new', id: 'd', label: 'x' });
  await home.until(m => m.t === 'project' && m.id === b && m.project.drafts === 1);
  assert.equal((await home.manage({ cmd: 'trash', id: b })).ok, true);
  await inB.until(m => m.t === 'project' && m.id === b && m.project.trashed > 0);
  assert.equal((await inB.cmd(frame('late'))).error.code, 'project_trashed');
  await home.manage({ cmd: 'rename', id: b, name: 'Otro' });
  await inB.until(m => m.t === 'project' && m.project?.name === 'Otro');
  await home.manage({ cmd: 'erase', id: b });
  await inB.until(m => m.t === 'project' && m.id === b && m.project === null);
  assert.equal((await inB.cmd({ cmd: 'doc' })).error.code, 'unknown_project');
});
