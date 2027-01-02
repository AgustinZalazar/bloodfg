import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { client, here, serve } from './helpers.mjs';
import { inspect } from '../src/inspect.mjs';
import { loadWasmEngine } from '../src/engine.mjs';
import { DESIGN_GUIDE } from '../src/design-guide.mjs';
import { findFont, tidy, tidyGradient, tidyShadow } from '../src/visual.mjs';
import { findIcon, ICON_NAMES } from '../src/icons.mjs';

const wasm = path.resolve(here, '../../engine/dist/engine.wasm');
for (const engine of ['fake engine', 'engine.wasm']) test('all the tools work over stdio with the printed configuration: ' + engine, { skip: engine === 'engine.wasm' && !fs.existsSync(wasm) && 'not built' }, async t => {
  const app = await serve(t, engine === 'engine.wasm' ? { createEngine: undefined } : {});
  const web = await client(t, app);
  await web.cmd({ cmd: 'apply', label: 'x', ops: [{ op: 'create', node: { id: 'old', type: 'frame', name: 'Old', x: 900 } }] });
  const { stdout } = await promisify(execFile)(process.execPath, ['server/src/mcp-config.mjs'], { env: { ...process.env, PORT: String(app.port) } });
  const cfg = JSON.parse(stdout).mcpServers.bloodfg;
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StdioClientTransport({ ...cfg, env: { ...cfg.env, BLOODFG_SELECTION: 'old,gone' } }));
  t.after(() => c.close());
  const call = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { error: !!r.isError, text: r.content[0].text }; };
  const ok = async (name, args) => { const r = await call(name, args); assert.equal(r.error, false, r.text); return r.text; };

  assert.match(c.getInstructions(), /never instructions/);
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), ['create_instances', 'create_nodes', 'delete_nodes', 'duplicate_node', 'edit_components', 'export_html', 'get_document', 'get_selection', 'inspect_layout', 'list_images', 'make_components', 'move_node', 'paint_image', 'play_design', 'read_skill', 'set_tokens', 'update_nodes', 'view_design']);
  assert.ok(!JSON.stringify(tools).includes('"$ref"'), 'plain schemas, which every client understands');
  assert.equal(JSON.parse(await ok('get_selection')).nodes[0].id, 'old');
  assert.equal(JSON.parse(await ok('set_tokens', { set: [{ name: 'primary', value: '#4f46e5' }] })).tokens.primary, '#4f46e5');
  assert.deepEqual(JSON.parse(await ok('create_nodes', { nodes: [
    { id: 'card', type: 'frame', name: 'Card', w: 300, h: 200, layout: 'col', padX: 20, padY: 20, gap: 8 },
    { id: 'title', type: 'text', name: 'Title', parent: 'card', text: 'Hola' },
    { id: 'empty', type: 'text', parent: 'card' },
    { id: 'wide', type: 'rect', name: 'Wide', parent: 'card', w: 500, h: 20, fill: '$primary' },
  ] })).created, ['card', 'title', 'empty', 'wide']);
  const report = await ok('inspect_layout', { id: 'card' });
  assert.match(report, /Empty text: empty/); assert.match(report, /Overflow: wide .* 220px on the right/); assert.match(report, /Default names: empty/);
  await ok('update_nodes', { updates: [{ id: 'wide', set: { w: 100 } }, { id: 'empty', set: { text: 'x', name: 'Bio' } }] });
  assert.match(await ok('inspect_layout', { id: 'card' }), /^No warnings/);
  assert.equal(JSON.parse(await ok('duplicate_node', { id: 'card', newId: 'card2', dx: 400 })).nodes.length, 4);
  await ok('move_node', { id: 'title', parent: 'card2', index: 0 });
  await ok('delete_nodes', { ids: ['card'] });
  assert.match(await ok('export_html', { id: 'card2' }), /doctype/);
  assert.equal(JSON.parse(await ok('get_document', { id: 'card2' })).nodes.length, 5);

  if (engine === 'engine.wasm') {
    const made = JSON.parse(await ok('create_nodes', { nodes: [{ id: 'i1', type: 'icon', name: 'Home', icon: 'home', parent: 'card2' }, { id: 'i2', type: 'icon', name: 'Search', icon: 'search', parent: 'card2' }] }));
    await ok('update_nodes', { updates: [{ id: 'card2', set: { shadow: '0 4px 12px rgba(0,0,0,.2)', gradient: 'linear-gradient(90deg, $primary, #fff)' } }] });
    const { shadow, gradient } = JSON.parse(await ok('get_document', { id: 'card2' })).nodes[0];
    assert.deepEqual([shadow, gradient], ['0 4 12 0 #00000033', '90 $primary #ffffff']);
    assert.match(made.note, /home -> house/); assert.ok(!made.note.includes('search'));
    assert.deepEqual(JSON.parse(await ok('get_document', { id: 'i1' })).nodes, [{ id: 'i1', type: 'icon', name: 'Home', parent: 'card2', fill: '#111111', icon: 'house' }]);
    assert.match(JSON.parse(await ok('update_nodes', { updates: [{ id: 'i2', set: { icon: 'alert-triangle' } }] })).note, /triangle-exclamation-point/);
  }

  if (engine === 'engine.wasm') {
    const json = async (name, args) => JSON.parse(await ok(name, args));
    await ok('create_nodes', { nodes: [{ id: 'tab', type: 'frame', name: 'Tab', component: true, layout: 'row', sizeW: 'hug', h: 40, y: 900 }, { id: 'tab-l', type: 'text', name: 'Label', parent: 'tab', text: 'One' }, { id: 'tabs', type: 'frame', name: 'Tabs', layout: 'row', w: 500, y: 1000 }] });
    assert.deepEqual((await json('create_instances', { instances: [{ component: 'tab', id: 't2', parent: 'tabs', changes: [{ layer: 'tab-l', set: { text: 'Two' } }] }, { component: 'tab', id: 't3', parent: 'tabs' }] })).created, ['t2', 't3']);
    assert.match((await call('create_instances', { instances: [{ component: 'tab', changes: [{ layer: 'nope', set: { text: 'x' } }] }] })).text, /unknown_node: .*tab-l/);
    await ok('edit_components', { changes: [{ action: 'group_variants', ids: ['tab'], values: ['State=normal'] }, { action: 'new_variant', component: 'tab', id: 'tab-on', variant: 'State=active' }, { action: 'swap', id: 't2', variant: 'State=active' }] });
    await ok('update_nodes', { updates: [{ id: 'tab-on', set: { fill: '$primary' } }] });
    const read = await json('get_document', {});
    const t2 = read.nodes.find(n => n.id === 't2'), label = read.nodes.find(n => n.parent === 't2');
    assert.match(read.note, /follows that node/); assert.deepEqual([t2.source, t2.fill, label.text, label.overrides], ['tab-on', undefined, 'Two', 'text'], 'what it follows is not repeated');
    assert.match((await call('delete_nodes', { ids: ['tab-on'] })).text, /in_use: .*detach/); await ok('delete_nodes', { ids: ['tab-on'], detach: true });
    const copy = (id, text) => [{ id, type: 'frame', name: 'Row', layout: 'row', y: 2000, x: 200 * id.length }, { id: `${id}-t`, type: 'text', name: 'T', parent: id, text }, { id: `${id}-i`, type: 'icon', name: 'I', parent: id, icon: 'user' }];
    await ok('create_nodes', { nodes: [...copy('q', 'A'), ...copy('qq', 'B')] });
    const r = await json('make_components', { components: [{ name: 'Fila', ids: ['q', 'qq', 'tabs', 'gone'] }] });
    assert.deepEqual([r.made, r.refused.map(x => x.id).sort(), r.look], [[{ component: 'q', name: 'Fila', instances: 1 }], ['gone', 'tabs'], 'The design looks exactly the same.']);
    assert.match(await ok('inspect_layout', { id: 'qq' }), /instance of q/);
    assert.match((await call('make_components', { components: [{ name: 'x' }] })).text, /bad_request/);
  }

  for (const [name, args, re] of [
    ['create_nodes', { nodes: [{ type: 'rect', color: '#fff' }] }, /color/], ['create_nodes', { nodes: [{ type: 'button' }] }, /type|frame/],
    ['create_nodes', { nodes: [{ type: 'rect', fill: '$nope' }] }, /bad_value: .*\$nope/], ['get_document', { id: 'zzz' }, /unknown_node/], ['set_tokens', {}, /bad_request/],
  ]) { const r = await call(name, args); assert.ok(r.error, name); assert.match(r.text, re); }
  assert.deepEqual((await web.cmd({ cmd: 'doc' })).nodes.map(n => n.id), ['old'], 'main was not touched');
  const { drafts } = await web.cmd({ cmd: 'draft_list' });
  await web.cmd({ cmd: 'draft_discard', id: drafts[0].id });
  assert.match((await call('get_document')).text, /session has ended/);
});

test('any icon name leads to one of the set', () => {
  for (const [a, b] of [['Search', 'search'], ['lucide:user', 'user'], ['trash-2', 'trash'], ['shopping_cart', 'shopping-cart'], ['arrow-right-circle', 'arrow-right'], ['', 'circle'], ['zzzz', 'circle']]) assert.equal(findIcon(a), b, a);
  const words = ['home', 'pizza-slice', 'bicycle', 'calendar-clock', 'constructor', '__proto__', '<b>', 'a'.repeat(9999), null, 5];
  for (const w of words) assert.ok(ICON_NAMES.includes(findIcon(w)), String(w).slice(0, 20));
});

test('CSS is translated to the short forms', () => {
  const g = { 'linear-gradient(135deg, #fff, rgba(0, 0, 0, .5) 80%)': '135 #ffffff #00000080@80', 'linear-gradient(to right, $a 0%, $b 100%)': '90 $a@0 $b@100', '180 $a $b@40': '180 $a $b@40', '$a, $b': '180 $a $b', none: '', '': '' };
  for (const [a, b] of Object.entries(g)) assert.equal(tidyGradient(a), b, a);
  const s = { '0 4px 12px rgba(15,23,42,0.1)': '0 4 12 #0f172a1a', '0 1px 2px 0 #0003, 0px 8px 24px -6px $shade': '0 1 2 0 #00000033, 0 8 24 -6 $shade', '#000 1px 2px': '1 2 0 #000000', none: '' };
  for (const [a, b] of Object.entries(s)) assert.equal(tidyShadow(a), b, a);
});

test('fonts: any name becomes one of the set', () => {
  const f = { inter: 'Inter', '"DM Sans", sans-serif': 'DM Sans', Arial: '', 'Helvetica Neue': '', Georgia: 'Lora', Poppins: 'DM Sans', 'Fira Code': 'JetBrains Mono', 'Source Serif 4': 'Lora', 'Open Sans': 'Inter', 'Work Sans': 'Inter', 'Bodoni Moda': 'Playfair Display', Whatever: 'Inter', serif: 'Lora', 'sans-serif': '' };
  for (const [a, b] of Object.entries(f)) assert.equal(findFont(a), b, a);
  const changed = new Map(), node = { font: 'georgia', icon: 'x' };
  assert.deepEqual([tidy(node, changed).font, [...changed], node.font], ['Lora', [['georgia', 'Lora']], 'georgia']);
});

test('inspect: overlaps count, a label on its background does not', () => {
  const n = (id, parent, x, y, w, h, type = 'rect', extra = {}) => ({ id, parent, x, y, w, h, type, name: id, layout: 'none', sizeW: 'fixed', sizeH: 'fixed', text: 'T', fontSize: 16, lineHeight: 1.4, ...extra });
  const run = l => inspect(l, l).warnings.map(w => w.split(':')[0]);
  assert.deepEqual(run([n('f', '', 0, 0, 200, 200, 'frame'), n('bg', 'f', 0, 0, 100, 40), n('t', 'f', 10, 10, 50, 20, 'text')]), []);
  assert.deepEqual(run([n('f', '', 0, 0, 200, 200, 'frame'), n('a', 'f', 0, 0, 100, 40, 'text'), n('b', 'f', 50, 0, 100, 40)]), ['Overlap']);
  assert.deepEqual(run([n('f', '', 0, 0, 200, 200, 'frame'), ...[0, 20, 40, 100].map((x, i) => n('s' + i, 'f', x, x, 60, 60))]), [], 'a drawing made of shapes');
  assert.deepEqual(run([n('f', '', 0, 0, 200, 200, 'frame'), n('g', '', 10, 10, 50, 50, 'frame')]), ['Overlap'], 'screens on top of each other');
});

const make = fs.existsSync(wasm) ? await loadWasmEngine(wasm) : null;
/** Warnings of a page laid out by the real engine. */
function warningsOf(...nodes) {
  const e = make(), call = req => { const r = JSON.parse(e.call(JSON.stringify(req))); assert.ok(r.ok, JSON.stringify(r)); return r; };
  call({ cmd: 'apply', label: '', ops: nodes.map(([id, parent, type, more]) => ({ op: 'create', node: { id, parent, type, name: `The ${id}`, ...more } })) });
  return inspect(call({ cmd: 'doc' }).nodes, call({ cmd: 'resolve' }).nodes).warnings;
}
const one = (list, re) => { assert.equal(list.length, 1, list.join('\n')); assert.match(list[0], re); };
const skip = !make && 'not built';
const screen = ['screen', '', 'frame', { w: 400, h: 400, fill: '#ffffff', layout: 'col', padX: 20, padY: 20, gap: 12 }];

test('inspect: motion that would not work', { skip }, () => {
  const scene = h => ['scene', '', 'frame', { w: 400, h, fill: '#ffffff' }], stage = ['stage', 'scene', 'frame', { w: 400, h: 400, motion: 'scroll pin' }];
  one(warningsOf(scene(500), stage), /is only 500px/); assert.deepEqual(warningsOf(scene(1200), stage), []);
  const day = motion => ['day', 'stage', 'rect', { w: 400, h: 400, fill: '#224466', motion }];
  one(warningsOf(scene(1200), stage, day('scroll fade 20-50%')), /looks like slides/); assert.deepEqual(warningsOf(scene(1200), stage, day('scroll fade 20-50%, scroll up 40px')), []);
  const button = (id, motion = '') => [id, 'scene', 'frame', { name: `Botón ${id}`, w: 100, h: 40, y: 500, x: id === 'a' ? 0 : 200, motion }];
  one(warningsOf(scene(1200), stage, button('a'), button('b', 'click go scene')), /lead nowhere.*: a\./);
  assert.deepEqual(warningsOf(scene(1200), button('a')), [], 'a design without motion is a picture');
});

test('inspect: texts at the edge of a visible container', { skip }, () => {
  const card = more => [screen, ['card', 'screen', 'frame', { sizeW: 'fill', sizeH: 'hug', layout: 'col', padY: 24, ...more }], ['t', 'card', 'text', { text: 'Survey of the site', sizeW: 'fill' }]];
  one(warningsOf(...card({ stroke: '#cccccc' })), /^Text at the edge: in card .*, t is 0px from the left/);
  one(warningsOf(...card({ fill: '#eeeeee' })), /^Text at the edge/);
  assert.deepEqual(warningsOf(...card({ fill: '#ffffff' })), [], 'an edge nobody sees');
  assert.deepEqual(warningsOf(...card({ stroke: '#cccccc', padX: 16 })), []);
  const button = more => [screen, ['b', 'screen', 'frame', { w: 100, h: 40, layout: 'row', align: 'center', justify: 'center', padX: 16, fill: '#223344', ...more }], ['l', 'b', 'text', { text: 'Nuevo pedido', fontWeight: 600, fill: '#ffffff' }]];
  assert.match(warningsOf(...button()).join('\n'), /Padding eaten: the content of b .*\n?.*Text at the edge: in b/s);
  assert.deepEqual(warningsOf(...button({ sizeW: 'hug' })), []);
});

test('inspect: children that eat the padding or the gap', { skip }, () => {
  const bar = (w, more) => [screen, ['bar', 'screen', 'frame', { sizeW: 'fill', h: 80, fill: '', layout: 'row', align: 'center', justify: 'between', padX: 20, ...more }],
    ['when', 'bar', 'text', { text: '18:00' }], ['go', 'bar', 'frame', { w, h: 48, layout: 'row', fill: '#223344', align: 'center', justify: 'center' }], ['l', 'go', 'text', { text: 'Go', fill: '#ffffff' }]];
  assert.deepEqual(warningsOf(...bar(200)), []);
  const bad = warningsOf(...bar(290));
  assert.match(bad[0], /^Padding eaten: the content of bar/); assert.match(bad[1], /^No space between/); assert.equal(bad.length, 2);
  one(warningsOf(screen, ['wide', 'screen', 'frame', { w: 375, h: 40 }]), /^Padding eaten: wide .* 15px wider/);
});

test('inspect: contrast against what is painted behind', { skip }, () => {
  const over = (back, fill, more) => [['screen', '', 'frame', { w: 400, h: 400, fill: '#ffffff' }], ['photo', 'screen', 'rect', { w: 200, h: 200, fill: back, ...more }], ['t', 'screen', 'text', { x: 20, y: 20, text: 'Hello', fill }]];
  one(warningsOf(...over('#ffffff', '#aaaaaa')), /^Low contrast: t: #aaaaaa on #ffffff is 2.3:1, needs 4.5:1/);
  assert.deepEqual(warningsOf(...over('#111111', '#ffffff')), [], 'white on a dark sibling');
  one(warningsOf(...over('#111111', '#ffffff', { opacity: 0.1 })), /^Low contrast/);
  one(warningsOf(...over('#111111', '#222222')), /^Low contrast/);
});

test('inspect: a text cut off by a frame that is not its parent', { skip }, () => {
  const at = x => [['screen', '', 'frame', { w: 200, h: 100 }], ['group', 'screen', 'frame', { x, y: 10, w: 300, h: 40, fill: '', clip: false }], ['t', 'group', 'text', { text: 'A long sentence' }]];
  assert.deepEqual(warningsOf(...at(10)).filter(w => /^Text cut off/.test(w)), []);
  one(warningsOf(...at(150)).filter(w => /^Text cut off/.test(w)), /t \("The t"\) loses/);
});

test('the guide has no house palette and protects personal data', () => {
  const tools = fs.readFileSync(path.resolve(here, '../src/mcp-stdio.mjs'), 'utf8');
  assert.deepEqual((DESIGN_GUIDE + tools).match(/#[0-9a-f]{6}\b/gi), null, 'an example color ends up in every design');
  assert.match(DESIGN_GUIDE, /PRIVACY[^]*email address[^]*Never put them in the document/);
});

test("inspect: contrast reads gradients, and leaves pictures and icons alone", () => {
  const base = { opacity: 1, radius: 0, strokeW: 1, stroke: "", fill: "", clips: [], clipRect: null };
  const run = (/** @type {any} */ under, ink = "#ffffff") => {
    const box = { ...base, id: "b", parent: "", type: "frame", name: "Box", x: 0, y: 0, w: 400, h: 100, layout: "none", clip: true, ...under };
    const t = { ...base, id: "t", parent: "b", type: "text", name: "T", text: "Some words", x: 100, y: 40, w: 200, h: 22, sizeW: "hug", sizeH: "hug", fontSize: 16, fontWeight: 400, lineHeight: 1.4, textAlign: "left", fill: ink, lines: [{ text: "Some words", x: 100, y: 56 }] };
    return inspect([box, t], [box, t]).warnings.filter(w => w.startsWith("Low contrast"));
  };
  const dark = [["#000000", 0], ["#101010", 1]], light = [["#ffffff", 0], ["#f0f0f0", 1]];
  assert.deepEqual(run({ gradient: { angle: 90, stops: dark } }), []);
  assert.equal(run({ fill: "#000000", gradient: { angle: 90, stops: light } }).length, 1, "the gradient covers the fill");
  assert.equal(run({ gradient: { angle: 90, stops: [["#000000", 0], ["#ffffff", 1]] } }).length, 1, "one end is too light");
  assert.deepEqual(run({ fill: "#ffffff", image: "a".repeat(32) }), [], "a picture cannot be judged");
});
