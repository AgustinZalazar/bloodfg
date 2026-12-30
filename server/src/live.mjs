// Shows what an AI is drawing while it is still writing the tool call. The finished nodes of a
// half-written create_nodes go to a separate engine that starts from the draft; the draft itself
// only changes when the real call arrives, and then its version takes over.
import { EngineHost } from './engine.mjs';
import { tidy } from './visual.mjs';
import { engineNode, instanceOp } from './components.mjs';

const MAX_ITEM = 200_000;   // characters of one node
const MAX_ITEMS = 2000;     // per run
/** The list that each tool sends, and how one element becomes an op. @type {Record<string, { key: string, op: (item: any) => any }>} */
const LISTS = {
  create_nodes: { key: 'nodes', op: ({ index, ...node }) => ({ op: 'create', node: tidy(engineNode(node)), ...(index === undefined ? {} : { index }) }) },
  create_instances: { key: 'instances', op: instanceOp },
  set_tokens: { key: 'set', op: ({ name, value }) => ({ op: 'token_set', name, value }) },
};

/** Reads JSON that arrives in pieces and returns the finished objects of one top-level list. */
export class ListReader {
  /** @param {string} key */
  constructor(key) {
    this.key = key;
    this.depth = 0;
    this.string = false;
    this.escape = false;
    this.word = '';      // the string being read at the top level
    this.last = '';      // the last one finished: the key, when its value starts
    this.inside = false; // in the wanted list
    this.item = '';
  }

  /** @param {string} chunk @returns {any[]} */
  push(chunk) {
    const out = [];
    for (const c of chunk) {
      if (this.inside && (this.depth > 2 || c === '{')) this.item += c;
      if (this.item.length > MAX_ITEM) throw new Error('One element is too long.');
      if (this.string) {
        if (this.escape) this.escape = false;
        else if (c === '\\') this.escape = true;
        else if (c === '"') { this.string = false; if (this.depth === 1) this.last = this.word; }
        else if (this.depth === 1 && this.word.length < 100) this.word += c;
      } else if (c === '"') { this.string = true; this.word = ''; }
      else if (c === '{' || c === '[') {
        this.depth++;
        if (this.depth === 2 && c === '[') this.inside = this.last === this.key;
      } else if (c === '}' || c === ']') {
        this.depth--;
        if (this.inside && this.depth === 2) { out.push(JSON.parse(this.item)); this.item = ''; }
        if (this.depth === 1) this.inside = false;
      }
    }
    return out;
  }
}

/** One tool call being written. `null` for the tools that create nothing. @param {string} tool */
export function readerFor(tool) {
  const list = Object.hasOwn(LISTS, tool) ? LISTS[tool] : null;
  if (!list) return null;
  const reader = new ListReader(list.key);
  return { push: (/** @type {string} */ chunk) => reader.push(chunk).map(item => ({ item, op: list.op(item ?? {}) })) };
}

/**
 * @typedef {{ by: string, call: string, op: any, done: boolean }} Pending `by`: the agent of the draft that writes it
 * @typedef {{ rev: number, step: number, pending: Pending[], ids: Set<string>, engine: EngineHost | null, dead: Set<string>, early: { by: string, kind: string }[] }} Live
 *   dead: calls that already landed; early: kinds of the changes that landed before their call was seen
 */
export class LivePreview {
  /**
   * @param {EngineHost} engine the one with the drafts
   * @param {() => import('./engine.mjs').RawEngine} create
   * @param {(draft: string, rev: number) => void} changed
   */
  constructor(engine, create, changed) {
    this.engine = engine;
    this.create = create;
    this.changed = changed;
    /** @type {Map<string, Live>} */
    this.drafts = new Map();
  }

  /** A run starts on the draft, perhaps beside those of other agents. @param {string} draft */
  begin(draft) {
    if (!this.drafts.has(draft)) this.drafts.set(draft, { rev: 0, step: 0, pending: [], ids: new Set(), engine: null, dead: new Set(), early: [] });
  }

  /** @param {string} draft @param {string} call which tool call they belong to @param {any[]} ops the ones just finished @param {string} [by] */
  add(draft, call, ops, by = '') {
    const l = this.drafts.get(draft);
    if (!l || !ops.length || l.dead.has(call) || l.pending.length + ops.length > MAX_ITEMS) return;
    const early = l.early.findIndex(e => e.by === by && e.kind === ops[0].op);
    if (early >= 0 && !l.pending.some(p => p.call === call)) { l.early.splice(early, 1); l.dead.add(call); return; }
    for (const op of ops) l.pending.push({ by, call, op, done: false });
    this.touch(draft, l);
  }

  /** A real change reached the draft: the oldest call of that kind is no longer pending. @param {string} draft @param {any[]} ops @param {string} [by] */
  landed(draft, ops, by = '') {
    const l = this.drafts.get(draft), kind = ops?.[0]?.op;
    if (!l || !kind) return;
    const first = l.pending.find(p => p.by === by && p.op.op === kind);
    if (first) {
      l.dead.add(first.call);
      l.pending = l.pending.filter(p => p.call !== first.call);
    } else l.early.push({ by, kind }); // the CLI's output, on another channel, can come a moment later
    this.restart(l);
    if (l.pending.length) this.touch(draft, l);
  }

  /** That agent is writing nothing any more, so what never arrived disappears. @param {string} draft @param {string} [by] */
  clear(draft, by = '') {
    const l = this.drafts.get(draft);
    if (!l) return;
    l.early = l.early.filter(e => e.by !== by);
    if (!l.pending.some(p => p.by === by)) return;
    l.pending = l.pending.filter(p => p.by !== by);
    this.restart(l);
    this.touch(draft, l);
  }

  /** @param {string} draft */
  forget(draft) { this.drafts.delete(draft); }
  forgetAll() { this.drafts.clear(); }

  /** @param {Live} l */
  restart(l) { l.engine = null; l.ids.clear(); for (const p of l.pending) p.done = false; }

  /** @param {string} draft @param {Live} l */
  touch(draft, l) {
    l.step++;
    const real = this.engine.call({ cmd: 'doc', target: draft });
    if (!real.ok) return this.forget(draft);
    this.changed(draft, this.rev(l, real.rev));
  }

  /** Between two revisions of the draft, so that the editor sees each step as newer. @param {Live} l @param {number} real */
  rev(l, real) {
    if (real !== l.rev) { l.rev = real; l.step = l.pending.length ? 1 : 0; }
    return real + Math.min(l.step, 9999) / 10000;
  }

  /** Answers `doc`, `resolve` and `draft_diff` of a person's editor. @param {any} req @returns {any | null} null = ask the real engine */
  answer(req) {
    const draft = req.cmd === 'draft_diff' ? req.id : req.cmd === 'doc' || req.cmd === 'resolve' ? req.target : '';
    const l = this.drafts.get(draft);
    if (!l) return null;
    const real = this.engine.call(req);
    if (!real.ok) return real;
    try {
      if (l.pending.length) this.build(draft, l);
      if (req.cmd === 'draft_diff') return { ...real, added: [...real.added, ...l.ids] };
      const rev = this.rev(l, real.rev);
      if (!l.engine) return { ...real, rev };
      const res = l.engine.call({ cmd: req.cmd });
      return res.ok ? { ...res, rev } : { ...real, rev };
    } catch {
      this.forget(draft); // a preview is never worth an error
      return real;
    }
  }

  /** @param {string} draft @param {Live} l */
  build(draft, l) {
    if (!l.engine) {
      const { ok, nodes, tokens } = this.engine.call({ cmd: 'doc', target: draft });
      const engine = new EngineHost(this.create);
      if (!ok || !engine.call({ cmd: 'load', file: { version: 1, nodes, tokens } }).ok) throw new Error('no preview');
      l.engine = engine;
    }
    l.pending.forEach((p, i) => {
      if (p.done) return;
      p.done = true;
      // Without an id of its own it gets one here; the real one comes with the real call.
      const op = p.op.op === 'create' && !p.op.node?.id ? { ...p.op, node: { ...p.op.node, id: `live_${i}` } } : p.op.op === 'instance' && !p.op.id ? { ...p.op, id: `live_${i}` } : p.op;
      const res = /** @type {EngineHost} */ (l.engine).call({ cmd: 'apply', ops: [op] }); // a refused one is simply not shown
      if (res.ok && op.op === 'create') l.ids.add(op.node.id);
      if (res.ok && op.op === 'instance') l.ids.add(op.id);
    });
  }
}
