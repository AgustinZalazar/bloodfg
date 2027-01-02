// Pointer and wheel on the canvas: selection, move, resize, create, and text in place.
import { state, on, doc, readOnly, select, setTool, setViewport, commit, apply, rootsSelected, sayReadOnly, emit } from './store.js';
import { RULER } from './render.js';
import { Overlay } from './overlay.js';
import * as G from './geometry.js';
import * as T from './tree.js';
import { hitTest, hitHandle, inMarquee } from './hit.js';
import { snapLines, snapRect } from './snap.js';
import { TYPE } from './dom.js';
import { stack } from './fonts.js';
import { isClosed, isInner } from './parts.js';

let R, canvas, drag = null, space = false, holder;
const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const world = p => G.toWorld(state.viewport, p);
const RAIL = 40, FOOT = 40; // room for the tools and for the bar under a draft
const area = () => ({ x: RULER + RAIL, y: RULER, w: R.w - RULER - RAIL, h: R.h - RULER - (readOnly() ? FOOT : 0) });
const slack = () => 2 / state.viewport.z;

export function initCanvas(host) {
  holder = host;
  canvas = host.querySelector('canvas');
  R = new Overlay(canvas);
  R.painted = () => emit('painted');
  R.resize();
  new ResizeObserver(() => { R.resize(); placeEditor(); }).observe(canvas);
  on('doc selection view tool paint diff marks attached', () => R.paint());
  on('viewport', () => { R.paint(); placeEditor(); });
  on('tool', cursor);
  on('view', () => { cancel(); finishText(); });

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', () => { if (drag) cancel(); });
  canvas.addEventListener('pointerleave', () => { if (!drag) hover(null); });
  canvas.addEventListener('dblclick', enter);
  canvas.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
  addEventListener('keydown', e => { if (e.key === 'Tab') canvas.classList.remove('by-pointer'); }, true);
  host.addEventListener('wheel', wheel, { passive: false });
  addEventListener('blur', () => holdSpace(false));
}

// ---------- viewport ----------
function wheel(e) {
  e.preventDefault();
  const v = state.viewport, unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
  if (e.ctrlKey || e.metaKey) {
    const d = e.deltaY * unit;
    return setViewport(G.zoomAt(v, local(e), Math.exp(-(Math.abs(d) < 40 ? d * 0.01 : Math.sign(d) * 0.2))));
  }
  const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
  setViewport({ ...v, x: v.x - dx * unit, y: v.y - dy * unit });
}
export function zoomBy(f) { setViewport(G.zoomAt(state.viewport, { x: R.w / 2, y: R.h / 2 }, f)); }
export const zoomTo = z => zoomBy(z / state.viewport.z);
export function fit(ids) {
  const d = doc();
  if (!d) return;
  if (!R.w) R.resize();
  const box = G.union(ids ? ids.map(id => d.resById.get(id)).filter(Boolean) : d.res);
  if (box) setViewport(G.fitView(box, area(), 48, ids ? 2 : 1));
  else setViewport({ x: RULER + RAIL + 40, y: RULER + 40, z: 1 });
}
export function reveal(rect) {
  if (!rect) return;
  const s = G.rectToScreen(state.viewport, rect);
  const inside = s.x >= RULER && s.y >= RULER && s.x + s.w <= R.w && s.y + s.h <= R.h;
  if (!inside || Math.max(s.w, s.h) < 12) setViewport(G.fitView(rect, area(), 80, Math.max(1, state.viewport.z)));
}
export function holdSpace(onOff) { space = onOff; cursor(); }

function cursor(e) {
  let c = 'default';
  if (drag?.kind === 'pan') c = 'grabbing';
  else if (space) c = 'grab';
  else if (state.tool === 'text') c = 'text';
  else if (state.tool !== 'select') c = 'crosshair';
  else if (e?.clientX !== undefined && !readOnly()) {
    const b = selectionBox(), h = b && hitHandle(G.rectToScreen(state.viewport, b), local(e));
    if (h) c = `${{ nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew' }[h]}-resize`;
  }
  canvas.style.cursor = c;
}
function hover(id) { if (R.overlay.hover !== id) { R.overlay.hover = id; R.paint(); } }
export const hoverLayer = id => hover(id);
/** Where the selection is on the screen, or null while it is moved, resized or written. */
export function selectionSpot() { const b = !drag && !state.editing && !state.preview.size && selectionBox(); return b ? G.rectToScreen(state.viewport, b) : null; }
function selectionBox() { const d = doc(); return d && G.union(R.selectedRects(d)); }

// ---------- picking ----------
function hitAt(p) {
  const l = R.labels.find(l => G.contains(l, p));
  return l ? l.id : hitTest(doc().res, world(p), slack());
}
/** Deepest frame under the pointer that is not being dragged. */
function frameAt(w, except) {
  return hitTest(doc().res, w, 0, n => n.type === 'frame' && !except?.has(n.id) && !isClosed(doc().tree, n.id)) || '';
}

// ---------- gestures ----------
function down(e) {
  if (drag || !doc()) return;
  canvas.classList.add('by-pointer');
  canvas.focus({ preventScroll: true });
  const p = local(e), w = world(p);
  const begin = d => { drag = { p, w, id: e.pointerId, ...d }; canvas.setPointerCapture(e.pointerId); };
  if (e.button === 1 || (e.button === 0 && space)) { begin({ kind: 'pan', v: state.viewport }); return cursor(); }
  if (e.button !== 0) return;
  const d = doc(), t = d.tree;
  if (state.tool !== 'select') {
    if (readOnly()) { setTool('select'); return sayReadOnly(); }
    return begin({ kind: 'create', lines: snapSources(frameAt(w), new Set()) });
  }
  const box = selectionBox();
  const handle = !readOnly() && box && hitHandle(G.rectToScreen(state.viewport, box), p);
  if (handle) return begin(startResize(handle, box));

  const hit = hitAt(p);
  const picked = hit && (e.ctrlKey || e.metaKey ? hit : T.pickInScope(t, hit, state.scope));
  if (e.shiftKey) {
    if (picked) {
      const s = new Set(state.selection);
      s.delete(picked) || s.add(picked);
      return select(s);
    }
    return begin({ kind: 'marquee', add: [...state.selection], scope: state.scope });
  }
  const inside = hit && T.chain(t, hit).some(id => state.selection.has(id));
  if (!picked && !inside) {
    const scope = hit ? state.scope : '';
    select([], scope);
    return begin({ kind: 'marquee', add: [], scope, bg: hit });
  }
  const held = inside && !(e.ctrlKey || e.metaKey);
  if (!held) select([picked]);
  begin({ kind: 'press', click: held && picked && !(state.selection.size === 1 && state.selection.has(picked)) ? picked : null });
}

function move(e) {
  if (!drag) {
    if (!doc() || state.tool !== 'select' || space) hover(null);
    else {
      const hit = hitAt(local(e));
      hover(hit && (e.ctrlKey || e.metaKey ? hit : T.pickInScope(doc().tree, hit, state.scope)));
    }
    return cursor(e);
  }
  if (e.pointerId !== drag.id) return;
  const p = local(e), w = world(p), far = Math.hypot(p.x - drag.p.x, p.y - drag.p.y) > 3;
  drag.moved ||= far;
  if (!drag.moved) return;
  hover(null);
  GESTURE[drag.kind]?.(e, p, w);
  R.paint();
}

const GESTURE = {
  pan(e, p) { setViewport({ ...drag.v, x: drag.v.x + p.x - drag.p.x, y: drag.v.y + p.y - drag.p.y }); },

  marquee(e, p, w) {
    R.overlay.marquee = G.rectFrom(drag.w, w);
    const found = inMarquee(doc().res, R.overlay.marquee, drag.scope);
    const next = new Set([...drag.add, ...found]);
    if (next.size !== state.selection.size || [...next].some(id => !state.selection.has(id))) select(next, drag.scope);
  },

  press(e, p, w) {
    if (readOnly()) { drag.kind = 'idle'; return sayReadOnly(); }
    Object.assign(drag, startMove());
    if (drag.kind === 'move') GESTURE.move(e, p, w);
  },

  move(e, p, w) {
    const { tree, resById } = doc(), max = 6 / state.viewport.z;
    let dx = w.x - drag.w.x, dy = w.y - drag.w.y;
    if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0;
    // Inside its own row or stack a layer changes place; it only goes into a sibling with Ctrl.
    const home = tree.byId.get(tree.byId.get(drag.ids[0]).parent);
    const stays = isInner(tree, drag.ids[0]) || T.isAuto(home) && !e.ctrlKey && G.contains(resById.get(home.id), w) && drag.ids.every(id => tree.byId.get(id).parent === home.id);
    drag.parent = stays ? home.id : frameAt(w, drag.moving);
    const auto = T.isAuto(tree.byId.get(drag.parent)), b = drag.box;
    R.overlay.guides = []; R.overlay.insert = null; drag.before = null;
    R.overlay.drop = drag.parent && drag.ids.some(id => tree.byId.get(id).parent !== drag.parent) ? drag.parent : null;
    if (auto) {
      const f = tree.byId.get(drag.parent), kids = T.kidsOf(tree, drag.parent).filter(id => !drag.moving.has(id) && resById.has(id));
      const rects = kids.map(id => resById.get(id)), i = T.layoutSlot(rects, w, f.layout);
      drag.before = kids[i] ?? null;
      R.overlay.insert = insertLine(resById.get(drag.parent), f, rects, i);
    } else {
      const s = snapRect({ ...b, x: b.x + dx, y: b.y + dy }, drag.lines, e.altKey ? -1 : max);
      dx = s.snappedX ? dx + s.dx : Math.round(b.x + dx) - b.x;
      dy = s.snappedY ? dy + s.dy : Math.round(b.y + dy) - b.y;
      if (e.shiftKey) Math.abs(w.x - drag.w.x) > Math.abs(w.y - drag.w.y) ? dy = 0 : dx = 0;
      R.overlay.guides = s.guides.filter(g => !e.shiftKey || (g.axis === 'x' ? dx : dy));
    }
    drag.root.dx = drag.rest.dx = drag.dx = dx;
    drag.root.dy = drag.rest.dy = drag.dy = dy;
  },

  resize(e, p, w) {
    const { handle: h, box } = drag, max = 6 / state.viewport.z;
    const opts = { ratio: e.shiftKey, center: e.altKey };
    let to = G.resizeRect(box, h, w.x - drag.w.x, w.y - drag.w.y, opts);
    const xf = h.includes('w') ? [0] : h.includes('e') ? [1] : [], yf = h.includes('n') ? [0] : h.includes('s') ? [1] : [];
    const s = e.shiftKey ? { dx: 0, dy: 0, guides: [] } : snapRect(to, drag.lines, max, xf, yf);
    to = G.resizeRect(box, h, w.x - drag.w.x + s.dx, w.y - drag.w.y + s.dy, opts);
    if (!s.snappedX && !e.shiftKey) { const r = Math.round(to.x + to.w); to.x = Math.round(to.x); to.w = Math.max(1, r - to.x); }
    if (!s.snappedY && !e.shiftKey) { const b = Math.round(to.y + to.h); to.y = Math.round(to.y); to.h = Math.max(1, b - to.y); }
    if (!h.includes('w') && !h.includes('e') && !e.shiftKey) { to.x = box.x; to.w = box.w; }
    if (!h.includes('n') && !h.includes('s') && !e.shiftKey) { to.y = box.y; to.h = box.h; }
    R.overlay.guides = s.guides;
    for (const it of drag.items) {
      const r = G.scaleInto(it.from, box, to);
      Object.assign(it.pv, { dx: r.x - it.from.x, dy: r.y - it.from.y, w: r.w, h: r.h });
      it.kids.dx = it.pv.dx; it.kids.dy = it.pv.dy;
    }
  },

  create(e, p, w) {
    const s = snapRect({ ...w, w: 0, h: 0 }, drag.lines, e.altKey ? -1 : 6 / state.viewport.z, [0], [0]);
    let end = { x: Math.round(w.x + s.dx), y: Math.round(w.y + s.dy) };
    const from = { x: Math.round(drag.w.x), y: Math.round(drag.w.y) };
    if (e.shiftKey) {
      const k = Math.max(Math.abs(end.x - from.x), Math.abs(end.y - from.y));
      end = { x: from.x + Math.sign(end.x - from.x || 1) * k, y: from.y + Math.sign(end.y - from.y || 1) * k };
    }
    R.overlay.guides = s.guides;
    R.overlay.draft = drag.rect = G.rectFrom(from, end);
  },
};

function up(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const g = drag;
  drag = null;
  clearOverlay();
  if (g.kind === 'press' && g.click) select([g.click]);
  if (g.kind === 'marquee' && !g.moved && g.bg) select([g.bg]);
  if (g.kind === 'move') dropMove(g);
  if (g.kind === 'resize') dropResize(g);
  if (g.kind === 'create') create(g);
  cursor(e); R.paint();
}

/** Escape while dragging: everything back where it was. */
export function cancel() {
  if (!drag) return false;
  if (drag.kind === 'move' || drag.kind === 'resize') state.preview = new Map();
  drag = null;
  clearOverlay(); cursor(); R.paint();
  return true;
}
function clearOverlay() { Object.assign(R.overlay, { guides: [], marquee: null, insert: null, draft: null, drop: null }); }

function snapSources(parent, except) {
  const d = doc(), rects = d.res.filter(n => n.parent === parent && !except.has(n.id));
  if (d.resById.has(parent)) rects.push(d.resById.get(parent));
  const v = state.viewport, view = { x: -v.x / v.z, y: -v.y / v.z, w: R.w / v.z, h: R.h / v.z };
  return snapLines(rects.filter(r => G.intersects(r, view)));
}

function startMove() {
  const d = doc(), ids = rootsSelected().filter(id => d.resById.has(id));
  if (!ids.length) return { kind: 'idle' };
  const moving = T.subtree(d.tree, ids), root = { dx: 0, dy: 0, root: true }, rest = { dx: 0, dy: 0 };
  state.preview = new Map([...moving].map(id => [id, ids.includes(id) ? root : rest]));
  return {
    kind: 'move', ids, moving, root, rest, dx: 0, dy: 0, before: null,
    box: G.union(ids.map(id => d.resById.get(id))), lines: snapSources(d.tree.byId.get(ids[0]).parent, moving),
  };
}

function insertLine(frame, f, rects, i) {
  const row = f.layout === 'row', a = rects[i - 1], b = rects[i];
  const edge = r => (row ? r.x + r.w : r.y + r.h), start = r => (row ? r.x : r.y);
  const at = a && b ? (edge(a) + start(b)) / 2 : a ? edge(a) + 2 : b ? start(b) - 2 : start(frame) + (row ? f.padX : f.padY);
  const near = a || b || { x: frame.x + f.padX, y: frame.y + f.padY, w: Math.max(8, frame.w - 2 * f.padX), h: Math.max(8, frame.h - 2 * f.padY) };
  return row ? { x0: at, x1: at, y0: near.y, y1: near.y + near.h } : { x0: near.x, x1: near.x + near.w, y0: at, y1: at };
}

function dropMove(g) {
  const d = doc(), same = g.ids.every(id => d.tree.byId.get(id).parent === g.parent);
  let ops;
  if (same && !T.isAuto(d.tree.byId.get(g.parent))) {
    ops = g.ids.map(id => { const n = d.tree.byId.get(id); return { op: 'update', id, set: { x: G.round2(n.x + g.dx), y: G.round2(n.y + g.dy) } }; })
      .filter(o => { const n = d.tree.byId.get(o.id); return n.x !== o.set.x || n.y !== o.set.y; });
  } else ops = T.reparentOps(d.tree, d.resById, g.ids, g.parent, g.before, g.dx, g.dy);
  commit(ops, 'Mover').then(() => select(state.selection));
}

function startResize(handle, box) {
  const d = doc(), items = [];
  state.preview = new Map();
  for (const id of rootsSelected()) {
    const from = d.resById.get(id);
    if (!from) continue;
    const pv = { dx: 0, dy: 0, w: from.w, h: from.h }, kids = { dx: 0, dy: 0 };
    for (const k of T.subtree(d.tree, [id])) state.preview.set(k, k === id ? pv : kids);
    items.push({ id, from, pv, kids });
  }
  const parent = d.tree.byId.get(items[0].id).parent;
  return { kind: 'resize', handle, box, items, lines: snapSources(parent, new Set(items.map(i => i.id))) };
}

function dropResize(g) {
  const { tree } = doc(), ops = [];
  for (const { id, from, pv } of g.items) {
    const n = tree.byId.get(id), set = {};
    if (Math.abs(pv.w - from.w) > 0.01) Object.assign(set, { w: G.round2(pv.w), sizeW: 'fixed' });
    if (Math.abs(pv.h - from.h) > 0.01) Object.assign(set, { h: G.round2(pv.h), sizeH: 'fixed' });
    if (!T.inAuto(tree, id)) {
      if (Math.abs(pv.dx) > 0.01) set.x = G.round2(n.x + pv.dx);
      if (Math.abs(pv.dy) > 0.01) set.y = G.round2(n.y + pv.dy);
    }
    if (Object.keys(set).length) ops.push({ op: 'update', id, set });
  }
  commit(ops, 'Redimensionar');
}

// ---------- create ----------
function placeIn(w) {
  const d = doc(), parent = frameAt(w), f = d.tree.byId.get(parent), at = d.resById.get(parent) || { x: 0, y: 0 };
  let index;
  if (T.isAuto(f)) {
    const kids = T.kidsOf(d.tree, parent).filter(id => d.resById.has(id));
    const before = kids[T.layoutSlot(kids.map(id => d.resById.get(id)), w, f.layout)];
    if (before) index = T.kidsOf(d.tree, parent).indexOf(before);
  }
  return { parent, index, at };
}

/** Where something dropped on the canvas goes. */
export const dropSpot = e => { const w = world(local(e)); return { ...placeIn(w), w }; };

async function create(g) {
  const type = state.tool, { parent, index, at } = placeIn(g.w);
  const drawn = g.rect && (g.rect.w > 2 || g.rect.h > 2) ? g.rect : null;
  const r = drawn || { x: Math.round(g.w.x), y: Math.round(g.w.y), ...(type === 'frame' ? { w: 320, h: 240 } : { w: 100, h: 100 }) };
  const node = { id: T.newId(), type, name: TYPE[type], parent, x: G.round2(r.x - at.x), y: G.round2(r.y - at.y) };
  setTool('select');
  if (type === 'text') {
    if (drawn) Object.assign(node, { w: Math.max(8, r.w), sizeW: 'fixed' });
    return openText({ node, index, x: r.x, y: r.y, w: drawn ? node.w : 0, fontSize: 16, fontWeight: 400, lineHeight: 1.4, fill: '#111111', textAlign: 'left', text: '' });
  }
  Object.assign(node, { w: Math.max(1, r.w), h: Math.max(1, r.h) });
  const res = await apply([{ op: 'create', node, index }], `Crear ${TYPE[type].toLowerCase()}`);
  if (res.ok) select([node.id]);
}

/** Double click: go into a frame or edit a text. */
function enter(e) {
  if (state.tool !== 'select' || !doc()) return;
  const p = local(e), hit = hitAt(p), [id] = state.selection;
  if (!hit || state.selection.size !== 1) return;
  enterNode(id, hit);
}
export function enterNode(id, hit = null) {
  const n = doc()?.tree.byId.get(id);
  if (n?.type === 'text') return editText(id);
  if (n?.type !== 'frame') return;
  const child = hit && T.chain(doc().tree, hit).includes(id) ? T.pickInScope(doc().tree, hit, id) : T.kidsOf(doc().tree, id).at(-1);
  select(child && child !== id ? [child] : [], id);
}

// ---------- text in place ----------
let typing = null;
export function editText(id) {
  if (readOnly()) return sayReadOnly();
  const n = doc().tree.byId.get(id), r = doc().resById.get(id);
  if (!r) return;
  openText({ id, x: r.x, y: r.y, w: n.sizeW === 'hug' ? 0 : r.w, minW: r.w, fontSize: n.fontSize, fontWeight: n.fontWeight, font: n.font, lineHeight: n.lineHeight, fill: r.fill || '#111111', textAlign: n.textAlign, text: n.text });
}

function openText(t) {
  finishText();
  const box = document.createElement('textarea');
  box.className = 'text-edit';
  box.setAttribute('aria-label', 'Texto de la capa');
  box.spellcheck = false; box.maxLength = 10000; box.value = t.text;
  typing = { ...t, box };
  state.editing = t.id || '(new)';
  box.addEventListener('input', placeEditor);
  box.addEventListener('blur', finishText);
  box.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); canvas.focus(); }
  });
  holder.append(box);
  placeEditor();
  box.focus({ preventScroll: true }); box.select();
  R.paint();
}

function placeEditor() {
  if (!typing) return;
  const { box, x, y, w, minW = 0, fontSize, fontWeight, lineHeight, fill, textAlign, font } = typing, z = state.viewport.z;
  const s = G.toScreen(state.viewport, { x, y });
  Object.assign(box.style, {
    left: `${s.x}px`, top: `${s.y}px`, fontSize: `${fontSize * z}px`, fontWeight: fontWeight >= 600 ? 700 : 400,
    fontFamily: stack(font), fontVariantLigatures: 'none', lineHeight: String(lineHeight), color: fill, textAlign, whiteSpace: w ? 'pre-wrap' : 'pre',
  });
  box.style.width = w ? `${w * z}px` : '1px';
  if (!w) box.style.width = `${Math.max(box.scrollWidth + 4, minW * z, fontSize * z)}px`;
  box.style.height = '1px';
  box.style.height = `${box.scrollHeight}px`;
}

async function finishText() {
  if (!typing) return;
  const t = typing, text = t.box.value.replace(/\r\n?/g, '\n');
  typing = null;
  t.box.remove();
  if (t.node && text.trim()) {
    const node = { ...t.node, text, name: text.trim().split('\n')[0].slice(0, 40) };
    const r = await apply([{ op: 'create', node, index: t.index }], 'Crear texto');
    if (r.ok) select([node.id]);
  } else if (t.id && text !== t.text) {
    await apply([{ op: 'update', id: t.id, set: { text } }], 'Editar texto');
  }
  if (!typing) state.editing = null;
  emit('paint');
}

// ---------- keyboard moves ----------
let nudged = null, queue = Promise.resolve();
export function nudge(dx, dy) {
  if (readOnly()) return sayReadOnly();
  const d = doc(), ids = rootsSelected().filter(id => d.resById.has(id));
  if (!ids.length) return;
  const auto = ids.filter(id => T.inAuto(d.tree, id));
  if (auto.length) return reorder(auto, dx + dy > 0 ? 1 : -1);
  if (!nudged) {
    nudged = { ids, pv: { dx: 0, dy: 0 } };
    state.preview = new Map([...T.subtree(d.tree, ids)].map(id => [id, nudged.pv]));
  }
  nudged.pv.dx += dx; nudged.pv.dy += dy;
  clearTimeout(nudged.timer);
  nudged.timer = setTimeout(flushNudge, 350);
  R.paint();
}
/** Several arrow presses are one step of history. */
export function flushNudge() {
  if (!nudged) return queue;
  const { ids, pv, timer } = nudged;
  clearTimeout(timer); nudged = null;
  queue = queue.then(() => {
    const t = state.docs.main.tree;
    return commit(ids.filter(id => t.byId.has(id)).map(id => {
      const n = t.byId.get(id);
      return { op: 'update', id, set: { x: G.round2(n.x + pv.dx), y: G.round2(n.y + pv.dy) } };
    }), 'Mover');
  });
  return queue;
}
function reorder(ids, step) {
  queue = queue.then(() => {
    const t = state.docs.main.tree, parent = t.byId.get(ids[0])?.parent;
    if (parent === undefined) return;
    const list = T.kidsOf(t, parent), mine = ids.filter(id => list.includes(id));
    const edge = step > 0 ? list.indexOf(mine.at(-1)) + 2 : list.indexOf(mine[0]) - 1;
    if (edge < 0) return;
    return apply(T.orderOps(t, mine, parent, list[edge] ?? null), 'Reordenar');
  });
}
export const center = () => world({ x: (R.w + RULER) / 2, y: (R.h + RULER) / 2 });
export const viewRect = () => { const a = world({ x: RULER, y: RULER }), b = world({ x: R.w, y: R.h }); return G.rectFrom(a, b); };
