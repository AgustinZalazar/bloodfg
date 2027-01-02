// Wires the panels together: top bar, sheets, states, shortcuts, clipboard.
import * as S from './store.js';
import { state, on, doc, atWork, readOnly, select, selected, apply, history, setTool, setView, notify, rootsSelected } from './store.js';
import * as C from './canvas.js';
import { initLayers, rename } from './layers.js';
import { initProps } from './props.js';
import { initAgent, focusPrompt as writePrompt, attachSelection } from './agent.js';
import { initAttach } from './attach.js';
import { openExport } from './export.js';
import { openPlay } from './play.js';
import { imagesFrom, initImages } from './images.js';
import { initComponents, makeComponent, removeLayers } from './components.js';
import { duplicateOps } from './parts.js';
import { copyNodes, pasteOps, topmost, isAuto, newId } from './tree.js';
import { intersects, union } from './geometry.js';
import { editorMenu, watchOthers } from './projects.js';
import { toasts } from './toast.js';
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
q('#play').prepend(icon('play'));
q('#play').addEventListener('click', openPlay);
for (const id of ['theme', 'panels', 'left', 'right']) q(`#${id}`).append(icon(id));
q('#help').append(icon('help'));
q('#help').addEventListener('click', help);

// ---------- panels and theme ----------
const SIDES = ['left', 'right'], shown = { left: true, right: true };
try { Object.assign(shown, JSON.parse(localStorage.getItem('bloodfg.panels'))); } catch { /* first time */ }
function showPanels(change = {}) {
  Object.assign(shown, change);
  for (const s of SIDES) { document.body.classList.toggle(`no-${s}`, !shown[s]); q(`#${s}`).setAttribute('aria-pressed', String(shown[s])); }
  q('#panels').setAttribute('aria-pressed', String(shown.left || shown.right));
  try { localStorage.setItem('bloodfg.panels', JSON.stringify(shown)); } catch { /* private mode */ }
}
const togglePanels = () => { const on = !(shown.left || shown.right); showPanels({ left: on, right: on }); };
for (const s of SIDES) q(`#${s}`).addEventListener('click', () => showPanels({ [s]: !shown[s] }));
q('#panels').addEventListener('click', togglePanels);
showPanels();
const focusPrompt = () => { showPanels({ left: true }); writePrompt(); };

const addToChat = () => { showPanels({ left: true }); attachSelection(); };

const theme = q('#theme'), themes = window.bloodfgTheme;
theme.addEventListener('click', () => menu(theme, [['system', 'Como el sistema'], ['light', 'Claro'], ['dark', 'Oscuro']]
  .map(([id, label]) => ({ label, checked: themes.choice === id, run: () => themes.set(id) })), { align: 'end' }));

// ---------- sheets: main and drafts ----------
function sheets() {
  const tab = (id, label, cls, hint) => el('button', {
    type: 'button', role: 'tab', id: `sheet-${id}`, class: `sheet ${cls}`, title: hint, 'aria-selected': String(state.view === id), 'aria-controls': 'stage',
    tabindex: state.view === id ? 0 : -1, onclick: () => setView(id),
  }, el('span', {}, label));
  const focus = document.activeElement?.getAttribute('role') === 'tab';
  q('#sheets').replaceChildren(tab('main', 'Original', 'main', 'El documento'),
    ...state.drafts.map(d => tab(d.id, d.label || d.id, atWork(d.id) ? 'draft running' : 'draft', `Borrador: ${d.label || d.id}`)));
  const now = q('#sheets [aria-selected=true]');
  if (focus) now?.focus();
  now?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
q('#flip').addEventListener('click', compare);
on('view drafts agent-event', () => queueMicrotask(sheets));

// ---------- canvas states ----------
let fitted = false;
function overlay() {
  const box = q('#state'), d = doc();
  const say = (title, text, ...actions) => { box.hidden = false; box.replaceChildren(el('strong', {}, title), text && el('p', {}, text), ...actions.filter(Boolean)); };
  box.className = 'state';
  const mine = state.projects.get(S.project), code = state.loadError?.code;
  const all = el('a', { class: 'quiet', href: '/' }, 'Ver los proyectos');
  if (mine?.trashed || code === 'project_trashed') {
    return say('Este proyecto está en la papelera', 'Restáuralo para seguir trabajando en él.', all,
      el('button', { type: 'button', class: 'accept', onclick: async () => { const r = await S.manage({ cmd: 'restore', id: S.project }); if (r.ok) S.reload(); else S.fail(r.error); } }, 'Restaurar'));
  }
  if ((state.projectsReady && !mine) || code === 'unknown_project') return say('Este proyecto ya no existe', '', all);
  if (code === 'project_damaged') return say('No se puede abrir este proyecto', 'Su archivo está dañado. No se ha tocado, y los demás proyectos funcionan.', all, el('button', { type: 'button', class: 'accept', onclick: S.reload }, 'Volver a intentarlo'));
  if (state.loadError && !d) {
    return say('No se pudo abrir el documento', 'El servidor respondió con un error.', el('button', { type: 'button', class: 'accept', onclick: S.reload }, 'Volver a intentarlo'));
  }
  if (!d && state.status !== 'offline') box.classList.add('loading');
  if (!d) return say(state.status === 'offline' ? 'Sin conexión con el servidor' : 'Abriendo el documento…', state.status === 'offline' ? 'Comprueba que bloodfg está en marcha. Se conectará solo.' : '');
  if (!d.nodes.length && state.tool === 'select') {
    box.classList.add('empty');
    if (readOnly()) return say('El borrador está vacío', atWork(state.view) ? 'El agente todavía no ha dibujado nada.' : '');
    return say('Hoja en blanco', 'Dibuja un marco para empezar, o descríbele al agente lo que necesitas.',
      el('button', { type: 'button', class: 'quiet', onclick: () => pickTool('frame') }, icon('frame'), 'Dibujar un marco', el('kbd', {}, 'F')),
      el('button', { type: 'button', class: 'quiet', onclick: focusPrompt }, icon('send'), 'Pedir al agente', el('kbd', {}, 'A')));
  }
  box.hidden = true;
}
on('doc view tool status projects', overlay);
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
toasts(q('#toast'));

// Combinations separated by "," are drawn as keys; a word in lower case is a gesture.
const KEYS = [
  ['Herramientas', [['V', 'Seleccionar'], ['F', 'Marco'], ['R', 'Rectángulo'], ['O', 'Elipse'], ['T', 'Texto'], ['A', 'Escribir al agente'], ['Mayús+A', 'Agregar la selección al chat'], ['B', 'Alternar original y borrador'], ['P', 'Reproducir']]],
  ['Seleccionar', [['Ctrl+clic', 'Seleccionar en profundidad'], ['Doble clic, Intro', 'Entrar en un marco o editar un texto'], ['Esc', 'Cancelar, salir del marco, deseleccionar'], ['Ctrl+A', 'Seleccionar todo en el marco']]],
  ['Mover y dibujar', [['Flechas', 'Mover 1 (con Mayús, 10); en una fila o pila, reordenar'], ['Mayús al arrastrar', 'Mantener eje o proporción'], ['Alt al arrastrar', 'Sin guías; al redimensionar, desde el centro'], ['Ctrl al arrastrar', 'En una fila o pila, meter en el marco bajo el puntero']]],
  ['Editar', [['Ctrl+Z', 'Deshacer'], ['Ctrl+Mayús+Z', 'Rehacer'], ['Ctrl+D', 'Duplicar'], ['Ctrl+Alt+K', 'Crear un componente'], ['Ctrl+C, Ctrl+X, Ctrl+V', 'Copiar, cortar, pegar'], ['Supr', 'Borrar'], ['F2', 'Renombrar'], ['Ctrl+Mayús+H', 'Mostrar u ocultar']]],
  ['Vista', [['Espacio, Botón central', 'Desplazar la vista'], ['Ctrl+rueda', 'Zoom'], ['Mayús+1', 'Ver todo'], ['Mayús+2', 'Ver la selección'], ['Ctrl+.', 'Ver solo el lienzo'], ['?', 'Esta ayuda']]],
];
const keys = combo => combo.split(', ').flatMap((c, i) => [i > 0 && ', ', ...c.split('+').flatMap((k, j) => [j > 0 && '+', el('kbd', {}, k)])]);
function help() {
  const d = el('dialog', { class: 'help', 'aria-labelledby': 'help-title' },
    el('header', {}, el('h2', { id: 'help-title' }, 'Atajos de teclado'), el('button', { type: 'button', class: 'tool', 'aria-label': 'Cerrar', onclick: () => d.close() }, icon('close'))),
    el('div', { class: 'help-body' }, KEYS.map(([title, list]) => el('section', {}, el('h3', {}, title), el('dl', {}, list.map(([k, t]) => el('div', {}, el('dt', {}, keys(k)), el('dd', {}, t))))))));
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
}

// ---------- commands ----------
async function remove() {
  if (readOnly()) return S.sayReadOnly();
  const ids = rootsSelected();
  if (ids.length && online()) await removeLayers(ids);
}
async function duplicate() {
  if (readOnly()) return S.sayReadOnly();
  await C.flushNudge();
  const ops = duplicateOps(doc().tree, rootsSelected());
  const r = await apply(ops, 'Duplicar');
  if (r.ok && ops.length) select(r.ids);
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
      '.': togglePanels, k: e.altKey && (() => makeComponent()), h: e.shiftKey && (() => { const v = selected(); if (v.length) apply(v.map(n => ({ op: 'update', id: n.id, set: { visible: !v.every(x => x.visible) } })), 'Visibilidad'); }),
    }[k];
  } else if (e.altKey) return;
  else if (e.code === 'Space' && !onControl) run = () => C.holdSpace(true);
  else if (arrow && !onControl && doc()) run = () => C.nudge(arrow[0] * (e.shiftKey ? 10 : 1), arrow[1] * (e.shiftKey ? 10 : 1));
  else if (e.shiftKey && e.code === 'Digit1') run = () => C.fit();
  else if (e.shiftKey && e.code === 'Digit2') run = () => state.selection.size && C.fit([...state.selection]);
  else {
    run = {
      v: () => pickTool('select'), f: () => pickTool('frame'), r: () => pickTool('rect'), o: () => pickTool('ellipse'), t: () => pickTool('text'),
      a: e.shiftKey ? addToChat : focusPrompt, b: compare, p: openPlay, delete: remove, backspace: remove, escape, '?': help,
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
    made = box && pasteOps(data, parent, origin, isAuto(f), far ? Math.round(mid.x - box.x - box.w / 2) : shift, far ? Math.round(mid.y - box.y - box.h / 2) : shift, d.tokens, d.tree);
  } else {
    const id = newId(), t = text.replace(/\r\n?/g, '\n').slice(0, 10000);
    made = { roots: [id], ops: [{ op: 'create', node: { id, type: 'text', parent, name: t.trim().split('\n')[0].slice(0, 40) || 'Texto', text: t, x: Math.round(mid.x - origin.x), y: Math.round(mid.y - origin.y) } }] };
  }
  if (!made) return notify('Lo copiado no se puede pegar aquí.', { bad: true });
  const r = await apply(made.ops, 'Pegar');
  if (r.ok) select(topmost(doc().tree, made.roots));
});

// ---------- project ----------
const projectButton = q('#project');
imagesFrom(`/p/${S.project}/assets/`);
projectButton.addEventListener('click', () => menu(projectButton, editorMenu({ online, before: C.flushNudge })));
let trashed = 0;
on('projects', () => {
  const p = state.projects.get(S.project);
  if (!p) return;
  if (trashed && !p.trashed) S.reload(); // restored: it was opened again, and its revisions start over
  trashed = p.trashed;
  projectButton.firstElementChild.textContent = projectButton.title = p.name;
  document.title = `${p.name} · bloodfg`;
});
watchOthers();

// ---------- go ----------
C.initCanvas(q('#stage'));
initImages(q('#stage'), { spot: C.dropSpot, middle: C.center });
initLayers(q('#layers'));
initComponents(q('#layers'));
initProps(q('#props'));
initAgent(q('#agent'));
initAttach(q('#stage'), addToChat);
setTool('select');
S.emit('status'); S.emit('viewport'); sheets();
S.start();
