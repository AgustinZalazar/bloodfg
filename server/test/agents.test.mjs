import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { alive, client, gone, here, serve, tmp } from './helpers.mjs';
import { childEnv, findCommand } from '../src/proc.mjs';
import { loadAdapters } from '../src/adapters.mjs';
import { shortName, summarize } from '../src/summary.mjs';
import { describe, outline } from '../src/context.mjs';
import { ListReader, LivePreview } from '../src/live.mjs';
import { EngineHost, loadWasmEngine } from '../src/engine.mjs';

// "fakeai" is installed like npm does on Windows: a .cmd shim that must never be executed.
const bin = tmp(), signedOut = path.join(bin, 'signed-out');
if (process.platform === 'win32') {
  fs.symlinkSync(here, path.join(bin, 'pkg'), 'junction');
  fs.writeFileSync(path.join(bin, 'fakeai.cmd'), '@echo off\r\n"%dp0%\\node.exe"  "%dp0%\\pkg\\fake-cli.mjs" %*\r\n');
} else {
  fs.writeFileSync(path.join(bin, 'fakeai'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(here, 'fake-cli.mjs')}" "$@"\n`, { mode: 0o755 });
}
process.env.PATH = bin + path.delimiter + process.env.PATH;
process.env.ANTHROPIC_API_KEY = 'must-not-pass'; process.env.OPENAI_API_KEY = 'x'; process.env.GEMINI_API_KEY = 'x';
test.after(() => { try { fs.unlinkSync(path.join(bin, 'pkg')); } catch {} fs.rmSync(bin, { recursive: true, force: true }); });

export const adapter = {
  id: 'fake', name: 'Fake AI', bin: 'fakeai', loginHint: 'fakeai login', models: ['m1'], tested: true,
  checkLogin: async exec => (await exec(['login-status', signedOut])).code ? 'Fake AI is signed out.' : '',
  command: ({ model, resume, mcp, file }) => ({ args: ['--mcp', file('mcp.json', JSON.stringify({ mcpServers: { bloodfg: mcp } })), ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : [])] }),
  parse: m => ({ session: [{ session: m.id }], text: [{ text: m.text }], tool: [{ tool: m.tool, input: m.input }], done: [{ done: true }], error: [{ error: m.error }], phase: [{ phase: m.phase }], writing: [{ writing: m.tool }], json: [{ json: m.json }], written: [{ written: true }] })[m.kind] ?? [],
};
const setup = async (t, o) => { const app = await serve(t, { adapters: [adapter], ...o }); return { app, c: await client(t, app) }; };
const run = (c, prompt, more) => c.send({ t: 'agent_run', provider: 'fake', prompt, ...more });
const texts = (c, r) => c.seen.filter(m => m.run === r && m.ev.k === 'text').map(m => m.ev.text);

test('a run draws in its own draft through MCP, and the draft can be accepted', async t => {
  const { app, c } = await setup(t);
  assert.deepEqual((await c.send({ t: 'agents' })).providers, [{ id: 'fake', name: 'Fake AI', installed: true, version: '9.8.7', loginHint: 'fakeai login', models: ['m1'] }]);
  const r = await run(c, 'draw a card');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual((await c.ended(r.run)).ev, { k: 'done' });
  const kinds = c.seen.filter(m => m.t === 'agent').map(m => m.ev);
  assert.deepEqual(kinds, [{ k: 'start', provider: 'fake' }, { k: 'tool', name: 'create_nodes', summary: '1 node: From fake AI' }, { k: 'text', text: 'Hecho.' }, { k: 'done' }]);
  assert.ok(c.seen.findIndex(m => m.res?.run) < c.seen.findIndex(m => m.t === 'agent'), 'the response comes first');
  assert.deepEqual((await c.cmd({ cmd: 'doc' })).nodes, []);
  assert.equal((await c.cmd({ cmd: 'draft_accept', id: r.draft })).ok, true);
  assert.equal((await c.cmd({ cmd: 'doc' })).nodes[0].name, 'From fake AI');
  assert.ok(app.url);
});

for (const [prompt, final] of [['stream', 3], ['stream invalid', 0]]) test(`nodes show while the call is being written: ${prompt}`, async t => {
  const { app, c } = await setup(t, { createEngine: undefined });
  const r = await run(c, prompt);
  const first = await c.until(m => m.t === 'changed' && m.target === r.draft);
  const look = async cmd => c.cmd(cmd === 'draft_diff' ? { cmd, id: r.draft } : { cmd, target: r.draft });
  const early = await look('doc');
  assert.ok(early.nodes.length >= 1 && early.rev >= first.rev && early.rev % 1 > 0 && early.rev < 2, JSON.stringify([early.rev, first.rev]));
  assert.equal(early.nodes[0].name, 'Panel "}]{"');
  await c.until(m => m.ev?.k === 'progress' && m.ev.count === 4);
  const [full, res, diff] = await Promise.all([look('doc'), look('resolve'), look('draft_diff')]);
  assert.deepEqual(full.nodes.map(n => n.name), ['Panel "}]{"', 'T\\', 'Last']); assert.equal(full.nodes[1].text, '[{"x"}]');
  assert.equal(res.nodes.length, 3); assert.deepEqual(diff.added, full.nodes.map(n => n.id));
  assert.ok(full.rev > early.rev && full.rev < 2);
  await c.ended(r.run);
  const revs = c.seen.filter(m => m.t === 'changed' && m.target === r.draft).map(m => m.rev), end = await look('doc');
  assert.deepEqual(revs, [...revs].sort((a, b) => a - b), 'the editor always sees a newer revision');
  assert.equal(end.nodes.length, final); assert.equal(end.rev, revs.at(-1));
  assert.ok(!end.nodes.some(n => n.id.startsWith('live_')));
  assert.deepEqual((await c.cmd({ cmd: 'doc' })).nodes, []);
  const progress = c.seen.filter(m => m.ev?.k === 'progress').map(m => m.ev);
  assert.deepEqual(progress[0], { k: 'progress', phase: 'thinking' }); assert.deepEqual(progress[1], { k: 'progress', phase: 'tool', name: 'create_nodes', count: 0, last: '' });
  assert.equal(progress.at(-1).last, 'Last'); assert.ok(app.url);
});

test('a preview survives calls that land before, between or after their pieces', async () => {
  const create = await loadWasmEngine(path.resolve(here, '../../engine/dist/engine.wasm')), engine = new EngineHost(create), seen = [];
  const live = new LivePreview(engine, create, (_, rev) => seen.push(rev));
  engine.call({ cmd: 'draft_new', id: 'd' }); live.begin('d');
  const node = (id, parent = '') => ({ op: 'create', node: { id, type: 'frame', parent } });
  const names = () => live.answer({ cmd: 'doc', target: 'd' }).nodes.map(n => n.id).join();
  const land = ops => { assert.ok(engine.call({ cmd: 'apply', target: 'd', ops }).ok); live.landed('d', ops); };
  land([node('a')]); live.add('d', '1', [node('a')]); assert.equal(names(), 'a');
  live.add('d', '2', [node('b', 'a')]); live.add('d', '3', [node('c', 'b')]); assert.equal(names(), 'a,b,c');
  land([node('b', 'a'), node('b2', 'a')]); assert.equal(names(), 'a,b,c,b2');
  live.add('d', '2', [node('b2', 'a')]); live.add('d', '3', [node('e', 'b2')]); assert.equal(names(), 'a,b,c,b2,e');
  live.clear('d'); assert.equal(names(), 'a,b,b2');
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b)); assert.equal(live.answer({ cmd: 'doc', target: 'main' }), null);
  live.add('d', '4', Array.from({ length: 3000 }, () => node())); assert.equal(names(), 'a,b,b2', 'there is a limit');
  for (const bad of [null, 5, { op: 'create' }, { op: 'create', node: { type: 'zzz' } }]) live.add('d', '5', [bad ?? { op: 'create', node: null }]);
  assert.equal(names(), 'a,b,b2');
});

test('the list reader finds the elements in any split', () => {
  const nodes = [{ a: '}"]\\' }, { b: [{ c: 1 }], d: '\u00e1' }, {}], json = JSON.stringify({ other: [{ no: 1 }], x: { nodes: [{ no: 2 }] }, nodes, after: [{ no: 3 }] });
  for (const size of [1, 2, 5, json.length]) {
    const r = new ListReader('nodes'), got = [];
    for (let i = 0; i < json.length; i += size) got.push(...r.push(json.slice(i, i + size)));
    assert.deepEqual(got, nodes);
  }
});

test('clean environment, prompt by stdin, empty folder, and resume on the same draft', async t => {
  const { c } = await setup(t);
  const evil = 'env "& calc.exe & echo $(whoami) %PATH% \'';
  const r = await run(c, evil, { model: 'm1', selection: ['a', 'b'] });
  await c.ended(r.run);
  const info = JSON.parse(texts(c, r.run)[0]);
  assert.ok(info.prompt.startsWith(evil)); assert.match(info.prompt, /The document is empty/);
  assert.deepEqual(info.files, []);
  assert.ok(info.cwd.startsWith(fs.realpathSync(os.tmpdir())) || info.cwd.includes('bloodfg-'));
  assert.ok(!info.args.join(' ').includes('calc'));
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'CLAUDECODE']) assert.ok(!info.env.includes(k), k);
  assert.equal(info.args.includes('--resume'), false);
  const r2 = await run(c, 'env again', { draft: r.draft });
  assert.equal(r2.draft, r.draft);
  await c.ended(r2.run);
  const info2 = JSON.parse(texts(c, r2.run)[0]);
  assert.equal(info2.args[info2.args.indexOf('--resume') + 1], 'S1');
  assert.equal(info2.cwd, info.cwd);
  await c.cmd({ cmd: 'draft_discard', id: r.draft });
  await new Promise(x => setTimeout(x, 500));
  assert.equal(fs.existsSync(info.cwd), false, 'temporary folder removed');
});

const keeper = { ...adapter, id: 'keeper', say: p => JSON.stringify(p), command: i => { const c = adapter.command(i); return { args: [...c.args, '--keep'] }; } };
const ask = async (c, prompt, more) => { const r = await run(c, prompt, { provider: 'keeper', ...more }); assert.ok(r.ok, JSON.stringify(r)); const m = await c.until(m => m.run === r.run && m.ev?.k === 'text'); return { ...r, info: JSON.parse(m.ev.text) }; };

test('a CLI that can stay open is ready before the request and serves the next ones', async t => {
  const { app, c } = await setup(t, { adapters: [keeper] });
  const warm = more => c.send({ t: 'agent_warm', provider: 'keeper', ...more });
  assert.equal((await warm()).ok, true); await warm(); // twice: still one
  assert.deepEqual((await c.cmd({ cmd: 'draft_list' })).drafts, [], 'getting ready leaves no draft');
  const a = await ask(c, 'one');
  assert.deepEqual((await c.ended(a.run)).ev, { k: 'done' });
  assert.equal(a.info.args[a.info.args.indexOf('--mcp') + 1].includes('bloodfg-'), true);
  await warm({ draft: a.draft });
  const b = await ask(c, 'two', { draft: a.draft }); await c.ended(b.run);
  assert.deepEqual([b.info.pid, b.info.n], [a.info.pid, 2], 'the same process');
  const other = await ask(c, 'three', { draft: a.draft, model: 'm1' }); await c.ended(other.run);
  assert.notEqual(other.info.pid, a.info.pid); assert.ok(other.info.args.includes('--resume'), 'another model goes on with the conversation');
  assert.ok(await gone([a.info.pid]));
  const h = await ask(c, 'hang', { draft: a.draft, model: 'm1' });
  await c.send({ t: 'agent_stop', run: h.run }); assert.deepEqual((await c.ended(h.run)).ev, { k: 'error', message: 'Stopped.' });
  assert.ok(await gone([h.info.pid]), 'stopping ends the process');
  const bad = await ask(c, 'refuse', { draft: a.draft }); assert.match((await c.ended(bad.run)).ev.message, /no more quota/); assert.ok(await gone([bad.info.pid]));
  const last = await ask(c, 'four', { draft: a.draft }); await c.ended(last.run); assert.ok(alive(last.info.pid));
  await c.cmd({ cmd: 'draft_discard', id: a.draft }); assert.ok(await gone([last.info.pid]), 'discarding ends the process');
  const left = await ask(c, 'five'); await c.ended(left.run); await warm();
  const folder = path.dirname(path.dirname(left.info.args[left.info.args.indexOf('--mcp') + 1])); assert.ok(fs.existsSync(folder));
  await app.close(); assert.ok(await gone([left.info.pid]), 'closing the server ends it'); assert.equal(fs.existsSync(folder), false, 'and its folder is gone');
});

test('CLIs that wait too long, or too many, are ended', async t => {
  const { c } = await setup(t, { adapters: [keeper], idleMs: 700 });
  const a = await ask(c, 'x'); await c.ended(a.run);
  assert.ok(await gone([a.info.pid], 5000));
  const again = await ask(c, 'y', { draft: a.draft }); await c.ended(again.run); assert.ok(again.info.args.includes('--resume'));
  const many = await setup(t, { adapters: [keeper] }), pids = [];
  for (let i = 0; i < 4; i++) { const r = await ask(many.c, 'z'); await many.c.ended(r.run); pids.push(r.info.pid); }
  assert.ok(await gone([pids[0]])); assert.ok(pids.slice(1).every(alive));
});

test('a request carries what it is about', () => {
  const n = (id, type, name, parent = '', more = {}) => ({ id, type, name, parent, x: 0, y: 0, w: 1, h: 1, text: '', fill: '', ...more });
  const nodes = [n('home', 'frame', 'Inicio'), n('btn', 'frame', 'Reserve button', 'home', { fill: '$primary' }), n('lbl', 'text', 'Label', 'btn', { text: 'Reservá ya' }), n('x', 'text', 'Other', 'home', { text: 'Nada que ver' })];
  const doc = { nodes, tokens: { primary: '#111111' } };
  const said = describe(doc, [], 'poné el botón "reserva YA" en verde');
  assert.ok(['"btn"', '"lbl"', '"home"', '#111111'].every(x => said.includes(x)) && !said.includes('Nada que ver'), said);
  const picked = describe(doc, ['btn', 'gone'], 'verde'); assert.match(picked, /1 node\(s\) selected/); assert.ok(picked.includes('Reservá ya') && !picked.includes('Nada'));
  const added = describe(doc, ['lbl', 'btn', 'gone'], 'la 1 más grande', undefined, undefined, true);
  assert.match(added, /these nodes to the chat.*\n1\. lbl, "Label", inside "Inicio > Reserve button"\n2\. btn, "Reserve button", inside "Inicio"\n/); assert.ok(!added.includes('selected'));
  assert.match(describe({ nodes: [], tokens: {} }, ['a'], 'x'), /empty/);
  const many = [nodes[0], ...Array.from({ length: 900 }, (_, i) => n('t' + i, 'text', 'Fila', 'home', { text: 'Texto largo ' + i }))];
  assert.match(describe({ nodes: many, tokens: {} }, ['home'], 'x'), /call get_selection/); assert.ok(describe({ nodes: many, tokens: {} }, [], 'fila texto largo').length < 14_000);
  assert.deepEqual(outline(nodes, 1), [{ id: 'home', type: 'frame', name: 'Inicio', x: 0, y: 0, w: 1, h: 1, inside: 3 }]);
});

test('refusals and failures are explained', async t => {
  const { c } = await setup(t);
  for (const [more, re] of [[{ prompt: ' ' }, /Write what/], [{ provider: 'x' }, /Unknown provider/], [{ model: '--dangerous' }, /model name/], [{ draft: 'nope' }, /no longer exists/], [{ selection: 'a' }, /selection/]]) {
    assert.match((await run(c, 'hi', more)).error.message, re);
  }
  fs.writeFileSync(signedOut, '');
  const out = await run(c, 'hi');
  fs.unlinkSync(signedOut);
  assert.equal(out.error.code, 'signed_out'); assert.match(out.error.message, /Run "fakeai login"/);
  assert.deepEqual((await c.cmd({ cmd: 'draft_list' })).drafts, [], 'a refused run leaves no draft');
  const r = await run(c, 'fail');
  const { message } = (await c.ended(r.run)).ev;
  assert.match(message, /something broke/); assert.ok(!message.includes('verysecret'));
});

test('stopping, the time limit and closing kill the whole tree and only it', async t => {
  const { app, c } = await setup(t);
  const start = async (x, p = 'hang') => { const r = await run(x, p); await x.until(m => m.run === r.run && m.ev?.k === 'text'); return { ...r, pids: texts(x, r.run)[0].match(/\d+/g).map(Number) }; };
  const [a, b] = [await start(c), await start(c)];
  assert.ok([...a.pids, ...b.pids].every(alive));
  assert.equal((await run(c, 'hi', { draft: a.draft })).error.code, 'conflict');
  assert.equal((await c.send({ t: 'agent_stop', run: a.run })).ok, true);
  assert.deepEqual((await c.ended(a.run)).ev, { k: 'error', message: 'Stopped.' });
  assert.ok(await gone(a.pids)); assert.ok(b.pids.every(alive), 'the other run goes on');
  await app.close();
  assert.ok(await gone(b.pids), 'closing the server');
  const quick = await setup(t, { runTimeoutMs: 1500 });
  const d = await start(quick.c);
  assert.match((await quick.c.ended(d.run)).ev.message, /took longer/);
  assert.ok(await gone(d.pids));
});

test('a server that is killed leaves no runs behind', async t => {
  const code = `import { guardRun, start } from ${JSON.stringify(new URL('../src/proc.mjs', import.meta.url).href)};
    const c = start({ file: process.execPath, args: [] }, ['-e', 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1e3)"]);console.log(process.pid,c.pid);setInterval(()=>{},1e3)'], {});
    guardRun(c); c.stdout.pipe(process.stdout); setInterval(() => {}, 1000);`;
  const server = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pids = String(await new Promise(r => server.stdout.once('data', r))).trim().split(' ').map(Number);
  t.after(() => server.kill('SIGKILL'));
  await new Promise(r => setTimeout(r, 700));
  assert.ok(pids.every(alive));
  server.kill('SIGKILL');
  assert.ok(await gone(pids));
});

test('the real adapters: arguments and output lines', async () => {
  const all = Object.fromEntries((await loadAdapters()).map(a => [a.id, a]));
  assert.deepEqual(Object.keys(all), ['claude', 'codex', 'gemini']);
  /** @type {Record<string, string>} */ let files = {};
  const input = { model: 'm', resume: 'S', system: 'GUIDE\n"x"', mcp: { command: 'node', args: ['C:\\a b\\m.mjs'], env: { BLOODFG_TOKEN: 'SECRET' } }, file: (n, c) => { files[n] = c; return `/run/${n}`; } };
  for (const a of Object.values(all)) {
    files = {};
    const { args } = a.command(input);
    assert.ok(args.every(x => typeof x === 'string') && !args.join(' ').includes('SECRET'), `${a.id}: the token is not on the command line`);
    assert.ok(args.includes('S') && args.includes('m'));
    for (const c of Object.values(files)) if (c.startsWith('{')) JSON.parse(c);
  }
  const parse = (id, ...l) => l.flatMap(x => all[id].parse(x));
  const tool = { tool: 'create_nodes', input: { nodes: [{ name: 'A' }] } };
  assert.deepEqual(parse('claude', { type: 'system', subtype: 'init', session_id: 's' }, { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', name: 'mcp__bloodfg__create_nodes', input: tool.input }] } }, { type: 'result', subtype: 'success', is_error: false, session_id: 's' }),
    [{ session: 's' }, { text: 'hi' }, { ...tool, tool: 'mcp__bloodfg__create_nodes' }, { session: 's' }, { done: true }]);
  const piece = event => ({ type: 'stream_event', event });
  assert.deepEqual(parse('claude', piece({ type: 'message_start' }), piece({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'x' } }), piece({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"' } }), piece({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } }), piece({ type: 'content_block_stop' }), piece(undefined)),
    [{ phase: 'thinking' }, { writing: 'x' }, { json: '{"' }, { written: true }]);
  assert.equal(parse('claude', { type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: 's' })[1].error, 'Not logged in · Please run /login');
  assert.deepEqual(parse('codex', { type: 'thread.started', thread_id: 's' }, { type: 'item.started', item: { type: 'mcp_tool_call', tool: 'create_nodes', arguments: tool.input } }, { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }, { type: 'turn.completed' }), [{ session: 's' }, tool, { text: 'hi' }, { done: true }]);
  assert.deepEqual(parse('gemini', { type: 'init', session_id: 's' }, { type: 'tool_use', tool_name: 'mcp_bloodfg_create_nodes', parameters: tool.input }, { type: 'message', role: 'assistant', content: 'hi' }, { type: 'result', status: 'success' }), [{ session: 's' }, { ...tool, tool: 'mcp_bloodfg_create_nodes' }, { text: 'hi' }, { done: true }]);
  assert.equal(shortName('mcp__bloodfg__create_nodes'), shortName('mcp_bloodfg_create_nodes'));
  for (const bad of [null, 'x', { nodes: 5, set: {}, delete: 3 }]) for (const n of ['create_nodes', 'set_tokens', 'update_nodes']) assert.equal(typeof summarize(n, bad), 'string');
});

test('credential variables are dropped, the rest stays', () => {
  const keep = { PATH: 'p', CLAUDE_CONFIG_DIR: 'c', CODEX_HOME: 'h', CLAUDE_CODE_OAUTH_TOKEN: 't' };
  assert.deepEqual(childEnv({ ...keep, ANTHROPIC_API_KEY: '1', anthropic_auth_token: '1', CODEX_API_KEY: '1', GOOGLE_API_KEY: '1', ANTHROPIC_BASE_URL: '1', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SESSION_ID: '1', CLAUDECODE: '1', BLOODFG_X: '1' }), keep);
  assert.equal(findCommand('surely-not-a-command'), null);
});
