// Controls of the visual fields: fonts, images, gradients, shadows and icons. props.js builds the panel and lends its helpers.
import { el, menu, popover, closePopover } from './dom.js';
import { doc, state } from './store.js';
import { picker, swatch } from './picker.js';
import { FONTS } from './fonts.js';
import { chooseFile, upload } from './images.js';
import { ICON_PATHS } from './icons.js';

/** The sections for the current selection; `p` are the helpers of props.js. */
export function visualSections(p) {
  const isIcon = n => n.type === 'icon', isShape = n => ['frame', 'rect', 'ellipse'].includes(n.type);
  return [
    p.some(isShape) && p.section('Efectos', imageField(p, isShape), gradientField(p, isShape), shadowField(p, isShape)),
    p.some(isIcon) && p.section('Icono', iconField(p, isIcon),
      p.pair(p.plain('strokeW', 'Grosor', { what: 'Grosor de la línea, en una cuadrícula de 24', min: 0, step: 0.5, f: isIcon }), el('span'))),
  ];
}

// Both effects are short texts: "135 $a #ffffff@80" and "x y blur spread color, ...".
const words = s => (s ? s.split(' ') : []);
const splitStop = s => { const [color, at] = s.split('@'); return { color, at }; };

/** A color button inside an effect. `get` returns the color as written, `put` receives the new one. */
function colorButton(p, label, k, get, put) {
  const b = el('button', { type: 'button', class: 'select color', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-k': k, onclick: () =>
    picker(b, { title: label, value: get(), hex: p.real(get()), tokens: doc().tokens, onPick: c => c !== get() && put(c) }) });
  const paint = () => {
    const v = get(), token = v[0] === '$';
    b.replaceChildren(swatch(p.real(v)), el('span', { class: token ? 'token' : 'value' }, token ? v.slice(1) : v));
    b.setAttribute('aria-label', `${label}: ${v}`);
    b.disabled = p.locked();
  };
  return { row: el('div', { class: 'field row' }, el('span', { class: 'label' }, label), b), paint };
}

/** One effect: a menu of ready-made values and, below it, the controls of the current one. */
function effect(p, f, { k, label, options, title, parts }) {
  const get = () => p.shared(n => n[k], f), save = v => p.set({ [k]: v }, label, f);
  const b = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-k': k, onclick: () =>
    menu(b, options().map(([name, v]) => ({ label: name, checked: get() === v, run: () => save(v) }))) });
  const body = el('div', { style: 'display:grid;gap:8px' });
  let shape = null, paints = [];
  p.updates.push(() => {
    const v = get(), mixed = v === p.MIXED || v === undefined;
    b.textContent = mixed ? 'Varios' : v ? title(v) : 'Sin efecto';
    b.setAttribute('aria-label', `${label}: ${b.textContent}`);
    b.disabled = p.locked();
    const now = mixed || !v ? '' : String(parts.size(v));
    if (now !== shape) {
      shape = now;
      const made = now ? parts.build(() => { const x = get(); return typeof x === 'string' && x ? x : v; }, x => { const old = get(); if (typeof old === 'string' && old) save(x); }) : { rows: [], paints: [] };
      paints = made.paints;
      body.replaceChildren(...made.rows);
      body.style.display = now ? 'grid' : 'none';
    }
    paints.forEach(q => q());
  });
  return [el('div', { class: 'field row' }, el('span', { class: 'label' }, label), b), body];
}

/** A number inside an effect. */
export function amount(p, k, label, get, put, { min = -1000, max = 1000 } = {}) {
  const input = el('input', { 'data-k': k, inputMode: 'decimal', autocomplete: 'off', 'aria-label': label });
  // What was typed belongs to the layers that were selected then: it is never saved in others.
  const owners = () => [...state.selection].join();
  let typed = null;
  const write = () => { typed = null; input.value = String(get()).replace('.', ','); };
  const save = () => {
    if (typed === null || typed !== owners()) return;
    typed = null;
    const v = parseFloat(input.value.replace(',', '.')); if (Number.isFinite(v) && v !== get()) put(Math.min(max, Math.max(min, Math.round(v * 100) / 100)));
  };
  input.addEventListener('input', () => { typed = owners(); });
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { save(); input.select(); }
    if (e.key === 'Escape') { write(); input.blur(); e.stopPropagation(); }
  });
  return { row: el('div', { class: 'field num' }, el('label', {}, label), input), paint: () => { if (typed === null || typed !== owners()) write(); input.disabled = p.locked(); } };
}

function gradientField(p, f) {
  const change = (get, save, at, v) => { const w = words(get()); w[at] = v; save(w.join(' ')); };
  const base = () => { const v = p.shared(n => n.fill, f); return typeof v === 'string' && v ? v : '#4f46e5'; };
  return effect(p, f, {
    k: 'gradient', label: 'Degradado', title: v => `${words(v)[0]}°, ${words(v).length - 1} colores`,
    options: () => [['Sin efecto', ''], ['Hacia abajo', `180 ${base()} #0ea5e9`], ['Hacia la derecha', `90 ${base()} #0ea5e9`], ['En diagonal', `135 ${base()} #0ea5e9`]],
    parts: {
      size: v => words(v).length,
      build(get, save) {
        const angle = amount(p, 'gradient-angle', 'Ángulo', () => Number(words(get())[0]), v => change(get, save, 0, v), { min: -360, max: 360 });
        const stops = words(get()).slice(1).map((_, i) => {
          const stop = () => splitStop(words(get())[i + 1] ?? '#000000');
          return colorButton(p, `Color ${i + 1}`, `gradient-${i}`, () => stop().color, c => change(get, save, i + 1, stop().at === undefined ? c : `${c}@${stop().at}`));
        });
        return { rows: [p.pair(angle.row, el('span')), ...stops.map(s => s.row)], paints: [angle.paint, ...stops.map(s => s.paint)] };
      },
    },
  });
}

/** The picture of a shape: choosing a file, how it fills the box, taking it out. */
function imageField(p, f) {
  const get = () => p.shared(n => n.image, f), fit = () => p.shared(n => n.fit, f);
  const pick = async () => { const file = await chooseFile(), im = file && await upload(file); if (im) p.set({ image: im.id }, 'Imagen', f); };
  const b = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-k': 'image', onclick: () => {
    if (get() === '') return pick();
    menu(b, [{ label: 'Cambiar imagen…', run: pick }, ...[['Llenar y recortar', 'cover'], ['Mostrar entera', 'contain']].map(([label, v]) => ({ label, checked: fit() === v, run: () => p.set({ fit: v }, 'Encaje', f) })), { label: 'Quitar imagen', run: () => p.set({ image: '' }, 'Quitar imagen', f) }]);
  } });
  p.updates.push(() => {
    const v = get();
    b.textContent = v === p.MIXED ? 'Varias' : !v ? 'Elegir…' : fit() === 'contain' ? 'Entera' : fit() === 'cover' ? 'Recortada' : 'Varios';
    b.setAttribute('aria-label', `Imagen: ${b.textContent}`);
    b.disabled = p.locked();
  });
  return el('div', { class: 'field row' }, el('span', { class: 'label' }, 'Imagen'), b);
}

/** The font of the texts. */
export function fontField(p, f) {
  const get = () => p.shared(n => n.font, f);
  const b = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-k': 'font', onclick: () =>
    menu(b, [{ name: '' }, ...FONTS].map(({ name }) => ({ label: name || 'Arial', checked: get() === name, run: () => p.set({ font: name }, 'Fuente', f) }))) });
  p.updates.push(() => {
    const v = get();
    b.textContent = v === p.MIXED ? 'Varias' : v || 'Arial';
    b.setAttribute('aria-label', `Fuente: ${b.textContent}`);
    b.disabled = p.locked();
  });
  return el('div', { class: 'field row' }, el('span', { class: 'label' }, 'Fuente'), b);
}

const SHADOWS = [['Sin efecto', ''], ['Suave', '0 1 3 0 #0f172a1f'], ['Media', '0 1 3 0 #0f172a14, 0 8 24 -6 #0f172a29'], ['Alta', '0 24 60 -12 #0f172a52']];
function shadowField(p, f) {
  // The controls change the last shadow of the list, which is the large one.
  const last = get => get().split(', ').at(-1).split(' ');
  const change = (get, save, at, v) => { const all = get().split(', '), w = all.at(-1).split(' '); w[at] = v; all[all.length - 1] = w.join(' '); save(all.join(', ')); };
  return effect(p, f, {
    k: 'shadow', label: 'Sombra', options: () => SHADOWS, title: v => SHADOWS.find(s => s[1] === v)?.[0] ?? 'A medida',
    parts: {
      size: () => 1,
      build(get, save) {
        const n = [['X', 0], ['Y', 1], ['Difuso', 2, { min: 0 }], ['Extra', 3]].map(([label, at, limits]) => amount(p, `shadow-${at}`, label, () => Number(last(get)[at]), v => change(get, save, at, v), limits));
        const c = colorButton(p, 'Tono', 'shadow-color', () => last(get)[4], v => change(get, save, 4, v));
        return { rows: [p.pair(n[0].row, n[1].row), p.pair(n[2].row, n[3].row), c.row], paints: [...n.map(x => x.paint), c.paint] };
      },
    },
  });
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
  const grid = el('div', { role: 'listbox', 'aria-label': 'Iconos', style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(30px,1fr));gap:2px;max-height:240px;overflow:hidden auto;margin-top:8px' });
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
