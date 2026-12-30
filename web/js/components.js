// The Componentes panel, the component part of the properties, and what can be done with them.
import { state, on, doc, readOnly, select, selected, apply, rootsSelected, sayReadOnly, notify } from './store.js';
import { el, icon, menu, plural, popoverOpen } from './dom.js';
import { chain, kidsOf, newId } from './tree.js';
import { contains } from './geometry.js';
import { center, dropSpot, hoverLayer, reveal } from './canvas.js';
import { Renderer } from './render.js';
import { askComponents } from './agent.js';
import * as P from './parts.js';

const tree = () => doc().tree, node = id => tree().byId.get(id);
const stopped = () => (readOnly() ? (sayReadOnly(), true) : state.status !== 'online');

// ---------- actions ----------
export async function makeComponent(ids = rootsSelected()) {
  if (!doc() || stopped()) return;
  if (!ids.length) return notify('Selecciona primero lo que quieres convertir en componente.');
  const d = doc(), made = P.makeOps(d.tree, d.resById, ids);
  if (!made) return notify('Con eso no se puede crear un componente: elige capas del mismo marco que no sean ya un componente ni parte de una instancia.', { bad: true });
  const r = await apply(made.ops, 'Crear componente');
  if (r.ok) { select([made.id]); notify(`«${node(made.id).name}» ya es un componente. Está en el panel Componentes.`, { action: 'Ver', run: () => showTab('parts') }); }
}

async function addVariant(id) {
  if (stopped()) return;
  const nested = !P.setOf(tree(), id) && !!node(id).parent, v = P.variantOps(tree(), id);
  const r = await apply(v.ops, 'Añadir variante');
  if (!r.ok) return;
  select([v.select]); reveal(doc().resById.get(v.select));
  notify(nested ? 'El principal pasó al grupo de variantes, a la derecha. En su lugar quedó una instancia igual.' : 'Variante creada: es una copia, lista para editar.');
}

/** Deletes layers. If that leaves instances without their component, asks first. */
export async function removeLayers(ids) {
  const d = doc(), used = P.usedOutside(d.tree, d.nodes, ids), hidden = ids.filter(id => P.isInner(d.tree, id)).length;
  if (used.length) {
    const uses = used.reduce((s, u) => s + u.uses, 0), names = used.map(u => `«${u.name}»`).join(', ');
    const yes = await ask(`Borrar ${names}`, `${uses === 1 ? 'Hay una instancia que lo usa' : `Hay ${uses} instancias que lo usan`}. Si lo borras, ${uses === 1 ? 'quedará como capas normales, con el mismo aspecto, y ya no seguirá' : 'quedarán como capas normales, con el mismo aspecto, y ya no seguirán'} al componente.`, 'Separar y borrar');
    if (!yes) return;
  }
  const r = await apply(P.deleteOps(d.tree, ids), 'Borrar');
  if (r.ok && hidden) notify('Las capas de una instancia no se borran: se ocultaron. Puedes volver a mostrarlas en Capas.');
}

function ask(title, text, yes) {
  return new Promise(done => {
    const d = el('dialog', { class: 'ask-box', 'aria-labelledby': 'ask-title' }, el('h2', { id: 'ask-title' }, title), el('p', {}, text),
      el('div', { class: 'ask-actions' }, el('button', { type: 'button', class: 'quiet', autofocus: true, onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'button', class: 'danger', onclick: () => d.close('yes') }, yes)));
    d.addEventListener('close', () => { d.remove(); done(d.returnValue === 'yes'); });
    document.body.append(d);
    d.showModal();
  });
}

function goTo(id) {
  if (!node(id)) return;
  select([id]); reveal(doc().resById.get(id));
}

let clicks = 0;
/** Places an instance: where it was dropped, or in the middle of the view. */
async function insert(id, spot) {
  if (stopped()) return;
  const d = doc(), r = d.resById.get(id) || node(id), scope = state.scope;
  if (!spot) {
    // In the frame where the person is working, unless it is the component itself or cannot take it.
    const mid = center(), box = d.resById.get(scope), fits = scope && box && contains(box, mid) && !P.isClosed(d.tree, scope) && !chain(d.tree, scope).includes(id);
    const step = (clicks++ % 8) * 16;
    spot = { parent: fits ? scope : '', at: fits ? box : { x: 0, y: 0 }, w: { x: mid.x + step, y: mid.y + step } };
  }
  const one = newId();
  const res = await apply([{ op: 'instance', component: id, id: one, parent: spot.parent, index: spot.index, x: Math.round(spot.w.x - spot.at.x - r.w / 2), y: Math.round(spot.w.y - spot.at.y - r.h / 2) }], 'Insertar componente');
  if (res.ok) select([one]);
}

const run = (ops, label) => !stopped() && apply(ops, label);
const swapMenu = (anchor, ids) => menu(anchor, P.listParts(doc()).filter(p => !ids.every(id => node(id).source === p.id || P.setOf(tree(), node(id).source)?.id === p.id))
  .map(p => ({ label: p.name, hint: p.variants.length ? plural(p.variants.length, 'variante', 'variantes') : '', run: () => run(ids.map(id => ({ op: 'swap', id, component: p.id })), 'Cambiar componente') })));

// ---------- thumbnails ----------
/** Draws one node of the document with everything inside, as the canvas does. */
class Thumb extends Renderer {
  show(d, id, w, h) {
    this.job = [d, id, w, h];
    const inside = new Set([id]), res = d.res.filter(n => n.id === id || (inside.has(n.parent) && inside.add(n.id))), box = d.resById.get(id);
    const k = devicePixelRatio || 1, { ctx, canvas } = this;
    canvas.width = w * k; canvas.height = h * k;
    if (!box || !res.length || !box.w || !box.h) return;
    const z = Math.min((w - 8) / box.w, (h - 8) / box.h, 1);
    ctx.setTransform(k * z, 0, 0, k * z, k * (w - box.w * z) / 2 - box.x * k * z, k * (h - box.h * z) / 2 - box.y * k * z);
    // Its ancestors stay out, so that they do not clip it.
    this.nodes({ res, resById: d.resById, tree: { byId: new Map(res.map(n => [n.id, d.tree.byId.get(n.id)])) } }, { x: -1e7, y: -1e7, w: 2e7, h: 2e7 });
  }
  paint() { if (this.job && this.canvas.isConnected) this.show(...this.job); } // a font or a picture arrived
}
const luminance = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2; };
/** What is behind it in the design, so that light texts can be read. */
function backdrop(d, id) {
  for (const up of chain(d.tree, id).slice(0, -1).reverse()) { const f = d.resById.get(up)?.fill; if (f && f.length === 7) return f; }
  // Alone on the page and without a background: the opposite of what is written in it.
  const inside = new Set([id]);
  let light = 0, dark = 0;
  for (const n of d.res) {
    if (n.id !== id && !(inside.has(n.parent) && inside.add(n.id))) continue;
    if (n.id === id && (n.gradient || n.image || n.fill?.length === 7)) return '#ffffff';
    if ((n.type === 'text' || n.type === 'icon') && n.fill) { if (luminance(n.fill) > 0.4) light++; else dark++; }
  }
  return light > dark ? '#1b1d21' : '#ffffff';
}
const thumbs = new Map(); // key of its row -> { canvas, thumb, sig }
function thumbnail(d, id, key, w = 56, h = 40) {
  let t = thumbs.get(key);
  if (!t) { const canvas = el('canvas', { class: 'thumb', 'aria-hidden': 'true' }); thumbs.set(key, t = { canvas, thumb: new Thumb(canvas), rev: null }); }
  if (t.rev !== `${state.view} ${d.rev}`) {
    t.rev = `${state.view} ${d.rev}`;
    t.canvas.style.background = backdrop(d, id);
    t.thumb.show(d, id, w, h);
  }
  return t.canvas;
}

// ---------- panel ----------
let host, list, tabs, layers, count, tab = 'layers', open = new Set(), renaming = null, waiting = false;

export function initComponents(section) {
  host = section; layers = host.querySelector('.layers'); count = host.querySelector('.dim');
  const one = (id, name, target) => el('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': target, onclick: () => showTab(id) }, name);
  layers.id = 'layer-tree';
  tabs = el('div', { class: 'part-tabs', role: 'tablist', 'aria-label': 'Capas y componentes', onkeydown(e) {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault(); showTab(tab === 'parts' ? 'layers' : 'parts'); tabs.querySelector('[aria-selected=true]').focus();
  } }, one('layers', 'Capas', 'layer-tree'), one('parts', 'Componentes', 'part-list'));
  host.querySelector('h2').replaceWith(tabs);
  list = el('div', { class: 'parts', id: 'part-list', role: 'tabpanel', 'aria-labelledby': 'tab-parts', hidden: true, onkeydown: keys });
  host.append(list);
  on('doc view status selection', () => { if (waiting) return; waiting = true; requestAnimationFrame(() => { waiting = false; draw(); }); });
  showTab('layers');
}
export function showTab(id) {
  tab = id;
  for (const b of tabs.children) { const on = b.id === `tab-${id}`; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
  layers.hidden = id !== 'layers'; list.hidden = id !== 'parts'; count.hidden = id !== 'layers';
  draw();
}

let shown = '';
function draw() {
  const d = doc();
  if (tab !== 'parts' || !d || (renaming && list.contains(renaming))) return;
  const parts = P.listParts(d), many = selected().length, off = readOnly() || state.status !== 'online';
  const sig = JSON.stringify([state.view, d.rev, many > 0, off, [...open], state.providers?.length]);
  if (sig === shown) return;
  shown = sig;
  for (const id of thumbs.keys()) if (!d.tree.byId.has(id)) thumbs.delete(id);
  const focus = list.contains(document.activeElement) && document.activeElement.dataset.k;
  list.replaceChildren(
    el('div', { class: 'part-actions' },
      el('button', { type: 'button', class: 'small', 'data-k': 'make', disabled: off || !many, title: 'Crear un componente con la selección (Ctrl+Alt+K)', onclick: () => makeComponent() }, icon('plus'), 'Crear'),
      el('button', { type: 'button', class: 'small by-agent', 'data-k': 'agent', disabled: state.status !== 'online' || !d.nodes.length, title: 'El agente busca lo que se repite en la selección, o en todo el documento, y lo convierte en componentes en un borrador, sin cambiar el aspecto', onclick: askComponents }, icon('component'), 'Armar componentes')),
    ...(parts.length ? parts.flatMap(p => entry(d, p, off)) : [el('p', { class: 'note' }, 'Un componente es una pieza que se repite, como una tarjeta o un botón. Cambias el principal y cambian todas sus instancias.')]));
  if (focus) list.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus();
}

function entry(d, p, off) {
  const first = p.variants[0]?.id || p.id, isOpen = open.has(p.id);
  const more = el('button', { type: 'button', class: 'tool', 'data-k': `more-${p.id}`, 'aria-label': `Más acciones de ${p.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => menu(more, [
    { label: p.variants.length ? 'Ir a las variantes' : 'Ir al principal', run: () => goTo(p.id) },
    { label: 'Renombrar', hint: 'F2', disabled: off, run: () => rename(p.id) },
    { label: 'Añadir variante', disabled: off, run: () => addVariant(p.variants.at(-1)?.id || p.id) },
    '-', { label: 'Borrar', disabled: off, run: () => removeLayers([p.id]) },
  ], { align: 'end' }) }, icon('more'));
  const row = item(d, first, p.id, p.name, [p.variants.length && plural(p.variants.length, 'variante', 'variantes'), plural(p.uses, 'uso', 'usos')].filter(Boolean).join(' · '), more,
    p.variants.length ? el('button', { type: 'button', class: 'twist', 'data-k': `open-${p.id}`, 'aria-expanded': String(isOpen), 'aria-label': `Variantes de ${p.name}`, onclick() { open.delete(p.id) || open.add(p.id); draw(); } }, icon(isOpen ? 'open' : 'closed')) : null);
  return [row, ...(isOpen ? p.variants.map(v => { const x = item(d, v.id, v.id, P.variantLabel(v.variant), plural(v.uses, 'uso', 'usos')); x.classList.add('sub'); return x; }) : [])];
}
/** `id`: what is inserted; `key`: what is renamed. */
function item(d, id, key, name, hint, ...after) {
  return el('div', { class: 'part-row', 'data-part': key }, el('button', {
    type: 'button', class: 'part-item', 'data-k': `part-${key}`, title: 'Clic para insertar una instancia, o arrástrala al lienzo', 'aria-label': `Insertar ${name}, ${hint}`,
    onpointerdown: e => drag(e, id), onclick() { if (dragged) dragged = false; else insert(id); },
  }, thumbnail(d, id, key), el('span', { class: 'part-text' }, el('span', { class: 'part-name' }, name), el('small', {}, hint))), after);
}

function keys(e) {
  const at = document.activeElement.closest?.('.part-row');
  if (!at || e.target.matches('input') || popoverOpen()) return;
  if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); if (!at.classList.contains('sub')) rename(at.dataset.part); }
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault(); e.stopPropagation();
  const rows = [...list.querySelectorAll('.part-item')];
  rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(at.querySelector('.part-item')) + step))].focus();
}

function rename(id) {
  if (stopped()) return;
  const row = list.querySelector(`[data-part="${id}"]`), was = node(id).name;
  const input = renaming = el('input', { class: 'part-rename', value: was, 'aria-label': 'Nombre del componente', maxLength: 200 });
  let over = false;
  const end = save => {
    if (over) return;
    over = true; renaming = null; shown = '';
    const v = input.value.trim();
    draw(); list.querySelector(`[data-k="part-${id}"]`)?.focus();
    if (save && v && v !== was) apply([{ op: 'update', id, set: { name: v } }], 'Renombrar componente');
  };
  input.addEventListener('blur', () => end(true));
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
  row.querySelector('.part-item').replaceWith(input);
  input.focus(); input.select();
}

// ---------- drag to the canvas ----------
let dragged = false;
function drag(e, id) {
  if (e.button !== 0) return;
  dragged = false;
  const x = e.clientX, y = e.clientY, stage = document.querySelector('#stage'), canvas = stage.querySelector('canvas');
  let ghost = null;
  const over = ev => stage.contains(document.elementFromPoint(ev.clientX, ev.clientY));
  const move = ev => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x, ev.clientY - y) < 5) return;
      if (stopped()) return stop();
      const r = doc().resById.get(id), z = state.viewport.z, w = Math.min(600, Math.max(24, (r?.w || 100) * z)), h = Math.min(600, Math.max(16, (r?.h || 40) * z));
      const c = el('canvas', { class: 'part-ghost', 'aria-hidden': 'true' });
      document.body.append(c);
      c.style.width = `${w}px`; c.style.height = `${h}px`;
      new Thumb(c).show(doc(), id, w + 8, h + 8);
      ghost = c; dragged = true;
    }
    ev.preventDefault();
    ghost.style.transform = `translate(${ev.clientX - ghost.offsetWidth / 2}px, ${ev.clientY - ghost.offsetHeight / 2}px)`;
    hoverLayer(over(ev) ? dropSpot(ev).parent || null : null);
  };
  const stop = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true);
    ghost?.remove(); hoverLayer(null);
    setTimeout(() => { dragged = false; }); // after the click that ends the gesture
  };
  const up = ev => { const drop = ghost && over(ev); stop(); if (drop) { insert(id, dropSpot(ev)); canvas.focus({ preventScroll: true }); } };
  const esc = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); stop(); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
}

// ---------- properties ----------
/** The part of the properties panel about components. It draws itself again only when something in it changed. */
export function componentSection({ section, updates, locked }) {
  const box = el('div', { class: 'part-props' });
  let last = '';
  updates.push(() => {
    const d = doc(), list = selected();
    if (!d || !list.length) return;
    const [title, sig, build] = kindOf(d, list, locked());
    const now = JSON.stringify([title, sig, list.map(n => n.id), locked()]);
    if (now === last) return;
    last = now;
    const focus = box.contains(document.activeElement) && document.activeElement.dataset.k;
    box.replaceChildren(...(build ? [section(title, ...build())] : []));
    if (focus) box.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus();
  });
  return box;
}

const row = (...kids) => el('div', { class: 'part-buttons' }, kids);
const btn = (k, text, onclick, disabled, extra) => el('button', { type: 'button', class: 'small', 'data-k': k, onclick, disabled, ...extra }, text);

/** [title, what it shows, its controls] of the selection. */
function kindOf(d, list, off) {
  const t = d.tree, ids = list.map(n => n.id), n = list[0], one = list.length === 1;
  if (ids.every(id => P.isInstance(t, id))) return instances(d, list, off);
  if (one && P.isInner(t, n.id)) {
    const root = P.instanceOf(t, n.id), own = P.isInner(t, n.id) && [n, ...below(t, n.id)].some(x => x.overrides);
    return ['Capa de una instancia', [root.name, own], () => [
      el('p', { class: 'note' }, `Sigue a «${root.name}», salvo en lo que cambies aquí.`),
      row(btn('go-main', 'Ir al principal', () => goTo(n.source)), btn('reset', 'Restablecer', () => run([{ op: 'reset', id: n.id }], 'Restablecer capa'), off || !own))]];
  }
  if (one && n.component === 'set') return variants(d, n, off);
  if (one && n.component === 'main') return component(d, n, off);
  if (list.length > 1 && list.every(x => x.component === 'main' && !x.variant)) {
    return ['Componentes', '', () => [btn('group', 'Agrupar como variantes', async () => {
      const id = newId(), r = await run([{ op: 'variants', ids, id }], 'Agrupar como variantes');
      if (r?.ok) goTo(id);
    }, off)]];
  }
  if (list.some(x => x.component || P.isInner(t, x.id))) return ['', ''];
  return ['', 'make', () => [btn('make', [icon('component'), 'Crear componente'], () => makeComponent(), off, { title: 'Crear un componente con la selección (Ctrl+Alt+K)' })]];
}
const below = (t, id) => kidsOf(t, id).flatMap(k => [t.byId.get(k), ...below(t, k)]);

function instances(d, list, off) {
  const t = d.tree, ids = list.map(n => n.id), mains = list.map(n => t.byId.get(n.source)), sets = mains.map(m => P.setOf(t, m.id)), set = sets.every(s => s && s === sets[0]) ? sets[0] : null;
  const names = [...new Set(mains.map(m => m.name))], own = list.some(n => [n, ...below(t, n.id)].some(x => x.overrides)), props = set ? P.propertiesOf(t, set.id) : [];
  const swap = btn('swap', 'Cambiar por…', () => swapMenu(swap, ids), off || P.listParts(d).length < 2, { 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  return [names.length === 1 ? `Instancia de ${names[0]}` : `${list.length} instancias`, [mains.map(m => m.variant), props, own, swap.disabled], () => [
    ...props.map(p => variantField(set, list, mains, p, off)),
    row(btn('go-main', 'Ir al principal', () => goTo(mains[0].id)), swap),
    row(btn('reset', 'Restablecer', () => run(ids.map(id => ({ op: 'reset', id })), 'Restablecer instancia'), off || !own, { title: 'Olvida los cambios de esta instancia' }),
      btn('detach', 'Separar', () => run(ids.map(id => ({ op: 'detach', id })), 'Separar instancia'), off, { title: 'La convierte en capas normales, que ya no siguen al componente' }))]];
}

/** The selector of one property of an instance. */
function variantField(set, list, mains, p, off) {
  const value = m => P.readVariant(m.variant).find(x => x[0] === p.name)?.[1], now = new Set(mains.map(value)), text = now.size > 1 ? 'Varios' : [...now][0];
  const pick = async v => {
    const found = mains.map(m => P.chooseVariant(tree(), set.id, m.variant, p.name, v)), miss = found.findIndex(f => !f.exact);
    const r = await run(list.map((n, i) => ({ op: 'swap', id: n.id, component: found[i].id })), 'Cambiar variante');
    if (r?.ok && miss >= 0) notify(`No hay una variante con ${p.name} «${v}» y el resto igual. Se puso «${P.variantLabel(node(found[miss].id).variant)}», la más parecida.`);
  };
  const b = el('button', { type: 'button', class: 'select', 'data-k': `variant-${p.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `${p.name}: ${text}`, disabled: off,
    onclick: () => menu(b, p.values.map(v => ({ label: v, checked: now.size === 1 && now.has(v), run: () => pick(v) }))) }, text);
  return el('div', { class: 'field row' }, el('span', { class: 'label', title: p.name }, p.name), b);
}

/** Changes combinations only if they stay different; if not, says which one is repeated. */
function recombine(set, change, ops, label) {
  const twice = P.clash(tree(), set, change);
  if (!twice) return run(ops, label);
  notify(`Ya hay una variante «${twice}». Cada una necesita una combinación distinta.`, { bad: true });
  return null;
}
const uses = (d, id) => d.nodes.filter(n => n.source === id && P.isInstance(d.tree, n.id)).length;
function component(d, n, off) {
  const count = uses(d, n.id), set = P.setOf(d.tree, n.id), values = P.readVariant(n.variant);
  return [set ? 'Variante' : 'Componente', [n.variant, count], () => [
    el('p', { class: 'note' }, count ? `Lo que cambies aquí cambia ${count === 1 ? 'su instancia' : `sus ${count} instancias`}.` : 'Todavía no tiene instancias. Insértalo desde el panel Componentes.'),
    ...values.map(([name, value]) => word(`value-${name}`, name, value, off, v => recombine(set.id, (list, id) => (id === n.id ? list.map(x => (x[0] === name ? [name, v] : x)) : list), [{ op: 'update', id: n.id, set: { variant: `${name}=${v}` } }], 'Cambiar variante'))),
    row(btn('insert', 'Insertar', () => insert(n.id), off), btn('variant', 'Añadir variante', () => addVariant(n.id), off)),
    set ? row(btn('go-set', 'Ir al grupo', () => goTo(set.id)))
      : row(btn('undo-main', 'Quitar componente', () => (count ? notify(`Tiene ${plural(count, 'instancia', 'instancias')}. Sepáralas o bórralas antes.`, { bad: true }) : run([{ op: 'detach', id: n.id }], 'Quitar componente')), off, { title: 'Vuelve a ser un marco normal' }))]];
}

/** A short name that is saved when it is left, or with Enter. `label` null: the input is alone. */
function word(k, label, value, off, save) {
  const input = el('input', { value, 'data-k': k, 'aria-label': label || 'Nombre', maxLength: 80, disabled: off, autocomplete: 'off', spellcheck: false });
  const end = async () => {
    const v = input.value.trim();
    if (v === value) { input.value = value; return; }
    if (!v || /[,=]/.test(v)) { input.value = value; return notify('Usa entre 1 y 80 caracteres, sin comas ni signos igual.', { bad: true }); }
    const r = await save(v);
    if (!r?.ok) input.value = value;
  };
  input.addEventListener('blur', end);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = value; input.blur(); e.stopPropagation(); } });
  return label ? el('div', { class: 'field row' }, el('span', { class: 'label', title: label }, label), input) : input;
}

function variants(d, set, off) {
  const t = d.tree, props = P.propertiesOf(t, set.id), kids = kidsOf(t, set.id), change = (o, label) => run([{ op: 'property', id: set.id, ...o }], label);
  const cross = (k, name, onclick, disabled) => el('button', { type: 'button', class: 'tool', 'data-k': k, title: 'Borrar', 'aria-label': name, disabled: off || disabled, onclick }, icon('close'));
  const dropValue = async (p, v) => {
    const gone = kids.filter(id => P.readVariant(t.byId.get(id).variant).some(x => x[0] === p.name && x[1] === v)), used = gone.reduce((s, id) => s + uses(d, id), 0);
    if (used && !await ask(`Borrar «${v}»`, `Se ${gone.length === 1 ? 'borra una variante' : `borran ${gone.length} variantes`}. ${used === 1 ? 'La instancia que la usa quedará como capas normales' : `Las ${used} instancias que las usan quedarán como capas normales`}, con el mismo aspecto.`, 'Separar y borrar')) return;
    change({ name: p.name, value: v, delete: true, ...(used && { detach: true }) }, 'Borrar valor');
  };
  const add = () => {
    let i = 1, name = 'Tamaño';
    while (props.some(p => p.name === name)) name = `Propiedad ${++i}`;
    return change({ name, value: 'normal' }, 'Añadir propiedad');
  };
  return ['Variantes', [props, kids.length], () => [
    el('p', { class: 'note' }, `${plural(kids.length, 'variante', 'variantes')} de «${set.name}».`),
    ...props.map(p => el('div', { class: 'property', role: 'group', 'aria-label': `Propiedad ${p.name}` },
      el('div', { class: 'property-name' }, word(`prop-${p.name}`, null, p.name, off, v => (props.some(x => x.name === v) ? (notify(`Ya hay una propiedad «${v}».`, { bad: true }), null) : change({ name: p.name, to: v }, 'Renombrar propiedad'))),
        cross(`drop-${p.name}`, `Borrar la propiedad ${p.name}`, () => recombine(set.id, list => list.filter(x => x[0] !== p.name), [{ op: 'property', id: set.id, name: p.name, delete: true }], 'Borrar propiedad'), props.length < 2)),
      p.values.map(v => el('div', { class: 'property-value' }, word(`value-${p.name}-${v}`, null, v, off, to => recombine(set.id, list => list.map(x => (x[0] === p.name && x[1] === v ? [x[0], to] : x)), [{ op: 'property', id: set.id, name: p.name, value: v, to }], 'Renombrar valor')),
        cross(`drop-${p.name}-${v}`, `Borrar el valor ${v}`, () => dropValue(p, v), p.values.length < 2))))),
    row(btn('variant', 'Añadir variante', () => addVariant(kids.at(-1)), off), btn('property', 'Añadir propiedad', add, off)),
    row(btn('ungroup', 'Separar variantes', () => run([{ op: 'detach', id: set.id }], 'Separar variantes'), off, { title: 'Cada variante pasa a ser un componente aparte y conserva sus instancias' }))]];
}
