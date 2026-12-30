// Runs the AI CLIs, each process bound to one draft. Starting one takes seconds, so a CLI that can
// stay open is started when the person begins to write and kept for the next request.
//
// Each open project has its own manager: what it started, also ahead of a request, is only in its
// lists and can only get its drafts. What the computer has once is shared: see AgentPool.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { fail } from './engine.mjs';
import { NODE, execShort, findCommand, guardRun, killTree, start } from './proc.mjs';
import { DESIGN_GUIDE } from './design-guide.mjs';
import { shortName, summarize } from './summary.mjs';
import { readerFor } from './live.mjs';

const MCP_SCRIPT = fileURLToPath(new URL('./mcp-stdio.mjs', import.meta.url));
const MAX_PROMPT = 50_000;
const MAX_RUNS = 4;
const PROGRESS_MS = 250;
const MAX_IDLE = 3;
const LOGIN_MS = 10 * 60_000; // a sign-in is not checked again for this long; the run itself also tells

/**
 * @typedef {import('./adapters.mjs').Adapter} Adapter
 * @typedef {{ provider: string, session: string, dir: string, selection: string[], worker?: Worker }} Conversation
 * @typedef {object} Worker a started CLI
 * @property {string} model
 * @property {import('node:child_process').ChildProcess} child
 * @property {(events: import('./adapters.mjs').AgentEvent[]) => void} on what the current run does with its output
 * @property {(code: number | null, stderr: string) => void} ended it closed by itself
 * @property {number} idleSince 0 while it works
 * @property {NodeJS.Timeout} [timer]
 * @property {() => void} kill
 * @typedef {{ id: string, draft: string, stop: (why: string) => void }} Run
 */

/** What the managers of all the projects share: the CLIs that are installed and the limits. */
export class AgentPool {
  /** @param {Adapter[]} adapters */
  constructor(adapters) {
    this.adapters = adapters;
    /** @type {Set<AgentManager>} */
    this.managers = new Set();
    /** @type {{ at: number, list: Promise<any[]> } | null} */
    this.cache = null;
    /** Provider -> when it was last seen signed in. @type {Map<string, number>} */
    this.signedIn = new Map();
  }

  /** Runs that go on or are being prepared. */
  get busy() { return [...this.managers].reduce((n, m) => n + m.runs.size + m.starting.size, 0); }

  providers() {
    if (!this.cache || Date.now() - this.cache.at > 30_000) {
      this.cache = { at: Date.now(), list: Promise.all(this.adapters.map(async a => {
        const cmd = findCommand(a.bin);
        const v = cmd && await execShort(cmd, ['--version']);
        return {
          id: a.id, name: a.name, installed: !!cmd, version: v?.code === 0 ? v.out.match(/\d+\.\d+\S*/)?.[0] ?? '' : '',
          loginHint: a.loginHint, models: a.models,
        };
      })) };
    }
    return this.cache.list;
  }
}

export class AgentManager {
  /**
   * @param {object} o
   * @param {AgentPool} o.pool
   * @param {number} o.timeoutMs
   * @param {() => string} o.url
   * @param {(draft: string) => string} o.openSession
   * @param {(token: string) => void} o.closeSession
   * @param {(draft: string) => boolean} o.hasDraft
   * @param {() => string} o.draftId
   * @param {(id: string, label: string) => any} o.newDraft
   * @param {(run: string, draft: string, ev: any) => void} o.emit
   * @param {(draft: string) => string[]} [o.earlier] what was asked in it before the current request
   * @param {(draft: string, selection: string[], prompt: string, task?: string) => string} o.describe what a request should know of the document
   * @param {number} [o.idleMs]
   * @param {() => number} [o.imageCount] pictures that the person added
   * @param {import('./live.mjs').LivePreview} o.live
   */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, Run>} */
    this.runs = new Map();
    /** By draft. @type {Map<string, Conversation>} */
    this.conversations = new Map();
    /** Drafts whose run is being prepared. @type {Set<string>} */
    this.starting = new Set();
    /** Started before its draft exists, for the next new request. @type {{ draft: string, conv: Conversation } | null} */
    this.spare = null;
    /** @type {Promise<void>} */
    this.warming = Promise.resolve();
    this.closed = false;
    o.pool.managers.add(this);
  }

  /** @param {Adapter} a @param {{ file: string, args: string[] }} cmd @returns {Promise<string>} what is wrong, or "" */
  async login(a, cmd) {
    if (Date.now() - (this.o.pool.signedIn.get(a.id) ?? -Infinity) < LOGIN_MS) return '';
    const problem = await a.checkLogin?.(args => execShort(cmd, args)) ?? '';
    if (!problem) this.o.pool.signedIn.set(a.id, Date.now());
    return problem;
  }

  /** The person is about to ask: have the CLI ready. It says nothing to the model. @param {any} m { provider, model?, draft? } */
  warm(m) {
    const next = this.warming.then(async () => {
      const { provider, model = '', draft } = m;
      const a = this.o.pool.adapters.find(x => x.id === provider), cmd = a?.say && findCommand(a.bin);
      if (!a || !cmd || !goodModel(model) || this.closed) return;
      const busy = () => this.closed || (draft !== undefined && (typeof draft !== 'string' || !this.o.hasDraft(draft) || this.starting.has(draft) || [...this.runs.values()].some(r => r.draft === draft)));
      if (busy() || await this.login(a, cmd) || busy()) return;
      if (draft === undefined) {
        if (this.spare && this.spare.conv.provider === a.id && this.spare.conv.worker?.model === model) return this.rest(this.spare.conv);
        this.dropSpare();
        const id = this.o.draftId(), conv = newConversation(a.id);
        this.spare = { draft: id, conv };
        this.open(id, conv, a, cmd, model);
        return this.rest(conv);
      }
      const conv = this.conversationOf(draft, a);
      if (conv.worker?.model !== model) { conv.worker?.kill(); this.open(draft, conv, a, cmd, model); }
      this.rest(conv);
    }).catch(e => console.error(e)); // the run itself will tell the person
    return this.warming = next;
  }

  dropSpare() {
    const s = this.spare;
    this.spare = null;
    if (s) { s.conv.worker?.kill(); remove(s.conv.dir); }
  }

  /** Nothing to do for this conversation's CLI: it waits a while, and only a few wait. @param {Conversation} conv */
  rest(conv) {
    const w = conv.worker;
    if (!w) return;
    w.idleSince = performance.now();
    clearTimeout(w.timer);
    w.timer = setTimeout(() => (this.spare?.conv === conv ? this.dropSpare() : w.kill()), this.o.idleMs ?? 5 * 60_000);
    w.timer.unref();
    const idle = [...this.o.pool.managers].flatMap(m => [...m.conversations.values(), ...(m.spare ? [m.spare.conv] : [])].filter(c => c.worker?.idleSince).map(c => ({ m, c })));
    idle.sort((x, y) => /** @type {Worker} */ (x.c.worker).idleSince - /** @type {Worker} */ (y.c.worker).idleSince);
    for (const { m, c } of idle.slice(0, -MAX_IDLE)) if (m.spare?.conv === c) m.dropSpare(); else c.worker?.kill();
  }

  /** @param {string} draft @param {Adapter} a @returns {Conversation} */
  conversationOf(draft, a) {
    let conv = this.conversations.get(draft);
    if (!conv || conv.provider !== a.id) {
      if (conv) { conv.worker?.kill(); remove(conv.dir); }
      conv = newConversation(a.id);
      this.conversations.set(draft, conv);
    }
    return conv;
  }

  /** What was selected when the current request of a draft was sent. @param {string} draft */
  selection(draft) { return this.conversations.get(draft)?.selection ?? []; }

  /**
   * @param {any} m the agent_run message
   * @returns {Promise<{ res: any, begin?: () => void }>} begin() starts it, once the response is sent
   */
  async run(m) {
    const bad = (/** @type {string} */ message, code = 'bad_request') => ({ res: fail(code, message) });
    const { prompt, model = '', selection = [], provider, task } = m;
    let draft = m.draft;
    const a = this.o.pool.adapters.find(x => x.id === provider);
    if (!a) return bad(`Unknown provider. Use one of: ${this.o.pool.adapters.map(x => x.id).join(', ')}.`);
    if (typeof prompt !== 'string' || !prompt.trim()) return bad('Write what you want the AI to do.');
    if (prompt.length > MAX_PROMPT) return bad(`The prompt is longer than ${MAX_PROMPT} characters.`);
    if (!goodModel(model)) return bad('That model name is not valid.');
    if (!Array.isArray(selection) || selection.some(s => typeof s !== 'string' || !/^[\w-]{1,64}$/.test(s))) return bad('"selection" must be a list of node ids.');
    if (draft !== undefined && (typeof draft !== 'string' || !this.o.hasDraft(draft))) return bad('That draft no longer exists.', 'unknown_target');
    if (draft && (this.starting.has(draft) || [...this.runs.values()].some(r => r.draft === draft))) return bad('An AI is already working on that draft. Wait for it or stop it first.', 'conflict');
    if (this.o.pool.busy >= MAX_RUNS) return bad(`At most ${MAX_RUNS} runs at the same time. Stop one first.`, 'limit');

    const cmd = findCommand(a.bin);
    if (!cmd) return bad(`${a.name} is not installed: the command "${a.bin}" was not found.`, 'not_installed');
    const slot = draft ?? crypto.randomUUID();
    this.starting.add(slot);
    try {
      await this.warming;
      const problem = await this.login(a, cmd);
      if (problem) return bad(loginMessage(problem, a), 'signed_out');
      if (this.closed) return bad('The server is closing.');
      if (draft) {
        if (!this.o.hasDraft(draft)) return bad('That draft no longer exists.', 'unknown_target');
      } else {
        const s = this.spare, fits = s?.conv.provider === a.id && s.conv.worker?.model === model;
        const res = this.o.newDraft(s && fits ? s.draft : this.o.draftId(), prompt.trim().replace(/\s+/g, ' ').slice(0, 60));
        if (!res.ok) return { res };
        draft = res.id;
        if (s && fits) { this.conversations.set(draft, s.conv); this.spare = null; }
      }
      const id = `r${crypto.randomBytes(4).toString('hex')}`;
      // Registered now, so that the draft counts as busy and the run can be stopped before it begins.
      let stopped = '';
      this.runs.set(id, { id, draft, stop: why => { stopped = why; } });
      const begin = () => {
        this.o.emit(id, draft, { k: 'start', provider: a.id });
        if (stopped) { this.runs.delete(id); return this.o.emit(id, draft, { k: 'error', message: stopped }); }
        this.launch(id, draft, a, cmd, { prompt, model, selection, task });
      };
      return { res: { ok: true, run: id, draft }, begin };
    } finally {
      this.starting.delete(slot);
    }
  }

  /**
   * Starts the CLI of a conversation. Throws if it cannot.
   * @param {string} draft @param {Conversation} conv @param {Adapter} a @param {{ file: string, args: string[] }} cmd @param {string} model
   * @returns {Worker}
   */
  open(draft, conv, a, cmd, model) {
    const token = this.o.openSession(draft);
    const priv = fs.mkdtempSync(path.join(conv.dir, 'run-')); // outside the cwd; holds the session token, gone with the process
    let dead = false;
    /** @type {import('node:child_process').ChildProcess | undefined} */
    let child;
    const gone = () => {
      if (dead) return;
      dead = true;
      if (conv.worker === w) conv.worker = undefined;
      clearTimeout(w.timer);
      this.o.closeSession(token);
      if (child) killTree(child);
      remove(priv);
    };
    /** @type {Worker} */
    const w = { model, child: /** @type {any} */ (null), on: () => {}, ended: () => {}, idleSince: 0, kill: gone };
    try {
      const { args, env } = a.command({
        model, resume: conv.session || undefined, system: DESIGN_GUIDE, keep: !!a.say,
        mcp: { command: NODE.file, args: [MCP_SCRIPT], env: { ...NODE.env, BLOODFG_URL: this.o.url(), BLOODFG_TOKEN: token, BLOODFG_DRAFT: draft } },
        file: (name, content) => { const f = path.join(priv, name); fs.writeFileSync(f, content, { mode: 0o600 }); return f; },
      });
      const proc = w.child = child = start(cmd, args, { cwd: path.join(conv.dir, 'work'), env });
      if (proc.pid) guardRun(proc);
      let stderr = '';
      readline.createInterface({ input: proc.stdout }).on('line', line => {
        if (dead) return;
        let events;
        try { events = a.parse(JSON.parse(line)); } catch { return; } // not every line is JSON
        for (const e of events) if ('session' in e && e.session) conv.session = String(e.session);
        w.on(events);
      });
      proc.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
      proc.on('error', e => { const { ended } = w; gone(); ended(null, `could not start: ${e.message}`); });
      proc.on('close', code => { if (dead) return; const { ended } = w; gone(); ended(code, stderr); });
    } catch (e) { gone(); throw e; }
    conv.worker = w;
    return w;
  }

  /**
   * @param {string} id @param {string} draft @param {Adapter} a @param {{ file: string, args: string[] }} cmd
   * @param {{ prompt: string, model: string, selection: string[], task?: string }} input
   */
  launch(id, draft, a, cmd, { prompt, model, selection, task }) {
    const conv = this.conversationOf(draft, a);
    conv.selection = selection.slice(0, 200);
    let ended = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const progress = this.progress(id, draft);
    const finish = (/** @type {any} */ ev) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      progress.stop();
      this.o.live.clear(draft);
      this.runs.delete(id);
      const w = conv.worker;
      if (w) { w.on = () => {}; w.ended = () => {}; }
      const kept = this.conversations.get(draft) === conv;
      // One that failed or was stopped may still be working: the next request starts another, which resumes the conversation.
      if (w && kept && a.say && ev.k === 'done') this.rest(conv); else w?.kill();
      if (!kept) remove(conv.dir);
      this.o.emit(id, draft, ev);
    };
    const stop = (/** @type {string} */ why) => finish({ k: 'error', message: why });
    const failed = (/** @type {string} */ why, /** @type {number | null} */ code) => {
      const out = a.isLoginError?.(why, code);
      if (out) this.o.pool.signedIn.delete(a.id);
      stop(out ? loginMessage(`${a.name} is signed out.`, a) : `${a.name}: ${why}`);
    };
    this.runs.set(id, { id, draft, stop });
    timer = setTimeout(() => stop(`Stopped: it took longer than ${Math.max(1, Math.round(this.o.timeoutMs / 60_000))} minutes. What it drew so far is in the draft.`), this.o.timeoutMs);
    try {
      if (conv.worker && (!a.say || conv.worker.model !== model)) conv.worker.kill();
      const w = conv.worker ?? this.open(draft, conv, a, cmd, model);
      clearTimeout(w.timer);
      w.idleSince = 0;
      /** @type {{ done?: boolean, error?: string }} */
      const outcome = {};
      w.on = events => {
        for (const e of events) {
          if (ended) return;
          if ('session' in e) continue;
          if ('phase' in e || 'writing' in e || 'json' in e || 'written' in e) progress.on(e);
          else if ('text' in e) this.o.emit(id, draft, { k: 'text', text: e.text });
          else if ('tool' in e) this.o.emit(id, draft, { k: 'tool', name: shortName(e.tool), summary: summarize(e.tool, e.input) });
          else if ('done' in e) { if (a.say) finish({ k: 'done' }); else outcome.done = true; }
          else if (a.say) failed(lastLines(e.error), null);
          else outcome.error = e.error;
        }
      };
      w.ended = (code, stderr) => {
        if (outcome.done && !outcome.error) return finish({ k: 'done' });
        failed(outcome.error || lastLines(stderr) || `it ended with code ${code} and no explanation`, code);
      };
      const count = this.o.imageCount?.() ?? 0;
      const images = count ? `\n\n[The person added ${count} image(s) that you can use: call list_images to see them if the design has a place for them.]` : '';
      const about = this.o.describe(draft, selection, prompt, task);
      // An AI that did not see them: bloodfg was closed since, or it is another one.
      const earlier = conv.session ? [] : (this.o.earlier?.(draft) ?? []).slice(-10);
      const before = earlier.length ? `\n\n[What the person asked before in this same draft, already answered:\n${earlier.map(p => `- ${p.slice(0, 500)}`).join('\n')}]` : '';
      const message = prompt + before + (about && `\n\n${about}`) + images;
      if (a.say) w.child.stdin?.write(`${a.say(message)}\n`); else w.child.stdin?.end(message);
    } catch (e) {
      stop(`Could not start ${a.name}: ${/** @type {Error} */ (e).message}`);
    }
  }

  /**
   * Tells the editor what the model is doing between two tool calls, and shows the nodes it has
   * already written. @param {string} id @param {string} draft
   */
  progress(id, draft) {
    let calls = 0, name = '', count = 0, last = '', sent = 0;
    /** @type {ReturnType<typeof readerFor>} */
    let reader = null;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @type {any[]} */
    let ready = [];
    this.o.live.begin(draft);
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      sent = Date.now();
      this.o.live.add(draft, `${id}/${calls}`, ready);
      ready = [];
      this.o.emit(id, draft, { k: 'progress', phase: 'tool', name, count, last });
    };
    return {
      stop: () => { clearTimeout(timer); ready = []; },
      /** @param {any} e */
      on: e => {
        if ('json' in e) {
          let items;
          try { items = reader?.push(e.json) ?? []; } catch { reader = null; return; } // not worth more than the preview
          if (!items.length) return;
          for (const { item, op } of items) {
            ready.push(op);
            count++;
            if (typeof item?.name === 'string') last = item.name.slice(0, 80);
          }
          timer ??= setTimeout(flush, Math.max(0, sent + PROGRESS_MS - Date.now()));
          return;
        }
        if (timer) flush();
        if ('written' in e) return;
        if ('writing' in e) {
          calls++;
          name = shortName(e.writing); count = 0; last = '';
          reader = readerFor(name);
          return this.o.emit(id, draft, { k: 'progress', phase: 'tool', name, count, last });
        }
        // A new turn: every call of the one before has been answered.
        if (e.phase === 'thinking') this.o.live.clear(draft);
        reader = null;
        this.o.emit(id, draft, { k: 'progress', phase: e.phase });
      },
    };
  }

  /** @param {unknown} id */
  stop(id) {
    const run = this.runs.get(String(id));
    if (!run) return fail('bad_request', 'That run is not active.');
    run.stop('Stopped.');
    return { ok: true };
  }

  /** Its draft is gone: stop the run and drop the conversation. @param {string} draft @param {string} why */
  forget(draft, why) {
    const conv = this.conversations.get(draft);
    this.conversations.delete(draft);
    for (const r of [...this.runs.values()]) if (r.draft === draft) r.stop(why);
    if (conv) { conv.worker?.kill(); remove(conv.dir); }
  }

  /** @param {string} why */
  stopAll(why) {
    this.dropSpare();
    for (const r of [...this.runs.values()]) r.stop(why);
    for (const d of [...this.conversations.keys()]) this.forget(d, why);
  }

  /** Resolves when the temporary folders are gone too, or after a moment. */
  async close(why = 'The server was closed.') {
    this.closed = true;
    this.stopAll(why);
    this.o.pool.managers.delete(this);
    await Promise.race([Promise.all(removing), new Promise(r => setTimeout(r, 3000).unref())]);
  }
}

/** @param {unknown} m */
const goodModel = m => typeof m === 'string' && /^$|^[A-Za-z0-9][\w.:/[\]-]{0,99}$/.test(m);

/** CLIs keep conversations by folder, so a draft keeps the same one between runs. @param {string} provider @returns {Conversation} */
function newConversation(provider) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-'));
  fs.mkdirSync(path.join(dir, 'work'));
  return { provider, session: '', dir, selection: [] };
}

/** @param {string} problem @param {Adapter} a */
const loginMessage = (problem, a) => `${problem} Run "${a.loginHint}" in a terminal to sign in with your subscription, then try again.`;

/** The end of stderr, without anything that looks like a credential. @param {string} s */
function lastLines(s) {
  return s.trim().split('\n').slice(-5).join('\n').slice(-600).replace(/\b(sk-|eyJ|ya29\.|AIza)[\w.-]+/g, '[hidden]');
}

/** Folders that could not be removed at once. @type {Set<Promise<void>>} */
const removing = new Set();
/** @param {string} dir */
function remove(dir) {
  // A process that was just stopped can hold its folder for a moment on Windows.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {
    const p = fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {}).finally(() => removing.delete(p));
    removing.add(p);
  }
}
