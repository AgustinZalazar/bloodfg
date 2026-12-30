// Layers panel: a virtualised tree with one focus stop (aria-activedescendant).
import { state, on, doc, readOnly, select, apply, rootsSelected, sayReadOnly } from './store.js';
import { layerRows, reparentOps, subtree, kidsOf, chain } from './tree.js';
import { el, icon, iconFor, TYPE } from './dom.js';
import { roleOf, variantLabel, isClosed } from './parts.js';
import { hoverLayer, reveal, enterNode } from './canvas.js';

const ROW = 28;
const collapsed = new Set(), seen = new Set();
let tree, inner, line, count, rows = [], at = null, renaming = null, drag = null;

export function initLayers(host) {
  inner = el('div', { class: 'layer-rows', role: 'presentation' });
  line = el('div', { class: 'drop-line', hidden: true });
  tree = el('div', {
    class: 'layers', role: 'tree', tabindex: 0, 'aria-label': 'Capas', 'aria-multiselectable': 'true',
    onscroll: draw, onkeydown: key, onpointerleave: () => hoverLayer(null),
  }, inner, line);
  count = el('span', { class: 'dim' });
  host.querySelector('h2').after(count);
  host.append(tree);
  on('doc view', rebuild);
  on('selection', followSelection);
  on('diff', draw);
  new ResizeObserver(draw).observe(tree);
}

function rebuild() {
  const d = doc();
  // Nested frames start closed in large documents.
  if (d) for (const n of d.nodes) if (!seen.has(n.id)) { seen.add(n.id); if (d.nodes.length > 300 && n.parent) collapsed.add(n.id); }
  rows = d ? layerRows(d.tree, collapsed) : [];
  count.textContent = d?.nodes.length || '';
  inner.style.height = `${rows.length * ROW}px`;
  draw();
}

function followSelection() {
  const d = doc(), first = [...state.selection][0];
  if (d && first) {
    let opened = false;
    for (const id of chain(d.tree, first).slice(0, -1)) opened = collapsed.delete(id) || opened;
    if (opened) rebuild();
    if (!state.selection.has(at)) { at = first; show(rows.findIndex(r => r.id === first)); }
  }
  draw();
}

function show(i) {
  if (i < 0) return;
  if (i * ROW < tree.scrollTop) tree.scrollTop = i * ROW;
  else if ((i + 1) * ROW > tree.scrollTop + tree.clientHeight) tree.scrollTop = (i + 1) * ROW - tree.clientHeight;
}

function draw() {
  if (renaming && inner.contains(renaming)) return;
  const d = doc(), from = Math.max(0, Math.floor(tree.scrollTop / ROW) - 4), to = Math.ceil((tree.scrollTop + tree.clientHeight) / ROW) + 4;
  const diff = readOnly() ? state.diffs[state.view] : null;
  const added = new Set(diff?.added), changed = new Set(diff?.changed);
  inner.replaceChildren(...rows.slice(from, to).filter(r => d?.tree.byId.has(r.id))
    .map((r, i) => row(d, r, from + i, added.has(r.id) ? '+' : changed.has(r.id) ? '±' : '')));
  if (rows.some(r => r.id === at)) tree.setAttribute('aria-activedescendant', `layer-${at}`);
  else tree.removeAttribute('aria-activedescendant');
}

function row(d, r, i, mark) {
  const n = d.tree.byId.get(r.id), on = state.selection.has(r.id);
  const part = roleOf(d.tree, n), name = part === 'variant' ? variantLabel(n.variant) : n.name === n.type ? TYPE[n.type] : n.name; // the engine names unnamed layers after their type
  const node = el('div', {
    id: `layer-${r.id}`, role: 'treeitem', class: `layer${on ? ' on' : ''}${part && ' part'}${n.visible ? '' : ' off'}${r.id === at ? ' at' : ''}`,
    'aria-level': r.depth + 1, 'aria-selected': String(on), 'aria-setsize': r.size, 'aria-posinset': r.pos,
    'aria-expanded': r.kids ? String(r.open) : null,
    'aria-label': `${name}, ${{ main: 'componente', variant: 'variante', set: 'grupo de variantes', instance: 'instancia' }[part] || TYPE[n.type]}${n.visible ? '' : ', oculta'}${mark === '+' ? ', añadida' : mark ? ', cambiada' : ''}`,
    onpointerdown: e => press(e, r), onpointerenter: () => { if (!drag) hoverLayer(r.id); },
  },
  el('button', { class: 'twist', type: 'button', tabindex: -1, 'aria-hidden': 'true', onclick: () => toggle(r.id) }, r.kids ? icon(r.open ? 'open' : 'closed') : ''),
  icon({ main: 'component', variant: 'component', set: 'set', instance: 'instance' }[part] || iconFor(n)),
  el('span', { class: 'layer-name' }, name),
  mark && el('span', { class: `sign ${mark === '+' ? 'add' : 'chg'}` }, mark),
  el('button', { class: 'see', type: 'button', tabindex: -1, title: n.visible ? 'Ocultar' : 'Mostrar', 'aria-label': `${n.visible ? 'Ocultar' : 'Mostrar'} ${name}`, onclick: () => setVisible([r.id], !n.visible) }, icon(n.visible ? 'eye' : 'hidden')));
  node.style.top = `${i * ROW}px`;
  node.style.setProperty('--depth', Math.min(r.depth, 14));
  return node;
}

function toggle(id, open) {
  if (open ?? collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
  rebuild();
}
export function setVisible(ids, visible) {
  return apply(ids.map(id => ({ op: 'update', id, set: { visible } })), visible ? 'Mostrar' : 'Ocultar');
}

function choose(id, e) {
  if (e.shiftKey && at && at !== id) {
    const a = rows.findIndex(r => r.id === at), b = rows.findIndex(r => r.id === id);
    if (a >= 0) return select(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map(r => r.id));
  }
  at = id;
  if (e.ctrlKey || e.metaKey) {
    const s = new Set(state.selection);
    if (!s.delete(id)) s.add(id);
    return select(s);
  }
  select([id]);
  reveal(doc().resById.get(id));
}

// ---------- rename ----------
export function rename(id) {
  if (readOnly()) return sayReadOnly();
  const i = rows.findIndex(r => r.id === id);
  if (i < 0) return;
  show(i); draw();
  const name = document.getElementById(`layer-${id}`)?.querySelector('.layer-name');
  if (!name) return;
  const was = doc().tree.byId.get(id).name;
  const input = el('input', { class: 'rename', value: was, 'aria-label': 'Nombre de la capa', maxLength: 200 });
  let over = false;
  const end = save => {
    if (over) return;
    over = true; renaming = null;
    const v = input.value.trim(), focused = document.activeElement === input;
    draw();
    if (focused) tree.focus();
    if (save && v && v !== was) apply([{ op: 'update', id, set: { name: v } }], 'Renombrar');
  };
  input.addEventListener('blur', () => end(true));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') end(true);
    if (e.key === 'Escape') end(false);
  });
  name.replaceWith(input);
  renaming = input;
  input.focus(); input.select();
}

// ---------- drag ----------
let lastPress = { id: null, t: 0 };
function press(e, r) {
  if (e.button !== 0 || e.target.closest('button, input')) return;
  // Rows are rebuilt on selection, so the browser never sees a dblclick on the same element.
  const again = lastPress.id === r.id && e.timeStamp - lastPress.t < 400;
  lastPress = { id: r.id, t: e.timeStamp };
  if (again) { lastPress.id = null; e.preventDefault(); return rename(r.id); }
  const keep = state.selection.has(r.id) && !e.shiftKey && !e.ctrlKey && !e.metaKey;
  if (!keep) choose(r.id, e);
  drag = { y: e.clientY, id: r.id, keep, moved: false, drop: null };
  const moveTo = ev => {
    if (!drag.moved && Math.abs(ev.clientY - drag.y) < 4) return;
    if (readOnly()) { stop(); return sayReadOnly(); }
    drag.moved = true;
    const box = tree.getBoundingClientRect();
    if (ev.clientY < box.top + 20) tree.scrollTop -= 8;
    if (ev.clientY > box.bottom - 20) tree.scrollTop += 8;
    drag.drop = target(ev.clientY - box.top + tree.scrollTop);
    mark(drag.drop);
  };
  const stop = () => {
    removeEventListener('pointermove', moveTo); removeEventListener('pointerup', end);
    removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true);
    mark(null); drag = null;
  };
  const end = () => {
    const g = drag;
    stop();
    if (g.moved) { if (g.drop) drop(g.drop); return; }
    if (g.keep) { at = g.id; if (state.selection.size > 1) select([g.id]); else draw(); }
  };
  const esc = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); stop(); } };
  addEventListener('pointermove', moveTo); addEventListener('pointerup', end);
  addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
}

/** Rows go top of the stack first, so "above" a row means after it among its siblings. */
function target(y) {
  const t = doc().tree, moving = subtree(t, rootsSelected());
  const i = Math.max(0, Math.min(rows.length - 1, Math.floor(y / ROW))), r = rows[i];
  if (!r || moving.has(r.id)) return null;
  const f = y / ROW - i, n = t.byId.get(r.id);
  if (n.type === 'frame' && !isClosed(t, r.id) && f > 0.25 && (f < 0.75 || r.open)) return { into: r.id, parent: r.id, before: null, row: i };
  const list = kidsOf(t, n.parent);
  if (f < 0.5) return { parent: n.parent, before: list[list.indexOf(r.id) + 1] ?? null, row: i, depth: r.depth };
  return { parent: n.parent, before: r.id, row: i + 1, depth: r.depth };
}
function mark(d) {
  inner.querySelector('.into')?.classList.remove('into');
  line.hidden = !d || !!d.into;
  if (!d) return;
  if (d.into) { document.getElementById(`layer-${d.into}`)?.classList.add('into'); return; }
  line.style.top = `${d.row * ROW - 1}px`;
  line.style.left = `${14 + d.depth * 14}px`;
}
function drop({ parent, before }) {
  const d = doc();
  apply(reparentOps(d.tree, d.resById, rootsSelected(), parent, before), 'Reordenar capas');
}

// ---------- keyboard ----------
function key(e) {
  const i = rows.findIndex(r => r.id === at), r = rows[i];
  const go = k => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, k))];
    if (!next) return;
    at = next.id;
    select(e.shiftKey ? [...state.selection, next.id] : [next.id]);
    show(rows.indexOf(next));
  };
  const parent = r && doc().tree.byId.get(r.id).parent;
  const run = {
    ArrowDown: () => go(i + 1), ArrowUp: () => go(i < 0 ? 0 : i - 1), Home: () => go(0), End: () => go(rows.length - 1),
    ArrowRight: () => r?.kids && (r.open ? go(i + 1) : toggle(r.id, true)),
    ArrowLeft: () => (r?.open ? toggle(r.id, false) : parent && go(rows.findIndex(x => x.id === parent))),
    F2: () => r && rename(r.id),
    Enter: () => r && enterNode(r.id),
    ' ': () => r && setVisible([r.id], !doc().tree.byId.get(r.id).visible),
  }[e.key];
  if (!run || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault(); e.stopPropagation();
  run();
}
