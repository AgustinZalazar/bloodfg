// Controls of the visual fields: icons. props.js builds the panel and lends its helpers.
import { el, popover, closePopover } from './dom.js';
import { ICON_PATHS } from './icons.js';

/** The sections for the current selection; `p` are the helpers of props.js. */
export function visualSections(p) {
  const isIcon = n => n.type === 'icon';
  return [
    p.some(isIcon) && p.section('Icono', iconField(p, isIcon),
      p.pair(p.plain('strokeW', 'Grosor', { what: 'Grosor de la línea, en una cuadrícula de 24', min: 0, step: 0.5, f: isIcon }), el('span'))),
  ];
}

function glyph(name) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  path.setAttribute('d', ICON_PATHS[name] ?? '');
  svg.append(path);
  return svg;
}

function iconField(p, f) {
  const get = () => p.shared(n => n.icon, f);
  const b = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-k': 'icon', onclick: () => pickIcon(b, get(), icon => p.set({ icon }, 'Icono', f)) });
  p.updates.push(() => {
    const v = get(), name = v === p.MIXED ? 'Varios' : v;
    b.replaceChildren(...(v === p.MIXED ? [] : [glyph(v)]), el('span', { class: 'value' }, name));
    b.setAttribute('aria-label', `Icono: ${name}`);
    b.disabled = p.locked();
  });
  return el('div', { class: 'field row' }, el('span', { class: 'label' }, 'Dibujo'), b);
}

/** Grid of icons with a search by name. */
export function pickIcon(anchor, value, onPick) {
  const search = el('input', { type: 'text', placeholder: 'Buscar por nombre (en inglés)', 'aria-label': 'Buscar un icono', autocomplete: 'off', spellcheck: false });
  const grid = el('div', { role: 'listbox', 'aria-label': 'Iconos', style: 'display:grid;grid-template-columns:repeat(7,32px);gap:2px;max-height:240px;overflow:auto;margin-top:8px' });
  const show = () => {
    const words = search.value.trim().toLowerCase().split(/\s+/), names = Object.keys(ICON_PATHS).filter(n => words.every(w => n.includes(w)));
    grid.replaceChildren(...(names.length ? names.map(n => el('button', {
      type: 'button', class: 'tool', role: 'option', title: n, 'aria-label': n, 'aria-selected': String(n === value),
      onclick() { closePopover(true); if (n !== value) onPick(n); },
    }, glyph(n))) : [el('p', { class: 'note', style: 'grid-column:1/-1' }, 'Ningún icono se llama así.')]));
  };
  search.addEventListener('input', show);
  search.addEventListener('keydown', e => { if (e.key === 'Enter') grid.querySelector('button')?.click(); });
  show();
  if (popover(anchor, el('div', { class: 'picker', role: 'dialog', 'aria-label': 'Elegir un icono' }, search, grid), { align: 'end' })) {
    search.focus();
    grid.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'center' });
  }
}
