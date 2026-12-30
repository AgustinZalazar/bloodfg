// Wires the panels together: top bar, sheets, states, shortcuts, clipboard.
import * as S from './store.js';
import { state, on, doc, readOnly, select, selected, apply, history, setTool, setView, notify, rootsSelected } from './store.js';
import * as C from './canvas.js';
import { initLayers, rename } from './layers.js';
import { initProps } from './props.js';
import { initAgent, focusPrompt } from './agent.js';
import { openExport } from './export.js';
import { initImages } from './images.js';
import { copyNodes, pasteOps, topmost, isAuto, newId, inAuto } from './tree.js';
import { intersects, union } from './geometry.js';
import { el, icon, menu, closePopover, popoverOpen } from './dom.js';

const q = s => document.querySelector(s);
const canvas = q('#canvas');

// ---------- top bar ----------
const TOOLS = [['select', 'Seleccionar', 'V'], ['frame', 'Marco', 'F'], ['rect', 'Rectángulo', 'R'], ['ellipse', 'Elipse', 'O'], ['text', 'Texto', 'T']];
const toolButtons = TOOLS.map(([id, name, key]) => el('button', {
  type: 'button', class: 'tool', title: `${name} (${key})`, 'aria-label': name, 'aria-keyshortcuts': key, onclick: () => pickTool(id),
}, icon(id)));
q('#tools').append(...toolButtons);
function pickTool(id) {
  if (id !== 'select' && readOnly()) return S.sayReadOnly();
  if (id !== 'select' && !online()) return;
  setTool(id);
  canvas.focus({ preventScroll: true });
}
const online = () => state.status === 'online' || (S.fail({ code: 'offline' }), false);

const bar = (id, name, key, run) => el('button', { type: 'button', class: 'tool', id, title: `${name} (${key})`, 'aria-label': name, onclick: run }, icon(id));
q('#history').append(bar('undo', 'Deshacer', 'Ctrl+Z', undo), bar('redo', 'Rehacer', 'Ctrl+Mayús+Z', redo));
async function undo() { await C.flushNudge(); history('undo'); }
async function redo() { await C.flushNudge(); history('redo'); }

const zoom = q('#zoom');
zoom.addEventListener('click', () => menu(zoom, [
  { label: 'Ver todo', hint: 'Mayús+1', run: () => C.fit() },
  { label: 'Ver la selección', hint: 'Mayús+2', disabled: !state.selection.size, run: () => C.fit([...state.selection]) },
  '-', ...[50, 100, 200].map(z => ({ label: `${z} %`, hint: z === 100 ? 'Ctrl+0' : '', run: () => C.zoomTo(z / 100) })),
  '-', { label: 'Acercar', hint: 'Ctrl++', run: () => C.zoomBy(1.25) }, { label: 'Alejar', hint: 'Ctrl+-', run: () => C.zoomBy(0.8) },
], { align: 'end' }));
q('#export').addEventListener('click', openExport);
q('#panels').append(icon('panels'));
q('#panels').addEventListener('click', togglePanels);
q('#help').append(icon('help'));
q('#help').addEventListener('click', help);
function togglePanels() {
  const bare = document.body.classList.toggle('bare');
  q('#panels').setAttribute('aria-pressed', String(!bare));
}

// ---------- sheets: main and drafts ----------
function sheets() {
  const tab = (id, label, cls, hint) => el('button', {
    type: 'button', role: 'tab', id: `sheet-${id}`, class: `sheet ${cls}`, title: hint, 'aria-selected': String(state.view === id), 'aria-controls': 'stage',
    tabindex: state.view === id ? 0 : -1, onclick: () => setView(id),
  }, el('span', {}, label));
  const focus = document.activeElement?.getAttribute('role') === 'tab';
  q('#sheets').replaceChildren(tab('main', 'Original', 'main', 'El documento'),
    ...state.drafts.map(d => tab(d.id, d.label || d.id, state.talks.get(d.id)?.run ? 'draft running' : 'draft', `Borrador: ${d.label || d.id}`)));
  if (focus) q('#sheets [aria-selected=true]')?.focus();
  q('#compare').hidden = !readOnly();
  q('#stage').classList.toggle('draft', readOnly());
  q('#stage').setAttribute('aria-labelledby', `sheet-${state.view}`);
}
q('#sheets').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const tabs = [...q('#sheets').children], next = tabs.at((tabs.indexOf(document.activeElement) + step) % tabs.length);
  next.focus(); next.click();
});
q('#marks').addEventListener('change', e => { state.marks = e.target.checked; S.emit('marks'); });
let lastDraft = null;
on('view', () => { if (readOnly()) lastDraft = state.view; });
function compare() {
  if (readOnly()) return setView('main');
  const d = state.drafts.find(x => x.id === lastDraft) || state.drafts.at(-1);
  if (d) setView(d.id); else notify('No hay ningún borrador que comparar.');
}
on('view drafts agent-event', () => queueMicrotask(sheets));

// ---------- canvas states ----------
let fitted = false;
function overlay() {
  const box = q('#state'), d = doc();
  const say = (title, text, ...actions) => { box.hidden = false; box.replaceChildren(el('strong', {}, title), text && el('p', {}, text), ...actions.filter(Boolean)); };
  box.className = 'state';
  if (state.loadError && !d) {
    return say('No se pudo abrir el documento', 'El servidor respondió con un error.', el('button', { type: 'button', class: 'accept', onclick: S.reload }, 'Volver a intentarlo'));
  }
  if (!d) return say(state.status === 'offline' ? 'Sin conexión con el servidor' : 'Abriendo el documento…', state.status === 'offline' ? 'Comprueba que bloodfg está en marcha. Se conectará solo.' : '');
  if (!d.nodes.length && state.tool === 'select') {
    box.classList.add('empty');
    if (readOnly()) return say('El borrador está vacío', state.talks.get(state.view)?.run ? 'El agente todavía no ha dibujado nada.' : '');
    return say('Hoja en blanco', 'Dibuja un marco para empezar, o descríbele al agente lo que necesitas.',
      el('button', { type: 'button', class: 'quiet', onclick: () => pickTool('frame') }, 'Dibujar un marco', el('kbd', {}, 'F')),
      el('button', { type: 'button', class: 'quiet', onclick: () => { document.body.classList.remove('bare'); focusPrompt(); } }, 'Pedir al agente', el('kbd', {}, 'A')));
  }
  box.hidden = true;
}
on('doc view tool status', overlay);
on('doc', () => { if (!fitted && doc()) { fitted = true; C.fit(); } });
on('status', () => {
  document.body.dataset.status = state.status;
  q('#offline').hidden = !(state.status === 'offline' && doc());
  q('#status').textContent = { online: 'Conectado', offline: 'Sin conexión', connecting: 'Conectando' }[state.status];
});
q('#retry').addEventListener('click', S.retry);

on('tool', () => toolButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(TOOLS[i][0] === state.tool))));
on('viewport', () => { zoom.firstElementChild.textContent = `${Math.round(state.viewport.z * 100)} %`; });
on('selection', () => {
  const list = selected();
  q('#announce').textContent = list.length === 1 ? `Seleccionada: ${list[0].name}` : list.length ? `${list.length} capas seleccionadas` : '';
});

// ---------- notices ----------
let toastTimer = 0;
on('toast', ({ text, detail, bad, quiet, action, run }) => {
  const box = q('#toast');
  clearTimeout(toastTimer);
  box.className = bad ? 'toast bad' : 'toast';
  box.replaceChildren(...[
    el('span', {}, text), detail && el('small', {}, detail),
    action && el('button', { type: 'button', class: 'quiet', onclick: () => { box.hidden = true; run(); } }, action),
    el('button', { type: 'button', class: 'tool', 'aria-label': 'Cerrar el aviso', onclick: () => { box.hidden = true; } }, icon('close'))].filter(Boolean));
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; }, bad ? 9000 : quiet ? 1800 : 5000);
});

const KEYS = [
  ['V F R O T', 'Herramientas'], ['A', 'Escribir al agente'], ['B', 'Alternar original y borrador'],
  ['Doble clic, Intro', 'Entrar en un marco o editar un texto'], ['Esc', 'Cancelar, salir del marco, deseleccionar'],
  ['Ctrl+clic', 'Seleccionar en profundidad'], ['Flechas', 'Mover 1 (con Mayús, 10); en una fila o pila, reordenar'],
  ['Mayús al arrastrar', 'Mantener eje o proporción'], ['Alt al arrastrar', 'Sin guías; al redimensionar, desde el centro'],
  ['Ctrl al arrastrar', 'En una fila o pila, meter en el marco bajo el puntero'],
  ['Ctrl+D', 'Duplicar'], ['Ctrl+C, X, V', 'Copiar, cortar, pegar'], ['Supr', 'Borrar'], ['Ctrl+A', 'Seleccionar todo en el marco'],
  ['Ctrl+Z, Ctrl+Mayús+Z', 'Deshacer, rehacer'], ['F2', 'Renombrar'], ['Ctrl+Mayús+H', 'Mostrar u ocultar'],
  ['Espacio o botón central', 'Desplazar la vista'], ['Ctrl+rueda', 'Zoom'], ['Mayús+1, Mayús+2', 'Ver todo, ver la selección'], ['Ctrl+.', 'Ocultar los paneles'],
];
function help() {
  const d = el('dialog', { class: 'help', 'aria-labelledby': 'help-title' }, el('header', {}, el('h2', { id: 'help-title' }, 'Atajos')),
    el('dl', {}, KEYS.map(([k, t]) => [el('dt', {}, k), el('dd', {}, t)])),
    el('footer', {}, el('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, 'Cerrar')));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

// ---------- commands ----------
async function remove() {
  if (readOnly()) return S.sayReadOnly();
  const ids = rootsSelected();
  if (ids.length && online()) await apply(ids.map(id => ({ op: 'delete', id })), 'Borrar');
}
async function duplicate() {
  if (readOnly()) return S.sayReadOnly();
  await C.flushNudge();
  const t = doc().tree, ids = rootsSelected();
  const ops = ids.map(id => ({ op: 'duplicate', id, newId: newId(), ...(inAuto(t, id) ? {} : { dx: 16, dy: 16 }) }));
  const r = await apply(ops, 'Duplicar');
  if (r.ok && ops.length) select(ops.map(o => o.newId));
}
function selectAll() {
  const d = doc();
  if (d) select(d.res.filter(n => n.parent === state.scope).map(n => n.id), state.scope);
}
function escape() {
  if (C.cancel()) return;
  if (state.tool !== 'select') return setTool('select');
  if (state.scope) return select([state.scope]);
  select([], '');
}

const typing = t => t instanceof HTMLElement && (t.isContentEditable || (t.matches('input, textarea') && !['checkbox', 'range'].includes(t.type)));
addEventListener('keydown', e => {
  if (e.defaultPrevented || typing(e.target) || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const onControl = e.target.closest?.('button, input, summary, [role=log]');
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  let run;
  if (mod) {
    run = {
      z: e.shiftKey ? redo : undo, y: redo, d: duplicate, a: selectAll, 0: () => C.zoomTo(1), '+': () => C.zoomBy(1.25), '=': () => C.zoomBy(1.25), '-': () => C.zoomBy(0.8),
      '.': togglePanels, h: e.shiftKey && (() => { const v = selected(); if (v.length) apply(v.map(n => ({ op: 'update', id: n.id, set: { visible: !v.every(x => x.visible) } })), 'Visibilidad'); }),
    }[k];
  } else if (e.altKey) return;
  else if (e.code === 'Space' && !onControl) run = () => C.holdSpace(true);
  else if (arrow && !onControl && doc()) run = () => C.nudge(arrow[0] * (e.shiftKey ? 10 : 1), arrow[1] * (e.shiftKey ? 10 : 1));
  else if (e.shiftKey && e.code === 'Digit1') run = () => C.fit();
  else if (e.shiftKey && e.code === 'Digit2') run = () => state.selection.size && C.fit([...state.selection]);
  else {
    run = {
      v: () => pickTool('select'), f: () => pickTool('frame'), r: () => pickTool('rect'), o: () => pickTool('ellipse'), t: () => pickTool('text'),
      a: focusPrompt, b: compare, delete: remove, backspace: remove, escape, '?': help,
      f2: () => state.selection.size === 1 && rename([...state.selection][0]),
      enter: !onControl && (() => state.selection.size === 1 && C.enterNode([...state.selection][0])),
    }[k];
  }
  if (!run) return;
  e.preventDefault();
  if (popoverOpen()) closePopover();
  run();
});
addEventListener('keyup', e => { if (e.code === 'Space') C.holdSpace(false); });

// ---------- clipboard ----------
let pastes = 0, lastClip = '';
const textSelected = () => typing(document.activeElement) || !!String(getSelection()) || !!document.querySelector('dialog[open]');
function copy(e) {
  const d = doc();
  if (textSelected() || !d || !state.selection.size) return false;
  e.preventDefault();
  e.clipboardData.setData('text/plain', JSON.stringify(copyNodes(d.tree, d.resById, [...state.selection])));
  pastes = 0;
  return true;
}
addEventListener('copy', copy);
addEventListener('cut', e => { if (!readOnly() && copy(e)) { pastes = -1; remove(); } });
addEventListener('paste', async e => {
  if (typing(document.activeElement) || document.querySelector('dialog[open]')) return;
  const text = e.clipboardData.getData('text/plain');
  if (!text || !doc()) return;
  e.preventDefault();
  if (readOnly()) return S.sayReadOnly();
  const d = doc(), parent = state.scope, f = d.tree.byId.get(parent), origin = d.resById.get(parent) || { x: 0, y: 0 };
  let data = null;
  try { data = JSON.parse(text); } catch { /* plain text */ }
  if (text !== lastClip) { lastClip = text; if (pastes > 0) pastes = 0; }
  const shift = 16 * ++pastes, view = C.viewRect(), mid = C.center();
  let made = null;
  if (data?.bloodfg === 1 && data.at && typeof data.at === 'object') {
    const rects = Object.values(data.at).filter(r => r && [r.x, r.y, r.w, r.h].every(Number.isFinite)), box = union(rects);
    const far = box && !intersects({ ...box, x: box.x + shift, y: box.y + shift }, view);
    made = box && pasteOps(data, parent, origin, isAuto(f), far ? Math.round(mid.x - box.x - box.w / 2) : shift, far ? Math.round(mid.y - box.y - box.h / 2) : shift, d.tokens);
  } else {
    const id = newId(), t = text.replace(/\r\n?/g, '\n').slice(0, 10000);
    made = { roots: [id], ops: [{ op: 'create', node: { id, type: 'text', parent, name: t.trim().split('\n')[0].slice(0, 40) || 'Texto', text: t, x: Math.round(mid.x - origin.x), y: Math.round(mid.y - origin.y) } }] };
  }
  if (!made) return notify('Lo copiado no se puede pegar aquí.', { bad: true });
  const r = await apply(made.ops, 'Pegar');
  if (r.ok) select(topmost(doc().tree, made.roots));
});

// ---------- go ----------
C.initCanvas(q('#stage'));
initImages(q('#stage'), { spot: C.dropSpot, middle: C.center });
initLayers(q('#layers'));
initProps(q('#props'));
initAgent(q('#agent'));
setTool('select');
S.emit('status'); S.emit('viewport'); sheets();
S.start();
