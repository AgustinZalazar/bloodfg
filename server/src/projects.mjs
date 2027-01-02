// The projects on disk: data/projects/<id>/ with document.json, assets/, project.json (its name,
// and when it went to the trash), design.json (its rules and skills) and a cached thumbnail. The id is generated here and is the only
// thing that becomes a path; a name never does.
//
// A project appears by renaming a finished folder, so an interruption never leaves half of one.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sniff } from './assets.mjs';
import { renameWithRetry, writeAtomic } from './store.mjs';
import { Refusal } from './refusal.mjs';
import { FILE as GUIDES } from './guides.mjs';
import { HISTORY } from './history.mjs';

const ID = /^p[0-9a-f]{12}$/, UNFINISHED = /^\.new-p[0-9a-f]{12}$/;
const THUMB = /^thumb-([0-9a-z]+-[0-9a-z]+)\.webp$/, MAX_THUMB = 600_000;
const EMPTY = { version: 1, nodes: [], tokens: {} };
export const isProjectId = (/** @type {unknown} */ id) => typeof id === 'string' && ID.test(id);
const newId = () => `p${crypto.randomBytes(6).toString('hex')}`;

/**
 * @typedef {object} Entry
 * @property {string} id
 * @property {string} name
 * @property {number} created
 * @property {number} modified last change of the document
 * @property {number} trashed when it went to the trash, or 0
 * @property {string} from hash of the old single document it was made of, or ""
 * @property {string} key changes with the saved document
 * @property {string} thumb key of the document that the thumbnail shows, or ""
 */

/** @param {unknown} s */
export function cleanName(s) {
  return (typeof s === 'string' ? s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim() : '') || 'Sin título';
}

export class Projects {
  /** @param {string} dataDir */
  constructor(dataDir) {
    this.root = dataDir;
    this.dir = path.join(dataDir, 'projects');
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
  }

  /** Reads what there is. One unreadable project is only that one. */
  open() {
    fs.mkdirSync(this.dir, { recursive: true });
    for (const f of fs.readdirSync(this.dir)) {
      const dir = path.join(this.dir, f);
      try {
        if (UNFINISHED.test(f)) fs.rmSync(dir, { recursive: true, force: true }); // a copy that was interrupted: what it copied is still in its place
        else if (ID.test(f) && fs.statSync(dir).isDirectory()) this.read(f);
      } catch (e) { console.error(`Project ${f}: ${/** @type {Error} */ (e).message}`); }
    }
  }

  /** @param {string} id */
  path(id) {
    if (!isProjectId(id)) throw new Refusal('unknown_project', 'That is not a project.');
    return path.join(this.dir, id);
  }

  /** @param {unknown} id @returns {Entry} */
  get(id) {
    const e = isProjectId(id) ? this.entries.get(/** @type {string} */ (id)) : undefined;
    if (!e) throw new Refusal('unknown_project', 'That project does not exist.');
    return e;
  }

  /** @returns {Entry[]} the last changed first */
  list() { return [...this.entries.values()].sort((a, b) => b.modified - a.modified); }

  /** @param {string} id */
  read(id) {
    const dir = this.path(id), files = fs.readdirSync(dir);
    /** @type {any} */
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')); } catch { /* only the name is lost */ }
    if (meta?.erasing) return this.wipe(id);
    if (!files.includes('project.json') && !files.includes('document.json')) return; // nothing of ours
    const time = (/** @type {unknown} */ t) => (typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : 0);
    /** @type {Entry} */
    const e = {
      id, name: cleanName(meta?.name), created: time(meta?.created), modified: 0, trashed: time(meta?.trashed), key: '',
      from: typeof meta?.from === 'string' ? meta.from : '', thumb: files.map(f => f.match(THUMB)?.[1]).find(Boolean) ?? '',
    };
    this.entries.set(id, e);
    this.stat(e);
  }

  /** The document was written. @param {Entry} e */
  stat(e) {
    try {
      const s = fs.statSync(path.join(this.path(e.id), 'document.json'));
      e.modified = s.mtimeMs;
      e.key = `${Math.floor(s.mtimeMs).toString(36)}-${s.size.toString(36)}`;
    } catch { e.modified ||= e.created; e.key = ''; } // opening it will say what is wrong
  }

  /** @param {Entry} e */
  saveMeta(e) {
    const file = path.join(this.path(e.id), 'project.json');
    writeAtomic(file, metaOf(e));
  }

  /**
   * @param {unknown} name @param {any} [file] the document
   * @param {(dir: string) => void} [fill] puts more things in the folder before the project appears
   * @param {Partial<Entry>} [more]
   */
  create(name, file = EMPTY, fill, more = {}) {
    const e = /** @type {Entry} */ ({ id: newId(), name: cleanName(name), created: Date.now(), modified: 0, trashed: 0, from: '', key: '', thumb: '', ...more });
    const dir = path.join(this.dir, `.new-${e.id}`);
    fs.mkdirSync(dir, { recursive: true });
    try {
      if (file) writeAtomic(path.join(dir, 'document.json'), JSON.stringify(file));
      fill?.(dir);
      writeAtomic(path.join(dir, 'project.json'), metaOf(e));
      renameWithRetry(dir, this.path(e.id));
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
    this.entries.set(e.id, e);
    this.stat(e);
    return e;
  }

  /** @param {string} id */
  duplicate(id) {
    const { name } = this.get(id), dir = this.path(id);
    return this.create(`${name.slice(0, 72)} (copia)`, null, to => {
      fs.copyFileSync(path.join(dir, 'document.json'), path.join(to, 'document.json'));
      copyFolder(path.join(dir, 'assets'), path.join(to, 'assets'));
      copyGuides(dir, to);
      const now = new Date();
      fs.utimesSync(path.join(to, 'document.json'), now, now);
    });
  }

  /**
   * Copies the projects of another data folder that are not here yet. Nothing changes there.
   * @param {string} from the folder, or the one that holds it as "data" @returns {Entry[]}
   */
  bring(from) {
    const data = [from, path.join(from, 'data')].find(d => ['projects', 'document.json'].some(f => fs.existsSync(path.join(d, f))));
    if (!data || path.resolve(data) === path.dirname(path.resolve(this.dir))) return [];
    copyGuides(data, this.root);
    const there = path.join(data, 'projects');
    if (!fs.existsSync(there)) return [this.create('Mi documento', null, to => copyProject(data, to))]; // from before there were projects
    const out = [];
    for (const id of fs.readdirSync(there)) {
      if (!ID.test(id) || this.entries.has(id) || !fs.existsSync(path.join(there, id, 'document.json'))) continue;
      const source = new Projects(data);
      source.read(id);
      const e = source.entries.get(id);
      if (e && !e.trashed) out.push(this.create(e.name, null, to => copyProject(path.join(there, id), to), { id, created: e.created, from: e.from }));
    }
    return out;
  }

  /** Changes a field, on disk first. @param {string} id @param {{ name?: string, trashed?: number }} change */
  set(id, change) {
    const e = this.get(id);
    this.saveMeta({ ...e, ...change });
    return Object.assign(e, change);
  }

  /** Deletes the folder. Only from the trash. @param {string} id */
  erase(id) {
    const e = this.get(id);
    if (!e.trashed) throw new Refusal('bad_request', 'Only a project of the trash can be erased.');
    writeAtomic(path.join(this.path(id), 'project.json'), JSON.stringify({ erasing: true })); // if it is interrupted, the next start goes on
    this.entries.delete(id);
    this.wipe(id);
  }

  /** The mark goes last. @param {string} id */
  wipe(id) {
    const dir = this.path(id), o = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 };
    try {
      for (const f of fs.readdirSync(dir)) if (f !== 'project.json') fs.rmSync(path.join(dir, f), o);
      fs.rmSync(dir, o);
    } catch (e) { console.error(`Project ${id} will be erased at the next start: ${/** @type {Error} */ (e).message}`); }
  }

  /** @param {string} id @returns {Buffer | null} */
  readThumb(id) {
    const e = this.get(id);
    try { return e.thumb ? fs.readFileSync(path.join(this.path(id), `thumb-${e.thumb}.webp`)) : null; } catch { return null; }
  }

  /** @param {string} id @param {string} key of the document that was drawn @param {Buffer} body */
  saveThumb(id, key, body) {
    const e = this.get(id), dir = this.path(id);
    if (!e.key || key !== e.key) throw new Refusal('conflict', 'The project has changed since that thumbnail was drawn.');
    if (body.length > MAX_THUMB || sniff(body)?.ext !== 'webp') throw new Refusal('bad_value', 'A thumbnail is a small WebP image.');
    writeAtomic(path.join(dir, `thumb-${key}.webp`), body);
    e.thumb = key;
    for (const f of fs.readdirSync(dir)) if (THUMB.test(f) && f !== `thumb-${key}.webp`) try { fs.unlinkSync(path.join(dir, f)); } catch { /* next time */ }
  }
}

/** @param {Entry} e */
const metaOf = ({ name, created, trashed, from }) => JSON.stringify({ version: 1, name, created, ...(trashed && { trashed }), ...(from && { from }) }, null, 1);

/** @param {string} from @param {string} to */
function copyProject(from, to) {
  const a = path.join(from, 'document.json'), b = path.join(to, 'document.json'), { atime, mtime } = fs.statSync(a);
  fs.copyFileSync(a, b);
  fs.utimesSync(b, atime, mtime);
  copyFolder(path.join(from, 'assets'), path.join(to, 'assets'));
  copyFolder(path.join(from, 'drafts'), path.join(to, 'drafts'));
  if (fs.existsSync(path.join(from, HISTORY))) fs.copyFileSync(path.join(from, HISTORY), path.join(to, HISTORY));
  if (fs.existsSync(path.join(from, 'project.json'))) copyGuides(from, to); // in the old single document the folder is the data folder
}

/** The rules and skills, unless there are some already. @param {string} from @param {string} to */
function copyGuides(from, to) {
  const a = path.join(from, GUIDES), b = path.join(to, GUIDES);
  if (fs.existsSync(a) && !fs.existsSync(b)) fs.copyFileSync(a, b);
}

/** Files of one folder, checked. @param {string} from @param {string} to */
export function copyFolder(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    if (!f.isFile() || f.name.endsWith('.tmp')) continue;
    const a = path.join(from, f.name), b = path.join(to, f.name);
    fs.copyFileSync(a, b);
    if (fs.statSync(a).size !== fs.statSync(b).size) throw new Error(`${a} could not be copied whole.`);
  }
}
