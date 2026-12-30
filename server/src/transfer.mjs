// Screens (top-level layers) that go from one document to another, with the tokens and images they use.
//
// Nodes are copied whole: nothing here lists their fields, so new ones travel by themselves. What
// has a meaning in the document is found by its form: "$token" and the id of an image, in any
// string at any depth, except in FREE keys. Only REFS hold the id of another node.
import { Assets } from './assets.mjs';
import { Refusal } from './refusal.mjs';

/** What a person wrote, or names of other things. "$primary" there is only text. */
const FREE = new Set(['id', 'type', 'name', 'text', 'icon', 'font']);
/**
 * Fields with the id of another node, which follow it when it gets another id. A field that points
 * outside its own screen also needs the node it points to: that one has to be added in `withInside`.
 */
const REFS = ['parent'];
const TOKEN = /\$([\w-]+)/g, IMAGE = /^[0-9a-f]{32}$/;
const MAX_OPS = 500, APART = 160;

/** @typedef {{ nodes: any[], tokens: Record<string, string> }} Doc nodes with parents before children */

/** Rewrites every string of a node that is not free text. @param {any} v @param {(s: string) => string} f @returns {any} */
function map(v, f) {
  if (typeof v === 'string') return f(v);
  if (Array.isArray(v)) return v.map(x => map(x, f));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, FREE.has(k) || REFS.includes(k) ? structuredClone(x) : map(x, f)]));
  return v;
}

/** The nodes of those screens, in the order of the document. @param {Doc} doc @param {string[]} roots */
export function withInside(doc, roots) {
  const inside = new Set(roots);
  for (const n of doc.nodes) if (inside.has(n.parent)) inside.add(n.id);
  return doc.nodes.filter(n => inside.has(n.id));
}

/** Tokens and possible images of some nodes. @param {any[]} nodes @param {Record<string, string>} tokens */
export function uses(nodes, tokens) {
  /** @type {{ tokens: Set<string>, images: Set<string> }} */
  const found = { tokens: new Set(), images: new Set() };
  for (const n of nodes) {
    map(n, s => {
      if (IMAGE.test(s)) found.images.add(s);
      for (const [, name] of s.matchAll(TOKEN)) if (Object.hasOwn(tokens, name)) found.tokens.add(name);
      return s;
    });
  }
  return found;
}

/**
 * Which screens belong together: the ones that share a token or an image, directly or through others.
 * @param {Doc} doc @returns {{ id: string, name: string, type: string, group: number }[]}
 */
export function screensOf(doc) {
  const roots = doc.nodes.filter(n => !n.parent), group = roots.map((_, i) => i);
  /** @type {Map<string, number>} */
  const first = new Map();
  const top = (/** @type {number} */ i) => { while (group[i] !== i) i = group[i]; return i; };
  roots.forEach((r, i) => {
    const u = uses(withInside(doc, [r.id]), doc.tokens);
    for (const key of [...[...u.tokens].map(t => `$${t}`), ...u.images]) {
      const other = first.get(key);
      if (other === undefined) first.set(key, i);
      else { const [a, b] = [top(other), top(i)].sort((x, y) => x - y); group[b] = a; }
    }
  });
  const order = [...new Set(roots.map((_, i) => top(i)))];
  return roots.map((r, i) => ({ id: r.id, name: r.name, type: r.type, group: order.indexOf(top(i)) }));
}

/** @param {(name: string) => boolean} taken @param {string} name */
function freeName(taken, name) {
  for (let i = 2; ; i++) { const n = `${name.slice(0, 58)}-${i}`; if (!taken(n)) return n; }
}

/**
 * What has to be added to `to` so that those screens of `from` look the same there. Changes nothing.
 * @param {Doc} from @param {string[]} roots @param {Doc} to @param {{ dx: number, dy: number }} [shift]
 */
export function plan(from, roots, to, { dx, dy } = { dx: 0, dy: 0 }) {
  const picked = withInside(from, roots), used = uses(picked, from.tokens);
  /** @type {Record<string, string>} */
  const tokens = {};
  /** @type {Record<string, string>} */
  const renamed = {};
  const all = { ...to.tokens }, same = (/** @type {string} */ a, /** @type {string} */ b) => a.toLowerCase() === b.toLowerCase();
  for (const name of used.tokens) {
    const value = from.tokens[name];
    let as = name;
    if (Object.hasOwn(all, name) && !same(all[name], value)) {
      const base = `${name.slice(0, 58)}-`;
      // One that was renamed the same way before serves again.
      as = Object.keys(all).find(k => k.startsWith(base) && /^\d+$/.test(k.slice(base.length)) && same(all[k], value) && !used.tokens.has(k))
        ?? freeName(n => Object.hasOwn(all, n) || Object.hasOwn(from.tokens, n), name);
      renamed[name] = as;
    }
    if (!Object.hasOwn(all, as)) tokens[as] = all[as] = value;
  }
  const taken = new Set(to.nodes.map(n => n.id)), mine = new Set(picked.map(n => n.id));
  /** @type {Map<string, string>} */
  const ids = new Map();
  for (const n of picked) {
    const id = taken.has(n.id) ? freeName(x => taken.has(x) || mine.has(x), n.id) : n.id;
    taken.add(id);
    ids.set(n.id, id);
  }
  const nodes = picked.map(n => {
    const copy = map(n, s => s.replace(TOKEN, (whole, name) => (Object.hasOwn(renamed, name) ? `$${renamed[name]}` : whole)));
    copy.id = ids.get(n.id);
    for (const k of REFS) if (ids.has(copy[k])) copy[k] = ids.get(copy[k]);
    if (roots.includes(n.id)) { copy.x = round(n.x + dx); copy.y = round(n.y + dy); }
    return copy;
  });
  return { nodes, tokens, renamed, images: [...used.images], roots: roots.map(r => /** @type {string} */ (ids.get(r))) };
}
const round = (/** @type {number} */ v) => Math.round(v * 100) / 100;

/** To the right of what there is, or at the origin of an empty document. @param {any[]} coming boxes on the page @param {any[]} there */
export function placeBeside(coming, there) {
  const least = (/** @type {any[]} */ l, /** @type {'x' | 'y'} */ k) => Math.min(...l.map(b => b[k]));
  return {
    dx: (there.length ? Math.max(...there.map(b => b.x + b.w)) + APART : 0) - least(coming, 'x'),
    dy: (there.length ? least(there, 'y') : 0) - least(coming, 'y'),
  };
}

/** Boxes of the top-level layers. A hidden one is not resolved. @param {Doc} doc @param {any[]} res @param {string[]} [only] */
function boxes(doc, res, only) {
  const shown = new Map(res.map(n => [n.id, n]));
  return doc.nodes.filter(n => !n.parent && (!only || only.includes(n.id))).map(n => shown.get(n.id) ?? n);
}

/**
 * Sends screens of one open project to another one, or to a new one. First they are written, to the
 * disk too, in the destination; only then they leave the origin, in one step of its history. An
 * interruption in between leaves them in both.
 * @param {object} o
 * @param {import('./project.mjs').Project} o.from
 * @param {import('./project.mjs').Project | null} o.to null = create one with `make`
 * @param {(file: any, fill: (dir: string) => void) => { id: string, name: string }} o.make
 * @param {string[]} o.nodes
 * @param {boolean} o.move
 */
export function transfer({ from, to, make, nodes: wanted, move }) {
  const source = from.ask({ cmd: 'doc' });
  /** @type {string[]} */
  const roots = source.nodes.filter((/** @type {any} */ n) => !n.parent && wanted.includes(n.id)).map((/** @type {any} */ n) => n.id);
  if (!roots.length) throw new Refusal('unknown_node', 'None of those screens is in the project any more.');
  if (roots.length > MAX_OPS) throw new Refusal('limit', `At most ${MAX_OPS} screens at once.`);
  const coming = boxes(source, from.ask({ cmd: 'resolve' }).nodes, roots);
  const bring = (/** @type {string[]} */ ids, /** @type {Assets} */ into) => {
    for (const id of ids) {
      const file = from.assets.read(id);
      if (!file) continue; // it was already missing, so it looks the same
      const r = into.add(file.body, from.assets.images.get(id)?.name);
      if (!r.ok) throw new Refusal(r.error.code, r.error.message);
    }
  };

  let p, target;
  if (!to) {
    const fresh = p = plan(source, roots, { nodes: [], tokens: {} }, placeBeside(coming, []));
    target = make({ version: 1, nodes: p.nodes, tokens: p.tokens }, dir => bring(fresh.images, new Assets(dir)));
  } else {
    const there = to.ask({ cmd: 'doc' });
    p = plan(source, roots, there, placeBeside(coming, boxes(there, to.ask({ cmd: 'resolve' }).nodes)));
    bring(p.images, to.assets);
    const ops = [...Object.entries(p.tokens).map(([k, value]) => ({ op: 'token_set', name: k, value })), ...p.nodes.map(node => ({ op: 'create', node }))];
    let steps = 0;
    const back = () => { for (; steps > 0; steps--) to.change({ cmd: 'undo' }); };
    for (let i = 0; i < ops.length; i += MAX_OPS) {
      const r = to.change({ cmd: 'apply', label: `Traer de ${from.name}`, ops: ops.slice(i, i + MAX_OPS) });
      if (!r.ok) {
        if (r.error.code !== 'engine_crash') back(); // a crash already went back to the last save
        throw new Refusal(r.error.code, r.error.message);
      }
      steps++;
    }
    try {
      to.store.flush();
      if (to.store.dirtySince) throw new Error('the engine did not answer');
    } catch (e) {
      back();
      throw new Refusal('not_saved', `The other project could not be saved, so nothing was moved: ${/** @type {Error} */ (e).message}`);
    }
    target = { id: to.id, name: to.name };
  }

  const result = { ok: true, project: target, nodes: p.roots, renamed: p.renamed, layers: p.nodes.length, moved: false };
  if (!move) return result;
  // Tokens that nothing else uses go with them; undo brings them back too. An open draft may still want them.
  const leaving = withInside(source, roots), left = new Set(leaving);
  const rest = uses(source.nodes.filter((/** @type {any} */ n) => !left.has(n)), source.tokens).tokens;
  const alone = from.ask({ cmd: 'draft_list' }).drafts.length ? [] : [...uses(leaving, source.tokens).tokens].filter(t => !rest.has(t));
  const label = `Enviar a ${target.name}`, gone = roots.map(id => ({ op: 'delete', id }));
  const drop = alone.slice(0, MAX_OPS - gone.length).map(t => ({ op: 'token_delete', name: t }));
  let r = from.change({ cmd: 'apply', label, ops: [...gone, ...drop] });
  if (!r.ok && drop.length) r = from.change({ cmd: 'apply', label, ops: gone });
  if (r.ok) try { from.store.flush(); } catch { /* the store tries again by itself */ }
  return { ...result, moved: r.ok };
}
