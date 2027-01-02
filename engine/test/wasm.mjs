// Tests the real engine.wasm through its ABI. Usage: node engine/test/wasm.mjs [file.wasm]
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { load } from './abi.mjs';
import { componentTests } from './components.mjs';
import { ICON_PATHS } from '../../web/js/icons.js';

const file = process.argv[2] ?? fileURLToPath(new URL('../dist/engine.wasm', import.meta.url));
const { imports, engine, x } = await load(file);
const enc = new TextEncoder();
const tests = [];
const test = (name, run) => tests.push([name, run]);

const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); return r; };
const bad = (r, code) => { assert.equal(r.ok, false, `expected ${code}`); assert.equal(r.error.code, code, r.error.message); return r.error.message; };
const apply = (e, ops, more = {}) => e.call({ cmd: 'apply', ops, ...more });
const create = (node, index) => ({ op: 'create', node, ...(index === undefined ? {} : { index }) });
const doc = (e, target = 'main') => ok(e.call({ cmd: 'doc', target }));
const state = (e, target) => { const { nodes, tokens } = doc(e, target); return JSON.stringify({ nodes, tokens }); };
const boxes = (e, target = 'main') => Object.fromEntries(ok(e.call({ cmd: 'resolve', target })).nodes.map((n) => [n.id, n]));
const rect = (b) => [b.x, b.y, b.w, b.h];
const order = (e) => doc(e).nodes.map((n) => n.id).join(' ');

test('no imports', () => assert.deepEqual(imports, []));

test('defaults of each type', () => {
  const e = engine();
  ok(apply(e, ['frame', 'rect', 'ellipse', 'text'].map((type) => create({ type }))));
  const [frame, shape, , text] = doc(e).nodes;
  assert.deepEqual(frame, {
    id: 'n1', type: 'frame', name: 'frame', parent: '', x: 0, y: 0, w: 100, h: 100, sizeW: 'fixed', sizeH: 'fixed',
    fill: '#ffffff', stroke: '', strokeW: 1, radius: 0, opacity: 1, visible: true, clip: true, layout: 'none', gap: 0,
    padX: 0, padY: 0, align: 'start', justify: 'start', text: '', fontSize: 16, fontWeight: 400, lineHeight: 1.4, textAlign: 'left', icon: '', gradient: '', shadow: '', font: '', image: '', fit: 'cover', motion: '', component: '', variant: '', source: '', overrides: '',
  });
  assert.deepEqual([shape.fill, shape.clip, text.fill, text.w, text.h, text.sizeW, text.sizeH], ['#d9d9d9', false, '#111111', 0, 0, 'hug', 'hug']);
});

test('icons', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'f', name: 'Button', layout: 'row', w: 200, h: 80, align: 'center' }), create({ type: 'icon', id: 'i', icon: 'search', parent: 'f' }), create({ type: 'icon', id: 'j', icon: 'house', w: 40, h: 20, fill: '#ff0000', strokeW: 1.5, parent: 'f' })]));
  const n = doc(e).nodes[1];
  assert.deepEqual([n.icon, n.w, n.h, n.strokeW, n.fill, n.sizeW], ['search', 24, 24, 2, '#111111', 'fixed']);
  assert.deepEqual([boxes(e).i.icon, ...rect(boxes(e).i)], ['search', 0, 28, 24, 24]); assert.equal('icon' in boxes(e).f, false);
  for (const [name, d] of Object.entries(ICON_PATHS)) assert.match(d, /^M[\w .,-]+$/, name);
  const { html } = ok(e.call({ cmd: 'export_html', id: 'f' }));
  assert.ok(html.includes(`<path d="${ICON_PATHS.search}"/></svg>`) && html.includes(`<path d="${ICON_PATHS.house}"/>`));
  assert.match(html, /color:#ff0000;stroke-width:1.5;/);
  for (const icon of ['nope', 'sear', 'search ', 'a\nb', '"><script>', 'M21']) bad(apply(e, [create({ type: 'icon', icon })]), 'bad_value');
  bad(apply(e, [create({ type: 'icon' })]), 'bad_value'); bad(apply(e, [create({ type: 'rect', icon: 'search' })]), 'bad_value');
  bad(apply(e, [create({ type: 'icon', icon: 'search', layout: 'row' })]), 'bad_value'); bad(apply(e, [create({ type: 'icon', icon: 'search', sizeW: 'hug' })]), 'bad_value');
  bad(apply(e, [{ op: 'update', id: 'i', set: { icon: '' } }]), 'bad_value'); bad(apply(e, [create({ type: 'rect', parent: 'i' })]), 'bad_parent');
  ok(apply(e, Object.keys(ICON_PATHS).map((icon) => create({ type: 'icon', icon }))));
  const { file } = ok(e.call({ cmd: 'save' })), again = engine();
  ok(again.call({ cmd: 'load', file })); assert.equal(state(again), state(e));
});

test('motion', () => {
  const e = engine(), field = (v, code) => { const r = apply(e, [{ op: 'update', id: 'f', set: { motion: v } }]); if (code) return bad(r, code); ok(r); return doc(e).nodes[0].motion; };
  ok(apply(e, [create({ type: 'frame', id: 'f', name: 'F' }), create({ type: 'text', id: 't', parent: 'f', text: 'x', motion: 'load count 1200ms' })]));
  assert.equal(field('  click  go  prices left 400ms ,hover state [State=on hover,Size=big]out 150ms'), 'click go prices left 400ms, hover state [State=on hover, Size=big] 150ms out');
  for (const same of ['click open menu fade 200ms in-out +50ms', 'click close', 'click back 300ms', 'click state [A=b] one 350ms spring', 'click next track, view up +80ms', 'loop left 20000ms linear', 'press shrink', 'click show panel fade', 'scroll pin', 'scroll up 120px 20-45% linear, scroll fade 60-90%', 'scroll words', 'loop sway 7000ms, loop drift', 'scroll grow 160% 10-90% in, scroll shrink 140%', 'mouse follow 16px, mouse away', 'click visit https://a.com/x?b=1&c=%20', '']) assert.equal(field(same), same);
  assert.equal(field(' '), '');
  for (const wrong of ['scroll', 'mouse', 'mouse follow 10-20%', 'mouse follow 300ms', 'scroll up 160%', 'scroll grow 80%', 'scroll fade 160%', 'scroll pin 20-30%', 'scroll up 400ms', 'scroll fade 10px', 'scroll up 40-20%', 'scroll up 0-101%', 'scroll up 5', 'click visit', 'click visit javascript:alert(1)', 'click visit https://a.com/"x', 'click visit https://a.com/<b>', 'hover visit https://a.com', 'go', 'click', 'click fly', 'tap go a', 'click go', 'click go a/b', 'click go a sideways', 'click go a 400', 'click go a 1ms 2ms', 'click go a -1ms', 'click go a 999999ms', 'hover state', 'hover state on', 'hover state []', 'hover state [on]', 'hover state [A=b', 'hover state [[A=b]]', 'hover state [A=b] one', ',', 'load fade,', 'load up left', Array(9).fill('load fade').join(), 'load fade ' + 'x'.repeat(3000), '</style><script>', 'click go a\u0000'])
    assert.match(field(wrong, 'bad_value'), /motion|variant/i, wrong);
  bad(apply(e, [{ op: 'update', id: 'f', set: { motion: 3 } }]), 'bad_value');
  // An instance follows it, and keeps its own when it changes to another variant.
  ok(apply(e, [{ op: 'component', id: 'f' }, { op: 'update', id: 'f', set: { motion: 'hover state [E=b] 150ms' } }, { op: 'variants', ids: ['f'], name: 'F', values: ['E=a'] }, { op: 'variant_new', from: 'f', id: 'g', variant: 'E=b' },
    { op: 'update', id: 'g', set: { motion: '' } }, { op: 'instance', component: 'f', id: 'one' }, { op: 'instance', component: 'f', id: 'two', set: { motion: 'click go one' } }]));
  const motion = (id) => doc(e).nodes.find((n) => n.id === id).motion;
  assert.deepEqual([motion('one'), motion('two')], ['hover state [E=b] 150ms', 'click go one']);
  ok(apply(e, [{ op: 'swap', id: 'one', variant: 'E=b' }, { op: 'swap', id: 'two', variant: 'E=b' }]));
  assert.deepEqual([motion('one'), motion('two')], ['', 'click go one']);
  const { file } = ok(e.call({ cmd: 'save' })), again = engine();
  ok(again.call({ cmd: 'load', file })); assert.equal(state(again), state(e));
  // The classes of the page, in order.
  const { html, ids } = ok(e.call({ cmd: 'export_html', id: 'one' }));
  assert.equal(ids[0], 'one'); assert.equal(ids.length, (html.match(/class="n\d+"/g)).length);
});

test('gradients and shadows', () => {
  const e = engine(), field = (k, v, code) => { const r = apply(e, [{ op: 'update', id: 'f', set: { [k]: v } }]); if (code) return bad(r, code); ok(r); return doc(e).nodes[0][k]; };
  ok(apply(e, [{ op: 'token_set', name: 'a', value: '#112233' }, create({ type: 'frame', id: 'f', stroke: '#000000' }), create({ type: 'text', id: 't' }), create({ type: 'icon', icon: 'x', id: 'i' })]));
  assert.equal(field('gradient', ' 135   $a  #ffffff '), '135 $a #ffffff');
  assert.deepEqual(boxes(e).f.gradient, { angle: 135, stops: [['#112233', 0], ['#ffffff', 1]] });
  assert.equal(field('gradient', '-45.50 $a@10 #ffffff80 #000000@90'), '-45.5 $a@10 #ffffff80 #000000@90');
  assert.deepEqual(boxes(e).f.gradient.stops, [['#112233', 0.1], ['#ffffff80', 0.5], ['#000000', 0.9]]);
  assert.equal(field('shadow', '0 8 24 #0000001f,1 -2 .5 -3 $a'), '0 8 24 0 #0000001f, 1 -2 0.5 -3 $a');
  assert.deepEqual(boxes(e).f.shadow, [[0, 8, 24, 0, '#0000001f'], [1, -2, 0.5, -3, '#112233']]);
  const { html } = ok(e.call({ cmd: 'export_html', id: 'f' }));
  assert.ok(html.includes('background:linear-gradient(-45.5deg,var(--a) 10%,#ffffff80 50%,#000000 90%),linear-gradient(#ffffff,#ffffff);'), html);
  assert.ok(html.includes('box-shadow:inset 0 0 0 1px #000000,0px 8px 24px 0px #0000001f,1px -2px 0.5px -3px var(--a);'), html);
  assert.match(bad(apply(e, [{ op: 'token_delete', name: 'a' }]), 'bad_value'), /in use/);
  ok(e.call({ cmd: 'draft_new', id: 'd' })); ok(apply(e, [{ op: 'token_set', name: 'a', value: '#445566' }], { target: 'd' }));
  assert.deepEqual(ok(e.call({ cmd: 'draft_diff', id: 'd' })).changed, ['f']);
  for (const g of ['135', '135 #fff #000', '135 #ffffff', 'x #ffffff #000000', '400 #ffffff #000000', '0 #ffffff@101 #000000', '0 #ffffff@ #000000', '1e2 #ffffff #000000', 'nan #ffffff #000000', '0 $nope #ffffff', '0 $a;} #ffffff', '0 url(x) #ffffff', `0${' #ffffff'.repeat(7)}`, '0 #ffffff@1@2 #ffffff', '- #ffffff #ffffff', '1. #ffffff #ffffff']) field('gradient', g, 'bad_value');
  for (const s of ['0', '0 0 0 0', '0 0 0 0 0 #000000', '0 0 -1 0 #000000', '0 2000 0 0 #000000', '0 0 0 0 red', '0 0 0 0 $nope', ',', '0 0 1 0 #000000,', Array(5).fill('0 0 1 0 #000000').join(), 'inset 0 0 1 #000000', '0 0 1px 0 #000000']) field('shadow', s, 'bad_value');
  for (const id of ['t', 'i']) { bad(apply(e, [{ op: 'update', id, set: { shadow: '0 0 1 0 #000000' } }]), 'bad_value'); bad(apply(e, [{ op: 'update', id, set: { gradient: '0 #000000 #ffffff' } }]), 'bad_value'); }
  const { file } = ok(e.call({ cmd: 'save' })), again = engine();
  ok(again.call({ cmd: 'load', file })); assert.equal(state(again), state(e));
  assert.equal(field('gradient', ''), ''); assert.equal(field('shadow', ' '), ''); assert.equal('shadow' in boxes(e).f || 'gradient' in boxes(e).f, false);
});

test('fonts: own widths and baseline, Arial for what they lack', () => {
  const e = engine(), t = (id, o) => create({ type: 'text', id, fontSize: 100, lineHeight: 1, ...o });
  ok(apply(e, [t('a', { text: 'AA' }), t('i', { text: 'AA', font: 'Inter' }), t('b', { text: 'AA', font: 'Inter', fontWeight: 700 }), t('m', { text: 'iW→', font: 'JetBrains Mono' }), t('k', { text: 'A漢', font: 'Lora' }),
    t('w', { text: 'iii iii', font: 'JetBrains Mono', sizeW: 'fixed', w: 180.001 })]));
  const b = boxes(e), near = (x, y) => assert.ok(Math.abs(x - y) < 0.01, `${x} is not ${y}`);
  near(b.a.w, 2 * 1366 / 20.48); near(b.i.w, 2 * 1413 / 20.48); near(b.b.w, 2 * 1529 / 20.48); near(b.k.w, 62.6 + 100); near(b.m.w, 60 + 60 + 100);
  assert.deepEqual(b.w.lines.map(l => l.text), ['iii', 'iii']);
  near(b.i.lines[0].y, (100 - 120.9961) / 2 + 96.875);
  assert.equal(b.i.font, 'Inter'); assert.equal('font' in b.a, false);
  const { html } = ok(e.call({ cmd: 'export_html', id: 'i' }));
  assert.ok(html.includes("font-family:'Inter',Arial,Helvetica,sans-serif;font-variant-ligatures:none;"), html);
  assert.match(bad(apply(e, [{ op: 'update', id: 'a', set: { font: "x';}" } }]), 'bad_value'), /Space Grotesk/);
  bad(apply(e, [create({ type: 'rect', font: 'Inter' })]), 'bad_value');
  ok(apply(e, [{ op: 'update', id: 'i', set: { font: '' } }])); near(boxes(e).i.w, b.a.w);
});

test('images', () => {
  const e = engine(), id = '0123456789abcdef0123456789abcdef';
  ok(apply(e, [create({ type: 'frame', id: 'f', image: id, gradient: '180 #00000000 #000000' }), create({ type: 'ellipse', id: 'o', parent: 'f', image: id, fit: 'contain', fill: '' })]));
  assert.deepEqual([boxes(e).f.image, boxes(e).f.fit, boxes(e).o.fit], [id, 'cover', 'contain']);
  const { html } = ok(e.call({ cmd: 'export_html', id: 'f' }));
  assert.ok(html.includes(`background:linear-gradient(180deg,#00000000 0%,#000000 100%),var(--img-${id},none) center/cover no-repeat,linear-gradient(#ffffff,#ffffff);`), html);
  assert.ok(html.includes(`background:var(--img-${id},none) center/contain no-repeat;`), html);
  for (const v of ['x', id.toUpperCase(), `${id}0`, 'http://a.example/b.png', `${id.slice(1)})`]) bad(apply(e, [{ op: 'update', id: 'f', set: { image: v } }]), 'bad_value');
  bad(apply(e, [{ op: 'update', id: 'f', set: { fit: 'fill' } }]), 'bad_value'); bad(apply(e, [create({ type: 'text', image: id })]), 'bad_value');
  ok(apply(e, [{ op: 'update', id: 'f', set: { image: '' } }])); assert.equal('image' in boxes(e).f, false);
});

test('a file saved before the newer fields still opens', () => {
  const old = JSON.parse(fs.readFileSync(new URL('./old-document.json', import.meta.url), 'utf8')), e = engine();
  ok(e.call({ cmd: 'load', file: old }));
  const now = doc(e).nodes;
  assert.equal(now.length, old.nodes.length);
  old.nodes.forEach((n, i) => { for (const k in n) assert.deepEqual(now[i][k], n[k], `${n.id}.${k}`); });
  // The file is older than `clips`, so only the fields it knew are compared.
  const known = Object.fromEntries(Object.entries(boxes(e)).map(([id, { clips, ...n }]) => { assert.ok(Array.isArray(clips)); return [id, n]; }));
  assert.deepEqual(known, Object.fromEntries(old.resolved.map((n) => [n.id, n])));
});

test('ops: order, move, delete, duplicate', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'a' }), create({ type: 'rect', id: 'b', parent: 'a' }), create({ type: 'rect', id: 'c', parent: 'a' }), create({ type: 'rect', id: 'd', parent: 'a' }, 0)]));
  assert.equal(order(e), 'a d b c');
  ok(apply(e, [{ op: 'move', id: 'd', parent: 'a' }]));
  assert.equal(order(e), 'a b c d');
  ok(apply(e, [{ op: 'move', id: 'd', parent: 'a', index: 1 }]));
  assert.equal(order(e), 'a b d c');
  const r = ok(apply(e, [{ op: 'duplicate', id: 'a', newId: 'z', dx: 5, dy: -5 }]));
  assert.deepEqual(r.ids, ['z']);
  assert.equal(order(e), 'a b d c z n1 n2 n3');
  const z = doc(e).nodes.find((n) => n.id === 'z');
  assert.deepEqual([z.x, z.y], [5, -5]);
  ok(apply(e, [{ op: 'delete', id: 'a' }]));
  assert.equal(order(e), 'z n1 n2 n3');
  ok(e.call({ cmd: 'undo' }));
  assert.equal(order(e), 'a b d c z n1 n2 n3');
});

test('apply is atomic and names the failing op', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'a' })]));
  const before = state(e);
  const msg = bad(apply(e, [create({ type: 'rect', id: 'q', parent: 'a' }), { op: 'token_set', name: 'k', value: '#000000' }, { op: 'delete', id: 'a' }, { op: 'update', id: 'q', set: { x: 1 } }]), 'unknown_node');
  assert.match(msg, /ops\[3\]/);
  assert.equal(state(e), before);
  assert.equal(doc(e).rev, 1);
});

test('every error code', () => {
  const e = engine();
  const deep = Array.from({ length: 64 }, (_, i) => create({ type: 'frame', id: `f${i}`, parent: i ? `f${i - 1}` : '' }));
  ok(apply(e, [...deep, create({ type: 'rect', id: 'r' })]));
  bad(e.call('{"cmd":'), 'bad_json');
  bad(e.call('[]'), 'bad_request');
  bad(e.call({ cmd: 'nope' }), 'bad_request');
  bad(e.call({ cmd: 'doc', target: 'nope' }), 'unknown_target');
  bad(e.call({ cmd: 'draft_accept', id: 'main' }), 'unknown_target');
  const one = (op, code) => bad(apply(e, [op]), code);
  one({ op: 'delete', id: 'nope' }, 'unknown_node');
  one(create({ type: 'rect', id: 'r' }), 'duplicate_id');
  one(create({ type: 'rect', parent: 'r' }), 'bad_parent');
  one(create({ type: 'rect', parent: 'nope' }), 'bad_parent');
  one({ op: 'move', id: 'f0', parent: 'f5' }, 'cycle');
  one({ op: 'move', id: 'f0', parent: 'f0' }, 'cycle');
  one(create({ type: 'rect', parent: 'f63' }), 'limit');
  one({ op: 'move', id: 'r', parent: 'f63' }, 'limit');
  one({ op: 'update', id: 'r', x: 5 }, 'bad_request');
  one({ op: 'update', id: 'r', set: { parent: 'f0' } }, 'bad_request');
  one({ op: 'update', id: 'r', set: { colour: '#fff' } }, 'bad_request');
  for (const set of [{ x: 1e300 }, { w: -1 }, { x: '5' }, { x: null }, { opacity: 1.1 }, { fill: 'red' }, { fill: '#12345' }, { fill: '$no' }, { layout: 'row' }, { sizeW: 'hug' }, { sizeH: 'fill' }, { align: 'between' }, { visible: 1 }, { fontSize: 0 }, { text: 7 }]) one({ op: 'update', id: 'r', set }, 'bad_value');
  one({ op: 'update', id: 'r', set: { text: 'a'.repeat(10001) } }, 'limit');
  one(create({ type: 'rect', id: 'has space' }), 'bad_value');
  one({ op: 'move', id: 'r', parent: '', index: -1 }, 'bad_value');
  bad(apply(e, Array(6001).fill(create({ type: 'rect' }))), 'limit');
  ok(apply(e, [{ op: 'update', id: 'r', set: { text: 'ñ'.repeat(10000) } }]));
});

test('undo and redo', () => {
  const e = engine();
  const states = [state(e)];
  for (let i = 0; i < 5; i++) { ok(apply(e, [create({ type: 'rect', x: i }), { op: 'token_set', name: `t${i}`, value: '#00000' + i }], { label: `L${i}` })); states.push(state(e)); }
  for (let i = 4; i >= 0; i--) { assert.deepEqual([ok(e.call({ cmd: 'undo' })).label], [`L${i}`]); assert.equal(state(e), states[i]); }
  assert.equal(ok(e.call({ cmd: 'undo' })).done, false);
  for (let i = 1; i <= 3; i++) { assert.equal(ok(e.call({ cmd: 'redo' })).done, true); assert.equal(state(e), states[i]); }
  ok(apply(e, [create({ type: 'text' })]));
  assert.equal(ok(e.call({ cmd: 'redo' })).done, false);
});

test('a draft made again from its base and its ops is the same, whatever main is now', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'f', layout: 'row', w: 200, h: 80 }), create({ type: 'text', id: 't', parent: 'f', text: 'a' }), { op: 'component', id: 'f' }, { op: 'token_set', name: 'c', value: '#112233' }]));
  const base = ok(e.call({ cmd: 'save' })).file, steps = [
    [create({ type: 'rect', fill: '$c' }), { op: 'instance', component: 'f', x: 300 }, { op: 'duplicate', id: 'f' }], [{ op: 'update', id: 'd_1', set: { w: 33 } }, create({ type: 'text', text: 'z' })]];
  ok(e.call({ cmd: 'draft_new', id: 'd', label: 'L' })); for (const s of steps) ok(apply(e, s, { target: 'd' }));
  const was = state(e, 'd'), f = engine();
  ok(apply(e, [create({ type: 'ellipse', id: 'later' })]));
  ok(f.call({ cmd: 'load', file: ok(e.call({ cmd: 'save' })).file })); ok(f.call({ cmd: 'draft_new', id: 'd', label: 'L', file: base })); for (const s of steps) ok(apply(f, s, { target: 'd' }));
  assert.equal(state(f, 'd'), was); ok(e.call({ cmd: 'draft_accept', id: 'd' })); ok(f.call({ cmd: 'draft_accept', id: 'd' })); assert.equal(state(f), state(e));
  assert.equal(f.call({ cmd: 'draft_new', id: 'x', file: { version: 9 } }).ok, false); assert.deepEqual(ok(f.call({ cmd: 'draft_list' })).drafts, []);
});

test('drafts: diff, accept as one step, conflict, discard', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'a' }), create({ type: 'rect', id: 'b', parent: 'a' }), create({ type: 'rect', id: 'c' })]));
  ok(e.call({ cmd: 'draft_new', id: 'ai', label: 'AI work' }));
  bad(e.call({ cmd: 'draft_new', id: 'ai' }), 'duplicate_id');
  assert.deepEqual(ok(apply(e, [create({ type: 'rect' }), { op: 'duplicate', id: 'a' }], { target: 'ai' })).ids, ['ai_1', 'ai_2']);
  ok(apply(e, [{ op: 'update', id: 'ai_3', set: { x: 9 } }, { op: 'update', id: 'b', set: { x: 3 } }, { op: 'delete', id: 'c' }], { target: 'ai' }));
  const list = ok(e.call({ cmd: 'draft_list' })).drafts;
  assert.deepEqual(list, [{ id: 'ai', label: 'AI work', baseRev: 1, ops: 5 }]);
  const d = ok(e.call({ cmd: 'draft_diff', id: 'ai' }));
  assert.deepEqual([d.added.sort(), d.removed, d.changed], [['ai_1', 'ai_2', 'ai_3'], ['c'], ['b']]);
  // Main gains a child inside the duplicated frame: the ids the draft knew must not shift.
  ok(apply(e, [create({ type: 'rect', id: 'new', parent: 'a' }, 0)]));
  const before = state(e);
  ok(e.call({ cmd: 'draft_accept', id: 'ai' }));
  const after = doc(e).nodes;
  assert.equal(after.find((n) => n.id === 'ai_3').x, 9);
  assert.equal(after.filter((n) => n.parent === 'ai_2').length, 2);
  assert.equal(ok(e.call({ cmd: 'undo' })).label, 'AI work');
  assert.equal(state(e), before);

  ok(e.call({ cmd: 'draft_new', id: 'k' }));
  ok(apply(e, [create({ type: 'rect' })], { target: 'k' }));
  ok(apply(e, [{ op: 'update', id: 'c', set: { x: 1 } }], { target: 'k' }));
  ok(apply(e, [{ op: 'delete', id: 'c' }]));
  const main = state(e), rev = doc(e).rev;
  bad(e.call({ cmd: 'draft_accept', id: 'k' }), 'conflict');
  assert.equal(state(e), main);
  assert.equal(doc(e).rev, rev);
  ok(e.call({ cmd: 'undo' }));
  ok(e.call({ cmd: 'draft_accept', id: 'k' }));
  ok(e.call({ cmd: 'draft_new', id: 'gone' }));
  ok(e.call({ cmd: 'draft_discard', id: 'gone' }));
  bad(e.call({ cmd: 'doc', target: 'gone' }), 'unknown_target');
});

test('diff reports a pure reorder once', () => {
  const e = engine();
  ok(apply(e, ['a', 'b', 'c', 'd'].map((id) => create({ type: 'rect', id }))));
  ok(e.call({ cmd: 'draft_new', id: 'd1' }));
  ok(apply(e, [{ op: 'move', id: 'a', parent: '' }], { target: 'd1' }));
  assert.deepEqual(ok(e.call({ cmd: 'draft_diff', id: 'd1' })).changed, ['a']);
});

test('tokens', () => {
  const e = engine();
  bad(apply(e, [create({ type: 'rect', fill: '$p' })]), 'bad_value');
  ok(apply(e, [{ op: 'token_set', name: 'p', value: '#4f46e5' }, create({ type: 'rect', id: 'r', fill: '$p' })]));
  assert.equal(boxes(e).r.fill, '#4f46e5');
  bad(apply(e, [{ op: 'token_delete', name: 'p' }]), 'bad_value');
  ok(apply(e, [{ op: 'token_set', name: 'p', value: '#00000080' }]));
  assert.equal(boxes(e).r.fill, '#00000080');
  ok(apply(e, [{ op: 'update', id: 'r', set: { fill: '' } }, { op: 'token_delete', name: 'p' }]));
  assert.deepEqual(doc(e).tokens, {});
});

test('auto-layout row: hug, fill, fixed, padding, align, justify', () => {
  const e = engine();
  ok(apply(e, [
    create({ type: 'frame', id: 'f', layout: 'row', x: 10, y: 20, w: 300, h: 60, gap: 10, padX: 20, padY: 5, align: 'center' }),
    create({ type: 'rect', id: 'a', parent: 'f', w: 40, h: 20 }), create({ type: 'rect', id: 'b', parent: 'f', sizeW: 'fill', sizeH: 'fill' }),
    create({ type: 'rect', id: 'c', parent: 'f', w: 50, h: 10 }), create({ type: 'rect', id: 'hid', parent: 'f', visible: false }),
  ]));
  let b = boxes(e);
  assert.deepEqual([rect(b.a), rect(b.b), rect(b.c)], [[30, 40, 40, 20], [80, 25, 150, 50], [240, 45, 50, 10]]);
  assert.equal(b.hid, undefined);
  ok(apply(e, [{ op: 'update', id: 'b', set: { sizeW: 'fixed', w: 10 } }, { op: 'update', id: 'f', set: { justify: 'between' } }]));
  b = boxes(e);
  assert.deepEqual([b.a.x, b.b.x, b.c.x], [30, 150, 240]);
  ok(apply(e, [{ op: 'update', id: 'f', set: { justify: 'end' } }]));
  assert.equal(boxes(e).c.x + 50, 290);
  ok(apply(e, [{ op: 'update', id: 'f', set: { sizeW: 'hug', sizeH: 'hug' } }]));
  assert.deepEqual(rect(boxes(e).f), [10, 20, 160, 110]);
});

test('auto-layout col nested: hug around fill, wrapped text', () => {
  const e = engine();
  ok(apply(e, [
    create({ type: 'frame', id: 'card', layout: 'col', w: 200, sizeH: 'hug', gap: 8, padX: 10, padY: 10 }),
    create({ type: 'text', id: 't', parent: 'card', sizeW: 'fill', text: 'The quick brown fox jumps over the lazy dog', lineHeight: 1.5 }),
    create({ type: 'frame', id: 'row', parent: 'card', layout: 'row', sizeW: 'fill', sizeH: 'hug', justify: 'between' }),
    create({ type: 'rect', id: 'l', parent: 'row', w: 30, h: 30 }), create({ type: 'rect', id: 'r', parent: 'row', w: 30, h: 40 }),
  ]));
  const b = boxes(e);
  assert.equal(b.t.w, 180);
  assert.deepEqual(b.t.lines.map((l) => l.text), ['The quick brown fox', 'jumps over the lazy dog']);
  assert.equal(b.t.h, 48);
  assert.deepEqual(rect(b.row), [10, 66, 180, 40]);
  assert.equal(b.r.x, 160);
  assert.equal(b.card.h, 116);
});

test('text: Arial widths, alignment, long words, newlines, bold', () => {
  const e = engine();
  ok(apply(e, [
    create({ type: 'text', id: 'a', text: 'AV', fontSize: 2048, lineHeight: 1 }), create({ type: 'text', id: 'b', text: 'AV', fontSize: 2048, fontWeight: 600 }),
    create({ type: 'text', id: 'nl', text: 'one\n\nthree\n' }), create({ type: 'text', id: 'long', text: 'x'.repeat(50), w: 40, sizeW: 'fixed' }),
    create({ type: 'text', id: 'r', text: 'hi', w: 100, sizeW: 'fixed', textAlign: 'right' }), create({ type: 'text', id: 'zero', text: 'abc def', w: 0, sizeW: 'fixed' }),
    create({ type: 'text', id: 'empty' }), create({ type: 'text', id: 'cjk', text: '日本🙂', fontSize: 100 }),
  ]));
  const b = boxes(e);
  assert.deepEqual([b.a.w, b.b.w, b.cjk.w], [2732, 2845, 300]);
  assert.deepEqual(b.nl.lines.map((l) => l.text), ['one', '', 'three', '']);
  assert.ok(b.long.lines.length > 5 && b.long.lines.map((l) => l.text).join('') === 'x'.repeat(50));
  assert.ok(Math.abs(b.r.lines[0].x + 16 * (1139 + 455) / 2048 - 100) < 0.01);
  ok(apply(e, [create({ type: 'text', id: 'mix', text: '  aa  bb   cc ', w: 48, sizeW: 'fixed' })]));
  assert.deepEqual(boxes(e).mix.lines.map((l) => l.text), ['  aa', 'bb   cc']);
  assert.equal(b.zero.lines.length, 1);
  assert.equal(b.empty.lines.length, 1);
});

test('clip and opacity accumulate', () => {
  const e = engine();
  ok(apply(e, [
    create({ type: 'frame', id: 'a', opacity: 0.5 }), create({ type: 'frame', id: 'b', parent: 'a', x: 50, y: 50, opacity: 0.5 }),
    create({ type: 'rect', id: 'c', parent: 'b', x: 200 }), create({ type: 'frame', id: 'n', parent: 'b', x: 80, clip: false }), create({ type: 'rect', id: 'd', parent: 'n' }),
  ]));
  const b = boxes(e);
  assert.deepEqual([b.a.clipRect, b.b.clipRect, b.c.clipRect, b.d.clipRect, b.c.opacity], [null, [0, 0, 100, 100], [50, 50, 50, 50], [50, 50, 50, 50], 0.25]);
});

test('clips keep the radius of each ancestor and drop those that cannot cut', () => {
  const e = engine();
  ok(apply(e, [
    create({ type: 'frame', id: 'phone', x: 10, y: 10, w: 100, h: 200, radius: 40 }), create({ type: 'frame', id: 'bar', parent: 'phone', y: 150, w: 100, h: 50 }),
    create({ type: 'rect', id: 'tab', parent: 'bar' }), create({ type: 'frame', id: 'mid', parent: 'phone', y: 60, w: 100, h: 50, radius: 999 }),
    create({ type: 'rect', id: 'dot', parent: 'mid' }), create({ type: 'frame', id: 'open', parent: 'phone', clip: false }), create({ type: 'rect', id: 'free', parent: 'open' }),
  ]));
  const b = boxes(e), phone = [10, 10, 100, 200, 40];
  assert.deepEqual([b.phone.clips, b.phone.clipRect], [[], null]);
  assert.deepEqual([b.tab.clips, b.tab.clipRect], [[phone, [10, 160, 100, 50, 0]], [10, 160, 100, 50]], 'the bar reaches the round corners');
  assert.deepEqual([b.dot.clips, b.dot.clipRect], [[[10, 70, 100, 50, 25]], [10, 70, 100, 50]], 'the frame in the middle does not');
  assert.deepEqual(b.free.clips, [phone]);
});

test('save and load', () => {
  const e = engine();
  ok(apply(e, [{ op: 'token_set', name: 'p', value: '#010203' }, create({ type: 'frame', id: 'a', layout: 'row' }), create({ type: 'rect', id: 'b', parent: 'a', sizeW: 'fill', fill: '$p', x: 0.1, name: '"\\\n\u0001é' })]));
  ok(apply(e, [{ op: 'update', id: 'a', set: { layout: 'none' } }])); // leaves a stale "fill"
  const { file: saved } = ok(e.call({ cmd: 'save' }));
  const f = engine();
  ok(f.call({ cmd: 'draft_new', id: 'x' }));
  ok(f.call({ cmd: 'load', file: saved }));
  assert.equal(state(f), state(e));
  assert.deepEqual(ok(f.call({ cmd: 'draft_list' })).drafts, []);
  assert.equal(ok(f.call({ cmd: 'undo' })).done, false);
  const before = state(f);
  const node = { type: 'frame', id: 'a' };
  for (const [broken, code] of [
    [{}, 'bad_request'], [{ version: 2, nodes: [] }, 'bad_request'], [{ version: 1, nodes: {} }, 'bad_request'], [{ version: 1, nodes: [{ type: 'rect' }] }, 'bad_request'],
    [{ version: 1, nodes: [node, node] }, 'duplicate_id'], [{ version: 1, nodes: [{ ...node, parent: 'b' }, { type: 'frame', id: 'b', parent: 'a' }] }, 'bad_parent'],
    [{ version: 1, nodes: [{ ...node, x: 1e99 }] }, 'bad_value'], [{ version: 1, nodes: [], tokens: { a: 'red' } }, 'bad_value'],
    [{ version: 1, nodes: Array.from({ length: 5001 }, (_, i) => ({ type: 'rect', id: `r${i}` })) }, 'limit'],
  ]) bad(f.call({ cmd: 'load', file: broken }), code);
  assert.equal(state(f), before);
});

test('export_html escapes and uses flex', () => {
  const e = engine();
  ok(apply(e, [
    { op: 'token_set', name: 'p', value: '#010203' }, create({ type: 'frame', id: 'a', name: '</title><script>x()</script>', layout: 'col', fill: '$p' }),
    create({ type: 'frame', id: 'btn', name: 'Button', parent: 'a', layout: 'row', sizeW: 'hug', sizeH: 'hug' }), create({ type: 'text', parent: 'btn', text: '<img src=x onerror="a">\'&\u0000' }),
    create({ type: 'text', parent: 'a', text: 'Title', fontSize: 40 }), create({ type: 'rect', parent: 'a', visible: false, name: 'hidden' }),
  ]));
  const { html } = ok(e.call({ cmd: 'export_html', id: 'a' }));
  assert.ok(!html.includes('<script') && !html.includes('<img') && !html.includes('\0'));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;a&quot;&gt;&#39;&amp;') && html.includes('display:flex') && html.includes('var(--p)') && html.includes('<h1') && html.includes('<button'));
  for (const tag of ['main', 'button', 'h1', 'span']) assert.equal(html.split(`<${tag} `).length, html.split(`</${tag}>`).length, tag);
  bad(e.call({ cmd: 'export_html', id: 'zz' }), 'unknown_node');
});

test('export_html clips with round corners and keeps strokes inside', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'a', radius: 40, stroke: '#112233', strokeW: 2 }), create({ type: 'rect', parent: 'a' })]));
  const rule = /\.n0\{(.*)\}/.exec(ok(e.call({ cmd: 'export_html', id: 'a' })).html)[1];
  for (const part of ['border-radius:40px;', 'overflow:hidden;', 'box-shadow:inset 0 0 0 2px #112233;']) assert.ok(rule.includes(part), rule);
});

test('hostile bytes never trap', () => {
  const e = engine();
  ok(apply(e, [create({ type: 'frame', id: 'a' })]));
  const before = state(e);
  const good = enc.encode(JSON.stringify({ cmd: 'apply', ops: [create({ type: 'text', text: 'ñandú 日本', x: -1.5e2 })] }));
  const next = random(7);
  const answers = (bytes) => { const r = JSON.parse(e.raw(bytes)); assert.equal(typeof r.ok, 'boolean'); return r; };
  for (const s of ['', ' ', '\0', '{', '"', '[[[[', '{"cmd":"apply","ops":[' + '['.repeat(100000), '['.repeat(500000), '{"a":'.repeat(100000), '{"cmd":"doc"} x', '\ufeff{"cmd":"doc"}', '{"cmd":"doc","target":"\\ud800"}']) assert.equal(answers(enc.encode(s)).ok, false, s.slice(0, 20));
  assert.equal(answers(Uint8Array.from([0x22, 0xff, 0xfe, 0x22])).error.code, 'bad_json');
  assert.equal(answers(Uint8Array.from([...enc.encode('{"cmd":"'), 0xc0, 0x80, ...enc.encode('"}')])).error.code, 'bad_json');
  for (let i = 0; i < 3000; i++) {
    const b = good.slice(0, next(4) ? good.length : next(good.length));
    for (let k = next(4); k >= 0 && b.length; k--) b[next(b.length)] = next(256);
    answers(b);
  }
  ok(e.call({ cmd: 'load', file: JSON.parse(before.replace('{', '{"version":1,')) }));
  assert.equal(state(e), before);
  // Every kind of value in every field, of nodes and of ops.
  const values = ['null', 'true', '-1', '0', '-0', '1e308', '1e999', '-1e999', '1e-320', '18446744073709551616', '-9223372036854775809', '0.1', '""', '"$"', '"$$a"', '"#"', '"\\u0000"', '"\\ud83d"', '[]', '{}', '[1]', '{"a":1}', `"${'z'.repeat(9999)}"`];
  const fields = Object.keys(JSON.parse(before).nodes[0]);
  for (const v of values) {
    for (const f of fields) {
      e.call(`{"cmd":"apply","ops":[{"op":"update","id":"a","set":{"${f}":${v}}}]}`);
      e.call(`{"cmd":"apply","ops":[{"op":"create","node":{"type":"text","${f}":${v}}}]}`);
    }
    for (const op of ['create', 'update', 'move', 'delete', 'duplicate', 'token_set', 'token_delete'])
      for (const f of ['op', 'node', 'index', 'id', 'set', 'parent', 'newId', 'dx', 'dy', 'name', 'value']) e.call(`{"cmd":"apply","ops":[{"op":"${op}","id":"a","parent":"","name":"t","value":"#000000","${f}":${v}}]}`), e.call(`{"cmd":"apply","ops":[{"op":"duplicate","id":"a","${f}":${v}}]}`), e.call({ cmd: 'undo' });
    for (const cmd of ['apply', 'doc', 'draft_new', 'draft_diff', 'draft_accept', 'draft_discard', 'load', 'export_html']) for (const f of ['cmd', 'target', 'label', 'ops', 'id', 'file']) e.call(`{"cmd":"${cmd}","${f}":${v}}`);
    ok(e.call({ cmd: 'resolve' }));
  }
  // The coordinates at their limits still resolve to finite numbers.
  const m = engine();
  ok(apply(m, Array.from({ length: 60 }, (_, i) => create({ type: 'frame', id: `f${i}`, parent: i ? `f${i - 1}` : '', x: 1e6, y: -1e6, w: 1e6, h: 1e6, layout: i % 2 ? 'row' : 'none', gap: 1e6, padX: 1e6, strokeW: 1e6 }))));
  ok(apply(m, [create({ type: 'text', parent: 'f59', text: 'M'.repeat(10000), fontSize: 10000, lineHeight: 100, sizeW: 'fill' })]));
  for (const b of Object.values(boxes(m))) for (const v of rect(b)) assert.ok(Number.isFinite(v));
  assert.equal(x.eng_call(12345n, 0, 0), 0); // a bogus handle
  ok(e.call({ cmd: 'doc' }));
});

test('limits: 5000 nodes, history and draft counts', () => {
  const e = engine();
  for (let k = 0; k < 10; k++) ok(apply(e, Array(500).fill(create({ type: 'rect' }))));
  bad(apply(e, [create({ type: 'rect' })]), 'limit');
  bad(apply(e, [{ op: 'duplicate', id: 'n1' }]), 'limit');
  assert.equal(doc(e).nodes.length, 5000);
  for (let i = 0; i < 250; i++) ok(apply(e, [{ op: 'update', id: 'n1', set: { x: i + 1 } }]));
  let steps = 0;
  while (ok(e.call({ cmd: 'undo' })).done) steps++;
  assert.equal(steps, 200);
  const f = engine();
  for (let i = 0; i < 32; i++) ok(f.call({ cmd: 'draft_new' }));
  bad(f.call({ cmd: 'draft_new' }), 'limit');
});

test('memory: big texts are refused before they exhaust the engine', () => {
  const e = engine();
  const ops = Array(500).fill(create({ type: 'text', text: 'w'.repeat(10000) }));
  ok(apply(e, ops));
  bad(apply(e, ops), 'limit');
  for (let i = 0; i < 40; i++) { ok(e.call({ cmd: 'undo' })); ok(apply(e, ops)); }
  assert.ok(x.memory.buffer.byteLength < 700e6, `memory ${x.memory.buffer.byteLength}`);
});

componentTests({ test, engine, ok, bad, apply, create, doc, boxes, state, random });

/** Deterministic generator: next(n) is an integer below n. */
function random(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

function randomOp(next, ids, frames, tokens) {
  const pick = (a) => a[next(a.length)] ?? 'nope';
  const parent = () => (next(3) ? pick(frames) : '');
  const paint = () => (next(3) ? '#a0b0c0' : `$${pick(tokens)}`);
  const at = next(2) ? { index: next(6) } : {};
  switch (next(10)) {
    case 0: case 1: case 2: case 3: {
      const type = pick(['frame', 'frame', 'rect', 'ellipse', 'text', 'icon']);
      return { op: 'create', ...at, node: { type, parent: parent(), x: next(400) - 100, w: next(300), h: next(300) + 0.25, visible: next(8) > 0, ...(type === 'frame' ? { layout: pick(['none', 'row', 'col']), gap: next(20), justify: pick(['start', 'center', 'end', 'between']) } : {}), ...(type === 'text' ? { text: 'word '.repeat(next(30)) } : {}), ...(type === 'text' && next(2) ? { font: pick(['Inter', 'Lora', 'JetBrains Mono', 'Nope']) } : {}), ...(type === 'icon' ? { icon: pick(['x', 'house', 'nope']) } : {}), ...(next(4) ? {} : { fill: paint() }) } };
    }
    case 4: case 5: return { op: 'update', id: pick(ids), set: pick([{ x: next(100) }, { layout: pick(['none', 'row', 'col']) }, { sizeW: pick(['fill', 'hug', 'fixed']) }, { sizeH: pick(['fill', 'hug', 'fixed']), h: next(90) }, { name: `n${next(9)}`, stroke: paint() }, { image: next(2) ? 'ab'.repeat(16) : '', fit: pick(['cover', 'contain']) }, { gradient: next(3) ? `${next(360)} ${paint()} ${paint()}@${next(120)}` : '' }, { shadow: next(3) ? `0 ${next(20)} ${next(40)} ${paint()}` : '' }]) };
    case 6: case 7: return { op: 'move', id: pick(ids), parent: parent(), ...at };
    case 8: return next(2) ? { op: 'delete', id: pick(ids) } : { op: 'duplicate', id: pick(ids), dx: 10 };
    default: return next(3) ? { op: 'token_set', name: `t${next(6)}`, value: `#${String(next(1e6)).padStart(6, '0')}` } : { op: 'token_delete', name: `t${next(6)}` };
  }
}

function checkInvariants(e, target) {
  const { nodes, tokens } = doc(e, target);
  const seen = new Map(), hidden = new Set();
  for (const n of nodes) {
    assert.ok(!seen.has(n.id), `repeated ${n.id}`);
    if (n.parent !== '') assert.equal(seen.get(n.parent)?.type, 'frame', `orphan ${n.id}`); // parents first: no cycles either
    const depth = n.parent === '' ? 1 : seen.get(n.parent).depth + 1;
    assert.ok(depth <= 64);
    seen.set(n.id, { type: n.type, depth });
    if (!n.visible || hidden.has(n.parent)) hidden.add(n.id);
    for (const p of [n.fill, n.stroke, ...`${n.gradient} ${n.shadow}`.split(/[ ,@]+/)]) if (p.startsWith('$')) assert.ok(p.slice(1) in tokens, `lost token ${p}`);
  }
  const shown = ok(e.call({ cmd: 'resolve', target })).nodes;
  assert.deepEqual(shown.map((n) => n.id), nodes.filter((n) => !hidden.has(n.id)).map((n) => n.id));
  for (const b of shown) for (const v of rect(b)) assert.ok(Number.isFinite(v), `${b.id} has ${v}`);
  return nodes;
}

for (const seed of [1, 2, 3, 4]) test(`random sequence, seed ${seed}`, () => {
  const next = random(seed), e = engine();
  const past = [state(e)];
  let done = 0, refused = 0;
  const ops = (target) => {
    const nodes = doc(e, target).nodes, tokens = Object.keys(doc(e, target).tokens);
    return Array.from({ length: 1 + next(4) }, () => randomOp(next, nodes.map((n) => n.id), nodes.filter((n) => n.type === 'frame').map((n) => n.id), tokens));
  };
  for (let i = 0; i < 700; i++) {
    const before = past.at(-1), kind = next(12);
    if (kind === 0) {
      // Undo a stretch and redo it: every state must come back exactly.
      const n = Math.min(next(8), past.length - 1);
      for (let k = 1; k <= n; k++) { assert.ok(ok(e.call({ cmd: 'undo' })).done); assert.equal(state(e), past.at(-1 - k)); }
      for (let k = n - 1; k >= 0; k--) { assert.ok(ok(e.call({ cmd: 'redo' })).done); assert.equal(state(e), past.at(-1 - k)); }
    } else if (kind === 1) {
      ok(e.call({ cmd: 'draft_new', id: 'dr' }));
      for (let k = 0; k < 4; k++) apply(e, ops('dr'), { target: 'dr' });
      checkInvariants(e, 'dr');
      const draft = state(e, 'dr'), diff = ok(e.call({ cmd: 'draft_diff', id: 'dr' }));
      assert.equal(state(e), before);
      ok(e.call({ cmd: 'draft_accept', id: 'dr' }));
      assert.equal(state(e), draft, 'the replay differs from the draft');
      if (draft !== before) past.push(draft);
      if (diff.added.length + diff.removed.length + diff.changed.length === 0) assert.equal(JSON.stringify(JSON.parse(draft).nodes), JSON.stringify(JSON.parse(before).nodes));
    } else {
      const rev = doc(e).rev, r = apply(e, ops('main')), now = state(e);
      if (r.ok) { done++; if (r.rev !== rev) past.push(now); else assert.equal(now, before); } else { refused++; assert.equal(now, before, 'a refused apply changed something'); }
    }
    if (past.length > 150) past.splice(0, past.length - 150);
    if (i % 5 === 0) checkInvariants(e, 'main');
  }
  assert.ok(done > 100 && refused > 50, `${done} applied, ${refused} refused`);
});

test('speed with 2000 nodes', () => {
  const e = engine();
  for (let k = 0; k < 4; k++) {
    const ops = [];
    for (let i = 0; i < 100; i++) {
      const id = `c${k}_${i}`;
      ops.push(create({ type: 'frame', id, layout: 'col', sizeH: 'hug', w: 240, gap: 8, padX: 12, padY: 12, x: i * 250, y: k * 400 }),
        create({ type: 'text', parent: id, text: 'Card title', fontWeight: 700, fontSize: 20 }), create({ type: 'text', parent: id, sizeW: 'fill', text: 'A description long enough to wrap over a few lines inside the card.' }),
        create({ type: 'rect', parent: id, sizeW: 'fill', h: 80 }), create({ type: 'ellipse', parent: id, w: 24, h: 24 }));
    }
    ok(apply(e, ops));
  }
  const req = enc.encode('{"cmd":"resolve"}');
  const time = (n, f) => { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); f(i); t.push(performance.now() - s); } t.sort((a, b) => a - b); return t[n >> 1]; };
  const resolve = time(60, () => e.raw(req));
  assert.equal(JSON.parse(e.raw(req)).nodes.length, 2000);
  const one = time(60, (i) => ok(apply(e, [{ op: 'update', id: 'c0_0', set: { x: i } }])));
  console.log(`     resolve of 2000 nodes: ${resolve.toFixed(2)} ms (median of 60, JSON output included); one-op apply: ${one.toFixed(2)} ms; wasm memory ${(x.memory.buffer.byteLength / 1e6).toFixed(0)} MB`);
  assert.ok(resolve < 200);
});

// The random sequences are slow and independent, so each one runs in its own process. The rest runs
// here meanwhile, except the speed test, which waits until the machine is quiet.
const only = process.argv[3], [slow, rest] = [tests.filter(([n]) => n.startsWith('random')), tests.filter(([n]) => !n.startsWith('random') && !n.startsWith('speed'))];
let failed = 0;
const go = (list) => {
  for (const [name, run] of list) {
    const s = performance.now();
    try { run(); console.log(`ok   ${name} (${(performance.now() - s).toFixed(0)} ms)`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${String(err.stack ?? err).split('\n').slice(0, 12).join('\n     ')}`); }
  }
};
if (only) go(tests.filter(([n]) => n === only));
else {
  const others = slow.map(([name]) => new Promise((done) => spawn(process.execPath, [fileURLToPath(import.meta.url), file, name], { stdio: 'inherit' }).on('close', (code) => { if (code) failed++; done(); })));
  go(rest);
  await Promise.all(others);
  go(tests.filter(([n]) => n.startsWith('speed')));
  console.log(`${tests.length - failed} of ${tests.length} passed`);
}
process.exit(failed || !tests.length ? 1 : 0);
