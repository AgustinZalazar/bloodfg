// Small DOM helpers. Text always goes in as text nodes, never as HTML.

export function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k in node && !k.startsWith('aria') && k !== 'role' && k !== 'list') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return node;
}

const ICONS = {
  select: 'M3.5 2.5l9 4.6-4 1.3-1.6 4z',
  frame: 'M4.5 1.5v13M11.5 1.5v13M1.5 4.5h13M1.5 11.5h13',
  rect: 'M2.5 3.5h11v9h-11z',
  ellipse: 'M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11z',
  text: 'M3 4.5v-2h10v2M8 2.5v11M6 13.5h4',
  icon: 'M8 2l1.7 3.900 4.300.4-3.300 2.800 1 4.200L8 11.100l-3.700 2.200 1-4.200L2 6.300l4.300-.4z',
  undo: 'M5.5 3L2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H6',
  redo: 'M10.5 3l3 3-3 3M13.5 6h-7a4 4 0 0 0 0 8H10',
  eye: 'M1.5 8S4 3.8 8 3.8 14.500 8 14.500 8 12 12.200 8 12.200 1.500 8 1.500 8zM8 6.200a1.800 1.800 0 1 0 0 3.600a1.800 1.800 0 1 0 0-3.600z',
  hidden: 'M1.500 6.500C3 8.700 5.300 10 8 10s5-1.300 6.500-3.500M4 9l-1.300 2M8 10v2.500M12 9l1.300 2',
  open: 'M4.500 6.500L8 10l3.500-3.500',
  closed: 'M6.500 4.500L10 8l-3.500 3.500',
  close: 'M4 4l8 8M12 4l-8 8',
  row: 'M2 2v12M14 2v12M5 5.500h2.500v5H5zM9 5.500h2v5H9z',
  col: 'M2 2h12M2 14h12M5.500 5h5v2.500h-5zM5.500 9h5v2h-5z',
  plus: 'M8 3v10M3 8h10',
  more: 'M3.500 7.200a.8.8 0 1 0 0 1.600a.8.8 0 1 0 0-1.600zM8 7.200a.8.8 0 1 0 0 1.600a.8.8 0 1 0 0-1.600zM12.500 7.200a.8.8 0 1 0 0 1.600a.8.8 0 1 0 0-1.600z',
  search: 'M7 2.500a4.500 4.500 0 1 0 0 9a4.500 4.500 0 1 0 0-9zM10.300 10.300l3.200 3.200',
  trash: 'M2.500 4.500h11M6 4.500v-2h4v2M4 4.500l.7 9h6.600l.7-9',
  out: 'M9 2.500H3.500v11H9M7 8h7M11 5l3 3-3 3',
  play: 'M4.500 2.800v10.400L13 8z',
  send: 'M8 13.500v-11M3.500 7L8 2.500 12.500 7',
  stop: 'M4 4h8v8H4z',
  help: 'M6 6a2 2 0 1 1 3 1.700c-.7.4-1 .8-1 1.600M8 11.500v.6',
  panels: 'M6 2.500H2.500V6M10 2.500h3.500V6M6 13.500H2.500V10M10 13.500h3.500V10',
  component: 'M8 1.500l2.600 2.600L8 6.700 5.400 4.100zM8 9.300l2.600 2.600L8 14.500l-2.600-2.600zM4.100 5.400L6.700 8l-2.600 2.600L1.500 8zM11.900 5.400L14.500 8l-2.600 2.600L9.300 8z',
  instance: 'M8 2l6 6-6 6-6-6z',
  set: 'M2.500 5V2.500H5M11 2.500h2.500V5M13.500 11v2.500H11M5 13.500H2.500V11M8 5l3 3-3 3-3-3z',
  more: 'M3.200 7.500h1v1h-1zM7.500 7.500h1v1h-1zM11.800 7.500h1v1h-1z',
  several: 'M2.500 2.500h7v7h-7zM12 6v6H6',
  left: 'M3.500 3h9a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-9a1.500 1.500 0 0 1-1.500-1.500v-7a1.500 1.500 0 0 1 1.500-1.500zM6.300 3v10',
  right: 'M3.500 3h9a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-9a1.500 1.500 0 0 1-1.500-1.500v-7a1.500 1.500 0 0 1 1.500-1.500zM9.700 3v10',
  theme: 'M13.300 9.700A5.600 5.600 0 1 1 6.300 2.700a4.600 4.600 0 0 0 7 7z',
  // Drawn for a row; in a stack the axes are swapped with CSS.
  'justify-start': 'M2.500 2.500v11M5.500 5v6M8.500 5v6', 'justify-center': 'M8 2v2M8 12v2M5.500 5v6M10.500 5v6', 'justify-end': 'M13.500 2.500v11M10.500 5v6M7.500 5v6', 'justify-between': 'M2.500 2.500v11M13.500 2.500v11M5.500 5v6M10.500 5v6',
  'align-start': 'M2.500 2.500h11M5.500 5.500v7M10.500 5.500v4', 'align-center': 'M2 8h1.500M12.500 8H14M5.500 3.500v9M10.500 5.500v5', 'align-end': 'M2.500 13.500h11M5.500 3.500v7M10.500 6.500v4',
  'text-left': 'M2.500 4h11M2.500 8h7M2.500 12h9', 'text-center': 'M2.500 4h11M4.500 8h7M3.500 12h9', 'text-right': 'M2.500 4h11M6.500 8h7M4.500 12h9',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
export const iconFor = n => (n.type === 'frame' && n.layout !== 'none' ? n.layout : n.type);

export const TYPE = { frame: 'Marco', rect: 'Rectángulo', ellipse: 'Elipse', text: 'Texto', icon: 'Icono' };
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- popovers ----------
let current = null;
export function closePopover(refocus = false, escaped = false) {
  if (!current) return false;
  const { node, anchor, onClose } = current;
  current = null;
  node.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (refocus) anchor.focus();
  onClose?.(escaped);
  return true;
}
export const popoverOpen = () => !!current;

export function popover(anchor, node, { onClose, align = 'start' } = {}) {
  const same = current?.anchor === anchor;
  closePopover();
  if (same) return false;
  node.classList.add('popover');
  (anchor.closest('dialog') || document.body).append(node); // over a dialog there is only what is inside it
  const a = anchor.getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight;
  const left = align === 'end' ? a.right - w : a.left;
  const below = a.bottom + 4 + h <= innerHeight || a.top - 4 - h < 0;
  node.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  node.style.top = `${Math.max(8, Math.min(below ? a.bottom + 4 : a.top - 4 - h, innerHeight - h - 8))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  current = { node, anchor, onClose };
  return true;
}
addEventListener('pointerdown', e => {
  if (current && !current.node.contains(e.target) && !current.anchor.contains(e.target)) closePopover();
}, true);
addEventListener('keydown', e => {
  if (e.key === 'Escape' && current) { e.stopPropagation(); e.preventDefault(); closePopover(true, true); }
}, true);

/** Menu of choices. items: {label, hint?, checked?, disabled?, run}. */
export function menu(anchor, items, opts) {
  const checks = items.some(i => i.checked !== undefined);
  const node = el('div', { class: 'menu', role: 'menu' }, items.map(i => i === '-' ? el('hr') : el('button', {
    type: 'button', role: checks ? 'menuitemradio' : 'menuitem', tabindex: -1, disabled: i.disabled,
    'aria-checked': checks ? String(!!i.checked) : null,
    onclick() { closePopover(true); i.run(); },
  }, el('span', {}, i.label), i.hint && el('kbd', {}, i.hint))));
  node.addEventListener('keydown', e => {
    const list = [...node.querySelectorAll('button:not(:disabled)')], at = list.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) { e.preventDefault(); list.at(to % list.length)?.focus(); }
    if (e.key === 'Tab') { e.preventDefault(); closePopover(true); }
  });
  if (popover(anchor, node, opts)) (node.querySelector('[aria-checked=true]') || node.querySelector('button:not(:disabled)'))?.focus();
}
