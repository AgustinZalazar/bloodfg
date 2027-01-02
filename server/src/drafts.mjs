// The open drafts of a project on disk, in its drafts/ folder. Two files for each:
//   <key>.json   { version, id, label, at, base }: the document it started from. Written once.
//   <key>.jsonl  what came after, one line each and only added at the end: { ops }, { talk } or { agent }.
// Applying the same ops to the same base gives the same draft, ids included. What main has become
// in the meantime does not matter until the draft is accepted, exactly as if it had stayed open.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeAtomic } from './store.mjs';

const RETRY_MS = 1000;
export const MAX_TALK = 400; // entries of one conversation; a draft has one for each of its agents
const CLOSED = 'bloodfg was closed while the AI was working. What it drew so far is in the draft.';

/**
 * @typedef {{ run: string, at: number, agent?: string, prompt?: string, parts?: { id: string, name: string }[], ev?: any }} Talk
 * @typedef {{ id: string, name: string, screen: string }} Agent one that works beside the main one; `screen` is the frame it was given, or ""
 * @typedef {object} Record
 * @property {string} id
 * @property {string} label
 * @property {number} at
 * @property {string} file without extension
 * @property {string | null} head the first file, until it is written
 * @property {string[]} pending lines that are not written yet
 * @property {Agent[]} agents
 * @property {number} size of the second file, as far as it is known to be whole
 */

/** A name is only a name: the id may be one that the file system does not like. @param {string} id */
const keyOf = id => crypto.createHash('sha256').update(id).digest('hex').slice(0, 24);
/** How many a project that is not open has. @param {string} dir of the project */
export function countDrafts(dir) {
  try { return fs.readdirSync(path.join(dir, 'drafts')).filter(f => f.endsWith('.json')).length; } catch { return 0; }
}

export class DraftFiles {
  /** @param {string} dir of the project */
  constructor(dir) {
    this.dir = path.join(dir, 'drafts');
    /** @type {Map<string, Record>} */
    this.records = new Map();
    /** Accepted ones, until main is saved with them. @type {Set<Record>} */
    this.accepted = new Set();
    /** @type {NodeJS.Timeout | undefined} */
    this.timer = undefined;
  }

  /**
   * Opens every draft again in the engine. One that cannot be opened stays on disk, out of sight.
   * @param {import('./engine.mjs').EngineHost} engine with main loaded and no drafts
   * @returns {Map<string, Talk[]>} what was said in each
   */
  open(engine) {
    /** @type {string[]} */
    let files = [];
    try { files = fs.readdirSync(this.dir); } catch { /* there are none */ }
    const found = [];
    for (const f of files) {
      const file = path.join(this.dir, f.replace(/\.jsonl?$/, ''));
      if (f.endsWith('.jsonl') && !files.includes(f.slice(0, -1)) || f.endsWith('.tmp')) { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* next time */ } } // left by a stop halfway
      if (!f.endsWith('.json')) continue;
      try { found.push({ file, head: JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) }); } catch (e) { this.complain(f, e); }
    }
    found.sort((a, b) => a.head.at - b.head.at);
    /** @type {Map<string, Talk[]>} */ let talks = new Map();
    const bad = new Set();
    for (let again = true; again;) {
      again = false;
      talks = new Map();
      this.records.clear();
      for (const { file, head } of found) {
        if (bad.has(file)) continue;
        const { raw } = engine;
        try { talks.set(head.id, this.read(engine, file, head)); } catch (e) {
          this.complain(head.label || head.id, e);
          bad.add(file);
          this.records.delete(head.id);
          // A crash took the ones before with it.
          if (engine.raw !== raw) { again = true; break; }
          engine.call({ cmd: 'draft_discard', id: head.id });
        }
      }
    }
    return talks;
  }

  /** @param {import('./engine.mjs').EngineHost} engine @param {string} file @param {any} head @returns {Talk[]} */
  read(engine, file, head) {
    const ask = (/** @type {any} */ req) => { const r = engine.call(req); if (!r.ok) throw new Error(r.error.message); };
    let bytes = Buffer.alloc(0);
    try { bytes = fs.readFileSync(`${file}.jsonl`); } catch (e) { if (/** @type {any} */ (e).code !== 'ENOENT') throw e; }
    const size = bytes.lastIndexOf(10) + 1; // the last line may be cut
    const lines = bytes.subarray(0, size).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    ask({ cmd: 'draft_new', id: head.id, label: head.label, file: head.base });
    this.records.set(head.id, { id: head.id, label: head.label, at: head.at, file, head: null, pending: [], agents: [], size });
    /** @type {Talk[]} */ const talk = [];
    /** Run -> its agent. @type {Map<string, string | undefined>} */ const going = new Map();
    for (const l of lines) {
      if (l.ops) ask({ cmd: 'apply', target: head.id, ops: l.ops });
      if (l.agent) this.agents(head.id).push(l.agent);
      if (!l.talk) continue;
      talk.push(l.talk);
      if (['done', 'error'].includes(l.talk.ev?.k)) going.delete(l.talk.run); else going.set(l.talk.run, l.talk.agent);
    }
    for (const [run, agent] of going) { const t = { run, ...(agent && { agent }), at: Date.now(), ev: { k: 'error', message: CLOSED } }; talk.push(t); this.add(head.id, { talk: t }); }
    return talk.slice(-MAX_TALK * (1 + this.agents(head.id).length));
  }

  /** The ones of a draft, without the main one. @param {string} id @returns {Agent[]} */
  agents(id) { return this.records.get(id)?.agents ?? []; }

  /** @param {string} id @param {Agent} agent */
  addAgent(id, agent) {
    this.agents(id).push(agent);
    this.add(id, { agent });
  }

  /** @param {string} id @param {string} label @param {any} base what `save` returns of main */
  start(id, label, base) {
    const at = Math.max(Date.now(), ...[...this.records.values()].map(r => r.at + 1)), file = path.join(this.dir, keyOf(id));
    const r = { id, label, at, file, head: JSON.stringify({ version: 1, id, label, at, base }), pending: [], agents: [], size: 0 };
    this.records.set(id, r);
    this.write(r);
  }

  /** @param {string} id @param {{ ops: any[] } | { talk: Talk } | { agent: Agent }} line */
  add(id, line) {
    const r = this.records.get(id);
    if (!r) return;
    r.pending.push(`${JSON.stringify(line)}\n`);
    this.write(r);
  }

  /** What fails stays pending, in order, and is tried again. @param {Record} r */
  write(r) {
    try {
      if (r.head !== null) {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.rmSync(`${r.file}.jsonl`, { force: true });
        writeAtomic(`${r.file}.json`, r.head);
        r.head = null;
      }
      if (!r.pending.length) return;
      const file = `${r.file}.jsonl`, data = Buffer.from(r.pending.join(''));
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) !== r.size) fs.truncateSync(file, r.size); // half a line of an attempt that failed
      const fd = fs.openSync(file, 'a');
      try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
      r.size += data.length;
      r.pending = [];
    } catch (e) {
      this.complain(r.label || r.id, e);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), RETRY_MS);
      this.timer.unref();
    }
  }

  flush() { for (const r of this.records.values()) if (r.head !== null || r.pending.length) this.write(r); }
  get unsaved() { return [...this.records.values()].some(r => r.head !== null || r.pending.length); }

  /** Main has its changes but is not on disk yet. @param {string} id */
  accept(id) {
    const r = this.records.get(id);
    this.records.delete(id);
    if (r) this.accepted.add(r);
  }
  /** Main was saved. */
  saved() {
    for (const r of this.accepted) this.erase(r);
    this.accepted.clear();
  }

  /** @param {string} id */
  discard(id) {
    const r = this.records.get(id);
    this.records.delete(id);
    if (r) this.erase(r);
  }

  /** The first file goes first: without it there is no draft. @param {Record} r */
  erase(r) {
    try { for (const ext of ['json', 'jsonl']) fs.rmSync(`${r.file}.${ext}`, { force: true, maxRetries: 5, retryDelay: 30 }); } catch (e) { this.complain(r.label || r.id, e); }
  }

  close() { clearTimeout(this.timer); this.flush(); clearTimeout(this.timer); }

  /** @param {string} what @param {unknown} e */
  complain(what, e) { console.error(`Draft "${what}" in ${this.dir}: ${/** @type {Error} */ (e).message}`); }
}
