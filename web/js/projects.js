// What can be done with projects, for the start screen and for the editor: menus and dialogs.
import { state, on, doc, readOnly, project, manage, notify, fail, rootsSelected } from './store.js';
import { chain } from './tree.js';
import { el, icon, menu, plural } from './dom.js';
import { paintScreens, visibleScreens } from './thumbs.js';

export const addressOf = id => `/p/${id}`;
export const nameOf = id => state.projects.get(id)?.name ?? '';
export const recent = () => [...state.projects.values()].filter(p => !p.trashed).sort((a, b) => b.modified - a.modified);

const DAY = 86_400_000, long = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long' }), withYear = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });
export function when(t) {
  const s = (Date.now() - t) / 1000, midnight = new Date().setHours(0, 0, 0, 0);
  if (!t) return '';
  if (s < 60) return 'ahora mismo';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (t >= midnight) return `hace ${Math.floor(s / 3600)} h`;
  if (t >= midnight - DAY) return 'ayer';
  if (t >= midnight - 6 * DAY) return `hace ${Math.ceil((midnight - t) / DAY)} días`;
  return (new Date(t).getFullYear() === new Date().getFullYear() ? long : withYear).format(t);
}

/** Runs it and tells what went wrong. @returns the response, or null */
async function act(req) {
  const r = await manage(req);
  if (r.ok) return r;
  fail(r.error);
  return null;
}

// ---------- dialogs ----------
function open(cls, title, body, foot, { onClose } = {}) {
  const d = el('dialog', { class: `project-dialog ${cls}`, 'aria-labelledby': 'dialog-title' },
    el('header', {}, el('h2', { id: 'dialog-title' }, title), el('button', { type: 'button', class: 'tool', 'aria-label': 'Cerrar', onclick: () => d.close() }, icon('close'))),
    el('div', { class: 'dialog-body' }, body), el('footer', {}, foot));
  d.addEventListener('close', () => { d.remove(); onClose?.(); });
  d.addEventListener('pointerdown', e => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  return d;
}

/** Asks before something that cannot be taken back at once. Resolves to true or false. */
export function confirmed({ title, text, action, danger }) {
  return new Promise(done => {
    let yes = false;
    const d = open('confirm', title, [].concat(text).filter(Boolean).map(t => el('p', {}, t)), [
      el('button', { type: 'button', class: 'quiet', autofocus: true, onclick: () => d.close() }, 'Cancelar'),
      el('button', { type: 'button', class: danger ? 'danger' : 'accept', onclick() { yes = true; d.close(); } }, action)], { onClose: () => done(yes) });
  });
}

/** Asks for a name. Resolves to it, or null. */
function askName(title, value, action) {
  return new Promise(done => {
    let name = null;
    const input = el('input', { value, 'aria-label': 'Nombre del proyecto', maxLength: 80, placeholder: 'Nombre del proyecto' });
    const ok = () => { name = input.value.trim() || value; d.close(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok(); } });
    const d = open('confirm', title, input, [
      el('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, 'Cancelar'),
      el('button', { type: 'button', class: 'accept', onclick: ok }, action)], { onClose: () => done(name) });
    input.focus(); input.select();
  });
}

// ---------- actions ----------
export async function createProject() {
  const name = await askName('Proyecto nuevo', 'Sin título', 'Crear');
  const r = name && await act({ cmd: 'create', name });
  if (r) location.href = addressOf(r.project.id);
}
export async function renameProject(id) {
  const name = await askName('Cambiar el nombre', nameOf(id), 'Guardar');
  if (name && name !== nameOf(id)) await act({ cmd: 'rename', id, name });
}
export async function duplicateProject(id) {
  const { drafts, name } = state.projects.get(id);
  const r = await act({ cmd: 'duplicate', id });
  if (r) notify(`«${name}» duplicado.${drafts ? ' Los borradores abiertos no se copian.' : ''}`, { action: 'Abrir', run: () => { location.href = addressOf(r.project.id); } });
  return r?.project.id;
}
const lostDrafts = p => [
  p.drafts > 0 && `${p.drafts === 1 ? 'Se perderá el borrador que tiene abierto: solo existe' : `Se perderán los ${p.drafts} borradores que tiene abiertos: solo existen`} mientras el proyecto está abierto.`,
  p.working > 0 && 'La IA que está trabajando en él se detendrá.'];
export async function trashProject(id) {
  const p = state.projects.get(id);
  if (!await confirmed({ title: `¿Mover «${p.name}» a la papelera?`, text: [...lostDrafts(p), 'Podrás restaurarlo cuando quieras.'], action: 'Mover a la papelera', danger: true })) return false;
  const r = await act({ cmd: 'trash', id, drafts: p.drafts });
  if (r) notify(`«${p.name}» está en la papelera.`, { action: 'Deshacer', run: () => act({ cmd: 'restore', id }) });
  return !!r;
}
export const restoreProject = id => act({ cmd: 'restore', id });
export async function eraseProject(id) {
  const { name } = state.projects.get(id);
  if (!await confirmed({ title: `¿Eliminar «${name}» para siempre?`, text: 'Se borrará del disco con sus imágenes. No se puede deshacer ni recuperar.', action: 'Eliminar para siempre', danger: true })) return;
  if (await act({ cmd: 'erase', id })) notify(`«${name}» se ha eliminado.`);
}

// ---------- the editor ----------
/** Top-level layers of what is selected. */
const screensSelected = () => { const d = doc(); return d && !readOnly() ? [...new Set(rootsSelected().map(id => chain(d.tree, id)[0]))] : []; };

/** Items of the menu with the name of the project. */
export function editorMenu({ online, before }) {
  const others = recent().filter(p => p.id !== project), sent = screensSelected();
  const ready = run => async () => { if (online()) { await before(); run(); } };
  return [
    ...others.slice(0, 7).map(p => ({ label: p.name, hint: p.working ? 'IA trabajando' : '', run: () => { location.href = addressOf(p.id); } })),
    others.length > 0 && '-',
    { label: 'Todos los proyectos', run: () => { location.href = '/'; } },
    { label: 'Proyecto nuevo…', run: createProject },
    '-',
    { label: 'Cambiar el nombre…', run: () => renameProject(project) },
    { label: 'Duplicar', run: () => duplicateProject(project) },
    { label: sent.length > 1 ? `Enviar ${sent.length} pantallas a otro proyecto…` : 'Enviar la pantalla a otro proyecto…', disabled: !sent.length, run: ready(() => sendDialog(sent)) },
    { label: 'Dividir en proyectos…', disabled: !(state.docs.main?.tree.kids.get('').length > 1), run: ready(() => splitDialog(project)) },
    '-',
    { label: 'Mover a la papelera…', run: async () => { if (await trashProject(project)) location.href = '/'; } },
  ].filter(Boolean);
}

/** Button of the properties panel, there when a whole screen is selected. */
export function sendButton(updates) {
  const b = el('button', { type: 'button', class: 'tool send-out', 'data-k': 'send-out', 'aria-label': 'Enviar a otro proyecto', title: 'Enviar a otro proyecto…', onclick: () => sendDialog(screensSelected()) }, icon('out'));
  updates.push(() => {
    b.hidden = !rootsSelected().length || rootsSelected().some(id => doc().tree.byId.get(id).parent);
    b.disabled = readOnly() || state.status !== 'online';
  });
  return b;
}

/** Tells when the AI of another project ends. */
export function watchOthers() {
  const busy = new Map();
  on('projects', () => {
    for (const p of state.projects.values()) {
      if (busy.get(p.id) > 0 && !p.working && p.id !== project && !p.trashed) notify(`La IA ha terminado en «${p.name}».`, { action: 'Ver', run: () => { location.href = addressOf(p.id); } });
      busy.set(p.id, p.working);
    }
  });
}

// ---------- sending screens ----------
const conflictNote = p => p?.drafts > 0 && el('p', { class: 'note' }, `Hay ${plural(p.drafts, 'borrador abierto', 'borradores abiertos')}. Si cambian estas pantallas, ya no se podrán aceptar: acéptalos antes.`);

/** From the editor: some screens of this project to another one. */
export async function sendDialog(ids) {
  if (!ids.length) return;
  const look = { nodes: doc().nodes, res: doc().res }, names = ids.map(id => doc().tree.byId.get(id).name);
  let move = true, to = '';
  const shown = visibleScreens(look, ids);
  const canvas = el('canvas', { class: 'strip', 'aria-hidden': 'true' });
  const name = el('input', { value: names[0], maxLength: 80, 'aria-label': 'Nombre del proyecto nuevo' });
  const note = el('p', { class: 'note' }), drafts = conflictNote(state.projects.get(project));
  const modes = [[true, 'Mover'], [false, 'Copiar']].map(([v, label]) => el('button', { type: 'button', onclick() { move = v; paint(); } }, label));
  const option = (id, ...kids) => el('label', { class: 'target' }, el('input', { type: 'radio', name: 'target', value: id, checked: id === to, onchange() { to = id; paint(); if (!id) name.focus(); } }), kids);
  const list = el('div', { class: 'targets', role: 'radiogroup', 'aria-label': 'Proyecto de destino' },
    option('', el('span', { class: 'mini new' }, icon('plus')), name),
    recent().filter(p => p.id !== project && !p.problem).map(p => option(p.id, el('span', { class: 'mini' }, p.thumb && el('img', { src: `${addressOf(p.id)}/thumb?k=${p.thumb}`, alt: '' })), el('span', { class: 'target-name' }, p.name), el('span', { class: 'dim' }, when(p.modified)))));
  name.addEventListener('focus', () => { if (to) { to = ''; list.querySelector('input').checked = true; paint(); } });
  name.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } });
  const button = el('button', { type: 'button', class: 'accept', onclick: go });
  function paint() {
    modes.forEach((b, i) => b.setAttribute('aria-pressed', String(move === !i)));
    note.textContent = move ? `Con sus colores y sus imágenes. Si te arrepientes, Ctrl+Z en «${nameOf(project)}» la${ids.length > 1 ? 's' : ''} devuelve.` : `También se queda${ids.length > 1 ? 'n' : ''} en este proyecto. Desde entonces, cada copia va por su lado.`;
    button.textContent = move ? 'Mover' : 'Copiar';
    if (drafts) drafts.hidden = !move;
  }
  const d = open('send', ids.length > 1 ? `Enviar ${ids.length} pantallas` : `Enviar «${names[0]}»`, [
    shown.length > 0 && canvas, el('div', { class: 'segments' }, modes), note, drafts, el('h3', {}, 'Destino'), list],
  [el('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, 'Cancelar'), button]);
  paint();
  name.focus(); name.select();
  if (shown.length) paintScreens(canvas, project, look, { W: canvas.clientWidth, H: canvas.clientHeight, only: ids });

  async function go() {
    if (button.disabled) return;
    button.disabled = true;
    const r = await act({ cmd: 'transfer', from: project, nodes: ids, move, ...(to ? { to } : { name: name.value.trim() || names[0] }) });
    button.disabled = false;
    if (!r) return;
    d.close();
    const what = ids.length > 1 ? `${ids.length} pantallas` : `«${names[0]}»`;
    const more = [
      r.components && `Con ${plural(r.components, 'componente que usa', 'componentes que usa')}.`,
      r.kept && `${plural(r.kept, 'componente sigue', 'componentes siguen')} también aquí, porque se usa en otras pantallas.`,
      r.detached && `Aquí, ${plural(r.detached, 'instancia ha pasado a ser una capa normal', 'instancias han pasado a ser capas normales')}, porque su componente se ha ido.`,
    ].filter(Boolean).map(x => ` ${x}`).join('');
    if (move && !r.moved && r.kept < ids.length) return notify(`${what}: copiado a «${r.project.name}», pero no se pudo quitar de aquí.`, { bad: true });
    notify(`${what}: ${move ? 'movido' : 'copiado'} a «${r.project.name}».${more}`, { action: 'Abrir', run: () => { location.href = addressOf(r.project.id); } });
  }
}

/** All the screens of a project in groups, each of which becomes a project. Starts from the ones that share colors or images. Resolves when it closes. */
export async function splitDialog(id) {
  const look = await act({ cmd: 'look', id });
  if (!look) return;
  const from = nameOf(id), byGroup = new Map();
  for (const s of look.screens) byGroup.set(s.group, [...(byGroup.get(s.group) || []), s]);
  /** The first one stays. */
  let groups = [...byGroup.values()].map((screens, i) => ({ name: i ? screens[0].name : from, screens }));
  const pictures = new Map(), body = el('div', { class: 'groups' }), status = el('span', { role: 'status', class: 'dim' });
  const button = el('button', { type: 'button', class: 'accept', onclick: go });
  let working = false, focus = null;

  function tile(s, g) {
    if (!pictures.has(s.id)) {
      const c = el('canvas', { 'aria-hidden': 'true' });
      pictures.set(s.id, c);
      paintScreens(c, id, look, { W: 132, H: 100, only: [s.id] }).catch(() => {});
    }
    const b = el('button', { type: 'button', class: 'screen', 'data-id': s.id, 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: `${s.name}: elegir su proyecto`, disabled: working }, pictures.get(s.id), el('span', {}, s.name));
    b.addEventListener('click', () => menu(b, groups.map((x, i) => ({ label: x.name.trim() || 'Sin título', checked: x === g, run: () => put(s, g, x) }))
      .concat({ label: 'A otro proyecto nuevo', checked: false, run: () => put(s, g, null) })));
    return b;
  }
  function put(s, g, to) {
    if (to === g) return;
    g.screens = g.screens.filter(x => x !== s);
    if (to) to.screens.push(s); else groups.push({ name: s.name, screens: [s] });
    groups = groups.filter((x, i) => !i || x.screens.length);
    focus = s.id;
    paint();
  }
  function paint() {
    const news = groups.length - 1;
    body.replaceChildren(...groups.map((g, i) => el('section', { class: i ? 'group-card' : 'group-card stays' },
      el('header', {}, el('input', { value: g.name, maxLength: 80, 'aria-label': i ? 'Nombre del proyecto nuevo' : 'Nombre de este proyecto', disabled: working, oninput() { g.name = this.value; } }),
        el('span', { class: 'dim' }, i ? 'nuevo' : 'este proyecto')),
      el('div', { class: 'screens' }, g.screens.map(s => tile(s, g))))));
    button.textContent = news > 1 ? `Crear ${news} proyectos` : 'Crear 1 proyecto';
    button.disabled = working || !news;
    each.disabled = none.disabled = working;
    if (focus) body.querySelector(`[data-id="${focus}"]`)?.focus();
    focus = null;
  }
  const each = el('button', { type: 'button', class: 'small', onclick() { groups = look.screens.map((s, i) => ({ name: i ? s.name : from, screens: [s] })); paint(); } }, 'Cada pantalla por separado');
  const none = el('button', { type: 'button', class: 'small', onclick() { groups = [{ name: from, screens: [...look.screens] }]; paint(); } }, 'Todas juntas');
  const d = open('split', `Dividir «${from}»`, [
    el('p', { class: 'note' }, groups.length > 1 ? 'Cada grupo será un proyecto: van juntas las pantallas que comparten colores o imágenes. Toca una para llevarla a otro grupo.' : 'Todas las pantallas comparten colores, así que parecen del mismo diseño. Toca una para llevarla a otro proyecto.'),
    conflictNote(state.projects.get(id)), el('div', { class: 'split-tools' }, each, none), body],
  [status, el('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, 'Cancelar'), button]);
  d.addEventListener('cancel', e => { if (working) e.preventDefault(); });
  const closed = new Promise(done => d.addEventListener('close', done));
  paint();
  return closed;

  async function go() {
    working = true;
    const todo = groups.slice(1), done = [];
    paint();
    for (const g of todo) {
      status.textContent = `Creando «${g.name.trim() || 'Sin título'}»…`;
      const r = await act({ cmd: 'transfer', from: id, nodes: g.screens.map(s => s.id), name: g.name, move: true });
      if (!r) break;
      done.push(r.project);
      groups = groups.filter(x => x !== g);
      if (!r.moved && r.kept < g.screens.length) { notify(`«${r.project.name}» se ha creado, pero sus pantallas siguen también en «${from}».`, { bad: true }); break; }
    }
    working = false;
    if (done.length < todo.length) { status.textContent = done.length ? `${plural(done.length, 'proyecto creado', 'proyectos creados')}. Lo demás sigue en su sitio.` : ''; return paint(); }
    const kept = groups[0].name.trim();
    if (kept && kept !== from) await act({ cmd: 'rename', id, name: kept });
    d.close();
    notify(done.length > 1 ? `Se han creado ${done.length} proyectos.` : `Se ha creado «${done[0].name}».`, project ? { action: 'Ver los proyectos', run: () => { location.href = '/'; } } : {});
  }
}
