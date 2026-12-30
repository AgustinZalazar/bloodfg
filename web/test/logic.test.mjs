import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../js/geometry.js';
import { snapLines, snapRect } from '../js/snap.js';
import { hitTest, hitHandle, inMarquee } from '../js/hit.js';
import * as T from '../js/tree.js';
import * as P from '../js/parts.js';
import { hexToHsva, hsvaToHex, parseHex } from '../js/color.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const N = (id, parent = '', extra = {}) => ({ id, parent, type: 'rect', layout: 'none', sizeW: 'fixed', sizeH: 'fixed', x: 0, y: 0, w: 10, h: 10, ...extra });

test('zoomAt keeps the point under the cursor', () => {
  const v = { x: 30, y: -10, z: 0.7 }, p = { x: 200, y: 99 };
  const a = G.toWorld(v, p), b = G.toWorld(G.zoomAt(v, p, 1.9), p);
  near(a.x, b.x); near(a.y, b.y);
  assert.equal(G.zoomAt(v, p, 1e9).z, G.MAX_ZOOM);
});
test('fitView centres and does not enlarge past the maximum', () => {
  const area = { x: 20, y: 20, w: 800, h: 600 };
  const v = G.fitView({ x: 0, y: 0, w: 100, h: 100 }, area);
  assert.equal(v.z, 1);
  assert.deepEqual(G.toScreen(v, { x: 50, y: 50 }), { x: 420, y: 320 });
  assert.ok(G.fitView({ x: 0, y: 0, w: 4000, h: 10 }, area).z < 0.2);
});
test('resizeRect: opposite side fixed, ratio, centre and minimum', () => {
  const r = { x: 10, y: 10, w: 100, h: 50 };
  assert.deepEqual(G.resizeRect(r, 'se', 10, 5), { x: 10, y: 10, w: 110, h: 55 });
  assert.deepEqual(G.resizeRect(r, 'nw', 10, 5), { x: 20, y: 15, w: 90, h: 45 });
  assert.deepEqual(G.resizeRect(r, 'e', 100, 77), { x: 10, y: 10, w: 200, h: 50 });
  assert.deepEqual(G.resizeRect(r, 'se', 100, 0, { ratio: true }), { x: 10, y: 10, w: 200, h: 100 });
  assert.deepEqual(G.resizeRect(r, 'e', 10, 0, { center: true }), { x: 0, y: 10, w: 120, h: 50 });
  assert.deepEqual(G.resizeRect(r, 'w', 500, 0), { x: 109, y: 10, w: 1, h: 50 });
});
test('rulerStep gives round steps that fit', () => {
  for (const z of [0.02, 0.13, 1, 3.7, 64]) assert.ok(G.rulerStep(z) * z >= 64 || G.rulerStep(z) === 1);
  assert.equal(G.rulerStep(1), 100);
});
test('snapRect picks the closest line and returns its guide', () => {
  const lines = snapLines([{ x: 100, y: 0, w: 50, h: 50 }]);
  const s = snapRect({ x: 97, y: 200, w: 20, h: 20 }, lines, 5);
  assert.equal(s.dx, 3); assert.equal(s.snappedY, false);
  assert.deepEqual(s.guides, [{ axis: 'x', v: 100, a: 0, b: 220 }]);
  assert.equal(snapRect({ x: 80, y: 200, w: 10, h: 10 }, lines, 5).guides.length, 0);
  assert.equal(snapRect({ x: 97, y: 0, w: 20, h: 9 }, lines, 5, [1], []).dx, 0);
});
test('hitTest: paint order, ellipse corners and clipping', () => {
  const list = [
    { id: 'a', type: 'frame', parent: '', x: 0, y: 0, w: 100, h: 100, clips: [] },
    { id: 'b', type: 'ellipse', parent: 'a', x: 50, y: 50, w: 100, h: 100, clips: [[0, 0, 100, 100, 0]] },
  ];
  assert.equal(hitTest(list, { x: 90, y: 90 }), 'b');
  assert.equal(hitTest(list, { x: 52, y: 52 }), 'a');
  assert.equal(hitTest(list, { x: 120, y: 100 }), null);
  assert.deepEqual(inMarquee(list, { x: 0, y: 0, w: 5, h: 5 }, ''), ['a']);
});
test('hitTest: the round corner of a clipping parent is not the child', () => {
  const list = [
    { id: 'page', type: 'frame', parent: '', x: 0, y: 0, w: 500, h: 500, clips: [] },
    { id: 'bar', type: 'rect', parent: 'phone', x: 0, y: 150, w: 100, h: 50, clips: [[0, 0, 100, 200, 40]] },
  ];
  assert.equal(hitTest(list, { x: 3, y: 197 }), 'page');
  assert.equal(hitTest(list, { x: 97, y: 197 }), 'page');
  assert.equal(hitTest(list, { x: 50, y: 199 }), 'bar');
  assert.equal(hitTest(list, { x: 1, y: 155 }), 'bar');
  assert.equal(hitTest(list, { x: 15, y: 185 }), 'bar');
});
test('hitHandle: corners, sides and free middle', () => {
  const box = { x: 0, y: 0, w: 100, h: 60 };
  assert.equal(hitHandle(box, { x: -3, y: -3 }), 'nw');
  assert.equal(hitHandle(box, { x: 50, y: 62 }), 's');
  assert.equal(hitHandle(box, { x: 100, y: 30 }), 'e');
  assert.equal(hitHandle(box, { x: 50, y: 30 }), null);
  assert.equal(hitHandle({ x: 0, y: 0, w: 8, h: 8 }, { x: 4, y: 4 }), null);
});

const doc = () => T.buildTree([
  N('f', '', { type: 'frame', x: 100, y: 100 }), N('a', 'f'), N('b', 'f'), N('c', 'f'),
  N('row', '', { type: 'frame', layout: 'row' }), N('r1', 'row', { sizeW: 'fill' }), N('top'),
]);
const run = (t, ops) => {
  const kids = new Map([...t.kids].map(([k, v]) => [k, [...v]]));
  for (const o of ops) if (o.op === 'move') {
    for (const l of kids.values()) if (l.includes(o.id)) l.splice(l.indexOf(o.id), 1);
    kids.get(o.parent).splice(o.index, 0, o.id);
  }
  return kids;
};
test('tree: chain, topmost, subtree, rows', () => {
  const t = doc();
  assert.deepEqual(T.chain(t, 'b'), ['f', 'b']);
  assert.deepEqual(T.topmost(t, ['top', 'b', 'f']), ['f', 'top']);
  assert.deepEqual([...T.subtree(t, ['f'])].sort(), ['a', 'b', 'c', 'f']);
  assert.deepEqual(T.layerRows(t, new Set(['f'])).map(r => r.id), ['top', 'row', 'r1', 'f']);
});
test('pickInScope goes one level at a time', () => {
  const t = doc();
  assert.equal(T.pickInScope(t, 'a', ''), 'f');
  assert.equal(T.pickInScope(t, 'a', 'f'), 'a');
  assert.equal(T.pickInScope(t, 'f', 'f'), null);
  assert.equal(T.pickInScope(t, 'r1', 'f'), 'row');
});
test('orderOps leaves the block together at the right place', () => {
  const t = doc();
  assert.deepEqual(run(t, T.orderOps(t, ['a', 'c'], 'f', null)).get('f'), ['b', 'a', 'c']);
  assert.deepEqual(run(t, T.orderOps(t, ['a', 'b'], 'f', 'c')).get('f'), ['a', 'b', 'c']);
  assert.deepEqual(T.orderOps(t, ['a', 'b'], 'f', 'c'), []);
  assert.deepEqual(run(t, T.orderOps(t, ['c'], 'f', 'a')).get('f'), ['c', 'a', 'b']);
  assert.deepEqual(run(t, T.orderOps(t, ['a', 'b'], 'f', 'b')).get('f'), ['a', 'b', 'c']);
});
test('reparentOps keeps the place on the page and unfills', () => {
  const t = doc();
  const res = new Map([['f', { x: 100, y: 100, w: 10, h: 10 }], ['r1', { x: 130, y: 140, w: 55, h: 10 }]]);
  assert.deepEqual(T.reparentOps(t, res, ['r1'], 'f', null, 5, 0), [
    { op: 'update', id: 'r1', set: { sizeW: 'fixed', w: 55 } },
    { op: 'move', id: 'r1', parent: 'f', index: 3 },
    { op: 'update', id: 'r1', set: { x: 35, y: 40 } },
  ]);
});
test('layoutSlot', () => {
  const r = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }];
  assert.deepEqual([4, 6, 24, 26].map(x => T.layoutSlot(r, { x, y: 0 }, 'row')), [0, 1, 1, 2]);
});
test('copy and paste: new ids, hierarchy, and foreign text rejected', () => {
  const t = doc(), res = new Map([['f', { x: 100, y: 100, w: 10, h: 10 }]]);
  const p = T.pasteOps(JSON.parse(JSON.stringify(T.copyNodes(t, res, ['f', 'a']))), '', { x: 0, y: 0 }, false, 10, 10);
  assert.equal(p.ops.length, 4); assert.equal(p.roots.length, 1);
  assert.equal(p.ops[1].node.parent, p.roots[0]);
  assert.equal(p.ops[0].node.x, 110);
  assert.equal(T.pasteOps({ hello: 1 }, '', { x: 0, y: 0 }, false, 0, 0), null);
});
test('colour survives the round trip', () => {
  for (const c of ['#4f46e5', '#000000', '#ffffff', '#12ab9f80', '#ff0001']) assert.equal(hsvaToHex(hexToHsva(c)), c);
  assert.equal(parseHex('abc'), '#aabbcc'); assert.equal(parseHex('#12'), null);
});

const F = (id, parent = '', extra = {}) => N(id, parent, { type: 'frame', name: id, component: '', variant: '', source: '', overrides: '', ...extra });
const variants = () => T.buildTree([F('set', '', { component: 'set', layout: 'col' }), ...[['a', 'E=on, S=big'], ['b', 'E=off, S=big'], ['c', 'E=off, S=small']].map(([id, variant]) => F(id, 'set', { component: 'main', variant })), F('i', '', { source: 'a' }), F('k', 'i', { source: 'a1' })]);
test('components: what each layer is', () => {
  const t = variants(), d = { tree: t, nodes: [...t.byId.values()] };
  assert.deepEqual(['set', 'a', 'i', 'k'].map(id => P.roleOf(t, t.byId.get(id))), ['set', 'variant', 'instance', '']);
  assert.equal(P.instanceOf(t, 'k').id, 'i'); assert.ok(P.isInner(t, 'k') && P.isClosed(t, 'i') && P.isClosed(t, 'set') && !P.isClosed(t, 'a'));
  assert.deepEqual(P.listParts(d).map(p => [p.id, p.uses, p.variants.length]), [['set', 1, 3]]);
  assert.deepEqual(P.usedOutside(t, d.nodes, ['a']), [{ name: 'a', uses: 1 }]); assert.deepEqual(P.usedOutside(t, d.nodes, ['a', 'i']), []);
  assert.deepEqual(P.deleteOps(t, ['k', 'a']), [{ op: 'update', id: 'k', set: { visible: false } }, { op: 'delete', id: 'a', detach: true }]); assert.deepEqual(P.deleteOps(t, ['i']), [{ op: 'delete', id: 'i' }]);
});
test('variants: choosing, repeating and the next free one', () => {
  const t = variants();
  assert.deepEqual(P.propertiesOf(t, 'set'), [{ name: 'E', values: ['on', 'off'] }, { name: 'S', values: ['big', 'small'] }]);
  assert.equal(P.chooseVariant(t, 'set', 'E=on, S=big', 'E', 'off').id, 'b'); const far = P.chooseVariant(t, 'set', 'E=on, S=big', 'S', 'small'); assert.deepEqual([far.id, far.exact], ['c', false]);
  assert.equal(P.freeVariant(t, 'set', 'E=on, S=big'), 'E=normal, S=big');
  assert.equal(P.clash(t, 'set', l => l.filter(x => x[0] !== 'S')), 'off'); assert.equal(P.clash(t, 'set', l => l), '');
});
test('pasting components: a copy is an instance, what was cut goes on being one', () => {
  const t = T.buildTree([F('m', '', { component: 'main' }), F('m1', 'm'), F('u', '', { source: 'm' }), F('u1', 'u', { source: 'm1', overrides: 'x' })]), res = new Map([...t.byId]);
  const paste = (ids, into) => T.pasteOps(T.copyNodes(t, res, ids), '', { x: 0, y: 0 }, false, 5, 5, {}, into).ops.map(o => [o.node.component, o.node.source, o.node.overrides]);
  assert.deepEqual(paste(['m', 'u'], t), [['', 'm', ''], ['', 'm1', ''], ['', 'm', ''], ['', 'm1', 'x']]);
  const gone = T.pasteOps(T.copyNodes(t, res, ['m', 'u']), '', { x: 0, y: 0 }, false, 0, 0, {}, T.buildTree([])).ops.map(o => o.node);
  assert.equal(gone[0].component, 'main'); assert.deepEqual([gone[2].source, gone[3].source], [gone[0].id, gone[1].id]);
});
