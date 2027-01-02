// Several agents in one draft, and the rules and skills that they all get.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, client, engines, here, open, serve, session, tmp } from './helpers.mjs';
import { describe, describeTeam } from '../src/context.mjs';
import { dropGuide, guidesText, putGuide, readGuides, skillText } from '../src/guides.mjs';
import { boardId, reserve, scaled } from '../src/drawings.mjs';
import { EngineHost } from '../src/engine.mjs';
import { LivePreview } from '../src/live.mjs';

/** Runs fake-cli.mjs with node itself. */
const adapter = {
  id: 'fake', name: 'Fake AI', bin: 'node', loginHint: 'x', models: ['m1'], tested: true,
  command: ({ model, resume, mcp, file, system }) => ({ args: [path.join(here, 'fake-cli.mjs'), '--mcp', file('mcp.json', JSON.stringify({ mcpServers: { bloodfg: mcp } })), '--shares', String(system.includes('SHARING THE WORK')), ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : [])] }),
  parse: m => ({ session: [{ session: m.id }], text: [{ text: m.text }], tool: [{ tool: m.tool, input: m.input }], done: [{ done: true }], error: [{ error: m.error }] })[m.kind] ?? [],
};
const setup = async (t, o) => { const app = await serve(t, { adapters: [adapter], createEngine: undefined, ...o }); return { app, c: await client(t, app) }; };
const run = async (c, prompt, more) => { const r = await c.send({ t: 'agent_run', provider: 'fake', prompt, ...more }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const share = (c, tasks, more, word = 'share') => run(c, `${word} ${JSON.stringify(tasks)}`, more);
const of = (c, draft, agent) => c.seen.filter(m => m.t === 'agent' && m.draft === draft && m.agent === agent).map(m => m.ev);
const info = (c, draft, agent, i = -1) => JSON.parse(of(c, draft, agent).filter(e => e.k === 'text').at(i).text);
const over = (c, draft, agent, n = 1) => c.until(() => of(c, draft, agent).filter(e => ['done', 'error'].includes(e.k)).length >= n);

test('the main agent shares the work, each one draws its part, and the person can talk to each', async t => {
  const { app, c } = await setup(t);
  const r = await share(c, [{ name: 'Inicio', screen: 'one', task: 'env the first' }, { name: 'Precios', screen: 'two', task: 'draw the second' }], { model: 'm1' });
  await Promise.all([c.ended(r.run), over(c, r.draft, 'a1'), over(c, r.draft, 'a2')]);
  assert.deepEqual(c.seen.filter(m => m.t === 'team').at(-1), { t: 'team', draft: r.draft, agents: [{ id: 'a1', name: 'Inicio', screen: 'one' }, { id: 'a2', name: 'Precios', screen: 'two' }] });
  assert.deepEqual(of(c, r.draft, 'a2').map(e => e.k).filter(k => k !== 'wait'), ['task', 'start', 'tool', 'text', 'done']);
  const { args, prompt } = info(c, r.draft, 'a1');
  assert.ok(prompt.startsWith('env the first')); assert.match(prompt, /You are the agent a1, "Inicio"[^]*inside the frame "one"[^]*a2 "Precios", screen "two"/); assert.match(prompt, /your part of what the person asked[^]*share \[/);
  assert.ok(args.includes('m1'), 'with the same model'); assert.equal(args[args.indexOf('--shares') + 1], 'false', 'they cannot share');
  // One goes on with its own conversation while the draft is the same.
  const again = await run(c, 'env bigger', { draft: r.draft, agent: 'a1', selection: ['one'] }); assert.equal(again.draft, r.draft); await over(c, r.draft, 'a1', 2);
  const more = info(c, r.draft, 'a1'); assert.ok(more.args.includes('--resume')); assert.match(more.prompt, /1 node\(s\) selected/);
  // And the main one can ask again to those that there are.
  const back = await share(c, [{ agent: 'a2', task: 'env once more' }], { draft: r.draft }, 'share again'); await Promise.all([c.ended(back.run), over(c, r.draft, 'a2', 2)]);
  assert.ok(info(c, r.draft, 'a2').prompt.startsWith('env once more'));
  // Another page, and another server, know them all.
  const { talks } = await (await client(t, app)).send({ t: 'talks' });
  assert.deepEqual(talks[0].agents.map(a => a.name), ['Inicio', 'Precios']); assert.ok(talks[0].items.some(i => i.agent === 'a1' && i.prompt === 'env bigger') && talks[0].items.some(i => !i.agent && i.prompt));
  const again2 = open(t, app.dataDir, await engines()).use(app.project);
  assert.deepEqual(again2.drafts.agents(r.draft), talks[0].agents); assert.equal(again2.talks.get(r.draft).length, talks[0].items.length);
  assert.equal((await c.cmd({ cmd: 'draft_accept', id: r.draft })).ok, true);
  assert.deepEqual((await c.cmd({ cmd: 'doc' })).nodes.map(n => n.name), ['one', 'two', 'From fake AI']);
  assert.deepEqual((await c.send({ t: 'talks' })).talks, []);
});

test('more agents than places wait for their turn, and all stop together', async t => {
  const { c } = await setup(t), tasks = Array.from({ length: 7 }, (_, i) => ({ name: `T${i}`, task: `hang ${i}` }));
  const r = await share(c, tasks); await c.ended(r.run);
  const at = k => c.seen.filter(m => m.draft === r.draft && m.agent && m.ev?.k === k).length;
  await c.until(() => at('start') === 5); assert.ok(at('wait') >= 2);
  const first = c.seen.find(m => m.agent === 'a1' && m.ev?.k === 'start');
  assert.equal((await c.send({ t: 'agent_run', provider: 'fake', prompt: 'x', draft: r.draft, agent: 'a7' })).error.code, 'conflict', 'one that waits is busy');
  await c.send({ t: 'agent_stop', run: first.run }); await c.until(() => at('start') === 6);
  const mine = await run(c, 'env me', { draft: r.draft }); // the main one, while they work: before the seventh
  await c.until(m => m.run === mine.run && m.ev?.k === 'wait');
  await c.send({ t: 'agent_stop', draft: r.draft }); await c.until(() => at('error') === 7);
  assert.equal(at('start'), 6, 'none started while the others stopped'); assert.deepEqual((await c.ended(mine.run)).ev, { k: 'error', message: 'Stopped.' });
});

test('a new draft knows what was accepted before, and not what was discarded', async t => {
  const { c } = await setup(t), ask = async (prompt, close) => { const r = await run(c, prompt); await c.ended(r.run); const said = of(c, r.draft).filter(e => e.k === 'text').at(-1).text; if (close) assert.ok((await c.cmd({ cmd: close, id: r.draft })).ok); return said; };
  await ask('env green button', 'draft_accept'); await ask('env purple sky', 'draft_discard');
  const past = (await c.until(m => m.t === 'past' && !m.past.accepted)).past; assert.equal(past.items[0].prompt, 'env purple sky');
  const { prompt } = JSON.parse(await ask('env bigger'));
  assert.match(prompt, /^env bigger/); assert.match(prompt, /Asked: env green button/); assert.ok(!prompt.includes('purple sky'));
  assert.deepEqual((await c.send({ t: 'talks' })).past.map(p => p.accepted), [true, false]);
});

test('what cannot be shared says why, and changes nothing', async t => {
  const { app, c } = await setup(t), two = [{ name: 'A', task: 'a' }, { name: 'B', task: 'b' }];
  const say = async (tasks, more) => { const r = await share(c, tasks, more); await c.ended(r.run); assert.deepEqual(app.work.use(app.project).drafts.agents(r.draft), []); return of(c, r.draft).filter(e => e.k === 'text').at(-1).text; };
  const said = await Promise.all([say(two, { alone: true }), say([two[0]]), say([two[0], { name: 'B', screen: 'zz', task: 'b' }]), say([{ task: 'b' }, two[0]])]);
  [/done by you alone/, /not worth sharing/, /no screen or section "zz"/, /give it a "name"/].forEach((re, i) => assert.match(said[i], re));
  assert.match(await say([{ agent: 'a9', task: 'b' }]), /no agent "a9"/);
  const { token } = await session(app), r = await fetch(`${app.url}/api/share`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ tasks: two }) });
  assert.match((await r.json()).error.message, /no request to share/);
  for (const more of [{ agent: 'a1' }, { draft: 'nope', agent: 'a1' }]) assert.equal((await c.send({ t: 'agent_run', provider: 'fake', prompt: 'x', ...more })).error.code, 'unknown_target');
});

test('a picture on several screens is drawn once, by one agent, and the instances fill by themselves', async t => {
  const { c } = await setup(t), places = [{ name: 'Inicio', screen: 'one', task: 'env a' }, { name: 'Lista', screen: 'two', task: 'env b' }];
  const r = await share(c, places, {}, 'share drawings'); await Promise.all([c.ended(r.run), ...['a1', 'a2', 'a3'].map(a => over(c, r.draft, a))]);
  assert.deepEqual(c.seen.filter(m => m.t === 'team').at(-1).agents[0], { id: 'a1', name: 'Dibujos', screen: 'drawings' });
  const [said, filled] = of(c, r.draft, 'a1').filter(e => e.k === 'text').map(e => e.text);
  assert.match(said, /"pic" \(384x260\) Lenga: red hills\n- "pic-big" \(1200x600\)/); assert.match(filled, /"filled":"pic-big"/);
  const doc = async () => (await c.cmd({ cmd: 'doc', target: r.draft })).nodes, at = (nodes, parent) => nodes.filter(n => n.parent === parent).map(n => [n.x, n.y, n.w, n.h]);
  let nodes = await doc(); assert.deepEqual(at(nodes, 'pic-big'), [[31.25, -43.75, 312.5, 156.25]]); assert.ok(nodes.find(n => n.id === 'drawings').y + 600 < 0, 'over the screens');
  // Each one asks for the same picture: the second gets that of the first, and it fills later.
  const need = async (agent, d) => { const n = of(c, r.draft, agent).filter(e => e.k === 'done').length; await run(c, `need ${JSON.stringify({ drawings: [d] })}`, { draft: r.draft, agent }); await over(c, r.draft, agent, n + 1); return JSON.parse(of(c, r.draft, agent).filter(e => e.k === 'text').at(-1).text); };
  const first = await need('a2', { id: 'a2-map', name: 'El mapa', w: 300, h: 200, what: 'x' }); assert.deepEqual(first.made, ['a2-map']); assert.match(first.next, /yours to draw/);
  const second = await need('a3', { id: 'a3-map', name: 'el MAPA', w: 300, h: 200, what: 'x' }); assert.deepEqual([second.made, second.same], [[], [{ asked: 'a3-map', use: 'a2-map' }]]);
  assert.deepEqual((await need('a3', { id: 'a3-map', name: 'El mapa', w: 90, h: 60, what: 'x' })).sizes, [{ id: 'a3-map', from: 'a2-map' }]);
  const op = async (...ops) => assert.ok((await c.cmd({ cmd: 'apply', target: r.draft, label: 'x', ops })).ok);
  await op({ op: 'instance', component: 'a2-map', id: 'here', parent: 'one' }, { op: 'instance', component: 'a2-map', id: 'there', parent: 'two' });
  await op({ op: 'create', node: { id: 'road', type: 'rect', parent: 'a2-map', w: 7 } });
  nodes = await doc(); for (const p of ['here', 'there']) assert.equal(nodes.find(n => n.parent === p).source, 'road');
});

test('drawings: what cannot be reserved or copied says why', () => {
  const f = (id, parent, more) => ({ id, type: 'frame', name: id, parent, x: 0, y: 0, w: 10, h: 10, layout: 'none', source: '', component: '', ...more });
  const nodes = [f('drawings', '', { layout: 'row' }), f('pic', 'drawings', { component: 'main' }), f('sun', 'pic'), f('void', 'drawings', { component: 'main' }), f('copy', '', { source: 'pic' })];
  const d = { id: 'n', name: 'New', w: 10, h: 10 }; assert.deepEqual(reserve(nodes, [d]).made, ['n']); assert.equal(boardId([f('drawings', 'x')]), 'drawings-2');
  for (const [w, re] of [[[], /list of 1/], [[{ ...d, id: 'a b' }], /it needs/], [[{ ...d, name: '--' }], /it needs/], [[{ ...d, w: 0 }], /it needs/], [[{ ...d, id: 'sun' }], /already in use/], [[d, { ...d, name: 'Other' }], /already in use/]]) assert.match(reserve(nodes, w).error, re);
  assert.deepEqual(reserve(nodes, [d, { ...d, id: 'm' }]).same, [{ asked: 'm', use: 'n' }]);
  for (const [a, b, re] of [['zz', 'pic', /no node "zz"/], ['pic', 'pic', /two different/], ['pic', 'sun', /inside/], ['void', 'pic', /still empty/], ['pic', 'copy', /is an instance/]]) assert.match(scaled(nodes, a, b), re);
});

test('what one agent writes does not hide or drop what another one is writing', async () => {
  const create = await engines(), engine = new EngineHost(create), live = new LivePreview(engine, create, () => {});
  engine.call({ cmd: 'draft_new', id: 'd' }); live.begin('d');
  const node = id => ({ op: 'create', node: { id, type: 'frame' } }), names = () => live.answer({ cmd: 'doc', target: 'd' }).nodes.map(n => n.id).join();
  live.add('d', 'r1/1', [node('a')], 'a1'); live.add('d', 'r2/1', [node('b')], 'a2'); live.begin('d'); assert.equal(names(), 'a,b');
  assert.ok(engine.call({ cmd: 'apply', target: 'd', ops: [node('b')] }).ok); live.landed('d', [node('b')], 'a2'); assert.equal(names(), 'b,a');
  live.clear('d', 'a2'); assert.equal(names(), 'b,a'); live.clear('d', 'a1'); assert.equal(names(), 'b');
});

test('rules and skills: general and of a project, on disk', () => {
  const dir = tmp(), own = path.join(dir, 'p'); fs.mkdirSync(own);
  assert.deepEqual(readGuides(dir), []); assert.equal(guidesText([], []), '');
  const rule = putGuide(dir, { kind: 'rule', name: ' Voz\n', text: 'Tuteá.\r\nSin signos de exclamación.' }), skill = putGuide(dir, { kind: 'skill', name: 'Tablas', when: 'Al diseñar tablas', text: 'Filas de 40.' });
  assert.equal(rule.name, 'Voz'); assert.equal(putGuide(dir, { id: rule.id, on: false }).text, 'Tuteá.\nSin signos de exclamación.');
  assert.ok(!guidesText(readGuides(dir), []).includes('Tuteá')); putGuide(dir, { id: rule.id, on: true });
  putGuide(own, { kind: 'rule', name: 'Marca', text: 'Verde.' }); putGuide(own, { kind: 'skill', name: 'tablas', when: 'Siempre', text: 'Filas de 32.' });
  const text = guidesText(readGuides(dir), readGuides(own));
  assert.match(text, /EVERY PROJECT\n- Voz: Tuteá.\n {2}Sin signos[^]*THIS PROJECT\n- Marca: Verde.[^]*- "tablas": Siempre/); assert.ok(!text.includes('Al diseñar tablas') && !text.includes('Filas de'), 'only the name; the project wins');
  assert.match(skillText(readGuides(dir), readGuides(own), 'TABLAS'), /Filas de 32/); assert.throws(() => skillText(readGuides(dir), [], 'x'), /There are: "Tablas"/);
  for (const [g, re] of [[{ kind: 'x' }, /kind/], [{ kind: 'rule', name: 'a', text: ' ' }, /text/], [{ kind: 'rule', name: '', text: 'a' }, /name/], [{ kind: 'rule', name: 'a', text: 'a'.repeat(4001) }, /at most/], [{ kind: 'skill', name: 'TABLAS', text: 'a' }, /another skill/], [{ id: 'zz', text: 'a' }, /no longer/]]) assert.throws(() => putGuide(dir, g), re);
  dropGuide(dir, skill.id); assert.equal(readGuides(dir).length, 1); assert.throws(() => dropGuide(dir, skill.id), /no longer/);
  fs.writeFileSync(path.join(dir, 'design.json'), '{"guides":[{}]}'); assert.throws(() => putGuide(dir, { kind: 'rule', name: 'a', text: 'a' }), /not touched/); assert.equal(fs.readFileSync(path.join(dir, 'design.json'), 'utf8'), '{"guides":[{}]}');
  fs.rmSync(dir, { recursive: true });
});

test('the AI gets the rules once and again when they change, and reads a skill by its name', async t => {
  const { app, c } = await setup(t), put = (guide, id) => c.manage({ cmd: 'guide_put', ...(id && { id }), guide });
  const { guide } = await put({ kind: 'rule', name: 'Voz', text: 'Tuteá siempre.' }); await c.until(m => m.t === 'guides' && m.id === '');
  assert.ok((await put({ kind: 'skill', name: 'Tablas', when: 'Si hay tablas', text: 'Filas de 40.' }, app.project)).ok);
  const lists = await c.manage({ cmd: 'guides', id: app.project }); assert.deepEqual([lists.general.length, lists.project.length], [1, 1]);
  const first = await run(c, 'env a'); await c.ended(first.run); const next = async () => { const r = await run(c, 'env b', { draft: first.draft }); await c.ended(r.run); return info(c, first.draft).prompt; };
  assert.match(info(c, first.draft).prompt, /Voz: Tuteá siempre[^]*"Tablas": Si hay tablas/);
  assert.ok(!(await next()).includes('Tuteá')); await put({ id: guide.id, text: 'De usted.' }); assert.match(await next(), /Forget the ones before[^]*De usted/);
  // An AI connected by hand asks for them.
  const { token } = await session(app), ask = async body => (await fetch(`${app.url}/api/guides`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  assert.match((await ask({})).text, /De usted/); assert.match((await ask({ skill: 'tablas' })).text, /Filas de 40/); assert.equal((await ask({ skill: 'no' })).error.code, 'unknown_guide');
  assert.equal((await bearer(app, token, { cmd: 'guide_put' })).status, 403, 'an AI cannot write them');
  // They go with a copy of the project.
  const copy = await c.manage({ cmd: 'duplicate', id: app.project }); assert.equal((await c.manage({ cmd: 'guides', id: copy.project.id })).project[0].name, 'Tablas');
});

test('each agent is told who it is', () => {
  const team = [{ id: 'a1', name: 'Inicio', screen: 'home' }, { id: 'a2', name: 'Textos', screen: '' }];
  assert.equal(describeTeam([], '', []), ''); assert.match(describeTeam(team, '', ['a2']), /a1 "Inicio", screen "home"\n- a2 "Textos", working now/); assert.match(describeTeam(team, 'a2', []), /Do only your part[^]*"a2-"/);
  const n = (id, parent, more) => ({ id, type: 'frame', name: id, parent, x: 0, y: 0, w: 1, h: 1, text: '', fill: '', source: '', component: '', ...more });
  const nodes = [n('home', ''), n('mine', 'home'), n('other', ''), n('theirs', 'other'), n('btn', 'other', { component: 'Botón' }), n('btn-label', 'btn', { type: 'text', text: 'Ir' })];
  const said = describe({ nodes, tokens: {} }, [], 'x', undefined, 'home');
  assert.match(said, /Your screen as it is now:\n[^]*"mine"/); assert.ok(said.includes('btn-label') && !said.includes('theirs'), 'its screen and the components whole, nothing of the others');
});
