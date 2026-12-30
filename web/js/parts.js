// Components in the document tree (contract, section 2). Pure: no DOM, no network.
import { kidsOf, topmost, isAuto, newId } from './tree.js';
import { round2, union } from './geometry.js';

const at = (t, id) => t.byId.get(id);
/** The layer is part of an instance, but not the instance itself. */
export const isInner = (t, id) => !!at(t, id)?.source && !!at(t, at(t, id).parent)?.source;
export const isInstance = (t, id) => !!at(t, id)?.source && !isInner(t, id);
/** The instance that holds the layer, itself included, or null. */
export function instanceOf(t, id) {
  let n = at(t, id);
  if (!n?.source) return null;
  while (at(t, n.parent)?.source) n = at(t, n.parent);
  return n;
}
/** The group of a variant, or null. */
export const setOf = (t, id) => { const up = at(t, at(t, id)?.parent); return up?.component === 'set' ? up : null; };
/** Nothing can be dropped in it: what it holds is decided elsewhere. */
export const isClosed = (t, id) => !!at(t, id)?.source || at(t, id)?.component === 'set';
/** What the layer is among components: 'main', 'variant', 'set', 'instance' or ''. */
export const roleOf = (t, n) => (n.component === 'main' && n.variant ? 'variant' : n.component || (isInstance(t, n.id) ? 'instance' : ''));

/** "Estado=activo, Tamaño=grande" as [name, value] pairs, and back. */
export const readVariant = s => (s ? s.split(', ').map(p => p.split('=')) : []);
export const writeVariant = list => list.map(p => p.join('=')).join(', ');
export const variantLabel = s => readVariant(s).map(p => p[1]).join(' · ');

/** Components of a document in the order of the page: { id, name, uses, variants: [{ id, variant, uses }] }. */
export function listParts(d) {
  const uses = new Map(), t = d.tree;
  for (const n of d.nodes) if (n.source && !at(t, n.parent)?.source) uses.set(n.source, (uses.get(n.source) || 0) + 1);
  return d.nodes.filter(n => n.component && !n.variant).map(n => {
    const variants = n.component === 'set' ? kidsOf(t, n.id).map(id => ({ id, variant: at(t, id).variant, uses: uses.get(id) || 0 })) : [];
    return { id: n.id, name: n.name, variants, uses: (uses.get(n.id) || 0) + variants.reduce((s, v) => s + v.uses, 0) };
  });
}

/** Properties of a group with the values that its variants have: [{ name, values }]. */
export function propertiesOf(t, set) {
  const out = [];
  for (const id of kidsOf(t, set)) for (const [name, value] of readVariant(at(t, id).variant)) {
    let p = out.find(x => x.name === name);
    if (!p) out.push(p = { name, values: [] });
    if (!p.values.includes(value)) p.values.push(value);
  }
  return out;
}

/** The variant with `name=value` most like `from`: { id, exact } or null. */
export function chooseVariant(t, set, from, name, value) {
  const base = readVariant(from);
  let best = null;
  for (const id of kidsOf(t, set)) {
    const v = readVariant(at(t, id).variant);
    if (!v.some(p => p[0] === name && p[1] === value)) continue;
    const same = v.filter(p => p[0] !== name && base.some(b => b[0] === p[0] && b[1] === p[1])).length;
    if (!best || same > best.same) best = { id, same, exact: same === base.length - 1 };
  }
  return best;
}

/**
 * Whether two variants of a group would have the same combination after `change`, which gets the
 * [name, value] pairs of each one and its id, and returns the new ones. Returns the repeated one, or ''.
 */
export function clash(t, set, change) {
  const seen = new Set();
  for (const id of kidsOf(t, set)) {
    const v = writeVariant(change(readVariant(at(t, id).variant), id));
    if (seen.has(v)) return variantLabel(v) || v;
    seen.add(v);
  }
  return '';
}

const USUAL = ['normal', 'activo', 'deshabilitado', 'con foco', 'con error'];
/** A combination that the group does not have yet, changing the first property. */
export function freeVariant(t, set, from) {
  const taken = new Set(kidsOf(t, set).map(id => at(t, id).variant)), [[name], ...rest] = readVariant(from);
  for (let i = 0; ; i++) {
    const v = writeVariant([[name, USUAL[i] || `variante ${i + 1}`], ...rest]);
    if (!taken.has(v)) return v;
  }
}

/** Ops that add a variant to a component, a copy of `id` to be edited. */
export function variantOps(t, id) {
  const n = at(t, id), set = setOf(t, id), copy = newId();
  if (set) return { ops: [{ op: 'variant_new', from: id, id: copy, variant: freeVariant(t, set.id, n.variant) }], select: copy };
  return { ops: [{ op: 'variants', ids: [id], id: newId(), name: n.name, values: ['Estado=normal'] }, { op: 'variant_new', from: id, id: copy, variant: 'Estado=activo' }], select: copy };
}

/** Ops that make a component of the selection: a frame as it is, anything else inside a new frame of the same box. */
export function makeOps(t, res, ids) {
  const roots = topmost(t, ids), first = at(t, roots[0]);
  if (!first) return null;
  if (roots.some(id => isInner(t, id) || at(t, id).component || at(t, id).variant) || isClosed(t, first.parent)) return null;
  if (roots.length === 1 && first.type === 'frame' && !first.source) return { ops: [{ op: 'component', id: first.id }], id: first.id };
  const list = roots.filter(id => res.has(id)), box = union(list.map(id => res.get(id)));
  if (!box || list.some(id => at(t, id).parent !== first.parent)) return null;
  const home = first.parent ? res.get(first.parent) : { x: 0, y: 0 }, id = newId();
  const ops = [{ op: 'create', index: kidsOf(t, first.parent).indexOf(first.id), node: {
    id, type: 'frame', name: list.length === 1 ? first.name : 'Componente', parent: first.parent, fill: '', clip: false,
    x: round2(box.x - home.x), y: round2(box.y - home.y), w: round2(box.w), h: round2(box.h),
  } }];
  for (const k of list) {
    const n = at(t, k), r = res.get(k), set = { x: round2(r.x - box.x), y: round2(r.y - box.y) };
    if (n.sizeW === 'fill') Object.assign(set, { sizeW: 'fixed', w: round2(r.w) });
    if (n.sizeH === 'fill') Object.assign(set, { sizeH: 'fixed', h: round2(r.h) });
    // The size first: "fill" means nothing in the new frame.
    ops.push({ op: 'update', id: k, set }, { op: 'move', id: k, parent: id });
  }
  ops.push({ op: 'component', id });
  return { ops, id };
}

/** Components in `ids` with instances that would stay: [{ name, uses }]. */
export function usedOutside(t, nodes, ids) {
  const gone = new Set();
  const walk = id => { gone.add(id); kidsOf(t, id).forEach(walk); };
  ids.forEach(walk);
  const count = new Map();
  for (const n of nodes) {
    if (!n.source || gone.has(n.id) || at(t, n.parent)?.source || !gone.has(n.source)) continue;
    count.set(at(t, n.source).name, (count.get(at(t, n.source).name) || 0) + 1);
  }
  return [...count].map(([name, uses]) => ({ name, uses }));
}
/** A layer of an instance cannot be deleted, so it is hidden. */
export function deleteOps(t, ids) {
  const mains = ids.some(function has(id) { return !!at(t, id).component || kidsOf(t, id).some(has); });
  return ids.map(id => (isInner(t, id) ? { op: 'update', id, set: { visible: false } } : { op: 'delete', id, ...(mains && { detach: true }) }));
}

/** Ops of Ctrl+D: the copy of a component is an instance, and that of a variant, another variant. */
export function duplicateOps(t, ids) {
  return ids.map(id => {
    if (setOf(t, id)) return variantOps(t, id).ops[0];
    return { op: 'duplicate', id, newId: newId(), ...(isAuto(at(t, at(t, id).parent)) ? {} : { dx: 16, dy: 16 }) };
  });
}

/**
 * Links of nodes that are pasted with new ids (`ids`: old to new). A copy of a component that is still here
 * is an instance of it; one that was cut goes on being the component. The engine drops what does not hold.
 */
export function pasteLinks(node, src, ids, t, inCopy) {
  const here = at(t, src.id);
  if (inCopy || (src.component === 'main' && here?.component === 'main')) return Object.assign(node, { source: src.id, overrides: '', component: '', variant: '' });
  if (src.component === 'set' && here) node.component = '';
  if (src.variant && !ids.has(src.parent)) node.variant = '';
  if (src.source) node.source = at(t, src.source) ? src.source : ids.get(src.source) || '';
  return node;
}
