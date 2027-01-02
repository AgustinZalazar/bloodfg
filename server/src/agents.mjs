// Runs the AI CLIs, each process bound to one draft. Starting one takes seconds, so a CLI that can
// stay open is started when the person begins to write and kept for the next request.
//
// Each open project has its own manager: what it started, also ahead of a request, is only in its
// lists and can only get its drafts. What the computer has once is shared: see AgentPool.
//
// A draft has a main agent, "", and it can hand parts of a request to others that work beside it in
// the same draft (share). Each one is a conversation of its own, that the person can go on with.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { fail } from './engine.mjs';
import { NODE, execShort, findCommand, guardRun, killTree, start } from './proc.mjs';
import { DESIGN_GUIDE, SHARE_GUIDE } from './design-guide.mjs';
import { shortName, summarize } from './summary.mjs';
import { readerFor } from './live.mjs';
import { boardId, drawTask, listDrawings, reserve } from './drawings.mjs';

const MCP_SCRIPT = fileURLToPath(new URL('./mcp-stdio.mjs', import.meta.url));
const MAX_PROMPT = 50_000;
const MAX_RUNS = 5;    // at work at the same time; the others wait for their turn
const MAX_QUEUE = 24;  // with the ones at work
const MAX_TASKS = 8, MAX_TEAM = 12, MAX_TASK = 8000;
const PROGRESS_MS = 250;
const MAX_IDLE = 3;
const LOGIN_MS = 10 * 60_000; // a sign-in is not checked again for this long; the run itself also tells

/**
 * @typedef {import('./adapters.mjs').Adapter} Adapter
 * @typedef {{ provider: string, session: string, dir: string, selection: string[], worker?: Worker, told?: string, briefs?: Map<string, string>, asked?: Input & { a: Adapter, cmd: Cmd } }} Conversation
 *   told: the rules and skills it knows; briefs: what the drawings that it reserved must show; asked: its last request
 * @typedef {{ file: string, args: string[] }} Cmd
 * @typedef {{ prompt: string, model: string, selection: string[], attached?: boolean, task?: string, alone?: boolean, whole?: string }} Input
 *   alone: must not be shared; whole: the request of the person of which `prompt` is a part
 * @typedef {{ id: string, draft: string, agent: string, a: Adapter, cmd: Cmd, input: Input }} Job
 * @typedef {object} Worker a started CLI
 * @property {string} model
 * @property {import('node:child_process').ChildProcess} child
 * @property {(events: import('./adapters.mjs').AgentEvent[]) => void} on what the current run does with its output
 * @property {(code: number | null, stderr: string) => void} ended it closed by itself
 * @property {number} idleSince 0 while it works
 * @property {NodeJS.Timeout} [timer]
 * @property {() => void} kill
 * @typedef {{ id: string, draft: string, agent: string, waiting: boolean, stop: (why: string) => void }} Run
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
    /** The ones that wait for their turn. @type {{ m: AgentManager, job: Job }[]} */
    this.queue = [];
    /** Provider -> when it was last seen signed in. @type {Map<string, number>} */
    this.signedIn = new Map();
  }

  get runs() { return [...this.managers].flatMap(m => [...m.runs.values()]); }

  /** Starts the next ones, if there is room. */
  pump() {
    while (this.queue.length && this.runs.filter(r => !r.waiting).length < MAX_RUNS) {
      const { m, job } = /** @type {{ m: AgentManager, job: Job }} */ (this.queue.shift());
      if (m.runs.has(job.id)) m.launch(job);
    }
  }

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
   * @param {(draft: string, agent: string) => string} o.openSession
   * @param {(token: string) => void} o.closeSession
   * @param {(draft: string) => boolean} o.hasDraft
   * @param {() => string} o.draftId
   * @param {(id: string, label: string) => any} o.newDraft
   * @param {(draft: string) => import('./drafts.mjs').Agent[]} o.team the agents of a draft, without the main one
   * @param {(draft: string, agent: import('./drafts.mjs').Agent) => void} o.addAgent
   * @param {(draft: string) => any[]} o.nodes
   * @param {(draft: string, label: string, ops: any[]) => any} o.apply
   * @param {(draft: string, node: string) => boolean} o.screen whether that is a screen of the draft, or a section of one
   * @param {(run: string, draft: string, agent: string, ev: any) => void} o.emit
   * @param {() => { asked: string, answered: string }[]} [o.recent] the last drafts that were accepted
   * @param {(draft: string, agent: string) => string[]} [o.earlier] what was asked to it before the current request
   * @param {() => string} [o.guides] the rules and skills of the person
   * @param {(draft: string, agent: string, selection: string[], prompt: string, task?: string, attached?: boolean) => string} o.describe what a request should know of the document
   * @param {number} [o.idleMs]
   * @param {() => number} [o.imageCount] pictures of the project
   * @param {import('./live.mjs').LivePreview} o.live
   */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, Run>} */
    this.runs = new Map();
    /** By draft and agent, see keyOf. @type {Map<string, Conversation>} */
    this.conversations = new Map();
    /** Conversations whose run is being prepared. @type {Set<string>} */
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

  /** The person is about to ask: have the CLI ready. It says nothing to the model. @param {any} m { provider, model?, draft?, agent? } */
  warm(m) {
    const next = this.warming.then(async () => {
      const { provider, model = '', draft, agent = '' } = m;
      const a = this.o.pool.adapters.find(x => x.id === provider), cmd = a?.say && findCommand(a.bin);
      if (!a || !cmd || !goodModel(model) || this.closed) return;
      const busy = () => this.closed || (draft !== undefined && (!this.exists(draft, agent) || this.working(draft, agent)));
      if (busy() || await this.login(a, cmd) || busy()) return;
      if (draft === undefined) {
        if (this.spare && this.spare.conv.provider === a.id && this.spare.conv.worker?.model === model) return this.rest(this.spare.conv);
        this.dropSpare();
        const id = this.o.draftId(), conv = newConversation(a.id);
        this.spare = { draft: id, conv };
        this.open(id, '', conv, a, cmd, model);
        return this.rest(conv);
      }
      const conv = this.conversationOf(draft, agent, a);
      if (conv.worker?.model !== model) { conv.worker?.kill(); this.open(draft, agent, conv, a, cmd, model); }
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

  /** @param {unknown} draft @param {unknown} agent */
  exists(draft, agent) { return typeof draft === 'string' && this.o.hasDraft(draft) && (agent === '' || this.o.team(draft).some(x => x.id === agent)); }
  /** @param {string} draft @param {string} agent */
  working(draft, agent) { return this.starting.has(keyOf(draft, agent)) || [...this.runs.values()].some(r => r.draft === draft && r.agent === agent); }

  /** @param {string} draft @param {string} agent @param {Adapter} a @returns {Conversation} */
  conversationOf(draft, agent, a) {
    let conv = this.conversations.get(keyOf(draft, agent));
    if (!conv || conv.provider !== a.id) {
      if (conv) { conv.worker?.kill(); remove(conv.dir); }
      conv = newConversation(a.id);
      this.conversations.set(keyOf(draft, agent), conv);
    }
    return conv;
  }

  /** What was selected when its current request was sent. @param {string} draft @param {string} [agent] */
  selection(draft, agent = '') { return this.conversations.get(keyOf(draft, agent))?.selection ?? []; }

  /**
   * @param {any} m the agent_run message
   * @returns {Promise<{ res: any, begin?: () => void }>} begin() starts it, once the response is sent
   */
  async run(m) {
    const bad = (/** @type {string} */ message, code = 'bad_request') => ({ res: fail(code, message) });
    const { prompt, model = '', selection = [], provider, task, agent = '', alone, attached } = m;
    let draft = m.draft;
    const a = this.o.pool.adapters.find(x => x.id === provider);
    if (!a) return bad(`Unknown provider. Use one of: ${this.o.pool.adapters.map(x => x.id).join(', ')}.`);
    if (typeof prompt !== 'string' || !prompt.trim()) return bad('Write what you want the AI to do.');
    if (prompt.length > MAX_PROMPT) return bad(`The prompt is longer than ${MAX_PROMPT} characters.`);
    if (!goodModel(model)) return bad('That model name is not valid.');
    if (!Array.isArray(selection) || selection.some(s => typeof s !== 'string' || !/^[\w-]{1,64}$/.test(s))) return bad('"selection" must be a list of node ids.');
    if (draft !== undefined && (typeof draft !== 'string' || !this.o.hasDraft(draft))) return bad('That draft no longer exists.', 'unknown_target');
    if ((draft || agent) && !this.exists(draft, agent)) return bad('That agent no longer exists.', 'unknown_target');
    if (draft && this.working(draft, agent)) return bad('That AI is already working. Wait for it or stop it first.', 'conflict');
    if (this.o.pool.runs.length >= MAX_QUEUE) return bad(`At most ${MAX_QUEUE} requests at the same time. Stop one first.`, 'limit');

    const cmd = findCommand(a.bin);
    if (!cmd) return bad(`${a.name} is not installed: the command "${a.bin}" was not found.`, 'not_installed');
    const slot = draft ? keyOf(draft, agent) : crypto.randomUUID();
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
      const job = this.prepare(draft, agent, a, cmd, { prompt, model, selection, attached: attached === true, task, alone: alone === true });
      return { res: { ok: true, run: job.id, draft }, begin: () => this.admit(job, true) };
    } finally {
      this.starting.delete(slot);
    }
  }

  /**
   * Registers a run, so that its agent counts as busy and it can be stopped before it begins.
   * @param {string} draft @param {string} agent @param {Adapter} a @param {Cmd} cmd @param {Input} input @returns {Job}
   */
  prepare(draft, agent, a, cmd, input) {
    const id = `r${crypto.randomBytes(4).toString('hex')}`;
    this.runs.set(id, { id, draft, agent, waiting: true, stop: why => { this.runs.delete(id); this.o.emit(id, draft, agent, { k: 'error', message: why }); } });
    return { id, draft, agent, a, cmd, input };
  }

  /** It starts, or waits for its turn: what a person asks goes first. @param {Job} job @param {boolean} [first] */
  admit(job, first) {
    const { queue } = this.o.pool, entry = { m: this, job };
    if (first) queue.unshift(entry); else queue.push(entry);
    this.o.pool.pump();
    if (this.runs.get(job.id)?.waiting) this.o.emit(job.id, job.draft, job.agent, { k: 'wait' });
  }

  /** What the person wrote in the chat of a draft, for its main agent and for this one. @param {string} draft @param {string} agent */
  said(draft, agent) {
    return [...new Set(['', agent])].flatMap(a => {
      const asked = this.conversations.get(keyOf(draft, a))?.asked;
      return [asked?.whole ?? asked?.prompt ?? '', ...(a ? [] : this.o.earlier?.(draft, a) ?? [])];
    });
  }

  /**
   * Makes room for drawings that several screens show, or says which ones exist already. Those of the
   * main agent are drawn when it shares the work, by one agent; any other agent draws its own.
   * @param {string} draft @param {string} agent @param {any} wanted see drawings.mjs
   */
  reserve(draft, agent, wanted) {
    if (!this.working(draft, agent)) return fail('bad_request', 'There is no request going on.');
    const res = reserve(this.o.nodes(draft), wanted);
    if ('error' in res) return fail('bad_value', res.error);
    if (res.ops.length) {
      const done = this.o.apply(draft, 'Reserve drawings', res.ops);
      if (!done.ok) return done;
    }
    const conv = this.conversations.get(keyOf(draft, agent));
    if (conv) for (const d of wanted) if (res.made.includes(d.id)) (conv.briefs ??= new Map()).set(d.id, d.what ?? '');
    return { ok: true, made: res.made, same: res.same, sizes: res.sizes, all: listDrawings(this.o.nodes(draft)) };
  }

  /**
   * The main agent of a draft, while it works, hands parts of its request to others: to new ones, or
   * to the ones there are, and the drawings that wait to one more. All or nothing.
   * @param {string} draft @param {any} tasks [{ name, task, screen? } | { agent, task }]
   * @param {any} [drawings] ids of the drawings that the screens share
   */
  share(draft, tasks, drawings = []) {
    const bad = (/** @type {string} */ message, code = 'bad_request') => fail(code, message);
    const lead = [...this.runs.values()].find(r => r.draft === draft && !r.agent && !r.waiting), asked = this.conversations.get(draft)?.asked;
    if (!lead || !asked) return bad('There is no request to share.');
    if (asked.alone) return bad('The person wants this done by you alone. Do it yourself.', 'forbidden');
    if (!Array.isArray(tasks) || !tasks.length || tasks.length > MAX_TASKS) return bad(`"tasks" must be a list of 1 to ${MAX_TASKS}.`, 'limit');
    const team = this.o.team(draft), used = new Set(), text = (/** @type {unknown} */ s, /** @type {number} */ max) => typeof s === 'string' && !!s.trim() && s.length <= max;
    for (const [i, t] of tasks.entries()) {
      if (!text(t?.task, MAX_TASK)) return bad(`Task ${i}: "task" must say what to do, in at most ${MAX_TASK} characters.`, 'bad_value');
      if (t.agent !== undefined) {
        const known = team.find(x => x.id === t.agent);
        if (!known) return bad(`Task ${i}: there is no agent "${String(t.agent).slice(0, 40)}". ${team.length ? `There are: ${team.map(x => `${x.id} (${x.name})`).join(', ')}.` : 'There are none yet: leave "agent" out and give a name.'}`, 'unknown_target');
        if (used.has(t.agent) || this.working(draft, t.agent)) return bad(`Task ${i}: "${known.name}" already has something to do.`, 'conflict');
        used.add(t.agent);
      } else {
        if (!text(t.name, 60)) return bad(`Task ${i}: give it a "name" of at most 60 characters.`, 'bad_value');
        if (t.screen !== undefined && !(typeof t.screen === 'string' && this.o.screen(draft, t.screen))) return bad(`Task ${i}: there is no screen or section "${String(t.screen).slice(0, 64)}". Create the frames first.`, 'unknown_node');
      }
    }
    const fresh = tasks.filter(t => t.agent === undefined);
    if (tasks.length === 1 && fresh.length) return bad('A single task is not worth sharing. Do it yourself.');
    const nodes = this.o.nodes(draft), known = listDrawings(nodes), home = boardId(nodes);
    const lost = Array.isArray(drawings) ? drawings.find(d => !known.some(k => k.id === d)) : '';
    if (lost !== undefined) return bad(`"drawings": there is no drawing "${String(lost).slice(0, 64)}". Make room for it first with reserve_drawings.${known.length ? ` There are: ${known.map(k => k.id).join(', ')}.` : ''}`, 'unknown_node');
    // One hand for all of them: the agent that drew before, if it is free, or a new one.
    const briefs = this.conversations.get(draft)?.briefs, blank = known.filter(k => !k.drawn && (briefs?.has(k.id) || drawings.includes(k.id)));
    if (blank.length) {
      const artist = team.find(x => x.screen === home && !used.has(x.id) && !this.working(draft, x.id));
      const task = drawTask(blank.map(k => ({ ...k, what: briefs?.get(k.id) ?? '' })), home), first = artist ? { agent: artist.id, task } : { name: 'Dibujos', screen: home, task };
      tasks = [first, ...tasks]; // it goes first: the others wait for what it draws
      if (!artist) fresh.push(first);
    }
    if (team.length + fresh.length > MAX_TEAM) return bad(`A draft has at most ${MAX_TEAM} agents. Give the task to one of them, with "agent": ${team.map(x => `${x.id} (${x.name})`).join(', ')}.`, 'limit');
    if (this.o.pool.runs.length + tasks.length > MAX_QUEUE) return bad('Too many requests are going on. Do it yourself.', 'limit');
    let n = Math.max(0, ...team.map(x => Number(x.id.slice(1)) || 0));
    const jobs = tasks.map(t => {
      const agent = t.agent ?? `a${++n}`;
      if (t.agent === undefined) this.o.addAgent(draft, { id: agent, name: t.name.trim().replace(/\s+/g, ' '), screen: t.screen ?? '' });
      const job = this.prepare(draft, agent, asked.a, asked.cmd, { prompt: t.task.trim(), model: asked.model, selection: [], whole: asked.prompt });
      this.o.emit(job.id, draft, agent, { k: 'task', text: job.input.prompt });
      return job;
    });
    for (const j of jobs) this.admit(j);
    const names = new Map(this.o.team(draft).map(x => [x.id, x.name]));
    return { ok: true, agents: jobs.map(j => ({ agent: j.agent, name: names.get(j.agent) })) };
  }

  /**
   * Starts the CLI of a conversation. Throws if it cannot.
   * @param {string} draft @param {string} agent @param {Conversation} conv @param {Adapter} a @param {Cmd} cmd @param {string} model
   * @returns {Worker}
   */
  open(draft, agent, conv, a, cmd, model) {
    const token = this.o.openSession(draft, agent);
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
        model, resume: conv.session || undefined, system: agent ? DESIGN_GUIDE : `${DESIGN_GUIDE}\n\n${SHARE_GUIDE}`, keep: !!a.say,
        mcp: { command: NODE.file, args: [MCP_SCRIPT], env: { ...NODE.env, BLOODFG_URL: this.o.url(), BLOODFG_TOKEN: token, BLOODFG_DRAFT: draft, BLOODFG_ROLE: agent ? 'agent' : 'main' } },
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

  /** @param {Job} job */
  launch({ id, draft, agent, a, cmd, input }) {
    const { prompt, model, selection, attached, task, alone, whole } = input;
    const conv = this.conversationOf(draft, agent, a);
    conv.selection = selection.slice(0, 200);
    conv.asked = { ...input, a, cmd };
    let ended = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const progress = this.progress(id, draft, agent);
    const finish = (/** @type {any} */ ev) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      progress.stop();
      this.o.live.clear(draft, agent);
      this.runs.delete(id);
      const w = conv.worker;
      if (w) { w.on = () => {}; w.ended = () => {}; }
      const kept = this.conversations.get(keyOf(draft, agent)) === conv;
      // One that failed or was stopped may still be working: the next request starts another, which resumes the conversation.
      if (w && kept && a.say && ev.k === 'done') this.rest(conv); else w?.kill();
      if (!kept) remove(conv.dir);
      this.o.emit(id, draft, agent, ev);
      this.o.pool.pump();
    };
    const stop = (/** @type {string} */ why) => finish({ k: 'error', message: why });
    const failed = (/** @type {string} */ why, /** @type {number | null} */ code) => {
      const out = a.isLoginError?.(why, code);
      if (out) this.o.pool.signedIn.delete(a.id);
      stop(out ? loginMessage(`${a.name} is signed out.`, a) : `${a.name}: ${why}`);
    };
    this.runs.set(id, { id, draft, agent, waiting: false, stop });
    this.o.emit(id, draft, agent, { k: 'start', provider: a.id });
    timer = setTimeout(() => stop(`Stopped: it took longer than ${Math.max(1, Math.round(this.o.timeoutMs / 60_000))} minutes. What it drew so far is in the draft.`), this.o.timeoutMs);
    try {
      if (conv.worker && (!a.say || conv.worker.model !== model)) conv.worker.kill();
      const w = conv.worker ?? this.open(draft, agent, conv, a, cmd, model);
      clearTimeout(w.timer);
      w.idleSince = 0;
      /** @type {{ done?: boolean, error?: string }} */
      const outcome = {};
      w.on = events => {
        for (const e of events) {
          if (ended) return;
          if ('session' in e) continue;
          if ('phase' in e || 'writing' in e || 'json' in e || 'written' in e) progress.on(e);
          else if ('text' in e) this.o.emit(id, draft, agent, { k: 'text', text: e.text });
          else if ('tool' in e) this.o.emit(id, draft, agent, { k: 'tool', name: shortName(e.tool), summary: summarize(e.tool, e.input) });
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
      const images = count ? `\n\n[The project has ${count} image(s) that you can use, added by the person or painted before: call list_images to see them if the design has a place for them.]` : '';
      const about = this.o.describe(draft, agent, selection, prompt, task, attached);
      // An AI that did not see them: bloodfg was closed since, or it is another one.
      const earlier = conv.session ? [] : (this.o.earlier?.(draft, agent) ?? []).slice(-10);
      const before = earlier.length ? `\n\n[What the person asked before in this same draft, already answered:\n${earlier.map(p => `- ${p.slice(0, 500)}`).join('\n')}]` : '';
      const recent = conv.session || agent || earlier.length ? [] : this.o.recent?.() ?? [];
      const past = recent.length ? `\n\n[The last requests that the person accepted. They are done and in the document: this is only to understand what the new one refers to, never something to do.\n${recent.map(r => `- Asked: ${r.asked}${r.answered && `\n  You answered: ${r.answered}`}`).join('\n')}]` : '';
      // The rules and skills go once, and again if they change.
      const guides = this.o.guides?.() ?? '', known = conv.session ? conv.told ?? '' : '';
      const rules = guides === known ? '' : `\n\n[${known ? 'The person changed the rules and skills. Forget the ones before. ' : ''}${guides || 'There are none now.'}]`;
      conv.told = guides;
      const part = whole ? `\n\n[This is your part of what the person asked. All of it, only to know where yours belongs:\n${whole.slice(0, 6000)}]` : alone ? '\n\n[Do all of this yourself: the person does not want it shared, so do not call share_work.]' : '';
      const message = prompt + part + before + past + rules + (about && `\n\n${about}`) + images;
      if (a.say) w.child.stdin?.write(`${a.say(message)}\n`); else w.child.stdin?.end(message);
    } catch (e) {
      stop(`Could not start ${a.name}: ${/** @type {Error} */ (e).message}`);
    }
  }

  /**
   * Tells the editor what the model is doing between two tool calls, and shows the nodes it has
   * already written. @param {string} id @param {string} draft @param {string} agent
   */
  progress(id, draft, agent) {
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
      this.o.live.add(draft, `${id}/${calls}`, ready, agent);
      ready = [];
      this.o.emit(id, draft, agent, { k: 'progress', phase: 'tool', name, count, last });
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
          return this.o.emit(id, draft, agent, { k: 'progress', phase: 'tool', name, count, last });
        }
        // A new turn: every call of the one before has been answered.
        if (e.phase === 'thinking') this.o.live.clear(draft, agent);
        reader = null;
        this.o.emit(id, draft, agent, { k: 'progress', phase: e.phase });
      },
    };
  }

  /** @param {any} m { run }, or { draft } for all its agents @param {string} [why] */
  stop({ run, draft }, why = 'Stopped.') {
    // The ones that wait go first, so that none of them starts in the place of one that ends.
    const runs = [...this.runs.values()].filter(r => (draft === undefined ? r.id === run : r.draft === draft)).sort((x, y) => Number(y.waiting) - Number(x.waiting));
    if (!runs.length) return fail('bad_request', 'That run is not active.');
    for (const r of runs) r.stop(why);
    return { ok: true };
  }

  /** Its draft is gone: stop the runs and drop the conversations. @param {string} draft @param {string} why */
  forget(draft, why) {
    const all = [...this.conversations].filter(([key]) => key === draft || key.startsWith(keyOf(draft, 'a')));
    for (const [key] of all) this.conversations.delete(key);
    if ([...this.runs.values()].some(r => r.draft === draft)) this.stop({ draft }, why);
    for (const [, conv] of all) { conv.worker?.kill(); remove(conv.dir); }
  }

  /** @param {string} why */
  stopAll(why) {
    this.dropSpare();
    for (const r of [...this.runs.values()].sort((x, y) => Number(y.waiting) - Number(x.waiting))) r.stop(why);
    for (const key of [...this.conversations.keys()]) this.forget(key.split('/')[0], why);
  }

  /** Resolves when the temporary folders are gone too, or after a moment. */
  async close(why = 'The server was closed.') {
    this.closed = true;
    this.stopAll(why);
    this.o.pool.managers.delete(this);
    await Promise.race([Promise.all(removing), new Promise(r => setTimeout(r, 3000).unref())]);
  }
}

/** The main agent of a draft is "", the others a1, a2... @param {string} draft @param {string} agent */
const keyOf = (draft, agent) => (agent ? `${draft}/${agent}` : draft);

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
