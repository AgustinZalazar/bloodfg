// Screens that go to another project: they look the same there, and nothing is lost on the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crashAt, engines, open, tmp } from './helpers.mjs';
import { encode } from './png.mjs';
import { componentsOf, plan, screensOf, uses, withInside } from '../src/transfer.mjs';

const make = await engines();
const work = t => { const d = tmp(); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return open(t, d, make); };
const create = (id, parent, more) => ({ op: 'create', node: { id, type: 'frame', parent: parent ?? '', name: id, ...more } });
const token = (name, value) => ({ op: 'token_set', name, value });
const doc = p => p.ask({ cmd: 'doc' });
const project = (w, name, ops) => {
  const p = w.use(w.manage({ cmd: 'create', name }).project.id);
  if (ops) assert.ok(p.change({ cmd: 'apply', label: 'x', ops }).ok);
  p.store.flush();
  return p;
};
/** How some screens look, measured from the corner of the first one, with names instead of ids. */
function look(p, roots) {
  const inside = new Set(withInside(doc(p), roots).map(n => n.id)), seen = p.ask({ cmd: 'resolve' }).nodes.filter(n => inside.has(n.id));
  const { x, y } = seen[0], names = new Map(doc(p).nodes.map(n => [n.id, n.name])), near = v => Math.round(v * 100) / 100;
  return JSON.parse(JSON.stringify(seen, (k, v) => {
    if (k === 'id' || k === 'parent') return names.get(v) ?? '';
    if (Array.isArray(v) && v.length >= 4 && v.every(n => typeof n === 'number')) return [near(v[0] - x), near(v[1] - y), ...v.slice(2)]; // a clip
    return v && typeof v === 'object' && !Array.isArray(v) && typeof v.x === 'number' ? { ...v, x: near(v.x - x), y: near(v.y - y) } : v;
  }));
}
const photo = encode(6, 4, () => [10, 120, 200]);

/** Two designs in one document that share nothing, with many of the fields that nodes have today. */
function mixed(w) {
  const p = project(w, 'Mezcla'), image = p.assets.add(photo, 'Foto').id;
  const r = p.change({ cmd: 'apply', label: 'x', ops: [
    token('primary', '#aa0000'), token('ink', '#101010'), token('shop', '#00aa55'), token('unused', '#123456'),
    create('a', '', { x: 40, y: 30, w: 300, h: 500, fill: '$primary', layout: 'col', gap: 12, padX: 16, padY: 20 }),
    create('a1', 'a', { type: 'text', text: 'Cuesta $primary y $5', fill: '$ink', fontSize: 22, fontWeight: 700 }),
    create('a2', 'a', { type: 'rect', w: 120, h: 80, image, fit: 'cover', radius: 12, stroke: '$ink', strokeW: 2, opacity: 0.8 }),
    create('b', '', { x: 700, y: 30, w: 300, h: 400, fill: '$shop' }), create('b1', 'b', { type: 'ellipse', x: 10, y: 10, w: 50, h: 50, fill: '$shop' }),
    create('c', '', { x: 1200, y: 30, w: 200, h: 200, fill: '$ink' }),
  ] });
  assert.ok(r.ok, JSON.stringify(r));
  p.store.flush();
  return { p, image };
}

test('nodes are copied whole, with what they use, also in fields that do not exist yet', () => {
  const img = 'a'.repeat(32);
  const n = {
    id: 's', type: 'frame', parent: '', x: 1, y: 2, name: '$primary', text: 'a $ink', overrides: { title: { text: '$glow', fill: '$glow' } },
    someday: { effects: [{ color: '$glow', deep: [{ paint: 'linear($primary, $ink 40%)' }] }], picture: img, flag: false, zero: 0, none: null },
  };
  const from = {
    nodes: [n, { id: 'kid', type: 'zzz', parent: 's', icon: '$ink' }, { id: 'other', type: 'rect', parent: '', x: 0, y: 0, fill: '$rest' }],
    tokens: { primary: '#aa0000', ink: '#000000', glow: '#ffee00', rest: '#111111' },
  };
  const frozen = structuredClone(from);
  const p = plan(from, ['s'], { nodes: [{ id: 's' }, { id: 's-2' }], tokens: { primary: '#0000bb', ink: '#000000' } }, { dx: 10, dy: 0 });
  assert.deepEqual(p.nodes, [
    { ...n, id: 's-3', x: 11, someday: { ...n.someday, effects: [{ color: '$glow', deep: [{ paint: 'linear($primary-2, $ink 40%)' }] }] } },
    { id: 'kid', type: 'zzz', parent: 's-3', icon: '$ink' }]);
  assert.deepEqual(p.tokens, { 'primary-2': '#aa0000', glow: '#ffee00' });
  assert.deepEqual(p.renamed, { primary: 'primary-2' });
  assert.deepEqual(p.images, [img]);
  assert.deepEqual(from, frozen, 'the original is not touched');
  assert.deepEqual([...uses([{ a: '$constructor $nope $ink-2' }], from.tokens).tokens], [], 'only tokens that exist');
});

test('a token with the same name and another color keeps the look of both', () => {
  const from = { nodes: [{ id: 's', parent: '', x: 0, y: 0, fill: '$c', stroke: '$c-2' }], tokens: { c: '#111111', 'c-2': '#222222' } };
  const into = tokens => {
    const p = plan(from, ['s'], { nodes: [], tokens }), all = { ...tokens, ...p.tokens }, [n] = p.nodes;
    for (const k in tokens) assert.equal(all[k], tokens[k], 'what was there keeps its color');
    return { fill: all[n.fill.slice(1)], stroke: all[n.stroke.slice(1)], added: p.tokens };
  };
  for (const there of [{}, { c: '#999999' }, { c: '#999999', 'c-2': '#888888' }, { c: '#222222' }, { 'c-2': '#111111' }, { c: '#999999', 'c-2': '#111111' }, { c: '#999999', 'c-3': '#111111' }]) {
    const { fill, stroke } = into(there);
    assert.deepEqual([fill, stroke], ['#111111', '#222222'], JSON.stringify(there));
  }
  assert.deepEqual(into({ c: '#999999', 'c-2': '#222222', 'c-3': '#111111' }).added, {}, 'one renamed before serves again');
  assert.deepEqual(plan({ ...from, tokens: { c: '#ABCDEF', 'c-2': '#222222' } }, ['s'], { nodes: [], tokens: { c: '#abcdef' } }).renamed, {});
  const long = 'x'.repeat(64), p = plan({ nodes: [{ id: 's', parent: '', x: 0, y: 0, fill: '$' + long }], tokens: { [long]: '#111111' } }, ['s'], { nodes: [], tokens: { [long]: '#222222' } });
  assert.ok(Object.keys(p.tokens)[0].length <= 64);
});

test('screens that share colors or images belong together', () => {
  const s = (id, more) => ({ id, parent: '', name: id, type: 'frame', ...more }), img = 'b'.repeat(32), tokens = { x: '#1', y: '#2', z: '#3' };
  const groups = nodes => screensOf({ nodes, tokens }).map(r => r.group);
  assert.deepEqual(groups([s('a', { fill: '$x' }), s('b', { fill: '$y' }), s('c', { fill: '$z' }), { id: 'k', parent: 'c', fill: '$x' }, s('d', { image: img }), s('e', { image: img }), s('f'), s('g')]), [0, 1, 0, 2, 2, 3, 4]);
  assert.deepEqual(groups([]), []);
});

test('moving to a new project: the same look, the same nodes, and undo brings them back', t => {
  const w = work(t), { p, image } = mixed(w), before = doc(p), seen = look(p, ['a']);
  const r = w.manage({ cmd: 'transfer', from: p.id, nodes: ['a'], name: 'Uno', move: true });
  assert.deepEqual([r.ok, r.moved, r.layers, r.project?.name], [true, true, 3, 'Uno'], JSON.stringify(r));
  const n = w.use(r.project.id), there = doc(n);
  assert.deepEqual(look(n, ['a']), seen);
  assert.deepEqual(there.nodes, before.nodes.filter(x => x.id[0] === 'a').map(x => (x.id === 'a' ? { ...x, x: 0, y: 0 } : x)), 'every field');
  assert.deepEqual(there.tokens, { primary: '#aa0000', ink: '#101010' });
  assert.ok(n.assets.read(image).body.equals(photo));
  assert.equal(n.assets.images.get(image).name, 'Foto');
  const left = doc(p);
  assert.deepEqual(left.nodes.map(x => x.id), ['b', 'b1', 'c']);
  assert.deepEqual(Object.keys(left.tokens).sort(), ['ink', 'shop', 'unused'], 'the color that nobody uses now went too; one that already was unused stays');
  assert.ok(p.assets.has(image), 'its image stays for undo');
  p.change({ cmd: 'undo' });
  const back = doc(p);
  assert.deepEqual([back.nodes, back.tokens], [before.nodes, before.tokens], 'one step');
  assert.deepEqual(look(p, ['a']), seen);
  assert.equal(doc(n).nodes.length, 3, 'and the copy stays');
});

test('to a project with other colors and the same ids: nobody changes', t => {
  const w = work(t), { p } = mixed(w);
  const q = project(w, 'Destino', [token('primary', '#0000ff'), token('ink', '#101010'), create('a', '', { x: -50, y: 100, w: 90, h: 90, fill: '$primary' }), create('a1', 'a', { type: 'text', text: 'mía', fill: '$primary' })]);
  const mine = look(q, ['a']), seen = look(p, ['a', 'b']), origin = doc(p);
  const r = w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['b', 'a', 'gone', 'a1'], move: false });
  assert.deepEqual([r.ok, r.moved, r.renamed, r.nodes], [true, false, { primary: 'primary-2' }, ['a-2', 'b']], JSON.stringify(r));
  assert.deepEqual(look(q, ['a']), mine);
  assert.deepEqual(look(q, ['a-2', 'b']), seen);
  assert.ok(doc(q).nodes.some(n => n.text === 'Cuesta $primary y $5'), 'text is text');
  const boxes = q.ask({ cmd: 'resolve' }).nodes.filter(n => !n.parent);
  assert.ok(boxes[1].x >= boxes[0].x + boxes[0].w + 100, 'beside what there was');
  assert.equal(boxes[1].y, 100);
  assert.deepEqual([doc(p).nodes, doc(p).rev], [origin.nodes, origin.rev], 'copying leaves the origin as it was');
  q.change({ cmd: 'undo' });
  assert.deepEqual(look(q, ['a']), mine);
  assert.deepEqual([doc(q).nodes.length, doc(q).tokens['primary-2']], [2, undefined], 'one step there too');
  for (let i = 0; i < 2; i++) assert.equal(w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['a'] }).ok, true);
  assert.deepEqual(Object.keys(doc(q).tokens).sort(), ['ink', 'primary', 'primary-2'], 'sending twice does not add colors twice');
});

test('a big screen travels whole, and what cannot be written there changes nothing', t => {
  const w = work(t), kids = Array.from({ length: 1300 }, (_, i) => create('k' + i, 'big', { type: 'rect', x: i % 40, y: i % 70, w: 5, h: 5 }));
  const p = project(w, 'Grande', [create('big', '', { w: 400, h: 700 })]);
  for (let i = 0; i < kids.length; i += 500) p.change({ cmd: 'apply', label: 'x', ops: kids.slice(i, i + 500) });
  const q = project(w, 'Destino', [create('mine')]), before = doc(q);
  const call = q.engine.call.bind(q.engine);
  let n = 0;
  q.engine.call = r => (r.cmd === 'apply' && ++n === 1 ? { ok: false, error: { code: 'limit', message: 'No room.' } } : call(r));
  const no = w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['big'], move: true });
  assert.equal(no.error.code, 'limit');
  assert.deepEqual([doc(q).nodes, doc(q).tokens], [before.nodes, before.tokens]);
  assert.equal(doc(p).nodes.length, 1301, 'and it is still in the origin');
  q.engine.call = call;
  assert.equal(w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['big'], move: true }).moved, true);
  assert.deepEqual([doc(p).nodes.length, doc(q).nodes.length], [0, 1302]);
  p.change({ cmd: 'undo' });
  assert.equal(doc(p).nodes.length, 1301);
});

test('open drafts keep their colors, and wrong requests are refused', t => {
  const w = work(t), { p } = mixed(w);
  p.change({ cmd: 'draft_new', id: 'd', label: 'x' });
  p.change({ cmd: 'apply', target: 'd', label: 'x', ops: [create('new', '', { fill: '$primary' })] });
  assert.equal(w.manage({ cmd: 'transfer', from: p.id, nodes: ['a'], name: 'x', move: true }).moved, true);
  assert.equal(p.change({ cmd: 'draft_accept', id: 'd' }).ok, true, 'the draft can still be accepted');
  const count = w.disk.entries.size;
  const bad = (more, code) => assert.equal(w.manage({ cmd: 'transfer', from: p.id, nodes: ['b'], ...more }).error?.code, code, JSON.stringify(more));
  for (const nodes of [[], ['a'], ['b1']]) bad({ nodes }, 'unknown_node');
  for (const more of [{ nodes: 'b' }, { nodes: [5] }, { to: p.id }]) bad(more, 'bad_request');
  for (const to of ['../x', '', null]) bad({ to }, 'unknown_project');
  const q = project(w, 'Fuera');
  w.manage({ cmd: 'trash', id: q.id });
  bad({ to: q.id }, 'project_trashed');
  assert.equal(w.disk.entries.size, count + 1, 'none of them made a project');
});

test('a move that is interrupted leaves the screens in one project or in both, never in none', t => {
  for (const fresh of [true, false]) for (let at = 0; ; at++) {
    const w = work(t), { p, image } = mixed(w), q = project(w, 'Destino', [create('mine')]), seen = look(p, ['a']);
    let r;
    const stopped = crashAt(at, () => { r = w.manage({ cmd: 'transfer', from: p.id, ...(fresh ? { name: 'Nuevo' } : { to: q.id }), nodes: ['a'], move: true }); });
    if (!r.ok) assert.ok(doc(p).nodes.some(n => n.id === 'a'), 'refused: it is still in the origin');
    for (const x of w.rooms.values()) clearTimeout(x.store.timer);
    // Start again from what the disk has.
    const next = open(t, w.o.dataDir, make), have = next.disk.list().map(e => next.use(e.id)).filter(x => doc(x).nodes.some(n => n.id === 'a'));
    assert.ok(have.length >= 1, 'lost when stopping at ' + at);
    for (const x of have) {
      assert.deepEqual(look(x, ['a']), seen);
      assert.ok(x.assets.read(image)?.body.equals(photo), 'with its image');
    }
    if (!stopped) { assert.deepEqual(have.map(x => x.name), [fresh ? 'Nuevo' : 'Destino']); assert.ok(at > 5); break; }
  }
});

test('splitting a document leaves every screen in exactly one project, looking the same', t => {
  const w = work(t), { p } = mixed(w), all = doc(p), seen = Object.fromEntries(['a', 'b', 'c'].map(id => [id, look(p, [id])]));
  assert.deepEqual(w.manage({ cmd: 'look', id: p.id }).screens.map(s => [s.id, s.group]), [['a', 0], ['b', 1], ['c', 0]]);
  for (const id of ['b', 'c']) assert.equal(w.manage({ cmd: 'transfer', from: p.id, nodes: [id], name: id, move: true }).moved, true);
  const where = {};
  for (const e of w.disk.list()) for (const n of doc(w.use(e.id)).nodes) { assert.equal(where[n.id], undefined, n.id); where[n.id] = e.id; }
  assert.deepEqual(Object.keys(where).sort(), all.nodes.map(n => n.id).sort());
  for (const id in seen) assert.deepEqual(look(w.use(where[id]), [id]), seen[id]);
});

/** Screens s1 and s2 use the card, which lives in the page `lib`, and the tab, a group of variants. The card holds an instance of the chip. */
function withParts(w) {
  const p = project(w, 'Partes', [
    token('ink', '#101010'), token('go', '#00aa55'),
    create('lib', '', { x: 0, y: 0, w: 400, h: 300, layout: 'col', gap: 10 }),
    create('chip', 'lib', { w: 60, h: 20, fill: '$go' }), create('chip-t', 'chip', { type: 'text', text: 'Nuevo', fill: '$ink' }), { op: 'component', id: 'chip' },
    create('card', 'lib', { h: 90, sizeW: 'fill', layout: 'col', gap: 4, padX: 8, padY: 8, fill: '#eeeeee' }), create('card-t', 'card', { type: 'text', text: 'Título', fill: '$ink' }),
    { op: 'instance', component: 'chip', id: 'card-chip', parent: 'card' }, { op: 'component', id: 'card' },
    create('tab', '', { x: 0, y: 500, w: 80, h: 30, fill: '#cccccc' }), create('tab-t', 'tab', { type: 'text', text: 'Pestaña' }), { op: 'component', id: 'tab' },
    { op: 'variants', ids: ['tab'], id: 'tabs', name: 'Tab', values: ['Estado=normal'] }, { op: 'variant_new', from: 'tab', id: 'tab-on', variant: 'Estado=activo' }, { op: 'update', id: 'tab-on', set: { fill: '$go' } },
    ...['s1', 's2'].flatMap((s, i) => [create(s, '', { x: 600 + i * 500, w: 390, h: 600, fill: '#ffffff' }),
      { op: 'instance', component: 'card', id: s + '-c', parent: s, x: 20, y: 20, overrides: { 'card-t': { text: 'Hola ' + s } } },
      { op: 'instance', component: 'tabs', variant: 'Estado=activo', id: s + '-t', parent: s, x: 20, y: 200 }]),
  ]);
  return p;
}
const links = p => { const { nodes } = doc(p), by = new Map(nodes.map(n => [n.id, n])); return nodes.filter(n => n.source && !by.get(n.parent)?.source).map(n => [n.name, by.get(n.source)?.component]); };

test('screens travel with the components that they use, and stay linked', t => {
  const w = work(t), p = withParts(w), before = look(p, ['s1']), all = structuredClone(doc(p).nodes);
  assert.deepEqual(componentsOf(doc(p), withInside(doc(p), ['s1'])).sort(), ['card', 'chip', 'tabs']);
  assert.equal(new Set(screensOf(doc(p)).map(s => s.group)).size, 1, 'what shares a component belongs together');
  const r = w.manage({ cmd: 'transfer', from: p.id, nodes: ['s1'], name: 'Nuevo', move: true });
  assert.deepEqual([r.moved, r.components, r.kept, r.detached], [true, 3, 0, 0]);
  const q = w.use(r.project.id);
  assert.deepEqual(look(q, ['s1']), before);
  assert.ok(links(q).length >= 3 && links(q).every(l => l[1] === 'main'), JSON.stringify(links(q)));
  assert.equal(doc(q).nodes.find(n => n.component === 'set').name, 'Tab');
  assert.ok(q.change({ cmd: 'apply', label: 'x', ops: [{ op: 'update', id: 'card', set: { fill: '#ff0000' } }, { op: 'update', id: 'card-t', set: { fontSize: 30 } }] }).ok);
  const card = doc(q).nodes.find(n => n.id === 's1-c'), text = doc(q).nodes.find(n => n.parent === 's1-c' && n.type === 'text');
  assert.deepEqual([card.fill, text.fontSize, text.text], ['#ff0000', 30, 'Hola s1'], 'the instance follows and keeps its text');
  // nothing of the components overlaps
  const tops = q.ask({ cmd: 'resolve' }).nodes.filter(n => !n.parent);
  for (const a of tops) for (const b of tops) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, a.name + ' over ' + b.name);
  // the origin keeps its components, and undo brings the screen back linked
  assert.ok(doc(p).nodes.some(n => n.id === 'card' && n.component === 'main') && !doc(p).nodes.some(n => n.id === 's1'));
  p.change({ cmd: 'undo' });
  assert.deepEqual(doc(p).nodes, all);
});

test('a component that is already there is not brought twice', t => {
  const w = work(t), p = withParts(w), q = project(w, 'Destino');
  assert.equal(w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['s1'] }).components, 3);
  const was = look(p, ['s2']), r = w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['s2'] });
  assert.equal(r.components, 0);
  assert.deepEqual(look(q, ['s2']), was);
  assert.equal(doc(q).nodes.filter(n => n.component === 'main' && n.name === 'card').length, 1);
  assert.ok(links(q).every(l => l[1] === 'main'));
  assert.ok(q.change({ cmd: 'apply', label: 'x', ops: [{ op: 'update', id: 'card', set: { fill: '#123123' } }] }).ok);
  assert.deepEqual(['s1-c', 's2-c'].map(id => doc(q).nodes.find(n => n.id === id).fill), ['#123123', '#123123']);
  // now it is another one: it comes with another id and nothing changes for those that were there
  const again = w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['s2'] });
  assert.ok(again.components >= 1);
  assert.deepEqual(look(q, again.nodes), was);
  assert.equal(doc(q).nodes.find(n => n.id === 's2-c').fill, '#123123');
  q.change({ cmd: 'undo' });
  assert.ok(!doc(q).nodes.some(n => n.id === again.nodes[0]), 'one undo takes it all back');
});

test('moving a component that other screens use breaks nothing', t => {
  const w = work(t), p = withParts(w), before = [look(p, ['s1']), look(p, ['s2'])];
  // the group is a screen by itself: it stays and a copy goes
  const a = w.manage({ cmd: 'transfer', from: p.id, nodes: ['tabs'], name: 'Pestañas', move: true });
  assert.deepEqual([a.moved, a.kept, a.detached], [false, 1, 0]); assert.ok(doc(p).nodes.some(n => n.id === 'tabs'));
  // the card is inside a page that goes: the instances become ordinary layers
  const b = w.manage({ cmd: 'transfer', from: p.id, nodes: ['lib'], name: 'Biblioteca', move: true });
  assert.equal(b.moved, true); assert.ok(b.detached >= 2);
  assert.ok(!doc(p).nodes.some(n => n.id === 'card'));
  assert.deepEqual([look(p, ['s1']), look(p, ['s2'])], before);
  p.change({ cmd: 'undo' });
  assert.equal(doc(p).nodes.find(n => n.id === 's1-c').source, 'card', 'undo links them again');
});

test('large screens with instances arrive whole', t => {
  const w = work(t), p = withParts(w), q = project(w, 'Destino');
  assert.ok(p.change({ cmd: 'apply', label: 'x', ops: [create('big', '', { x: 3000, layout: 'col', sizeH: 'hug', w: 400 }), ...Array.from({ length: 300 }, (_, i) => ({ op: 'instance', component: 'card', id: 'k' + i, parent: 'big' }))] }).ok);
  const was = look(p, ['big']), r = w.manage({ cmd: 'transfer', from: p.id, to: q.id, nodes: ['big'], move: true });
  assert.ok(r.moved && r.layers > 1000);
  assert.deepEqual(look(q, ['big']), was);
  assert.equal(links(q).filter(l => l[1] === 'main').length, links(q).length);
  assert.ok(doc(q).nodes.filter(n => n.parent === 'big').every(n => n.source === 'card'));
});
