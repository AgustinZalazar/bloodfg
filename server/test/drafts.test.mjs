// Drafts on the disk: they come back the same after closing, after being killed and after a crash.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { crashAt, engines, open, tmp } from './helpers.mjs';

const make = await engines();
const folder = t => { const d = tmp(); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const rect = (id, more) => ({ op: 'create', node: { type: 'rect', ...(id && { id }), ...more } });
const apply = (p, target, ...ops) => { const r = p.change({ cmd: 'apply', target, label: 'x', ops }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const seen = (p, target) => { const { nodes, tokens } = p.ask({ cmd: 'doc', target }); return JSON.stringify({ nodes, tokens }); };
const files = p => { try { return fs.readdirSync(p.drafts.dir); } catch { return []; } };
const quiet = f => { const log = console.error; console.error = () => {}; try { return f(); } finally { console.error = log; } };
/** A project with two drafts, and main changed after them. */
function setup(t) {
  const dir = folder(t), work = open(t, dir, make), { id } = work.disk.create('P'), p = work.use(id);
  apply(p, 'main', rect('a', { fill: '#112233' }));
  p.change({ cmd: 'draft_new', id: 'CON', label: 'Primero' }); // a name that Windows does not allow for a file
  apply(p, 'CON', rect(), { op: 'duplicate', id: 'a' }); apply(p, 'CON', { op: 'update', id: 'CON_1', set: { w: 7 } });
  apply(p, 'main', rect('later'));
  p.change({ cmd: 'draft_new', id: 'con', label: 'Segundo' }); apply(p, 'con', rect('b'));
  p.note('CON', { run: 'r1', prompt: 'Más grande' }); p.note('CON', { run: 'r1', ev: { k: 'start', provider: 'claude' } }); p.note('CON', { run: 'r1', ev: { k: 'progress' } });
  return { dir, work, id, p };
}

test('drafts come back the same after being killed, with what was said', t => {
  const { dir, id, p } = setup(t);
  p.store.flush(); // and nothing else: nobody closed anything
  const q = open(t, dir, make).use(id);
  assert.deepEqual(q.openDrafts().map(d => [d.id, d.label, d.ops]), [['CON', 'Primero', 3], ['con', 'Segundo', 1]]);
  for (const d of ['CON', 'con']) assert.equal(seen(q, d), seen(p, d));
  assert.deepEqual(q.talks.get('CON').map(x => x.prompt ?? x.ev.k), ['Más grande', 'start', 'error'], 'what was going on has ended');
  // it goes on, and it is accepted on what main is now
  apply(q, 'CON', rect()); const r = open(t, dir, make).use(id);
  assert.equal(seen(r, 'CON'), seen(q, 'CON')); assert.equal(r.talks.get('CON').length, 3, 'told once');
  assert.ok(r.change({ cmd: 'draft_accept', id: 'CON' }).ok);
  assert.deepEqual(r.ask({ cmd: 'doc' }).nodes.map(n => n.id).sort(), ['CON_1', 'CON_2', 'CON_3', 'a', 'later']);
  r.change({ cmd: 'draft_discard', id: 'con' }); assert.deepEqual(files(r), []);
  const s = open(t, dir, make).use(id); assert.deepEqual(s.openDrafts(), []); assert.equal(seen(s), seen(r));
});

test('half a line, or files without their pair, do not matter', t => {
  const { dir, id, p } = setup(t), was = seen(p, 'con');
  p.store.flush();
  const { file } = p.drafts.records.get('con');
  fs.appendFileSync(`${file}.jsonl`, '{"ops":[{"op":"cre'); fs.writeFileSync(path.join(p.drafts.dir, 'x.jsonl'), 'x'); fs.writeFileSync(path.join(p.drafts.dir, 'y.json.tmp'), 'x');
  const q = open(t, dir, make).use(id); assert.equal(seen(q, 'con'), was); assert.equal(files(q).length, 4);
  apply(q, 'con', rect('c')); assert.equal(seen(open(t, dir, make).use(id), 'con'), seen(q, 'con'), 'the half line is gone');
});

test('one that cannot be opened is kept apart, and the others open', t => {
  const { dir, id, p } = setup(t);
  p.store.flush();
  const { file } = p.drafts.records.get('CON');
  fs.appendFileSync(`${file}.jsonl`, '{"ops":[{"op":"delete","id":"nobody"}]}\n');
  const q = quiet(() => open(t, dir, make).use(id));
  assert.deepEqual(q.openDrafts().map(d => d.id), ['con']); assert.ok(fs.existsSync(`${file}.json`));
});

test('killed at any point of an accept, the draft or its changes are there', t => {
  let stops = 0;
  for (let at = 0; ; at++) {
    const { dir, id, p } = setup(t);
    p.store.flush(); clearTimeout(p.store.timer);
    const stopped = crashAt(at, () => { p.change({ cmd: 'draft_accept', id: 'con' }); }); clearTimeout(p.store.timer);
    const q = open(t, dir, make).use(id), main = q.ask({ cmd: 'doc' }).nodes.some(n => n.id === 'b'), draft = q.openDrafts().some(d => d.id === 'con');
    assert.ok(main || draft, `lost when stopping at ${at}`); assert.ok(q.openDrafts().some(d => d.id === 'CON'));
    if (!stopped) { assert.ok(main && !draft); break; }
    stops++;
  }
  assert.ok(stops > 3);
});

test('what could not be written is written later, once and in order', t => {
  const { dir, id, p } = setup(t);
  p.store.flush();
  for (const at of [0, 1]) crashAt(at, () => { apply(p, 'con', rect(`w${at}`)); p.change({ cmd: 'draft_new', id: `n${at}`, label: '' }); });
  assert.ok(p.needed, 'it is not closed meanwhile'); p.drafts.flush(); clearTimeout(p.drafts.timer); assert.ok(!p.drafts.unsaved);
  const q = open(t, dir, make).use(id);
  assert.deepEqual(q.openDrafts().map(d => d.id), ['CON', 'con', 'n0', 'n1']); assert.equal(seen(q, 'con'), seen(p, 'con'));
});

test('an engine that breaks gives the drafts back', t => {
  let trap = false;
  const { dir, id, p: first } = setup(t); first.store.flush();
  const breaks = () => { const e = make(); return { call: json => { if (trap && json.includes('"boom"')) { trap = false; throw new WebAssembly.RuntimeError('unreachable'); } return e.call(json); } }; };
  const p = open(t, dir, breaks).use(id), was = ['CON', 'con'].map(d => seen(p, d));
  trap = true;
  assert.equal(quiet(() => p.change({ cmd: 'apply', target: 'con', ops: [rect('boom')] })).error.code, 'engine_crash');
  assert.deepEqual(['CON', 'con'].map(d => seen(p, d)), was); assert.equal(p.talks.get('CON')[0].prompt, 'Más grande');
  apply(p, 'con', rect('fine')); assert.equal(seen(open(t, dir, make).use(id), 'con'), seen(p, 'con'));
});

test('drafts are copied with the projects of another folder', t => {
  const { dir, id, p } = setup(t), work = open(t, folder(t), make);
  p.store.flush();
  work.disk.bring(dir); assert.equal(work.view(work.disk.get(id)).drafts, 2); assert.equal(seen(work.use(id), 'CON'), seen(p, 'CON'));
});

test('what was said is kept after accepting and discarding, and goes with the project', t => {
  const { dir, id, p } = setup(t);
  p.note('CON', { run: 'r1', ev: { k: 'tool', name: 'x' } }); p.note('CON', { run: 'r1', ev: { k: 'text', text: 'Listo, más grande.' } }); p.note('CON', { run: 'r1', ev: { k: 'done' } });
  p.note('con', { run: 'r2', prompt: 'Otra idea' });
  assert.ok(p.change({ cmd: 'draft_accept', id: 'CON' }).ok); assert.ok(p.change({ cmd: 'draft_discard', id: 'con' }).ok);
  p.change({ cmd: 'draft_new', id: 'mute', label: '' }); p.change({ cmd: 'draft_discard', id: 'mute' });
  const q = open(t, dir, make).use(id);
  assert.deepEqual(q.history.past.map(x => [x.draft, x.accepted, x.items.map(i => i.prompt ?? i.ev.text ?? i.ev.k)]), [['CON', true, ['Más grande', 'start', 'Listo, más grande.']], ['con', false, ['Otra idea']]]);
  assert.deepEqual(q.history.recent(), [{ asked: 'Más grande', answered: 'Listo, más grande.' }], 'an AI is told only what was accepted');
  const other = open(t, folder(t), make); other.disk.bring(dir); assert.equal(other.use(id).history.past.length, 2);
  // A damaged file does not stop the project, and is set apart.
  fs.writeFileSync(q.history.file, '{"past"'); const r = quiet(() => open(t, dir, make).use(id)); assert.deepEqual(r.history.past, []); assert.ok(fs.existsSync(`${q.history.file}.bad`));
});
