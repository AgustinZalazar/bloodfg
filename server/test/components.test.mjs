import test from 'node:test';
import assert from 'node:assert/strict';
import { componentOp, describeRepeats, findRepeats, listComponents, makeComponents } from '../src/components.mjs';
import { compactAll, describe } from '../src/context.mjs';
import { EngineHost, loadWasmEngine } from '../src/engine.mjs';
import { LivePreview, readerFor } from '../src/live.mjs';
import { summarize } from '../src/summary.mjs';
import path from 'node:path';
import { here } from './helpers.mjs';

const make = await loadWasmEngine(path.resolve(here, '../../engine/dist/engine.wasm'));
/** An engine with these nodes, given as [id, parent, type, fields]. */
function open(...nodes) {
  const host = new EngineHost(make), call = req => { const r = host.call(req); if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`); return r; };
  call({ cmd: 'apply', ops: nodes.map(([id, parent, type, more]) => ({ op: 'create', node: { id, parent, type, name: id, ...more } })) });
  const io = { doc: async () => call({ cmd: 'doc' }), resolve: async () => call({ cmd: 'resolve' }), apply: async (label, ops) => call({ cmd: 'apply', label, ops }) };
  return { host, call, io, nodes: () => call({ cmd: 'doc' }).nodes, picture: () => call({ cmd: 'resolve' }).nodes.map(({ id, parent, name, ...n }) => JSON.stringify(n)) };
}
const text = (id, parent, t, more) => [id, parent, 'text', { text: t, ...more }];
const page = ['page', '', 'frame', { w: 600, h: 900, layout: 'col', gap: 10 }];
const row = (id, title, price, more, color = '#222222') => [[id, 'page', 'frame', { name: `Row ${title}`, layout: 'row', sizeW: 'fill', h: 48, gap: 8, ...more }], text(`${id}-t`, id, title), text(`${id}-p`, id, price, { fill: color }), [`${id}-i`, id, 'icon', { icon: 'user' }]];
const slot = (id, parent, state) => [[id, parent, 'frame', { name: state, layout: 'row', sizeW: 'fill', h: 40, fill: state === 'Taken' ? '#dddddd' : '#ffffff' }], ...(state === 'Mine' ? [[`${id}-i`, id, 'icon', { icon: 'check' }]] : []), text(`${id}-t`, id, state)];

test('repeated pieces are found, and only those', () => {
  const e = open(page, ...row('r1', 'Ana', '10'), ...row('r2', 'Beto', '20'), ...row('r3', 'Caro', '30', {}, '#ff0000'),
    ['foot', 'page', 'frame', { layout: 'col' }], text('foot-a', 'foot', 'x'), ['foot-b', 'foot', 'rect', {}], ['foot-c', 'foot', 'ellipse', {}]);
  assert.deepEqual(findRepeats(e.nodes()).map(g => g.map(n => n.id)), [['r1', 'r2', 'r3']]);
  assert.deepEqual(findRepeats(e.nodes(), ['foot']), []);
  const said = describeRepeats({ nodes: e.nodes() }, []);
  assert.match(said, /make_components once/); assert.match(said, /"ids":\["r3"\],"differs":"text: fill #ff0000"/); assert.match(describeRepeats({ nodes: e.nodes() }, ['foot']), /no repeated pieces/);
  assert.equal(describe({ nodes: e.nodes(), tokens: {} }, [], 'x', 'components'), said);
});

test('a piece with one more layer is told apart by that layer', () => {
  const e = open(page, ...row('r1', 'Ana', '10'), ...row('r2', 'Beto', '20'), ['r2-n', 'r2', 'frame', { name: 'Counter' }], ...row('r3', 'Caro', '30'));
  assert.match(describeRepeats({ nodes: e.nodes() }, []), /"differs":"(also has|lacks) \\"Counter\\"/);
});

test('a grid of states becomes variants, and the design does not change', async () => {
  const rows = ['a', 'b', 'c'].map((r, i) => [[r, 'page', 'frame', { name: `Line ${r}`, layout: 'row', sizeW: 'fill', h: 48, gap: 8 }], ...[0, 1, 2].flatMap(k => slot(`${r}${k}`, r, i === 1 && k === 1 ? 'Mine' : (i + k) % 2 ? 'Taken' : 'Free'))]).flat();
  const e = open(page, ...rows), before = e.picture();
  const g = findRepeats(e.nodes()).find(x => x.length === 9); assert.ok(g, 'the nine slots, in spite of being inside repeated rows');
  const ids = s => e.nodes().filter(n => n.name === s).map(n => n.id);
  const r = await makeComponents([{ name: 'Slot', variants: ['Free', 'Taken', 'Mine'].map(s => ({ variant: `State=${s}`, ids: ids(s) })) }], e.io);
  assert.equal(r.look, 'The design looks exactly the same.'); assert.equal(r.refused, undefined); assert.equal(r.made[0].instances, 9);
  assert.deepEqual(e.picture().slice(0, before.length), before, 'the group of variants comes after everything');
  assert.deepEqual(listComponents(e.nodes()).map(c => [c.name, c.uses, c.variants.map(v => v.variant)]), [['Slot', 9, ['State=Free', 'State=Taken', 'State=Mine']]]);
  e.call({ cmd: 'apply', ops: [{ op: 'swap', id: e.nodes().find(n => n.parent === 'a').id, variant: 'State=Mine' }] });
});

test('components inside components, and what does not fit is refused', async () => {
  const card = (id, state) => [[id, 'page', 'frame', { name: 'Card', layout: 'col', sizeW: 'fill', sizeH: 'hug' }], text(`${id}-t`, id, id), ...slot(`${id}-s`, id, state)];
  const e = open(page, ...card('k1', 'Free'), ...card('k2', 'Taken'), ...card('k3', 'Mine'), ...row('odd', 'x', 'y')), before = e.picture();
  const r = await makeComponents([{ name: 'Slot', ids: ['k1-s', 'k2-s', 'k3-s'] }, { name: 'Card', ids: ['k1', 'k2', 'k3', 'odd', 'none'] }], e.io);
  assert.deepEqual(r.refused.map(x => x.id).sort(), ['none', 'odd']); assert.deepEqual(r.made.map(m => [m.name, m.instances]), [['Slot', 2], ['Card', 2]]);
  assert.deepEqual(e.picture(), before);
});

test('what the AI reads: components, and followers without what they repeat', () => {
  const e = open(page, ...row('r1', 'Ana', '10'));
  e.call({ cmd: 'apply', ops: [{ op: 'component', id: 'r1' }, { op: 'instance', component: 'r1', id: 'r2', parent: 'page', overrides: { 'r1-t': { text: 'Beto' } } }] });
  const list = compactAll(e.nodes()), r2 = list.find(n => n.id === 'r2');
  assert.deepEqual(r2, { id: 'r2', type: 'frame', name: 'Row Ana', parent: 'page', source: 'r1' });
  assert.equal(list.find(n => n.parent === 'r2').text, 'Beto');
  assert.ok(compactAll(e.nodes().filter(n => n.id === 'r2'))[0].layout, 'alone, it says everything');
  const doc = { nodes: e.nodes(), tokens: {} };
  assert.match(describe(doc, ['r2'], 'x'), /follows that node[^]*Components, to use with create_instances:\n\{"id":"r1","name":"Row Ana","uses":1\}/);
  assert.ok(!describe({ nodes: open(page).nodes(), tokens: {} }, [], 'x').includes('omponent'), 'nothing more to read in a document without components');
});

test('instances show while their call is being written', () => {
  const e = open(page, ...row('r1', 'Ana', '10')); e.call({ cmd: 'apply', ops: [{ op: 'component', id: 'r1' }] }); e.call({ cmd: 'draft_new', id: 'd' });
  const live = new LivePreview(e.host, make, () => {}); live.begin('d');
  const call = JSON.stringify({ instances: [{ component: 'r1', parent: 'page', changes: [{ layer: 'r1-t', set: { text: 'Beto' } }] }, { component: 'r1' }] }), reader = readerFor('create_instances');
  live.add('d', 'c1', reader.push(call.slice(0, 110)).map(x => x.op));
  const seen = live.answer({ cmd: 'doc', target: 'd' }).nodes;
  assert.equal(seen.filter(n => n.source === 'r1').length, 1); assert.ok(seen.some(n => n.text === 'Beto'));
  live.landed('d', [{ op: 'instance' }]); assert.equal(live.answer({ cmd: 'doc', target: 'd' }).nodes.length, e.nodes().length);
});

test('edit_components: every action is an op', () => {
  assert.deepEqual(componentOp({ action: 'new_variant', component: 'a', variant: 'A=b' }), { op: 'variant_new', from: 'a', variant: 'A=b' });
  assert.deepEqual(componentOp({ action: 'delete_value', id: 's', name: 'A', value: 'b', detach: true }), { op: 'property', id: 's', name: 'A', value: 'b', delete: true, detach: true });
  assert.equal(summarize('make_components', { components: [{ name: 'A' }, { name: 'B' }] }), '2 components: A, B');
});
