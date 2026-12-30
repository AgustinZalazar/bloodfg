// Runs the AI CLIs, one process per request, each bound to one draft.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { fail } from './engine.mjs';
import { closeGuard, execShort, findCommand, guardRun, killTree, start } from './proc.mjs';
import { DESIGN_GUIDE } from './design-guide.mjs';
import { shortName, summarize } from './summary.mjs';
import { readerFor } from './live.mjs';

const MCP_SCRIPT = fileURLToPath(new URL('./mcp-stdio.mjs', import.meta.url));
const MAX_PROMPT = 50_000;
const MAX_RUNS = 4;
const PROGRESS_MS = 250;

/**
 * @typedef {import('./adapters.mjs').Adapter} Adapter
 * @typedef {{ provider: string, session: string, dir: string }} Conversation
 * @typedef {{ id: string, draft: string, stop: (why: string) => void }} Run
 */

export class AgentManager {
  /**
   * @param {object} o
   * @param {Adapter[]} o.adapters
   * @param {number} o.timeoutMs
   * @param {() => string} o.url
   * @param {(draft: string) => string} o.openSession
   * @param {(token: string) => void} o.closeSession
   * @param {(draft: string) => boolean} o.hasDraft
   * @param {(label: string) => any} o.newDraft
   * @param {(run: string, draft: string, ev: any) => void} o.emit
   * @param {(draft: string) => boolean} o.isEmpty
   * @param {() => number} [o.imageCount] pictures that the person added
   * @param {import('./live.mjs').LivePreview} o.live
   */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, Run>} */
    this.runs = new Map();
    /** By draft. @type {Map<string, Conversation>} */
    this.conversations = new Map();
    /** @type {{ at: number, list: Promise<any[]> } | null} */
    this.cache = null;
    /** Drafts whose run is being prepared. @type {Set<string>} */
    this.starting = new Set();
    this.closed = false;
  }

  providers() {
    if (!this.cache || Date.now() - this.cache.at > 30_000) {
      this.cache = { at: Date.now(), list: Promise.all(this.o.adapters.map(async a => {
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

  /**
   * @param {any} m the agent_run message
   * @returns {Promise<{ res: any, begin?: () => void }>} begin() starts it, once the response is sent
   */
  async run(m) {
    const bad = (/** @type {string} */ message, code = 'bad_request') => ({ res: fail(code, message) });
    const { prompt, model = '', selection = [], provider } = m;
    let draft = m.draft;
    const a = this.o.adapters.find(x => x.id === provider);
    if (!a) return bad(`Unknown provider. Use one of: ${this.o.adapters.map(x => x.id).join(', ')}.`);
    if (typeof prompt !== 'string' || !prompt.trim()) return bad('Write what you want the AI to do.');
    if (prompt.length > MAX_PROMPT) return bad(`The prompt is longer than ${MAX_PROMPT} characters.`);
    if (typeof model !== 'string' || !/^$|^[A-Za-z0-9][\w.:/[\]-]{0,99}$/.test(model)) return bad('That model name is not valid.');
    if (!Array.isArray(selection) || selection.some(s => typeof s !== 'string' || !/^[\w-]{1,64}$/.test(s))) return bad('"selection" must be a list of node ids.');
    if (draft !== undefined && (typeof draft !== 'string' || !this.o.hasDraft(draft))) return bad('That draft no longer exists.', 'unknown_target');
    if (draft && (this.starting.has(draft) || [...this.runs.values()].some(r => r.draft === draft))) return bad('An AI is already working on that draft. Wait for it or stop it first.', 'conflict');
    if (this.runs.size + this.starting.size >= MAX_RUNS) return bad(`At most ${MAX_RUNS} runs at the same time. Stop one first.`, 'limit');

    const cmd = findCommand(a.bin);
    if (!cmd) return bad(`${a.name} is not installed: the command "${a.bin}" was not found.`, 'not_installed');
    const slot = draft ?? crypto.randomUUID();
    this.starting.add(slot);
    try {
      const problem = await a.checkLogin?.(args => execShort(cmd, args));
      if (problem) return bad(loginMessage(problem, a), 'signed_out');
      if (this.closed) return bad('The server is closing.');
      if (draft) {
        if (!this.o.hasDraft(draft)) return bad('That draft no longer exists.', 'unknown_target');
      } else {
        const res = this.o.newDraft(prompt.trim().replace(/\s+/g, ' ').slice(0, 60));
        if (!res.ok) return { res };
        draft = res.id;
      }
      const id = `r${crypto.randomBytes(4).toString('hex')}`;
      // Registered now, so that the draft counts as busy and the run can be stopped before it begins.
      let stopped = '';
      this.runs.set(id, { id, draft, stop: why => { stopped = why; } });
      const begin = () => {
        this.o.emit(id, draft, { k: 'start', provider: a.id });
        if (stopped) { this.runs.delete(id); return this.o.emit(id, draft, { k: 'error', message: stopped }); }
        this.launch(id, draft, a, cmd, { prompt, model, selection });
      };
      return { res: { ok: true, run: id, draft }, begin };
    } finally {
      this.starting.delete(slot);
    }
  }

  /**
   * @param {string} id @param {string} draft @param {Adapter} a @param {{ file: string, args: string[] }} cmd
   * @param {{ prompt: string, model: string, selection: string[] }} input
   */
  launch(id, draft, a, cmd, { prompt, model, selection }) {
    let conv = this.conversations.get(draft);
    if (!conv || conv.provider !== a.id) {
      if (conv) remove(conv.dir);
      // CLIs keep conversations by folder, so a draft keeps the same one between runs.
      conv = { provider: a.id, session: '', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-')) };
      fs.mkdirSync(path.join(conv.dir, 'work'));
      this.conversations.set(draft, conv);
    }
    const c = conv;
    const token = this.o.openSession(draft);
    const priv = path.join(c.dir, 'run'); // outside the cwd; holds the session token, gone when the run ends
    let ended = false;
    /** @type {import('node:child_process').ChildProcess | undefined} */
    let child;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const finish = (/** @type {any} */ ev) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      progress.stop();
      this.o.live.clear(draft);
      this.o.closeSession(token);
      this.runs.delete(id);
      if (child) killTree(child);
      remove(priv);
      if (!this.conversations.has(draft)) remove(c.dir);
      this.o.emit(id, draft, ev);
    };
    const progress = this.progress(id, draft);
    const stop = (/** @type {string} */ why) => finish({ k: 'error', message: why });
    this.runs.set(id, { id, draft, stop });

    /** @type {{ done?: boolean, error?: string }} */
    const outcome = {};
    let stderr = '';
    try {
      fs.mkdirSync(priv, { recursive: true });
      const { args, env } = a.command({
        model, resume: c.session || undefined, system: DESIGN_GUIDE,
        mcp: {
          command: process.execPath, args: [MCP_SCRIPT],
          env: { BLOODFG_URL: this.o.url(), BLOODFG_TOKEN: token, BLOODFG_DRAFT: draft, BLOODFG_SELECTION: selection.slice(0, 200).join(',') },
        },
        file: (name, content) => { const f = path.join(priv, name); fs.writeFileSync(f, content, { mode: 0o600 }); return f; },
      });
      const proc = child = start(cmd, args, { cwd: path.join(c.dir, 'work'), env });
      if (proc.pid) guardRun(proc);
      timer = setTimeout(() => stop(`Stopped: it took longer than ${Math.max(1, Math.round(this.o.timeoutMs / 60_000))} minutes. What it drew so far is in the draft.`), this.o.timeoutMs);

      readline.createInterface({ input: proc.stdout }).on('line', line => {
        if (ended) return;
        let events;
        try { events = a.parse(JSON.parse(line)); } catch { return; } // not every line is JSON
        for (const e of events) {
          if ('session' in e) { if (e.session) c.session = String(e.session); }
          else if ('phase' in e || 'writing' in e || 'json' in e || 'written' in e) progress.on(e);
          else if ('text' in e) this.o.emit(id, draft, { k: 'text', text: e.text });
          else if ('tool' in e) this.o.emit(id, draft, { k: 'tool', name: shortName(e.tool), summary: summarize(e.tool, e.input) });
          else if ('done' in e) outcome.done = true;
          else outcome.error = e.error;
        }
      });
      proc.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
      proc.on('error', e => stop(`Could not start ${a.name}: ${e.message}`));
      proc.on('close', code => {
        if (outcome.done && !outcome.error) return finish({ k: 'done' });
        const why = outcome.error || lastLines(stderr) || `it ended with code ${code} and no explanation`;
        stop(a.isLoginError?.(why, code) ? loginMessage(`${a.name} is signed out.`, a) : `${a.name}: ${why}`);
      });
      const picked = selection.length ? `\n\n[The user has ${selection.length} node(s) selected in the editor. Call get_selection to see them; "this" or "these" means the selection.]` : '';
      const blank = this.o.isEmpty(draft) ? '\n\n[The document is empty: there is nothing to read, so start drawing without calling get_document.]' : '';
      const count = this.o.imageCount?.() ?? 0;
      const images = count ? `\n\n[The person added ${count} image(s) that you can use: call list_images to see them if the design has a place for them.]` : '';
      proc.stdin.end(prompt + picked + blank + images);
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
    if (conv) remove(conv.dir);
  }

  /** @param {string} why */
  stopAll(why) {
    for (const r of [...this.runs.values()]) r.stop(why);
    for (const d of [...this.conversations.keys()]) this.forget(d, why);
  }

  close() {
    this.closed = true;
    this.stopAll('The server was closed.');
    closeGuard();
  }
}

/** @param {string} problem @param {Adapter} a */
const loginMessage = (problem, a) => `${problem} Run "${a.loginHint}" in a terminal to sign in with your subscription, then try again.`;

/** The end of stderr, without anything that looks like a credential. @param {string} s */
function lastLines(s) {
  return s.trim().split('\n').slice(-5).join('\n').slice(-600).replace(/\b(sk-|eyJ|ya29\.|AIza)[\w.-]+/g, '[hidden]');
}

/** @param {string} dir */
function remove(dir) {
  // A process that was just stopped can hold its folder for a moment on Windows.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {
    setTimeout(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {}), 300).unref();
  }
}
