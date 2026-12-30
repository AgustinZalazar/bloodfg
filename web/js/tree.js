// Document tree and the ops that reorder it. Pure: no DOM, no network.
import { round2 } from './geometry.js';
import { pasteLinks } from './parts.js';
import { aimAgain } from './motion.js';

/** `nodes` come parents first, siblings bottom to top. */
export function buildTree(nodes) {
  const byId = new Map(), kids = new Map([['', []]]);
  for (const n of nodes) {
    byId.set(n.id, n);
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n.id);
  }
  return { byId, kids };
}

export const kidsOf = (t, id) => t.kids.get(id) || [];

/** Ids from the root down to `id`, both included. */
export function chain(t, id) {
  const out = [];
  for (let n = t.byId.get(id); n; n = t.byId.get(n.parent)) out.unshift(n.id);
  return out;
}

export function subtree(t, ids) {
  const out = new Set(), stack = [...ids];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...kidsOf(t, id));
  }
  return out;
}

/** Drops ids whose ancestor is also there; result in paint order. */
export function topmost(t, ids) {
  const set = new Set(ids), out = [];
  const walk = parent => {
    for (const id of kidsOf(t, parent)) set.has(id) ? out.push(id) : walk(id);
  };
  if (set.size) walk('');
  return out;
}

export const isAuto = n => !!n && n.type === 'frame' && n.layout !== 'none';
export const inAuto = (t, id) => isAuto(t.byId.get(t.byId.get(id)?.parent));

/** Rows of the layers panel: top of the stack first. */
export function layerRows(t, collapsed) {
  const out = [];
  const walk = (parent, depth) => {
    const list = kidsOf(t, parent);
    for (let i = list.length - 1; i >= 0; i--) {
      const id = list[i], n = kidsOf(t, id).length;
      out.push({ id, depth, kids: n, open: n > 0 && !collapsed.has(id), pos: list.length - i, size: list.length });
      if (n && !collapsed.has(id)) walk(id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** What a click selects: the child of the entered frame (`scope`) that contains `hit`. */
export function pickInScope(t, hit, scope) {
  const path = chain(t, hit), inside = chain(t, scope);
  let k = 0;
  while (k < path.length && path[k] === inside[k]) k++;
  return path[k] ?? (hit === scope ? null : hit);
}

/**
 * Move ops that leave `ids`, in that order, right below `before` (null = on top) in `parent`.
 * `index` in the contract is the final position among siblings.
 */
export function orderOps(t, ids, parent, before) {
  const moving = new Set(ids);
  const list = [...kidsOf(t, parent)], original = list.join();
  let anchor = before;
  if (moving.has(anchor)) anchor = list.slice(list.indexOf(anchor)).find(id => !moving.has(id)) ?? null;
  const ops = [];
  for (const id of ids) {
    const was = list.indexOf(id);
    if (was >= 0) list.splice(was, 1);
    const index = anchor === null ? list.length : list.indexOf(anchor);
    list.splice(index, 0, id);
    if (was !== index) ops.push({ op: 'move', id, parent, index });
  }
  return list.join() === original ? [] : ops;
}

/**
 * Move `ids` to `parent` keeping where they are on the page, shifted by (dx,dy).
 * `res` maps id -> resolved rect.
 */
export function reparentOps(t, res, ids, parent, before, dx = 0, dy = 0) {
  const target = t.byId.get(parent), auto = isAuto(target);
  const origin = parent ? res.get(parent) : { x: 0, y: 0 };
  const moves = new Map(orderOps(t, ids, parent, before).map(o => [o.id, o]));
  const ops = [];
  for (const id of ids) {
    const n = t.byId.get(id), r = res.get(id), changes = n.parent !== parent;
    if (changes && !auto && (n.sizeW === 'fill' || n.sizeH === 'fill')) {
      const set = {};
      if (n.sizeW === 'fill') Object.assign(set, { sizeW: 'fixed', w: round2(r ? r.w : n.w) });
      if (n.sizeH === 'fill') Object.assign(set, { sizeH: 'fixed', h: round2(r ? r.h : n.h) });
      ops.push({ op: 'update', id, set });
    }
    if (moves.has(id)) ops.push(moves.get(id));
    if (auto || !r || !origin) continue;
    const x = round2(changes ? r.x + dx - origin.x : n.x + dx);
    const y = round2(changes ? r.y + dy - origin.y : n.y + dy);
    if (x !== n.x || y !== n.y) ops.push({ op: 'update', id, set: { x, y } });
  }
  return ops;
}

/** Turn auto-layout off without anything jumping: freeze what the layout had decided. */
export function freezeLayoutOps(t, res, id) {
  const n = t.byId.get(id), r = res.get(id);
  if (!isAuto(n)) return [];
  const own = { layout: 'none' };
  if (n.sizeW === 'hug') Object.assign(own, { sizeW: 'fixed', w: round2(r ? r.w : n.w) });
  if (n.sizeH === 'hug') Object.assign(own, { sizeH: 'fixed', h: round2(r ? r.h : n.h) });
  const ops = [];
  for (const k of kidsOf(t, id)) {
    const c = t.byId.get(k), cr = res.get(k), set = {};
    if (cr && r) Object.assign(set, { x: round2(cr.x - r.x), y: round2(cr.y - r.y) });
    if (c.sizeW === 'fill') Object.assign(set, { sizeW: 'fixed', w: round2(cr ? cr.w : c.w) });
    if (c.sizeH === 'fill') Object.assign(set, { sizeH: 'fixed', h: round2(cr ? cr.h : c.h) });
    if (Object.keys(set).length) ops.push({ op: 'update', id: k, set });
  }
  ops.push({ op: 'update', id, set: own });
  return ops;
}

/** Slot of a point among the children of an auto-layout frame. `rects` in paint order. */
export function layoutSlot(rects, p, dir) {
  const i = rects.findIndex(r => (dir === 'row' ? p.x < r.x + r.w / 2 : p.y < r.y + r.h / 2));
  return i < 0 ? rects.length : i;
}

export const newId = () => 'w' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');

/** Clipboard payload: whole subtrees plus where each root was on the page. */
export function copyNodes(t, res, ids) {
  const roots = topmost(t, ids), nodes = [];
  const walk = id => { nodes.push({ ...t.byId.get(id) }); kidsOf(t, id).forEach(walk); };
  roots.forEach(walk);
  return { bloodfg: 1, nodes, at: Object.fromEntries(roots.map(id => {
    const r = res.get(id), n = t.byId.get(id);
    return [id, r ? { x: r.x, y: r.y, w: r.w, h: r.h } : { x: n.x, y: n.y, w: n.w, h: n.h }];
  })) };
}

/** Create ops for a payload (untrusted: it comes from the clipboard). Null if it is not ours. */
export function pasteOps(data, parent, origin, auto, dx, dy, tokens = {}, t = { byId: new Map() }) {
  if (!data || data.bloodfg !== 1 || !Array.isArray(data.nodes) || typeof data.at !== 'object' || !data.at) return null;
  const ids = new Map(), ops = [], roots = [], copies = new Set();
  for (const src of data.nodes) {
    if (!src || typeof src !== 'object' || typeof src.id !== 'string') return null;
    ids.set(src.id, newId());
  }
  for (const src of data.nodes) {
    const inCopy = copies.has(src.parent), node = pasteLinks({ ...src, id: ids.get(src.id) }, src, ids, t, inCopy);
    if (inCopy || (src.component && node.source)) copies.add(src.id);
    if (ids.has(src.parent)) node.parent = ids.get(src.parent);
    else {
      const at = data.at[src.id];
      if (!at) return null;
      node.parent = parent;
      node.x = round2(at.x - origin.x + dx); node.y = round2(at.y - origin.y + dy);
      if (!auto) {
        if (node.sizeW === 'fill') { node.sizeW = 'fixed'; node.w = round2(at.w); }
        if (node.sizeH === 'fill') { node.sizeH = 'fixed'; node.h = round2(at.h); }
      }
      roots.push(node.id);
    }
    for (const k of ['fill', 'stroke']) {
      if (typeof node[k] === 'string' && node[k][0] === '$' && !(node[k].slice(1) in tokens)) node[k] = k === 'fill' ? '#d9d9d9' : '';
    }
    for (const k of ['gradient', 'shadow']) if (typeof node[k] === 'string' && [...node[k].matchAll(/\$([\w-]+)/g)].some(m => !(m[1] in tokens))) node[k] = '';
    if (typeof node.motion === 'string') node.motion = aimAgain(node.motion, id => ids.get(id) ?? id);
    ops.push({ op: 'create', node });
  }
  return { ops, roots };
}
