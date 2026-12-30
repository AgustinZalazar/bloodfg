// An open project: its own engine, store, images, live previews, AI runs and agent sessions.
// Nothing here knows about the other ones.
import crypto from 'node:crypto';
import { EngineHost, fail } from './engine.mjs';
import { Store } from './store.mjs';
import { DraftFiles } from './drafts.mjs';
import { Assets } from './assets.mjs';
import { LivePreview } from './live.mjs';
import { AgentManager } from './agents.mjs';
import { describe } from './context.mjs';
import { Refusal } from './refusal.mjs';

const MAX_TALK = 400; // entries of one conversation

/**
 * @typedef {object} Shared what the server gives to every project
 * @property {() => import('./engine.mjs').RawEngine} createEngine
 * @property {import('./agents.mjs').AgentPool} pool
 * @property {(id: string, msg: any) => void} send to the editors of that project, and only those
 * @property {(id: string) => void} changed something of what the start screen shows
 * @property {() => string} url
 * @property {number} timeoutMs of a run
 * @property {number} [idleMs]
 */

export class Project {
  /** Throws, and touches nothing, if the document cannot be opened. @param {import('./projects.mjs').Projects} projects @param {string} id @param {Shared} shared */
  constructor(projects, id, shared) {
    this.id = id;
    this.entry = projects.get(id);
    this.shared = shared;
    this.lastUsed = Date.now();
    /** Agent token -> the only draft it may touch. @type {Map<string, string>} */
    this.sessions = new Map();
    /** What was said in each draft, for an editor that comes back. @type {Map<string, any[]>} */
    this.talks = new Map();
    let ready = false;
    this.engine = new EngineHost(shared.createEngine, message => {
      if (!ready) return; // opening the saved document: open() throws
      console.error(`Project ${id}: ${message}`);
      ready = false;
      this.drafts.open(this.engine);
      ready = true;
      const left = new Set(this.openDrafts().map(d => d.id));
      for (const [token, d] of this.sessions) if (!left.has(d)) this.sessions.delete(token);
      for (const d of this.talks.keys()) if (!left.has(d)) this.talks.delete(d);
      this.live.forgetAll();
      this.agents.stopAll('The engine failed and was restarted. The draft is as it was before the last change.');
      this.send({ t: 'error', error: { code: 'engine_crash', message } });
      this.send({ t: 'changed', target: 'main', rev: this.engine.call({ cmd: 'doc' }).rev ?? 0 });
      this.sendDrafts();
    });
    const dir = projects.path(id);
    this.drafts = new DraftFiles(dir);
    this.store = new Store(dir, this.engine, () => { this.drafts.saved(); projects.stat(this.entry); shared.changed(id); });
    this.store.open();
    this.talks = this.drafts.open(this.engine);
    this.assets = new Assets(dir);
    this.live = new LivePreview(this.engine, shared.createEngine, (target, rev) => this.send({ t: 'changed', target, rev }));
    this.agents = new AgentManager({
      pool: shared.pool, timeoutMs: shared.timeoutMs, url: shared.url, idleMs: shared.idleMs, live: this.live,
      openSession: draft => this.newSession(draft),
      closeSession: token => { this.sessions.delete(token); },
      hasDraft: draft => this.openDrafts().some(d => d.id === draft),
      draftId: newDraftId,
      newDraft: (draft, label) => { const { res, notify } = this.run({ cmd: 'draft_new', id: draft, label }); notify(); return res; },
      emit: (run, draft, ev) => {
        this.note(draft, { run, ev });
        this.send({ t: 'agent', run, draft, ev });
        if (['start', 'done', 'error'].includes(ev.k)) shared.changed(id);
      },
      imageCount: () => this.assets.list().length,
      earlier: draft => (this.talks.get(draft) ?? []).flatMap(t => t.prompt ?? []).slice(0, -1),
      describe: (draft, selection, prompt, task) => { const d = this.engine.call({ cmd: 'doc', target: draft }); return d.ok ? describe(d, selection, prompt, task) : ''; },
    });
    ready = true;
  }

  get name() { return this.entry.name; }
  /** @returns {any[]} */
  openDrafts() { return this.engine.call({ cmd: 'draft_list' }).drafts ?? []; }
  get working() { return this.agents.runs.size + this.agents.starting.size; }
  /** Closing it now would lose something, or stop someone. A session is of an AI that may be thinking. */
  get needed() { return this.working > 0 || this.store.dirtySince > 0 || this.sessions.size > 0 || this.drafts.unsaved; }

  /** @param {any} msg */
  send(msg) { this.shared.send(this.id, msg); }
  sendDrafts() {
    this.send({ t: 'drafts', drafts: this.openDrafts() });
    this.shared.changed(this.id);
  }

  /** A command that has to work. @param {any} req */
  ask(req) {
    const res = this.engine.call(req);
    if (!res.ok) throw new Refusal(res.error.code, res.error.message);
    return res;
  }

  /** Runs a command and tells the editors. @param {any} req */
  change(req) {
    const { res, notify } = this.run(req);
    notify();
    return res;
  }

  /** @param {string} draft @param {string} why */
  closeDraft(draft, why) {
    for (const [token, d] of this.sessions) if (d === draft) this.sessions.delete(token);
    this.agents.forget(draft, why);
    this.live.forget(draft);
    this.talks.delete(draft);
  }

  /** Runs a command and returns its response plus the notices to send after it. @param {any} req */
  run(req) {
    if (!req || typeof req !== 'object' || Array.isArray(req) || typeof req.cmd !== 'string') {
      return { res: fail('bad_request', 'Send a JSON object with a "cmd" string.'), notify() {} };
    }
    const res = this.engine.call(req);
    // At once and not in `notify`: the next command may change main.
    if (res.ok && req.cmd === 'draft_new') this.drafts.start(res.id, req.label ?? '', this.ask({ cmd: 'save' }).file);
    if (res.ok && req.cmd === 'apply' && (req.target ?? 'main') !== 'main' && req.ops.length) this.drafts.add(req.target, { ops: req.ops });
    const main = () => { this.store.touch(); this.send({ t: 'changed', target: 'main', rev: res.rev }); };
    const notify = () => {
      if (!res.ok) return;
      switch (req.cmd) {
        case 'apply': {
          const target = req.target ?? 'main';
          if (target === 'main') return main();
          this.live.landed(target, req.ops);
          this.send({ t: 'changed', target, rev: res.rev });
          return this.send({ t: 'drafts', drafts: this.openDrafts() }); // its op count changed
        }
        case 'undo': case 'redo': if (res.done) main(); return;
        case 'draft_new': return this.sendDrafts();
        case 'draft_accept':
          main(); this.closeDraft(req.id, 'The draft was accepted.'); this.drafts.accept(req.id);
          // Its files go when main has what they hold.
          try { this.store.flush(); } catch (e) { console.error(`Project ${this.id}: ${/** @type {Error} */ (e).message}`); this.store.touch(); }
          return this.sendDrafts();
        case 'draft_discard': this.closeDraft(req.id, 'The draft was discarded.'); this.drafts.discard(req.id); return this.sendDrafts();
        case 'load':
          for (const id of [...this.drafts.records.keys()]) this.drafts.discard(id);
          main(); this.sessions.clear(); this.talks.clear(); this.live.forgetAll();
          this.agents.stopAll('Another document was loaded.');
          return this.sendDrafts();
      }
    };
    return { res, notify };
  }

  /** What a person's editor sees of a draft that is being written: see live.mjs. @param {any} req */
  watch(req) {
    const res = req && typeof req === 'object' ? this.live.answer(req) : null;
    return res && { res, notify() {} };
  }

  /** @param {string} draft @param {any} what `{ run, ev }` or `{ run, prompt }` */
  note(draft, what) {
    if (what.ev?.k === 'progress') return;
    const list = this.talks.get(draft) ?? [];
    this.talks.set(draft, list);
    const talk = { ...what, at: Date.now() };
    list.push(talk);
    this.drafts.add(draft, { talk });
    if (list.length > MAX_TALK) list.splice(0, list.length - MAX_TALK);
  }

  /** @param {string} draft */
  newSession(draft) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(token, draft);
    return token;
  }

  /** The start screen draws the thumbnail with this. */
  picture() {
    this.store.flush();
    return { ...pictureOf(this.ask({ cmd: 'doc' }), this.ask({ cmd: 'resolve' })), key: this.entry.key };
  }

  /** Ends the runs. The document has to be saved before. @param {string} why */
  async close(why) {
    if (this.store.timer) clearTimeout(this.store.timer);
    const stopped = this.agents.close(why);
    this.sessions.clear();
    this.live.forgetAll();
    await stopped;
    this.drafts.close(); // after the runs, which say how they ended
  }
}

export const newDraftId = () => `d${crypto.randomBytes(4).toString('hex')}`;

/** @param {any} doc @param {any} res */
export const pictureOf = (doc, res) => ({ nodes: doc.nodes, tokens: doc.tokens, res: res.nodes });
