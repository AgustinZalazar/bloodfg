// The section of movement: the rules of the selected layers. See motion.js for the rules themselves.
import { el, icon, menu } from './dom.js';
import { doc } from './store.js';
import { AIMED, DEEDS, EASES, FAR, readMotion, SCREENS, SIZED, TIED, usual, usualFar, USUAL_SIZE, WAYS, writeMotion } from './motion.js';
import { setOf, variantLabel } from './parts.js';
import { kidsOf } from './tree.js';
import { amount } from './props-visual.js';
import { openPlay, screensOf } from './play.js';

const WHEN = { click: 'Al hacer clic', hover: 'Al pasar el mouse', press: 'Al presionar', load: 'Al abrir la pantalla', view: 'Al aparecer', loop: 'Sin parar', scroll: 'Con el scroll', mouse: 'Con el mouse' };
const WHAT = {
  go: 'Ir a una pantalla', open: 'Abrir encima', close: 'Cerrar lo abierto', back: 'Volver', show: 'Mostrar un panel', next: 'Avanzar carrusel', prev: 'Retroceder carrusel',
  state: 'Cambiar de variante', lift: 'Elevar', grow: 'Agrandar', shrink: 'Encoger', dim: 'Atenuar',
  fade: 'Aparecer', up: 'Entrar desde abajo', down: 'Entrar desde arriba', left: 'Entrar desde la derecha', right: 'Entrar desde la izquierda', zoom: 'Acercarse', count: 'Contar hasta el número',
  float: 'Flotar', pulse: 'Latir', spin: 'Girar', sway: 'Mecerse', drift: 'Ir y venir despacio', follow: 'Seguir al mouse', away: 'Ir al revés del mouse', visit: 'Abrir un enlace',
};
const SCROLL = { pin: 'Quedar fija mientras pasa su marco', up: 'Subir', down: 'Bajar', left: 'Ir a la izquierda', right: 'Ir a la derecha', grow: 'Agrandarse', shrink: 'Achicarse', appear: 'Aparecer', fade: 'Desvanecerse', words: 'Encender palabra por palabra' };
const BAND = { left: 'Banda hacia la izquierda', right: 'Banda hacia la derecha' };
const WAY = { none: 'De golpe', fade: 'Fundido', left: 'Desde la derecha', right: 'Desde la izquierda', up: 'Desde abajo', down: 'Desde arriba', zoom: 'Acercarse' };
const EASE = { linear: 'Constante', ease: 'Suave', in: 'Arranca lento', out: 'Frena suave', 'in-out': 'Lento en las puntas', spring: 'Con rebote' };
const whatName = (when, what) => (when === 'loop' && BAND[what]) || (when === 'scroll' && SCROLL[what]) || WHAT[what] || what;

/** The component whose variants the layer can take, or null. */
function groupOf(t, n) {
  for (let s = n && t.byId.get(n.source), i = 0; s && i < 20; s = t.byId.get(s.source), i++) if (s.component === 'main') return setOf(t, s.id);
  return n?.component === 'main' ? setOf(t, n.id) : null;
}

/** Layers that a rule of `n` can name: [{ id, label }]. */
function targets(d, n, what) {
  const t = d.tree;
  if (what === 'go' || what === 'open') return screensOf(d).map(s => ({ id: s.id, label: s.name }));
  const root = id => { while (t.byId.get(id)?.parent) id = t.byId.get(id).parent; return id; }, out = [];
  const walk = id => {
    const k = t.byId.get(id), kids = kidsOf(t, id);
    const fits = what === 'show' ? k.type === 'frame' && k.parent && !k.visible : k.layout !== 'none' && kids.length > 1;
    if (fits) { out.push({ id, label: k.name }); if (what === 'show') for (const s of kidsOf(t, k.parent)) if (s !== id && !out.some(o => o.id === s) && t.byId.get(s).type === 'frame') out.push({ id: s, label: t.byId.get(s).name }); }
    kids.forEach(walk);
  };
  walk(root(n.id));
  return out.slice(0, 80);
}

export function motionSection(p) {
  const body = el('div', { class: 'moves' });
  const get = () => p.shared(n => n.motion), layer = () => p.first();
  const save = rules => p.set({ motion: writeMotion(rules) }, 'Movimiento');
  let shown = null, paints = [];

  const options = (rule, i, change) => {
    const pick = (k, label, name, list) => {
      const b = el('button', { type: 'button', class: 'select', 'data-k': `motion-${i}-${k}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `${label}: ${name}`, title: name, disabled: p.locked(), onclick: () => menu(b, list()) }, name);
      return el('div', { class: 'field row' }, el('span', { class: 'label' }, label), b);
    };
    const d = doc(), t = d.tree, n = layer(), base = usual(rule.when, rule.what), rows = [];
    rows.push(pick('what', 'Acción', whatName(rule.when, rule.what), () => choices(rule.when).map(what => ({ label: whatName(rule.when, what), checked: what === rule.what, run: () => change(started(rule.when, what)) }))));
    if (AIMED.includes(rule.what)) {
      const to = t.byId.get(rule.to);
      rows.push(pick('to', 'Destino', to?.name ?? 'Ya no existe', () => { const list = targets(d, n, rule.what); return list.length ? list.map(x => ({ label: x.label, checked: x.id === rule.to, run: () => change({ to: x.id }) })) : [{ label: 'No hay ninguno', disabled: true }]; }));
    }
    if (rule.what === 'state') rows.push(pick('variant', 'Variante', variantLabel(rule.variant), () => variants(t, n).map(v => ({ label: variantLabel(v), checked: v === rule.variant, run: () => change({ variant: v }) }))));
    if (SCREENS.includes(rule.what)) rows.push(pick('way', 'Entrada', WAY[rule.way || 'fade'], () => WAYS.map(w => ({ label: WAY[w], checked: w === (rule.way || 'fade'), run: () => change({ way: w }) }))));
    if (rule.what === 'visit') rows.push(link(rule, i, change));
    if (TIED.includes(rule.when) && rule.what !== 'pin') {
      const now = () => readMotion(typeof get() === 'string' ? get() : '')[i] ?? rule, ends = () => now().part ?? [0, 100];
      if (FAR.includes(rule.what)) { const far = amount(p, `motion-${i}-far`, 'Distancia', () => now().far ?? usualFar(rule.what), v => change({ far: v }), { min: 0, max: 5000 }); paints.push(far.paint); rows.push(far.row); }
      if (rule.when === 'scroll' && SIZED.includes(rule.what)) { const size = amount(p, `motion-${i}-size`, 'Tamaño %', () => now().size ?? USUAL_SIZE, v => change({ size: v }), { min: 101, max: 1000 }); paints.push(size.paint); rows.push(size.row); }
      if (rule.when === 'mouse') return rows;
      const from = amount(p, `motion-${i}-from`, 'Desde %', () => ends()[0], v => change({ part: [Math.min(v, ends()[1] - 1), ends()[1]] }), { min: 0, max: 99 }), to = amount(p, `motion-${i}-to`, 'Hasta %', () => ends()[1], v => change({ part: [ends()[0], Math.max(v, ends()[0] + 1)] }), { min: 1, max: 100 });
      from.row.title = to.row.title = 'En qué parte del recorrido ocurre'; paints.push(from.paint, to.paint); rows.push(p.pair(from.row, to.row));
    }
    if (!TIED.includes(rule.when) && !['close', 'back', 'visit'].includes(rule.what)) {
      const now = () => readMotion(typeof get() === 'string' ? get() : '')[i] ?? rule;
      const long = amount(p, `motion-${i}-ms`, 'Dura', () => now().ms ?? base.ms, ms => change({ ms }), { min: 0, max: 120000 }), wait = amount(p, `motion-${i}-wait`, 'Espera', () => now().wait, v => change({ wait: v }), { min: 0, max: 120000 });
      long.row.title = wait.row.title = 'En milisegundos';
      paints.push(long.paint, wait.paint);
      rows.push(p.pair(long.row, wait.row), pick('ease', 'Ritmo', EASE[rule.ease || base.ease], () => Object.keys(EASES).map(e => ({ label: EASE[e], checked: e === (rule.ease || base.ease), run: () => change({ ease: e }) }))));
    }
    if (rule.when === 'click' && rule.what === 'state') rows.push(el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: rule.one, disabled: p.locked(), onchange: e => change({ one: e.target.checked }) }), 'Una sola a la vez entre sus vecinas'));
    return rows;
  };
  const link = (rule, i, change) => {
    const input = el('input', { type: 'url', 'data-k': `motion-${i}-url`, 'aria-label': 'Dirección', value: rule.url, placeholder: 'https://', autocomplete: 'off', disabled: p.locked() });
    const save = () => { const url = input.value.trim(); if (url !== rule.url && /^https?:\/\/[\w.~:/?#@!$&*+=%;-]{3,}$/.test(url)) change({ url }); else input.value = rule.url; };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = rule.url; input.blur(); e.stopPropagation(); } });
    return el('div', { class: 'field row' }, el('span', { class: 'label' }, 'Dirección'), input);
  };
  const variants = (t, n) => { const g = groupOf(t, n); return g ? kidsOf(t, g.id).map(id => t.byId.get(id).variant) : []; };
  /** What fits the layer. */
  const choices = when => {
    const d = doc(), t = d.tree, n = layer(), can = variants(t, n).length > 1;
    return DEEDS[when].filter(w => (w !== 'state' || can) && ((w !== 'count' && w !== 'words') || n.type === 'text') && (w !== 'pin' || n.parent) && (when !== 'loop' || (w !== 'left' && w !== 'right') || (n.type === 'frame' && kidsOf(t, n.id).length))
      && (!['show', 'next', 'prev'].includes(w) || targets(d, n, w).length));
  };
  /** A new rule with what it needs. */
  function started(when, what) {
    const d = doc(), n = layer(), rule = { when, what, to: '', variant: '', way: '', one: false, ms: null, ease: '', wait: 0, url: what === 'visit' ? 'https://example.com' : '', far: null, size: null, part: null };
    if (AIMED.includes(what)) { const top = (function up(x) { return x.parent ? up(d.tree.byId.get(x.parent)) : x.id; })(n), list = targets(d, n, what); rule.to = (list.find(x => x.id !== top) ?? list[0])?.id ?? ''; }
    if (what === 'state') { const mine = d.tree.byId.get(n.source)?.variant ?? n.variant; rule.variant = variants(d.tree, n).find(v => v !== mine) ?? ''; }
    return rule;
  }
  const add = el('button', { type: 'button', class: 'small', 'data-k': 'motion-add', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => menu(add, Object.keys(DEEDS).map(when => ({ label: WHEN[when], run: () => {
    const what = choices(when)[0], rules = readMotion(typeof get() === 'string' ? get() : '');
    if (what) save([...rules, started(when, what)]);
  } }))) }, icon('plus'), 'Añadir');
  const play = el('button', { type: 'button', class: 'small', onclick: openPlay }, icon('play'), 'Reproducir');

  p.updates.push(() => {
    const v = get(), key = `${String(v)}|${p.locked()}|${layer()?.id}|${typeof v === 'string' ? readMotion(v).map(r => doc().tree.byId.get(r.to)?.name) : ''}`;
    add.disabled = p.locked() || typeof v !== 'string' || readMotion(v).length >= 8;
    if (key !== shown) {
      shown = key; paints = [];
      const active = document.activeElement, had = body.contains(active) && active.dataset.k, rules = typeof v === 'string' ? readMotion(v) : [];
      if (typeof v !== 'string') body.replaceChildren(el('p', { class: 'note' }, 'Cada capa tiene un movimiento distinto.'));
      else {
        body.replaceChildren(...rules.map((rule, i) => el('div', { class: 'move', role: 'group', 'aria-label': WHEN[rule.when] },
          el('div', { class: 'move-head' }, el('strong', {}, WHEN[rule.when]), el('button', { type: 'button', class: 'tool', title: 'Quitar', 'aria-label': `Quitar: ${WHEN[rule.when]}`, disabled: p.locked(), onclick: () => save(rules.filter((_, k) => k !== i)) }, icon('close'))),
          options(rule, i, c => save(readMotion(get()).map((r, k) => (k === i ? { ...r, ...c } : r)))))));
      }
      if (had) body.querySelector(`[data-k="${had}"]`)?.focus();
    }
    paints.forEach(f => f());
  });
  return p.section('Movimiento', body, el('div', { class: 'picker-row' }, add, play));
}
