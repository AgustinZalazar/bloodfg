import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { EngineHost, loadWasmEngine } from '../src/engine.mjs';
import { buildPlay, readPage } from '../src/play.mjs';
import { ROOT } from '../src/server.mjs';
import { aimAgain, readMotion, writeMotion } from '../../web/js/motion.js';
import { transferTest } from './play-design.mjs';

const create = await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));
const engine = () => new EngineHost(create);
/** @param {any[]} ops */
function made(ops) { const e = engine(), r = e.call({ cmd: 'apply', ops }); assert.ok(r.ok, r.error?.message); return e.call({ cmd: 'doc' }); }

test('rules are read and written the same', () => {
  const s = 'click go a left 400ms, hover state [E=al pasar, T=x] 150ms out +20ms, click state [E=b] one, loop left 20000ms, click close';
  assert.equal(writeMotion(readMotion(s)), s);
  assert.equal(aimAgain(s, id => `${id}2`), s.replace('go a', 'go a2'));
  assert.deepEqual(readMotion(''), []);
});

test('the rules of the scroll and the links are read and reach the page', () => {
  const s = 'scroll up 120px 20-45% out, scroll grow 160% 0-40%, mouse follow 20px, loop sway, scroll pin, scroll fade, click visit https://a.com/x?b=1&c=2';
  assert.equal(writeMotion(readMotion(s)), s); assert.equal(aimAgain(s, () => 'z'), s);
  const { html } = buildPlay(engine(), made([...transferTest, { op: 'update', id: 'low', set: { motion: s } }]), 'home'), at = html.split('<script>')[0];
  assert.match(at, /far[^:]{1,8}:120,[^:]{1,8}part[^:]{1,8}:\[20,45\]/); assert.match(at, /https:\/\/a\.com\/x\?b=1&(amp;|#38;)c=2/);
});

test('the page of the engine is read whole', () => {
  const doc = made(transferTest), e = engine();
  e.call({ cmd: 'load', file: { version: 1, nodes: doc.nodes, tokens: doc.tokens } });
  const { html, ids } = e.call({ cmd: 'export_html', id: 'home' }), { root, rules } = readPage(html, ids);
  assert.equal(rules.size, ids.length);
  const seen = [];
  (function walk(/** @type {any} */ el) { seen.push(el.id); el.kids.forEach(walk); })(root);
  assert.deepEqual(seen, ids);
});

test('screens that can be reached, states, panels and nothing that runs from the text', () => {
  const doc = made(transferTest), { html, screens, missing } = buildPlay(engine(), doc, 'home');
  assert.deepEqual(screens, ['home', 'menu', 'prices', 'help']);
  assert.deepEqual(missing, ['gone']);
  assert.match(html, /:hover:not\(\.on\)\{[^}]*background:#224466;/);
  assert.match(html, /\.on \.x\d+\{display:/);
  assert.ok(html.includes('&lt;/script&gt;') && html.match(/<script>/g)?.length === 1);
  assert.equal((html.split('<script>')[0].match(/data-one=/g) ?? []).length, 3);
  assert.equal(html.split('<script>')[0].match(/ data-active/g)?.length, 1);
  assert.match(html, /class="s\dn\d+ off"/);
  // The document is only read.
  assert.deepEqual(made(transferTest), doc);
});

test('the variant that is one at a time is the one that the rule with "one" asks for', () => {
  const ops = [...transferTest, { op: 'update', id: 'row', set: { motion: 'click state [Estado=abierta]' } }, { op: 'update', id: 'row-o', set: { motion: 'click state [Estado=cerrada] one' } }];
  assert.equal(buildPlay(engine(), made(ops), 'home').html.split('<script>')[0].match(/ data-active/g)?.length, 2);
});

test('a menu that is part of a screen opens at its height in it', () => {
  const ops = [...transferTest, { op: 'create', node: { id: 'sheet', type: 'frame', name: 'Hoja', parent: 'help', w: 300, h: 80 } }, { op: 'update', id: 'title', set: { motion: 'click open sheet' } }];
  assert.match(buildPlay(engine(), made(ops), 'home').html, /data-down="22"/);
});

test('a frame that is not there is refused', () => assert.throws(() => buildPlay(engine(), made(transferTest), 'nope'), /frame/));
