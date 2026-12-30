// Properties panel. Controls are built once per kind of selection and then only updated,
// so typing is never interrupted by a change that comes from elsewhere.
import { state, on, doc, readOnly, selected, apply, commit, emit, notify } from './store.js';
import { isAuto, inAuto, freezeLayoutOps } from './tree.js';
import { round2 } from './geometry.js';
import { el, icon, menu, TYPE, plural } from './dom.js';
import { picker, swatch } from './picker.js';
import { componentSection } from './components.js';
import { fontField, visualSections } from './props-visual.js';
import { motionSection } from './props-motion.js';
import { sendButton } from './projects.js';

const MIXED = Symbol('mixed');
let host, updates = [], shape = null, uid = 0;

export function initProps(node) {
  host = node;
  on('doc selection view status', render);
}

const nodesFor = f => (f ? selected().filter(f) : selected());
function shared(get, f) {
  const list = nodesFor(f);
  if (!list.length) return undefined;
  const v = get(list[0]);
  return list.every(n => get(n) === v) ? v : MIXED;
}
const res = n => doc().resById.get(n.id);
const locked = () => readOnly() || state.status !== 'online';

/** `props` is the change, or a function of each node. Nodes already like that are left alone. */
function set(props, label, f) {
  const ops = nodesFor(f).map(n => ({ op: 'update', id: n.id, set: typeof props === 'function' ? props(n) : props }))
    .filter(o => o.set && Object.entries(o.set).some(([k, v]) => doc().tree.byId.get(o.id)[k] !== v));
  return commit(ops, label);
}
function tryOut(f, props) {
  state.preview = new Map(props ? nodesFor(f).map(n => [n.id, props]) : []);
  emit('paint');
}

// ---------- which panel ----------
function render() {
  const d = doc();
  if (!d) { host.replaceChildren(); shape = null; return; }
  const list = selected();
  const kinds = [...new Set(list.map(n => [n.type, isAuto(n), inAuto(d.tree, n.id)].join('/')))].sort().join();
  const key = [state.view, Math.min(list.length, 2), kinds].join('|');
  if (key !== shape) {
    shape = key; updates = [];
    const active = document.activeElement, had = host.contains(active) && active.dataset.k;
    host.replaceChildren(...(list.length ? nodePanel(list) : documentPanel()));
    if (had) host.querySelector(`[data-k="${had}"]`)?.focus();
  }
  updates.forEach(u => u());
}

const section = (title, ...kids) => el('section', { class: 'group' }, title && el('h3', {}, title), ...kids);
const pair = (...kids) => el('div', { class: 'pair' }, ...kids);
const sized = (...kids) => el('div', { class: 'sized' }, ...kids);

function nodePanel(list) {
  const d = doc(), types = new Set(list.map(n => n.type)), one = list.length === 1;
  const isText = n => n.type === 'text', isFrame = n => n.type === 'frame', isBox = n => isFrame(n) || n.type === 'rect';
  const notText = n => !isText(n) && n.type !== 'icon', canHug = n => isText(n) || isAuto(n);
  const canFill = n => inAuto(doc().tree, n.id), placed = n => !canFill(n);
  const some = f => list.some(f), all = f => list.every(f);
  const sizes = () => [
    { v: 'fixed', label: 'Fijo', title: 'Medida fija' },
    { v: 'hug', label: 'Ajustar', title: 'Ajustar al contenido', off: !all(canHug) },
    { v: 'fill', label: 'Llenar', title: 'Llenar el espacio disponible', off: !all(canFill) },
  ];
  const size = (dim, k, label, what) => number({
    k: dim, label, what, min: 0, get: n => round2(res(n)?.[dim] ?? n[dim]), make: v => ({ [dim]: v, [k]: 'fixed' }),
  });
  const plain = (k, label, extra = {}) => number({ k, label, get: n => n[k], make: v => ({ [k]: v }), ...extra });

  const panel = [
    el('header', { class: 'who' },
      icon(types.size === 1 ? list[0].type : 'several'),
      one ? textField({ k: 'name', label: 'Nombre', make: v => v.trim() && { name: v.trim() }, bare: true }) : countTitle(),
      sendButton(updates), visibleButton()),
    componentSection({ section, updates, locked }),
    section('Posición y tamaño',
      some(placed)
        ? pair(plain('x', 'X', { f: placed }), plain('y', 'Y', { f: placed }))
        : el('p', { class: 'note' }, 'El marco que la contiene decide su posición. Arrástrala o usa las flechas para cambiar el orden.'),
      some(n => canHug(n) || canFill(n))
        ? [sized(size('w', 'sizeW', 'Ancho'), choice({ k: 'sizeW', label: 'Modo del ancho', bare: true, options: sizes(), run: sizing('sizeW', 'w') })),
          sized(size('h', 'sizeH', 'Alto'), choice({ k: 'sizeH', label: 'Modo del alto', bare: true, options: sizes(), run: sizing('sizeH', 'h') }))]
        : pair(size('w', 'sizeW', 'Ancho'), size('h', 'sizeH', 'Alto')),
      pair(
        number({ k: 'opacity', label: 'Opacidad', min: 0, max: 100, unit: '%', get: n => round2(n.opacity * 100), make: v => ({ opacity: v / 100 }), preview: v => ({ opacity: v / 100 }) }),
        some(isBox) ? plain('radius', 'Radio', { min: 0, f: isBox }) : el('span'))),
    some(isFrame) && section('Disposición',
      choice({
        k: 'layout', label: 'Hijos', f: isFrame, run: setLayout,
        options: [{ v: 'none', label: 'Libre' }, { v: 'row', label: 'Fila', icon: 'row' }, { v: 'col', label: 'Pila', title: 'Columna', icon: 'col' }],
      }),
      some(isAuto) && [
        choice({ k: 'justify', label: 'Reparto', title: 'Reparto en el eje principal', f: isAuto, glyph: 'justify', options: [{ v: 'start', label: 'Inicio' }, { v: 'center', label: 'Centro' }, { v: 'end', label: 'Final' }, { v: 'between', label: 'Abrir', title: 'Repartir el espacio entre los hijos' }] }),
        choice({ k: 'align', label: 'Cruce', title: 'Alineación en el eje transversal', f: isAuto, glyph: 'align', options: [{ v: 'start', label: 'Inicio' }, { v: 'center', label: 'Centro' }, { v: 'end', label: 'Final' }] }),
        pair(plain('gap', 'Espacio', { what: 'Espacio entre hijos', min: 0, f: isAuto }), el('span')),
        pair(
          plain('padX', 'Margen X', { what: 'Margen interior horizontal', min: 0, f: isAuto }),
          plain('padY', 'Margen Y', { what: 'Margen interior vertical', min: 0, f: isAuto }))],
      check({ k: 'clip', label: 'Recortar lo que sobresale', f: isFrame })),
    some(isText) && section('Texto',
      one && textField({ k: 'text', label: 'Contenido', make: v => ({ text: v }), multi: true }),
      pair(
        plain('fontSize', 'Cuerpo', { min: 1, f: isText }),
        plain('lineHeight', 'Interlínea', { min: 0.1, step: 0.1, f: isText })),
      fontField({ shared, set, locked, updates, MIXED }, isText),
      weight(isText),
      choice({ k: 'textAlign', label: 'Alinear', f: isText, glyph: 'text', options: [{ v: 'left', label: 'Izq.', title: 'Izquierda' }, { v: 'center', label: 'Centro' }, { v: 'right', label: 'Der.', title: 'Derecha' }] })),
    section('Color',
      color({ k: 'fill', label: types.size === 1 && (types.has('text') || types.has('icon')) ? 'Tinta' : 'Relleno' }),
      some(notText) && [
        color({ k: 'stroke', label: 'Borde', f: notText }),
        pair(plain('strokeW', 'Grosor', { what: 'Grosor del borde', min: 0, f: notText }), el('span'))]),
    ...visualSections({ some, section, pair, plain, choice, color, number, shared, set, tryOut, locked, updates, MIXED, real }),
    motionSection({ section, pair, shared, set, locked, updates, MIXED, first: () => selected()[0] }),
  ];
  return panel.filter(Boolean);
}

/** Switching to a fixed size keeps the size it had on screen. */
const sizing = (k, dim) => v => set(n => (v === 'fixed' ? { [k]: v, [dim]: round2(res(n)?.[dim] ?? n[dim]) } : { [k]: v }), 'Tamaño');

function setLayout(v) {
  const d = doc(), ops = [];
  for (const n of nodesFor(n => n.type === 'frame')) {
    if (v === 'none') ops.push(...freezeLayoutOps(d.tree, d.resById, n.id));
    else if (n.layout !== v) ops.push({ op: 'update', id: n.id, set: { layout: v } });
  }
  return apply(ops, 'Disposición');
}

// ---------- controls ----------
function countTitle() {
  const node = el('strong');
  updates.push(() => { node.textContent = plural(selected().length, 'capa', 'capas'); });
  return node;
}

const show = (v, unit) => `${String(v).replace('.', ',')}${unit}`;

function number({ k, label, what, get, make, f, min = -Infinity, max = Infinity, step = 1, unit = '', preview }) {
  const id = `p${++uid}`;
  const input = el('input', { id, 'data-k': k, inputMode: 'decimal', autocomplete: 'off', 'aria-label': what });
  const tag = el('label', { htmlFor: id, title: what }, label);
  const limit = v => Math.min(max, Math.max(min, round2(v)));
  const write = v => { input.value = show(v, unit); };
  let shown = '', timer = 0, owners = '';

  const paint = () => {
    const v = shared(get, f), now = [...state.selection].join();
    shown = v === MIXED || v === undefined ? '' : show(v, unit);
    input.placeholder = v === MIXED ? 'Varios' : '';
    if (now !== owners || !input.dataset.dirty) { delete input.dataset.dirty; clearTimeout(timer); input.value = shown; }
    owners = now;
    input.disabled = locked();
  };
  updates.push(paint);

  const save = async () => {
    clearTimeout(timer);
    if (!input.dataset.dirty) return;
    delete input.dataset.dirty;
    const v = parseFloat(input.value.replace(',', '.'));
    if (Number.isFinite(v) && input.value !== shown) {
      write(limit(v));
      await set(n => (get(n) === limit(v) ? null : make(limit(v))), what || label, f);
    } else tryOut(f, null);
    if (input.isConnected) paint();
  };
  const step1 = v => { write(v); input.dataset.dirty = '1'; if (preview) tryOut(f, preview(v)); };

  input.addEventListener('input', () => { input.dataset.dirty = '1'; });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') save().then(() => input.select());
    if (e.key === 'Escape') { delete input.dataset.dirty; clearTimeout(timer); tryOut(f, null); input.value = shown; input.blur(); e.stopPropagation(); }
    const dir = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    step1(limit((parseFloat(input.value.replace(',', '.')) || 0) + dir * step * (e.shiftKey ? 10 : 1)));
    clearTimeout(timer); timer = setTimeout(save, 300);
  });
  // Drag the label to change the value.
  tag.addEventListener('pointerdown', e => {
    const from = shared(get, f), x = e.clientX;
    if (e.button !== 0 || locked() || typeof from !== 'number') return;
    let v = from;
    tag.setPointerCapture(e.pointerId);
    const go = ev => { v = limit(from + Math.round((ev.clientX - x) / 2) * step * (ev.shiftKey ? 10 : 1)); if (show(v, unit) !== input.value) step1(v); };
    tag.addEventListener('pointermove', go);
    tag.addEventListener('lostpointercapture', () => { tag.removeEventListener('pointermove', go); save(); }, { once: true });
  });
  return el('div', { class: 'field num' }, tag, input);
}

function textField({ k, label, make, multi, bare }) {
  const id = `p${++uid}`;
  const input = el(multi ? 'textarea' : 'input', { id, 'data-k': k, maxLength: multi ? 10000 : 200, 'aria-label': bare && label, rows: multi && 3, autocomplete: 'off', spellcheck: false });
  // The field remembers whose text it holds: the blur may come after the selection changed.
  let owner = null, shown = '';
  const save = () => {
    const v = input.value;
    if (v === shown || !doc()?.tree.byId.has(owner)) return;
    const props = make(v);
    if (!props) { input.value = shown; return; }
    shown = v;
    apply([{ op: 'update', id: owner, set: props }], label);
  };
  updates.push(() => {
    const n = selected()[0];
    input.disabled = locked();
    if (document.activeElement === input && owner === n.id) return;
    if (owner && owner !== n.id && document.activeElement === input) save();
    owner = n.id; input.value = shown = n[k];
  });
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { input.value = shown; input.blur(); e.stopPropagation(); }
    if (e.key === 'Enter' && (!multi || e.ctrlKey || e.metaKey)) input.blur();
  });
  return bare ? input : el('div', { class: 'field tall' }, el('label', { htmlFor: id }, label), input);
}

/** `glyph`: icons instead of words; the word stays as name and tooltip. */
function choice({ k, label, title, options, f, run, bare, glyph }) {
  const pick = v => (run ? run(v) : set({ [k]: v }, title || label, f));
  const buttons = options.map(o => el('button', {
    type: 'button', role: 'radio', title: o.title || (glyph && o.label), 'aria-label': o.title || o.label, 'data-k': `${k}-${o.v}`, onclick: () => pick(o.v),
  }, glyph ? icon(`${glyph}-${o.v}`) : [o.icon && icon(o.icon), o.label]));
  updates.push(() => {
    if (glyph) group.dataset.axis = shared(n => n.layout, f) === 'col' ? 'col' : 'row';
    const v = shared(n => n[k], f), known = options.some(o => o.v === v);
    buttons.forEach((b, i) => {
      b.setAttribute('aria-checked', String(v === options[i].v));
      b.disabled = locked() || !!options[i].off;
      b.tabIndex = v === options[i].v || (!known && i === 0) ? 0 : -1;
    });
  });
  const group = el('div', { class: 'segments', role: 'radiogroup', 'aria-label': title || label, onkeydown: arrows }, buttons);
  return bare ? group : el('div', { class: 'field row' }, el('span', { class: 'label', title }, label), group);
}
function arrows(e) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const list = [...e.currentTarget.querySelectorAll('button:not(:disabled)')];
  const next = list.at((list.indexOf(document.activeElement) + step) % list.length);
  next.focus(); next.click();
}

function check({ k, label, f }) {
  const box = el('input', { type: 'checkbox', 'data-k': k, onchange: () => set({ [k]: box.checked }, label, f) });
  updates.push(() => { const v = shared(n => n[k], f); box.checked = v === true; box.indeterminate = v === MIXED; box.disabled = locked(); });
  return el('label', { class: 'check' }, box, label);
}

function visibleButton() {
  const b = el('button', { type: 'button', class: 'tool', 'data-k': 'visible', 'aria-label': 'Visible', onclick: () => set({ visible: shared(n => n.visible) !== true }, 'Visibilidad') });
  updates.push(() => {
    const v = shared(n => n.visible);
    b.replaceChildren(icon(v === false ? 'hidden' : 'eye'));
    b.title = v === true ? 'Ocultar' : 'Mostrar';
    b.setAttribute('aria-pressed', v === MIXED ? 'mixed' : String(v));
    b.disabled = locked();
  });
  return b;
}

const WEIGHTS = [[300, 'Fina'], [400, 'Normal'], [500, 'Media'], [600, 'Seminegra'], [700, 'Negrita'], [900, 'Negra']];
function weight(f) {
  const get = () => shared(n => n.fontWeight, f);
  const b = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-k': 'fontWeight', onclick() {
    menu(b, WEIGHTS.map(([w, name]) => ({ label: name, hint: String(w), checked: get() === w, run: () => set({ fontWeight: w }, 'Peso', f) })));
  } });
  updates.push(() => {
    const v = get();
    b.textContent = v === MIXED ? 'Varios' : `${WEIGHTS.find(w => w[0] === v)?.[1] || 'Otro'} ${v}`;
    b.setAttribute('aria-label', `Peso: ${b.textContent}`);
    b.disabled = locked();
  });
  return el('div', { class: 'field row' }, el('span', { class: 'label' }, 'Peso'), b);
}

const real = v => (v[0] === '$' ? doc().tokens[v.slice(1)] : v) || '';

function color({ k, label, f }) {
  const get = () => { const v = shared(n => n[k], f); return v === MIXED ? null : v ?? ''; };
  const b = el('button', { type: 'button', class: 'select color', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-k': k, onclick() {
    const v = get() ?? '';
    picker(b, {
      title: label, value: v, hex: real(v), tokens: doc().tokens, none: true,
      onPreview: c => tryOut(f, { [k]: c }), onPick: c => set({ [k]: c }, label, f), onCancel: () => tryOut(f, null),
    });
  } });
  updates.push(() => {
    const v = get(), token = v?.[0] === '$', text = v === null ? 'Varios' : !v ? 'Sin color' : token ? v.slice(1) : v;
    b.replaceChildren(swatch(v ? real(v) : ''), el('span', { class: token ? 'token' : 'value' }, text));
    b.setAttribute('aria-label', `${label}: ${text}`);
    b.disabled = locked();
  });
  return el('div', { class: 'field row' }, el('span', { class: 'label' }, label), b);
}

// ---------- document: tokens ----------
function documentPanel() {
  const list = el('div', { class: 'tokens' }), count = el('p', { class: 'note' }), hint = el('p', { class: 'note', role: 'status' });
  const name = el('input', { 'aria-label': 'Nombre del token nuevo', placeholder: 'nombre del token', maxLength: 64, autocomplete: 'off', spellcheck: false, 'data-k': 'token-name' });
  const wrong = text => { name.setAttribute('aria-invalid', 'true'); hint.textContent = text; name.focus(); };
  const add = el('button', { type: 'button', class: 'small', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick() {
    const n = name.value.trim().replace(/^\$/, '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(n)) return wrong('Usa letras sin acentos, números, guion o guion bajo.');
    if (Object.hasOwn(doc().tokens, n)) return wrong('Ya hay un token con ese nombre.');
    name.removeAttribute('aria-invalid'); hint.textContent = '';
    picker(add, { title: `Color de ${n}`, value: '', hex: '#7a7f7b', onPick: c => { name.value = ''; apply([{ op: 'token_set', name: n, value: c }], 'Crear token'); } });
  } }, 'Elegir color');
  name.addEventListener('keydown', e => { if (e.key === 'Enter') add.click(); });
  name.addEventListener('input', () => { name.removeAttribute('aria-invalid'); hint.textContent = ''; });

  const tokenRow = ([n, v]) => {
    const b = el('button', { type: 'button', class: 'select color', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': `Cambiar ${n}, ${v}`, disabled: locked(), onclick: () =>
      picker(b, { title: `Color de ${n}`, value: v, hex: v, onPick: c => c !== v && apply([{ op: 'token_set', name: n, value: c }], 'Cambiar token') }) },
    swatch(v), el('span', { class: 'token' }, n), el('span', { class: 'dim' }, v));
    return el('div', { class: 'token-row' }, b, el('button', {
      type: 'button', class: 'tool', title: 'Borrar', 'aria-label': `Borrar el token ${n}`, disabled: locked(),
      onclick() {
        const uses = doc().nodes.filter(x => [x.fill, x.stroke, ...`${x.gradient} ${x.shadow}`.split(/[ ,@]+/)].includes(`$${n}`)).length;
        if (uses) return notify(`No se puede borrar «${n}»: ${uses === 1 ? 'lo usa una capa' : `lo usan ${uses} capas`}.`, { bad: true });
        apply([{ op: 'token_delete', name: n }], 'Borrar token');
      },
    }, icon('close')));
  };
  let last = '';
  updates.push(() => {
    const d = doc(), entries = Object.entries(d.tokens), sig = JSON.stringify([entries, locked()]);
    count.textContent = d.nodes.length ? `${plural(d.nodes.length, 'capa', 'capas')}. Selecciona una para ver sus propiedades.` : 'Todavía no hay capas.';
    name.disabled = add.disabled = locked();
    if (sig === last) return;
    last = sig;
    list.replaceChildren(...entries.map(tokenRow));
    if (!entries.length) list.append(el('p', { class: 'note' }, 'Un token da nombre a un color. Al cambiarlo, cambian todas las capas que lo usan.'));
  });
  return [
    el('header', { class: 'who' }, el('strong', {}, 'Documento')),
    section(null, count),
    section('Tokens de color', list, el('div', { class: 'picker-row' }, name, add), hint),
  ];
}
