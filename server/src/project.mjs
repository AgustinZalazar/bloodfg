// An open project: its own engine, store, images, live previews, AI runs and agent sessions.
// Nothing here knows about the other ones.
import crypto from 'node:crypto';
import { EngineHost, fail } from './engine.mjs';
import { Store } from './store.mjs';
import { DraftFiles, MAX_TALK } from './drafts.mjs';
import { History } from './history.mjs';
import { Assets } from './assets.mjs';
import { LivePreview } from './live.mjs';
import { AgentManager } from './agents.mjs';
import { describe, describeTeam } from './context.mjs';
import { guidesText, readGuides } from './guides.mjs';
import { Refusal } from './refusal.mjs';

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
    this.projects = projects;
    this.entry = projects.get(id);
    this.shared = shared;
    this.lastUsed = Date.now();
    /** Agent token -> the only draft it may touch, and which of its agents it is ("" = the main one). @type {Map<string, { draft: string, agent: string }>} */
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
      for (const [token, s] of this.sessions) if (!left.has(s.draft)) this.sessions.delete(token);
      for (const d of this.talks.keys()) if (!left.has(d)) this.talks.delete(d);
      this.live.forgetAll();
      this.agents.stopAll('The engine failed and was restarted. The draft is as it was before the last change.');
      this.send({ t: 'error', error: { code: 'engine_crash', message } });
      this.send({ t: 'changed', target: 'main', rev: this.engine.call({ cmd: 'doc' }).rev ?? 0 });
      this.sendDrafts();
    });
    const dir = projects.path(id);
    this.drafts = new DraftFiles(dir);
    this.history = new History(dir);
    this.store = new Store(dir, this.engine, () => { this.drafts.saved(); projects.stat(this.entry); shared.changed(id); });
    this.store.open();
    this.talks = this.drafts.open(this.engine);
    this.assets = new Assets(dir);
    this.live = new LivePreview(this.engine, shared.createEngine, (target, rev) => this.send({ t: 'changed', target, rev }));
    this.agents = new AgentManager({
      pool: shared.pool, timeoutMs: shared.timeoutMs, url: shared.url, idleMs: shared.idleMs, live: this.live,
      openSession: (draft, agent) => this.newSession(draft, agent),
      closeSession: token => { this.sessions.delete(token); },
      hasDraft: draft => this.openDrafts().some(d => d.id === draft),
      draftId: newDraftId,
      newDraft: (draft, label) => { const { res, notify } = this.run({ cmd: 'draft_new', id: draft, label }); notify(); return res; },
      team: draft => this.drafts.agents(draft),
      addAgent: (draft, agent) => { this.drafts.addAgent(draft, agent); this.send({ t: 'team', draft, agents: this.drafts.agents(draft) }); },
      emit: (run, draft, agent, ev) => {
        const what = { run, ...(agent && { agent }), ev };
        this.note(draft, what);
        this.send({ t: 'agent', draft, ...what });
        if (['wait', 'start', 'done', 'error'].includes(ev.k)) shared.changed(id);
      },
      imageCount: () => this.assets.list().length,
      earlier: (draft, agent) => (this.talks.get(draft) ?? []).filter(t => (t.agent ?? '') === agent).flatMap(t => t.prompt ?? (t.ev?.k === 'task' ? t.ev.text : [])).slice(0, -1),
      recent: () => this.history.recent(),
      guides: () => { try { return this.guides(); } catch (e) { console.error(`Project ${id}: ${/** @type {Error} */ (e).message}`); return ''; } },
      nodes: draft => this.ask({ cmd: 'doc', target: draft }).nodes,
      apply: (draft, label, ops) => { const { res, notify } = this.run({ cmd: 'apply', target: draft, label, ops }); notify(); return res; },
      screen: (draft, node) => { // or a section of one
        const { nodes } = this.ask({ cmd: 'doc', target: draft }), n = nodes.find((/** @type {any} */ x) => x.id === node);
        return n?.type === 'frame' && !n.component && !n.source && (!n.parent || nodes.some((/** @type {any} */ x) => x.id === n.parent && !x.parent && !x.component));
      },
      describe: (draft, agent, selection, prompt, task, attached) => {
        const d = this.engine.call({ cmd: 'doc', target: draft });
        if (!d.ok) return '';
        const team = this.drafts.agents(draft), me = team.find(a => a.id === agent), working = [...this.agents.runs.values()].filter(r => r.draft === draft).map(r => r.agent);
        return [describeTeam(team, agent, working), describe(d, selection, prompt, task, me?.screen, attached)].filter(Boolean).join('\n\n');
      },
    });
    ready = true;
  }

  get name() { return this.entry.name; }
  /** What the AI is told of the rules and skills. Throws if they cannot be read. */
  guides() { return guidesText(...this.guideLists()); }
  /** @returns {[import('./guides.mjs').Guide[], import('./guides.mjs').Guide[]]} the general ones and those of this project */
  guideLists() { return [readGuides(this.projects.root), readGuides(this.projects.path(this.id))]; }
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

  /** @param {string} draft @param {string} why @param {boolean} accepted */
  closeDraft(draft, why, accepted) {
    for (const [token, s] of this.sessions) if (s.draft === draft) this.sessions.delete(token);
    this.agents.forget(draft, why);
    this.live.forget(draft);
    const past = this.history.add(draft, accepted, this.talks.get(draft) ?? [], this.drafts.agents(draft));
    this.talks.delete(draft);
    if (past) this.send({ t: 'past', past });
  }

  /** Runs a command and returns its response plus the notices to send after it. @param {any} req @param {string} [agent] of the draft, that asks for it */
  run(req, agent = '') {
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
          this.live.landed(target, req.ops, agent);
          this.send({ t: 'changed', target, rev: res.rev });
          return this.send({ t: 'drafts', drafts: this.openDrafts() }); // its op count changed
        }
        case 'undo': case 'redo': if (res.done) main(); return;
        case 'draft_new': return this.sendDrafts();
        case 'draft_accept':
          main(); this.closeDraft(req.id, 'The draft was accepted.', true); this.drafts.accept(req.id);
          // Its files go when main has what they hold.
          try { this.store.flush(); } catch (e) { console.error(`Project ${this.id}: ${/** @type {Error} */ (e).message}`); this.store.touch(); }
          return this.sendDrafts();
        case 'draft_discard': this.closeDraft(req.id, 'The draft was discarded.', false); this.drafts.discard(req.id); return this.sendDrafts();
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

  /** What the chat shows of the layers of a request, which may be gone later. @param {string} draft @param {string[]} ids */
  named(draft, ids) {
    const { nodes } = this.ask({ cmd: 'doc', target: draft });
    return ids.slice(0, 50).flatMap(id => { const n = nodes.find((/** @type {any} */ x) => x.id === id); return n ? [{ id, name: n.name }] : []; });
  }

  /** @param {string} draft @param {any} what `{ run, ev }` or `{ run, prompt }`, with the `agent` if it is not the main one */
  note(draft, what) {
    if (what.ev?.k === 'progress') return;
    const list = this.talks.get(draft) ?? [];
    this.talks.set(draft, list);
    const talk = { ...what, at: Date.now() };
    list.push(talk);
    this.drafts.add(draft, { talk });
    const max = MAX_TALK * (1 + this.drafts.agents(draft).length);
    if (list.length > max) list.splice(0, list.length - max);
  }

  /** @param {string} draft @param {string} [agent] */
  newSession(draft, agent = '') {
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(token, { draft, agent });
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
