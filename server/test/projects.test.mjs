// Projects on the disk: the first start with an old document, the trash, and what happens when the
// disk stops at any moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crashAt, engines, open, tmp } from './helpers.mjs';
import { encode } from './png.mjs';
import { cleanName, isProjectId, Projects } from '../src/projects.mjs';

const make = await engines();
const picture = encode(4, 4, () => [200, 30, 60]), image = crypto.createHash('sha256').update(picture).digest('hex').slice(0, 32);
const node = (id, more) => ({ id, type: 'rect', name: id, x: 0, y: 0, w: 10, h: 10, ...more });
const OLD = JSON.stringify({ version: 1, nodes: [node('one', { fill: '$tinta' }), node('two', { image })], tokens: { tinta: '#112233' } });

const folder = t => { const d = tmp(); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
/** Data as the version without projects left it. */
function old(t, { doc = OLD, pictures = true } = {}) {
  const dir = folder(t);
  if (doc !== null) { fs.writeFileSync(path.join(dir, 'document.json'), doc); fs.utimesSync(path.join(dir, 'document.json'), 1_700_000_000, 1_700_000_000); }
  if (pictures) {
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets', `${image}.png`), picture);
    fs.writeFileSync(path.join(dir, 'assets/index.json'), JSON.stringify({ [image]: 'Foto' }));
  }
  return dir;
}
const start = (t, dir) => open(t, dir, make);
const text = (...p) => fs.readFileSync(path.join(...p), 'utf8');
/** Everything in a folder, by its path. */
const snapshot = dir => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => { const p = path.join(f.parentPath, f.name); return [path.relative(dir, p).replaceAll('\\', '/'), crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex')]; }));

function migrated(work, dir, doc = OLD) {
  const list = work.disk.list();
  assert.equal(list.length, 1, 'one project, and only one');
  const [e] = list, home = path.join(dir, 'projects', e.id);
  assert.equal(e.name, 'Mi documento');
  assert.equal(text(home, 'document.json'), doc, 'byte by byte');
  assert.ok(fs.readFileSync(path.join(home, 'assets', `${image}.png`)).equals(picture));
  assert.deepEqual(JSON.parse(text(home, 'assets/index.json')), { [image]: 'Foto' });
  assert.equal(text(dir, 'document.backup.json'), doc);
  assert.ok(fs.readFileSync(path.join(dir, 'assets.backup', `${image}.png`)).equals(picture));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['assets.backup', 'document.backup.json', 'projects']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'projects')), [e.id], 'nothing half made is left');
  return e;
}

test('the old document becomes the first project, once', t => {
  const dir = old(t), e = migrated(start(t, dir), dir);
  assert.equal(e.modified, 1_700_000_000_000, 'with the date of its last change');
  const before = snapshot(dir);
  const again = start(t, dir);
  assert.deepEqual(snapshot(dir), before, 'the second start writes nothing');
  assert.deepEqual(again.use(e.id).ask({ cmd: 'doc' }).nodes.map(n => n.id), ['one', 'two']);
  assert.equal(again.use(e.id).assets.list()[0].name, 'Foto');
});

test('stopped at any point, the next start finishes and nothing is lost', t => {
  let at = 0;
  for (; ; at++) {
    const dir = old(t), stopped = crashAt(at, () => start(t, dir));
    const all = Object.values(snapshot(dir)), whole = b => all.includes(crypto.createHash('md5').update(b).digest('hex'));
    assert.ok(whole(OLD) && whole(picture), `after stopping at ${at} everything is still there`);
    migrated(start(t, dir), dir);
    if (!stopped) break;
  }
  assert.ok(at > 12, `only ${at} points were tried`);
});

test('a document that cannot be read is kept, and the others open', t => {
  for (const bad of ['', '{"version":1,"nodes":[{"id":"o', 'null', '{"version":9,"nodes":[],"tokens":{}}']) {
    const dir = old(t, { doc: bad }), work = start(t, dir), e = migrated(work, dir, bad);
    assert.throws(() => work.use(e.id), { code: 'project_damaged' });
    const r = work.manage({ cmd: 'create', name: 'Otro' });
    assert.ok(work.use(r.project.id));
    assert.match(work.view(e).problem, /Cannot open the saved document/); assert.equal(work.view(work.disk.get(r.project.id)).problem, '');
    assert.equal(work.manage({ cmd: 'look', id: e.id }).error.code, 'project_damaged');
    assert.equal(work.manage({ cmd: 'transfer', from: r.project.id, to: e.id, nodes: ['x'] }).error.code, 'project_damaged');
    assert.equal(text(dir, 'projects', e.id, 'document.json'), bad, 'the file is left alone');
    // Repaired by hand, it opens without starting again.
    fs.writeFileSync(path.join(dir, 'projects', e.id, 'document.json'), OLD);
    assert.equal(work.use(e.id).ask({ cmd: 'doc' }).nodes.length, 2); assert.equal(work.view(e).problem, '');
  }
});

test('nothing old, only pictures, earlier backups, and the document put back', t => {
  const none = folder(t);
  assert.equal(start(t, none).disk.entries.size, 0); assert.deepEqual(fs.readdirSync(none), ['projects']);
  const only = old(t, { doc: null }), w = start(t, only), [p] = w.disk.list();
  assert.deepEqual(w.use(p.id).assets.list().map(i => i.id), [image]); assert.deepEqual(fs.readdirSync(only).sort(), ['assets.backup', 'projects']);
  assert.equal(start(t, only).disk.entries.size, 1);

  const dir = old(t);
  fs.writeFileSync(path.join(dir, 'document.backup.json'), 'mine'); fs.mkdirSync(path.join(dir, 'assets.backup'));
  start(t, dir);
  assert.equal(text(dir, 'document.backup.json'), 'mine', 'a backup is never replaced');
  assert.equal(text(dir, 'document.backup-2.json'), OLD); assert.ok(fs.existsSync(path.join(dir, 'assets.backup-2', `${image}.png`)));
  fs.copyFileSync(path.join(dir, 'document.backup-2.json'), path.join(dir, 'document.json'));
  assert.equal(start(t, dir).disk.entries.size, 2, 'someone recovers the backup: it is a project more');
  assert.equal(text(dir, 'document.backup-3.json'), OLD);
});

test('if the old document cannot be brought, it says so instead of showing nothing', t => {
  const dir = old(t);
  assert.ok(crashAt(1, () => assert.throws(() => start(t, dir), /Nothing was lost/)));
  assert.equal(text(dir, 'document.json'), OLD);
});

test('strange things in the folder of projects do not stop the others', t => {
  const dir = folder(t), one = start(t, dir), a = one.manage({ cmd: 'create', name: 'A' }).project.id, b = one.manage({ cmd: 'create', name: 'B' }).project.id;
  const at = (...p) => path.join(dir, 'projects', ...p);
  fs.writeFileSync(at(a, 'project.json'), '{"name":');
  fs.mkdirSync(at('.new-p00000000000f')); fs.writeFileSync(at('.new-p00000000000f/document.json'), '{');
  fs.mkdirSync(at('p000000000001')); fs.mkdirSync(at('notas')); fs.writeFileSync(at('notas/mine.txt'), 'x'); fs.writeFileSync(at('p000000000002'), 'a file');
  fs.mkdirSync(at('p000000000003')); fs.writeFileSync(at('p000000000003/project.json'), '{"name":"Sin documento"}');
  const two = start(t, dir);
  assert.deepEqual(new Set(two.disk.list().map(e => e.name)), new Set(['Sin título', 'B', 'Sin documento']));
  assert.ok(two.use(a) && two.use(b), 'only the name was lost'); assert.throws(() => two.use('p000000000003'), { code: 'project_damaged' });
  assert.deepEqual([fs.existsSync(at('.new-p00000000000f')), fs.existsSync(at('notas/mine.txt')), fs.existsSync(at('p000000000002'))], [false, true, true]);
});

test('ids come from the server, and a name is only a name', t => {
  const dir = folder(t), work = start(t, dir);
  for (const id of ['', '..', '../x', 'p../../../../x', 'P0000000000AA', 'p0000000000aa\n', 'p0000000000aa/..', '.new-p0000000000aa', '__proto__', 'constructor', null, undefined, 7, ['p0000000000aa'], {}]) {
    assert.equal(isProjectId(id), false, String(id)); assert.throws(() => work.disk.path(id), { code: 'unknown_project' });
    for (const cmd of ['rename', 'duplicate', 'trash', 'restore', 'erase', 'look']) assert.equal(work.manage({ cmd, id, name: 'x' }).error.code, 'unknown_project', `${cmd} ${id}`);
    assert.equal(work.manage({ cmd: 'transfer', from: id, nodes: [] }).error.code, 'unknown_project');
  }
  assert.equal(work.manage({ cmd: 'rename', id: 'p0000000000aa' }).error.code, 'unknown_project', 'well formed, but there is none');
  for (const [name, want] of [['../../evil', '../../evil'], ['CON', 'CON'], ['  a \n b ', 'a b'], ['', 'Sin título'], [5, 'Sin título'], ['\u202e\u0000', 'Sin título'], ['ñ'.repeat(200), 'ñ'.repeat(80)]]) {
    const r = work.manage({ cmd: 'create', name });
    assert.equal(r.project.name, want); assert.equal(cleanName(name), want); assert.ok(isProjectId(r.project.id)); assert.ok(fs.existsSync(path.join(dir, 'projects', r.project.id, 'document.json')));
  }
  assert.deepEqual(fs.readdirSync(dir), ['projects']);
  for (const req of [null, 5, {}, { cmd: 'nope' }, { cmd: 'constructor' }]) assert.equal(work.manage(req).error.code, 'bad_request');
});

test('duplicate has its own content, pictures included', t => {
  const dir = old(t), work = start(t, dir), a = work.use(work.disk.list()[0].id);
  a.change({ cmd: 'apply', label: 'x', ops: [{ op: 'create', node: { id: 'unsaved', type: 'frame' } }] });
  const copy = work.use(work.manage({ cmd: 'duplicate', id: a.id }).project.id);
  assert.equal(copy.name, 'Mi documento (copia)');
  assert.deepEqual(copy.ask({ cmd: 'doc' }).nodes, a.ask({ cmd: 'doc' }).nodes, 'also what was not saved yet');
  copy.change({ cmd: 'apply', label: 'x', ops: [{ op: 'delete', id: 'one' }] });
  assert.equal(a.ask({ cmd: 'doc' }).nodes.length, 3); assert.ok(copy.assets.read(image).body.equals(picture));
  assert.equal(start(t, dir).disk.entries.size, 2, 'a copy is not taken for the old document');
});

test('the trash gives a project back whole, and only what is in it can be erased', t => {
  const dir = old(t), work = start(t, dir), { id } = work.disk.list()[0], home = path.join(dir, 'projects', id);
  const before = work.use(id).ask({ cmd: 'doc' });
  assert.equal(work.manage({ cmd: 'erase', id }).error.code, 'bad_request');
  work.use(id).change({ cmd: 'draft_new', id: 'd1', label: 'x' });
  const no = work.manage({ cmd: 'trash', id });
  assert.equal(no.error.code, 'drafts_open'); assert.match(no.error.message, /1 open draft/); assert.ok(work.rooms.has(id));
  assert.equal(work.manage({ cmd: 'trash', id, drafts: 1 }).ok, true);
  assert.equal(work.rooms.has(id), false); assert.throws(() => work.use(id), { code: 'project_trashed' });
  const later = start(t, dir);
  assert.ok(later.disk.get(id).trashed > 0, 'it is still there after a restart');
  assert.equal(later.manage({ cmd: 'restore', id }).project.trashed, 0);
  assert.deepEqual(later.use(id).ask({ cmd: 'doc' }).nodes, before.nodes); assert.equal(text(home, 'document.json'), OLD);
  later.manage({ cmd: 'trash', id });
  assert.equal(later.manage({ cmd: 'erase', id }).ok, true); assert.equal(fs.existsSync(home), false);
  assert.equal(later.manage({ cmd: 'restore', id }).error.code, 'unknown_project');
  assert.equal(text(dir, 'document.backup.json'), OLD, 'the backup of the old document is not part of it');
});

test('an erase that is interrupted ends at the next start, and never shows half a project', t => {
  for (let at = 0; ; at++) {
    const dir = old(t), work = start(t, dir), { id } = work.disk.list()[0];
    work.manage({ cmd: 'trash', id });
    const stopped = crashAt(at, () => work.manage({ cmd: 'erase', id }));
    const next = start(t, dir), e = next.disk.entries.get(id);
    if (e) { assert.ok(e.trashed); next.manage({ cmd: 'restore', id }); assert.equal(next.use(id).ask({ cmd: 'doc' }).nodes.length, 2); assert.ok(next.use(id).assets.has(image)); }
    else assert.deepEqual(fs.readdirSync(path.join(dir, 'projects')), []);
    if (!stopped) { assert.equal(e, undefined); assert.ok(at > 3); break; }
  }
});

test('names, creating and duplicating survive a disk that stops', t => {
  for (const req of [{ cmd: 'rename', name: 'Nuevo' }, { cmd: 'duplicate' }, { cmd: 'create', name: 'Nuevo' }, { cmd: 'trash' }]) for (let at = 0; ; at++) {
    const dir = old(t), work = start(t, dir), { id } = work.disk.list()[0];
    let r;
    const stopped = crashAt(at, () => { r = work.manage({ id, ...req }); });
    if (stopped && !r.ok) assert.equal(work.disk.get(id).name, 'Mi documento', 'memory says the same as the disk');
    const next = start(t, dir), e = next.disk.get(id);
    assert.ok(['Mi documento', 'Nuevo'].includes(e.name)); assert.equal(text(dir, 'projects', id, 'document.json'), OLD);
    for (const x of next.disk.list().filter(p => !p.trashed)) assert.ok(next.use(x.id), 'all of them open');
    if (!stopped) break;
  }
});

test('a thumbnail belongs to one state of the document', t => {
  const dir = old(t), work = start(t, dir), { id } = work.disk.list()[0], { disk } = work;
  const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8L\0\0\0\0'), Buffer.from([0x2F, 9, 0, 0, 0, 0])]);
  const { key } = work.manage({ cmd: 'look', id });
  assert.equal(work.rooms.size, 0, 'looking does not leave it open');
  assert.throws(() => disk.saveThumb(id, 'old-1', webp), { code: 'conflict' }); assert.throws(() => disk.saveThumb(id, '../x', webp), { code: 'conflict' });
  assert.throws(() => disk.saveThumb(id, key, picture), { code: 'bad_value' }); assert.throws(() => disk.saveThumb(id, key, Buffer.concat([webp, Buffer.alloc(700_000)])), { code: 'bad_value' });
  disk.saveThumb(id, key, webp); assert.ok(work.view(disk.get(id)).fresh); assert.ok(disk.readThumb(id).equals(webp));
  const p = work.use(id); p.change({ cmd: 'apply', label: 'x', ops: [{ op: 'delete', id: 'one' }] }); p.store.flush();
  assert.equal(work.view(p.entry).fresh, false); assert.ok(disk.readThumb(id), 'the old one is still shown');
  const { key: now } = work.manage({ cmd: 'look', id }); assert.notEqual(now, key);
  disk.saveThumb(id, now, webp);
  const files = fs.readdirSync(path.join(dir, 'projects', id)).filter(f => f.startsWith('thumb')); assert.deepEqual(files, [`thumb-${now}.webp`]);
  const read = new Projects(dir); read.open(); assert.equal(read.get(id).thumb, now);
});

test('projects of another folder are copied once, and nothing changes there', t => {
  const other = tmp(), mine = tmp(), single = tmp(), work = start(t, mine);
  t.after(() => { for (const d of [other, mine, single]) fs.rmSync(d, { recursive: true, force: true }); });
  const theirs = new Projects(path.join(other, 'data')); theirs.open();
  const a = theirs.create('Uno'), b = theirs.create('Dos'), gone = theirs.create('Tirado');
  theirs.set(gone.id, { trashed: 5 }); fs.mkdirSync(path.join(theirs.path(a.id), 'assets')); fs.writeFileSync(path.join(theirs.path(a.id), 'assets', 'x.png'), 'abc');
  const before = fs.readFileSync(path.join(theirs.path(a.id), 'document.json'), 'utf8');
  assert.deepEqual(work.disk.bring(other).map(e => e.name).sort(), ['Dos', 'Uno'], 'the folder that holds "data" also works');
  assert.equal(fs.readFileSync(path.join(work.disk.path(a.id), 'assets', 'x.png'), 'utf8'), 'abc');
  assert.ok(Math.abs(work.disk.get(a.id).modified - theirs.get(a.id).modified) < 2); assert.equal(work.use(b.id).name, 'Dos');
  assert.deepEqual(work.disk.bring(path.join(other, 'data')), [], 'only once'); assert.deepEqual(work.disk.bring(mine), []); assert.deepEqual(work.disk.bring(os.tmpdir()), []);
  assert.equal(fs.readFileSync(path.join(theirs.path(a.id), 'document.json'), 'utf8'), before);
  fs.writeFileSync(path.join(single, 'document.json'), before);
  assert.deepEqual(work.disk.bring(single).map(e => e.name), ['Mi documento']); assert.ok(fs.existsSync(path.join(single, 'document.json')));
});
