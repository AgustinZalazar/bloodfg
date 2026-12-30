// The start screen: every project with its thumbnail, and the trash.
import { state, on, manage, notify, start, retry } from './store.js';
import { el, icon, menu, plural } from './dom.js';
import { thumbnail } from './thumbs.js';
import { addressOf, createProject, duplicateProject, eraseProject, renameProject, restoreProject, splitDialog, trashProject, when } from './projects.js';
import { toasts } from './toast.js';
import { openGuides } from './guides.js';

const q = s => document.querySelector(s);
const grid = q('#grid'), find = q('#find');
let place = location.hash === '#papelera' ? 'trash' : 'projects';
const cards = new Map(); // id -> { node, update }

// ---------- bar ----------
q('#theme').append(icon('theme'));
q('#guides').addEventListener('click', openGuides);
q('#new').prepend(icon('plus'));
q('#new').addEventListener('click', createProject);
const theme = q('#theme'), themes = window.bloodfgTheme;
theme.addEventListener('click', () => menu(theme, [['system', 'Como el sistema'], ['light', 'Claro'], ['dark', 'Oscuro']]
  .map(([id, label]) => ({ label, checked: themes.choice === id, run: () => themes.set(id) })), { align: 'end' }));
on('status', () => {
  document.body.dataset.status = state.status;
  q('#status').textContent = { online: 'Conectado', offline: 'Sin conexión', connecting: 'Conectando' }[state.status];
  draw();
});
toasts(q('#toast'));

// ---------- projects ----------
const all = trashed => [...state.projects.values()].filter(p => !!p.trashed === trashed).sort((a, b) => (trashed ? b.trashed - a.trashed : b.modified - a.modified));
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function draw() {
  const trash = place === 'trash', word = plain(find.value.trim());
  const list = all(trash), shown = word ? list.filter(p => plain(p.name).includes(word)) : list;
  tabs();
  q('#about').textContent = trash ? 'Aquí nada se borra solo. Restaura un proyecto o elimínalo para siempre.' : '';
  for (const [id, c] of cards) if (!shown.some(p => p.id === id)) { c.node.remove(); cards.delete(id); }
  shown.forEach((p, i) => {
    let c = cards.get(p.id);
    if (c && c.trash !== trash) { c.node.remove(); c = null; }
    if (!c) cards.set(p.id, c = card(p.id, trash));
    c.update(p);
    if (grid.children[i] !== c.node) {
      const had = c.node.contains(document.activeElement) && document.activeElement;
      grid.insertBefore(c.node, grid.children[i] || null);
      if (had) had.focus({ preventScroll: true }); // moving it took the focus away
    }
  });
  grid.hidden = !shown.length;
  nothing(list.length, shown.length, trash);
  hint();
}

function tabs() {
  const box = q('#places'), had = box.contains(document.activeElement);
  box.replaceChildren(...[['projects', 'Proyectos', false], ['trash', 'Papelera', true]].map(([id, label, trashed]) => el('button', {
    type: 'button', role: 'tab', class: 'place', 'aria-selected': String(place === id), 'aria-controls': 'grid', tabindex: place === id ? 0 : -1, onclick: () => go(id),
  }, label, el('span', { class: 'dim' }, all(trashed).length || ''))));
  if (had) box.querySelector('[aria-selected=true]').focus();
}
q('#places').addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(place === 'trash' ? 'projects' : 'trash'); } });
function go(id) {
  place = id;
  history.replaceState(null, '', id === 'trash' ? '#papelera' : '/');
  draw();
}
addEventListener('hashchange', () => { place = location.hash === '#papelera' ? 'trash' : 'projects'; draw(); });

function nothing(total, shown, trash) {
  const box = q('#nothing');
  box.hidden = !!shown || (!state.projectsReady && state.status === 'online');
  if (box.hidden) return;
  const say = (title, text, ...more) => box.replaceChildren(...[el('h2', {}, title), text && el('p', {}, text), ...more].filter(Boolean));
  if (!state.projectsReady) {
    if (state.status === 'connecting') { box.hidden = true; return; }
    return say('Sin conexión con el servidor', 'Comprueba que bloodfg está en marcha. Se conectará solo.', el('button', { type: 'button', class: 'quiet', onclick: retry }, 'Reintentar ahora'));
  }
  if (total) return say('Ningún proyecto se llama así', '', el('button', { type: 'button', class: 'quiet', onclick() { find.value = ''; draw(); find.focus(); } }, 'Borrar la búsqueda'));
  if (trash) return say('La papelera está vacía', '');
  say('Empieza tu primer proyecto', 'Dibuja tú, o descríbele a una IA lo que necesitas y míralo aparecer. Cada proyecto guarda sus pantallas, sus colores y sus imágenes.',
    el('button', { type: 'button', class: 'new', onclick: createProject }, icon('plus'), 'Proyecto nuevo'));
  box.prepend(el('div', { class: 'scene', 'aria-hidden': 'true' }, el('i', { class: 'page' }), el('i', { class: 'yours-now' }), el('i', { class: 'its-draft' })));
}

// ---------- one project ----------
function card(id, trash) {
  const shot = el(trash ? 'div' : 'a', { class: 'shot', ...(!trash && { href: addressOf(id) }) });
  const name = el('span', { class: 'card-name' }), sub = el('span', { class: 'card-sub dim' }), badges = el('div', { class: 'badges' });
  const more = el('button', { type: 'button', class: 'tool', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => options(more) }, icon('more'));
  const node = el('li', { class: trash ? 'project trashed' : 'project', 'data-id': id }, shot, badges,
    el('div', { class: 'card-foot' }, el('div', { class: 'card-text' }, name, sub),
      trash ? [el('button', { type: 'button', class: 'small', onclick: () => restoreProject(id) }, 'Restaurar'), el('button', { type: 'button', class: 'small', onclick: () => eraseProject(id) }, 'Eliminar…')] : more));
  if (!trash) node.addEventListener('contextmenu', e => { e.preventDefault(); options(more); });
  const options = anchor => {
    const p = state.projects.get(id);
    menu(anchor, [
      { label: 'Abrir', run: () => { location.href = addressOf(id); } },
      { label: 'Abrir en otra pestaña', run: () => window.open(addressOf(id)) }, '-',
      { label: 'Cambiar el nombre…', hint: 'F2', run: () => renameProject(id) },
      { label: 'Duplicar', disabled: !!p.problem, run: () => duplicateProject(id) },
      { label: 'Dividir en proyectos…', disabled: !!p.problem, run: () => split(id) }, '-',
      { label: 'Mover a la papelera…', hint: 'Supr', run: () => trashProject(id) },
    ], { align: 'end' });
  };
  let img = null, url = '', shown = '';
  const c = {
    node, trash, asked: '',
    update(p) {
      name.textContent = name.title = p.name;
      sub.textContent = p.problem ? 'No se puede abrir' : trash ? `Enviado ${when(p.trashed)}` : when(p.modified);
      sub.title = p.problem || new Date(p.modified).toLocaleString('es');
      node.classList.toggle('broken', !!p.problem);
      if (!trash) shot.setAttribute('aria-label', `${p.name}, ${sub.textContent}${p.working ? ', IA trabajando' : ''}`);
      more.setAttribute('aria-label', `Opciones de ${p.name}`);
      badges.replaceChildren(...[p.working > 0 && el('span', { class: 'badge working' }, 'IA trabajando'), p.drafts > 0 && !p.working && el('span', { class: 'badge draft' }, plural(p.drafts, 'borrador', 'borradores'))].filter(Boolean));
      if (p.thumb && p.thumb !== shown && (p.fresh || !shown)) c.show(`${addressOf(id)}/thumb?k=${p.thumb}`, p.thumb);
      else if (p.problem || !shown) c.blank(p);
      if (!p.fresh && !p.problem) watcher.observe(node);
    },
    show(src, key, mine) {
      shown = key;
      if (url) URL.revokeObjectURL(url);
      url = mine ? src : '';
      img ??= el('img', { alt: '', draggable: false, decoding: 'async' });
      img.src = src;
      if (img.parentNode !== shot) shot.replaceChildren(img);
    },
    blank(p, text) {
      if (p.problem) shot.replaceChildren(el('span', { class: 'shot-note' }, 'El archivo de este proyecto está dañado. No se ha tocado.'));
      else if (text) { img = null; shown = 'blank'; shot.replaceChildren(el('span', { class: 'shot-note' }, text)); }
    },
  };
  return c;
}

// ---------- thumbnails ----------
// The saved picture is shown at once, even if it is old. Only the cards in view are drawn again, one at a time.
let drawing = Promise.resolve();
const waiting = new Set(), last = new Map();
const watcher = new IntersectionObserver(list => {
  for (const { target, isIntersecting } of list) if (isIntersecting) { watcher.unobserve(target); refresh(target.dataset.id); }
}, { rootMargin: '200px' });
function refresh(id) {
  if (waiting.has(id)) return;
  waiting.add(id);
  // While someone works on it, it changes all the time.
  setTimeout(() => {
    drawing = drawing.then(async () => {
      waiting.delete(id);
      const p = state.projects.get(id);
      if (!p || p.fresh || !cards.has(id)) return;
      last.set(id, Date.now());
      const look = await manage({ cmd: 'look', id });
      if (!look.ok) return; // the server tells what is wrong with it
      const file = await thumbnail(id, look);
      const c = cards.get(id);
      if (!file) return c?.blank(p, 'Sin contenido todavía');
      c?.show(URL.createObjectURL(file), look.key, true);
      await fetch(`/api/thumb?p=${id}&k=${look.key}`, { method: 'POST', body: file });
    }).catch(e => console.warn('Thumbnail:', e.message));
  }, Math.max(0, (last.get(id) || 0) + 3000 - Date.now()));
}

// ---------- splitting the old document ----------
let hinted = null; // { id, groups }
const split = async id => { await splitDialog(id); hinted = null; hint(); };
function hint() {
  const box = q('#hint'), old = place === 'projects' && !find.value && [...state.projects.values()].find(p => p.imported && !p.trashed && !p.problem && !dismissed(p.id));
  if (old && hinted?.id !== old.id) {
    hinted = { id: old.id, groups: 0 };
    manage({ cmd: 'look', id: old.id }).then(r => { if (r.ok) { hinted.groups = new Set(r.screens.map(s => s.group)).size; hint(); } });
  }
  box.hidden = !old || hinted.groups < 2;
  if (box.hidden) return;
  box.replaceChildren(
    el('p', {}, el('strong', {}, `«${old.name}» parece reunir ${hinted.groups} diseños distintos.`), ' Puedes dar a cada uno su proyecto.'),
    el('button', { type: 'button', class: 'accept', onclick: () => split(old.id) }, 'Dividir…'),
    el('button', { type: 'button', class: 'quiet', onclick() { try { localStorage.setItem(`bloodfg.joined.${old.id}`, '1'); } catch { /* private mode */ } hinted = null; gone.add(old.id); hint(); } }, 'Dejarlo así'));
}
const gone = new Set();
const dismissed = id => { try { return gone.has(id) || !!localStorage.getItem(`bloodfg.joined.${id}`); } catch { return gone.has(id); } };

// ---------- keyboard ----------
find.addEventListener('input', draw);
find.addEventListener('keydown', e => {
  if (e.key === 'Escape' && find.value) { find.value = ''; draw(); }
  if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); grid.querySelector('a, button')?.focus(); }
});
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input') || document.querySelector('dialog[open], .popover')) return;
  if (e.key === '/') { e.preventDefault(); return find.focus(); }
  if (e.key.toLowerCase() === 'n') { e.preventDefault(); return createProject(); }
  const at = e.target.closest('.project');
  if (!at) return;
  const id = at.dataset.id;
  if (e.key === 'F2' && place === 'projects') { e.preventDefault(); return renameProject(id); }
  if (e.key === 'Delete') { e.preventDefault(); return place === 'trash' ? eraseProject(id) : trashProject(id); }
  const list = [...grid.children], i = list.indexOf(at), wide = list.filter(c => c.offsetTop === list[0].offsetTop).length;
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + wide, ArrowUp: i - wide, Home: 0, End: list.length - 1 }[e.key];
  if (to === undefined || !list[to]) return;
  e.preventDefault();
  list[to].querySelector('a, button').focus();
});

// ---------- go ----------
on('projects', draw);
setInterval(() => { if (!document.hidden) draw(); }, 60_000);
if (location.search === '?falta') { history.replaceState(null, '', '/'); notify('Ese proyecto ya no existe.', { bad: true }); }
draw();
start();
