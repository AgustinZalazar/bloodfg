// All the projects of a running server: which ones are open, and what can be done with them.
import { EngineHost } from './engine.mjs';
import { Store } from './store.mjs';
import { AgentPool } from './agents.mjs';
import { Projects, cleanName } from './projects.mjs';
import { migrate } from './migrate.mjs';
import { Project, pictureOf } from './project.mjs';
import { countDrafts } from './drafts.mjs';
import { Refusal } from './refusal.mjs';
import { dropGuide, putGuide, readGuides } from './guides.mjs';
import { screensOf, transfer } from './transfer.mjs';

export class Workspace {
  /**
   * @param {object} o
   * @param {string} o.dataDir
   * @param {() => import('./engine.mjs').RawEngine} o.createEngine
   * @param {import('./adapters.mjs').Adapter[]} o.adapters
   * @param {(id: string, msg: any) => void} o.send to the editors of a project
   * @param {(msg: any) => void} o.tell to every page
   * @param {(id: string) => number} o.watching editors of a project
   * @param {() => string} o.url
   * @param {number} o.timeoutMs
   * @param {number} [o.idleMs]
   * @param {number} [o.closeMs] how long an open project that nobody uses waits
   */
  constructor(o) {
    this.o = o;
    this.disk = new Projects(o.dataDir);
    this.pool = new AgentPool(o.adapters);
    /** @type {Map<string, Project>} */
    this.rooms = new Map();
    /** Why a project could not be opened the last time. @type {Map<string, string>} */
    this.problems = new Map();
    this.closeMs = o.closeMs ?? 30 * 60_000;
    /** @type {import('./project.mjs').Shared} */
    this.shared = {
      createEngine: o.createEngine, pool: this.pool, send: o.send, changed: id => this.changed(id),
      url: o.url, timeoutMs: o.timeoutMs, idleMs: o.idleMs,
    };
    this.sweeper = setInterval(() => this.sweep(), Math.max(50, Math.min(60_000, this.closeMs / 4)));
    this.sweeper.unref();
  }

  /** Reads the projects and, the first time, makes one of the old single document. */
  open() {
    this.disk.open();
    try { migrate(this.o.dataDir, this.disk); } catch (e) {
      const why = `The document of ${this.o.dataDir} could not be made a project: ${/** @type {Error} */ (e).message}\nNothing was lost: the file is where it was. Start again to try once more.`;
      if (!this.disk.entries.size) throw new Error(why); // an empty start screen would look like a loss
      console.error(why);
    }
  }

  // ---- open projects ------------------------------------------------------------------
  /** Opens it if it was closed. @param {unknown} id @returns {Project} */
  use(id) {
    const e = this.disk.get(id);
    if (e.trashed) throw new Refusal('project_trashed', 'That project is in the trash. Restore it first.');
    let p = this.rooms.get(e.id);
    if (!p) {
      p = this.guard(e.id, () => new Project(this.disk, e.id, this.shared));
      this.rooms.set(e.id, p);
    }
    p.lastUsed = Date.now();
    return p;
  }

  /** Remembers what is wrong with a project that cannot be read. @template T @param {string} id @param {() => T} f @returns {T} */
  guard(id, f) {
    let out, problem = '';
    try { out = f(); } catch (e) { problem = /** @type {Error} */ (e).message; }
    const had = this.problems.get(id) ?? '';
    if (problem) this.problems.set(id, problem); else this.problems.delete(id);
    if (problem !== had) this.changed(id);
    if (problem) throw new Refusal('project_damaged', problem);
    return /** @type {T} */ (out);
  }

  /** The project, the draft and the agent of an agent's token. @param {string} token */
  session(token) {
    for (const p of this.rooms.values()) {
      const s = p.sessions.get(token);
      if (s) { p.lastUsed = Date.now(); return { project: p, ...s }; }
    }
    return null;
  }

  /** Closes the ones that nobody needs. */
  sweep() {
    for (const p of [...this.rooms.values()]) {
      if (this.o.watching(p.id) || p.needed) p.lastUsed = Date.now();
      else if (Date.now() - p.lastUsed >= this.closeMs) this.shut(p, 'The project was closed.').catch(e => console.error(e));
    }
  }

  /** @param {Project} p @param {string} why */
  async shut(p, why) {
    p.store.flush();
    this.rooms.delete(p.id);
    await p.close(why);
  }

  async close() {
    clearInterval(this.sweeper);
    let bad;
    // First every document, so that one that cannot be saved does not take the others with it.
    for (const p of this.rooms.values()) try { p.store.flush(); } catch (e) { bad ??= e; console.error(`Project ${p.id} could not be saved: ${/** @type {Error} */ (e).message}`); }
    await Promise.all([...this.rooms.values()].map(p => p.close('The server was closed.')));
    this.rooms.clear();
    if (bad) throw bad;
  }

  // ---- what the pages see -------------------------------------------------------------
  /** @param {import('./projects.mjs').Entry} e */
  view(e) {
    const p = this.rooms.get(e.id);
    return {
      id: e.id, name: e.name, created: e.created, modified: e.modified, trashed: e.trashed, imported: !!e.from,
      thumb: e.thumb, fresh: !!e.thumb && e.thumb === e.key, drafts: p?.openDrafts().length ?? countDrafts(this.disk.path(e.id)), working: p?.working ?? 0, problem: this.problems.get(e.id) ?? '',
    };
  }

  /** @param {string} id */
  changed(id) {
    const e = this.disk.entries.get(id);
    this.o.tell(e ? { t: 'project', id, project: this.view(e) } : { t: 'project', id, project: null });
  }

  /** What the page asks about projects. @param {any} req @returns {any} a response like the engine's */
  manage(req) {
    try {
      switch (req?.cmd) {
        case 'list': return { ok: true, projects: this.disk.list().map(e => this.view(e)) };
        case 'create': return this.done(this.disk.create(req.name).id);
        case 'rename': return this.done(this.disk.set(this.disk.get(req.id).id, { name: cleanName(req.name) }).id);
        case 'duplicate': {
          const { id } = this.disk.get(req.id);
          this.rooms.get(id)?.store.flush();
          return this.done(this.disk.duplicate(id).id);
        }
        case 'trash': return this.trash(req);
        case 'restore': return this.done(this.disk.set(this.disk.get(req.id).id, { trashed: 0 }).id);
        case 'erase': {
          const { id } = this.disk.get(req.id);
          this.disk.erase(id);
          this.problems.delete(id);
          this.changed(id);
          return { ok: true };
        }
        case 'look': return { ok: true, ...this.look(req.id) };
        case 'transfer': return this.transfer(req);
        case 'guides': return { ok: true, general: readGuides(this.disk.root), project: req.id ? readGuides(this.guideDir(req.id)) : [] };
        case 'guide_put': { const guide = putGuide(this.guideDir(req.id), req.guide); this.o.tell({ t: 'guides', id: req.id ?? '' }); return { ok: true, guide }; }
        case 'guide_drop': dropGuide(this.guideDir(req.id), req.guide); this.o.tell({ t: 'guides', id: req.id ?? '' }); return { ok: true };
        default: throw new Refusal('bad_request', '"cmd" must be list, create, rename, duplicate, trash, restore, erase, look, transfer, guides, guide_put or guide_drop.');
      }
    } catch (e) {
      if (e instanceof Refusal) return e.response();
      console.error(e);
      return new Refusal('internal', `It could not be done: ${/** @type {Error} */ (e).message}`).response();
    }
  }

  /** Where the rules and skills are: of a project, or without one of all. @param {unknown} id */
  guideDir(id) { return id === undefined || id === '' ? this.disk.root : this.disk.path(this.disk.get(id).id); }

  /** @param {string} id */
  done(id) {
    this.changed(id);
    return { ok: true, project: this.view(this.disk.get(id)) };
  }

  /** Its drafts stay with it. An AI that is working stops. @param {any} req */
  trash(req) {
    const e = this.disk.get(req.id), p = this.rooms.get(e.id);
    if (p) p.store.flush(); // if it fails, nothing else happens
    this.disk.set(e.id, { trashed: Date.now() });
    if (p) this.shut(p, 'The project was sent to the trash.').catch(err => console.error(err));
    return this.done(e.id);
  }

  /** The content for a thumbnail or to choose screens, without leaving the project open. @param {unknown} id */
  look(id) {
    const e = this.disk.get(id), p = this.rooms.get(e.id);
    const seen = p ? p.picture() : this.guard(e.id, () => {
      const engine = new EngineHost(this.o.createEngine), key = e.key;
      new Store(this.disk.path(e.id), engine).open();
      const doc = engine.call({ cmd: 'doc' }), res = engine.call({ cmd: 'resolve' });
      if (!doc.ok || !res.ok) throw new Error((doc.ok ? res : doc).error.message);
      return { ...pictureOf(doc, res), key };
    });
    return { ...seen, screens: screensOf(seen) };
  }

  /** @param {any} req { from, nodes, to?, name?, move? }: to the project `to`, or to a new one called `name` */
  transfer(req) {
    if (!Array.isArray(req.nodes) || req.nodes.some((/** @type {any} */ n) => typeof n !== 'string')) throw new Refusal('bad_request', '"nodes" must be a list of ids of screens.');
    const from = this.use(req.from), to = req.to === undefined ? null : this.use(req.to);
    if (from === to) throw new Refusal('bad_request', 'The screens are already in that project.');
    const r = transfer({ from, to, createEngine: this.o.createEngine, nodes: req.nodes, move: !!req.move, make: (file, fill) => {
      // The engine reads it once before it exists, so what is written can be opened.
      const res = new EngineHost(this.o.createEngine).call({ cmd: 'load', file });
      if (!res.ok) throw new Refusal(res.error.code, res.error.message);
      return this.disk.create(req.name, file, fill);
    } });
    this.changed(r.project.id);
    return { ...r, project: this.view(this.disk.get(r.project.id)) };
  }
}
