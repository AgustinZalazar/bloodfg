// The layers that the person adds to the chat, to say "this one" to the agent. They stay there,
// whatever is selected afterwards, until the request is sent. Their numbers also show on the canvas.
import { state, on, emit, doc, selected, select, setView, notify, readOnly } from './store.js';
import { el, icon } from './dom.js';
import { reveal, selectionSpot } from './canvas.js';
import { RULER } from './render.js';

const MAX = 20;

/** The attached layers that the open document has, in order. */
export const attached = () => { const d = doc(); return d ? state.attached.map(id => d.tree.byId.get(id)).filter(Boolean) : []; };
/** What is selected and not in the chat yet. */
export const loose = () => selected().filter(n => !state.attached.includes(n.id));

/** Adds the selection to the chat. @returns {boolean} whether there was a selection */
export function attach() {
  const list = loose();
  if (!list.length) return !!selected().length;
  // What another view had and this one does not would only take room.
  const now = attached().map(n => n.id), room = MAX - now.length;
  if (list.length > room) notify(`En el chat entran hasta ${MAX} capas. Agrega el marco que las contiene.`, { bad: true });
  if (room > 0) { state.attached = [...now, ...list.slice(0, room).map(n => n.id)]; emit('attached'); }
  return true;
}
export function detach(id) { state.attached = id === undefined ? [] : state.attached.filter(x => x !== id); emit('attached'); }

function show(id) {
  const n = doc()?.resById.get(id);
  if (!n) return notify('Esa capa no está en lo que tienes abierto.');
  select([id]);
  reveal(n);
}
const number = (i, many) => many && el('i', { class: 'n', 'aria-hidden': 'true' }, String(i + 1));

/** In the composer: each one goes to its layer, and can be taken away. */
export const chips = () => attached().map((n, i, all) => el('span', { class: 'chip', 'data-id': n.id },
  el('button', { type: 'button', class: 'chip-name', title: `Ver «${n.name}»`, 'aria-label': `${all.length > 1 ? `${i + 1}, ` : ''}${n.name}, en el chat. Ver en el lienzo`, onclick: () => show(n.id) }, number(i, all.length > 1), el('span', {}, n.name)),
  el('button', { type: 'button', class: 'chip-off', title: 'Quitar del chat', 'aria-label': `Quitar «${n.name}» del chat`, onclick: () => detach(n.id) }, icon('close'))));

/** In a request that was sent. @param {{ id: string, name: string }[]} parts @param {string} [draft] */
export const sentChips = (parts, draft) => el('span', { class: 'chips' }, parts.map((p, i) => el('button', {
  type: 'button', class: 'chip chip-name', title: `Ver «${p.name}»`,
  async onclick() { if (!doc()?.tree.byId.has(p.id) && draft && draft !== state.view && state.drafts.some(d => d.id === draft)) await setView(draft); show(p.id); },
}, number(i, parts.length > 1), el('span', {}, p.name))));

/** The button beside the selection on the canvas. */
export function initAttach(stage, add) {
  const button = el('button', { type: 'button', id: 'attach', hidden: true, title: 'Agregar al chat (Mayús+A)', onclick: add }, icon('send'), 'Agregar al chat');
  stage.append(button);
  const place = () => {
    const s = selectionSpot(), w = stage.clientWidth, h = stage.clientHeight;
    button.hidden = !s || state.tool !== 'select' || !loose().length || s.x > w || s.y > h || s.x + s.w < RULER || s.y + s.h < RULER;
    if (button.hidden) return;
    const bw = button.offsetWidth, bh = button.offsetHeight, top = s.y - bh - 12, foot = h - bh - (readOnly() ? 64 : 12);
    // Above it; when it does not fit there, inside, so that it never covers the size that is written below.
    button.style.left = `${Math.round(Math.max(RULER + 8, Math.min(w - bw - 8, s.x + s.w - bw)))}px`;
    button.style.top = `${Math.round(Math.min(foot, top >= RULER + 4 ? top : Math.max(RULER, s.y) + 12))}px`;
  };
  on('painted attached tool', place);
}
