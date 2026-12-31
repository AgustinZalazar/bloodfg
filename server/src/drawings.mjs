// Drawings that several screens show. They are components in a frame of their own ("drawings"): one
// agent draws each of them once, and the screens place instances, which fill by themselves as it draws.

const MAX_DRAWINGS = 24, MAX_NAME = 80, MAX_WHAT = 2000, GAP = 40, AWAY = 120, WAITING = '#88888833';
export const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** @typedef {any} Node */
/** @typedef {{ id: string, name: string, w: number, h: number, drawn: boolean }} Drawing */

const plain = (/** @type {string} */ s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= 0.02 * Math.max(a, b);

/** The frame that holds the drawings, or the id that it will have. @param {Node[]} nodes */
function board(nodes) {
  for (let i = 1; ; i++) {
    const id = i === 1 ? 'drawings' : `drawings-${i}`, node = nodes.find(n => n.id === id);
    if (!node || (!node.parent && node.type === 'frame' && node.layout === 'row')) return { id, node };
  }
}
export const boardId = (/** @type {Node[]} */ nodes) => board(nodes).id;

/** @param {Node[]} nodes @returns {Drawing[]} */
export function listDrawings(nodes) {
  const { id } = board(nodes), full = new Set(nodes.map(n => n.parent));
  return nodes.filter(n => n.parent === id && n.component === 'main').map(n => ({ id: n.id, name: n.name, w: n.w, h: n.h, drawn: full.has(n.id) || !!n.image }));
}

/**
 * Makes room for drawings, except for the ones that exist: the same name in the same size.
 * @param {Node[]} nodes @param {any} wanted [{ id, name, w, h, what }]
 * @returns {{ error: string } | { ops: any[], made: string[], same: { asked: string, use: string }[], sizes: { id: string, from: string }[] }}
 *   sizes: new ones that show what another one shows, in another size
 */
export function reserve(nodes, wanted) {
  if (!Array.isArray(wanted) || !wanted.length || wanted.length > MAX_DRAWINGS) return { error: `"drawings" must be a list of 1 to ${MAX_DRAWINGS}.` };
  const { id: home, node } = board(nodes), known = listDrawings(nodes), used = new Set(nodes.map(n => n.id)), ops = [];
  /** @type {string[]} */ const made = [];
  /** @type {{ asked: string, use: string }[]} */ const same = [];
  /** @type {{ id: string, from: string }[]} */ const sizes = [];
  for (const [i, d] of wanted.entries()) {
    const size = (/** @type {any} */ n) => typeof n === 'number' && n >= 1 && n <= 10_000;
    if (!d || !ID.test(d.id) || typeof d.name !== 'string' || !plain(d.name) || d.name.length > MAX_NAME || !size(d.w) || !size(d.h) || (d.what !== undefined && (typeof d.what !== 'string' || d.what.length > MAX_WHAT))) return { error: `Drawing ${i}: it needs "id", "name" (at most ${MAX_NAME} characters), "w", "h" and "what" (at most ${MAX_WHAT}).` };
    const alike = known.filter(k => plain(k.name) === plain(d.name)), equal = alike.find(k => near(k.w, d.w) && near(k.h, d.h));
    if (equal) { same.push({ asked: d.id, use: equal.id }); continue; }
    if (used.has(d.id)) return { error: `Drawing ${i}: the id "${d.id}" is already in use. Choose another one.` };
    if (alike.length) sizes.push({ id: d.id, from: alike[0].id });
    used.add(d.id); made.push(d.id); known.push({ id: d.id, name: d.name, w: d.w, h: d.h, drawn: false });
    ops.push({ op: 'create', node: { id: d.id, type: 'frame', name: d.name.trim(), parent: home, w: d.w, h: d.h, fill: WAITING, component: 'main' } });
  }
  if (!made.length) return { ops: [], made, same, sizes };
  // Over everything else: the screens grow down and new ones go to the right.
  const rest = nodes.filter(n => !n.parent && n.id !== home), y = Math.min(0, ...rest.map(n => n.y)) - AWAY - Math.max(...known.map(k => k.h));
  if (!node) ops.unshift({ op: 'create', node: { id: home, type: 'frame', name: 'Dibujos', x: rest.length ? Math.min(...rest.map(n => n.x)) : 0, y, layout: 'row', gap: GAP, sizeW: 'hug', sizeH: 'hug', fill: '', clip: false } });
  else if (y < node.y) ops.push({ op: 'update', id: home, set: { y } });
  return { ops, made, same, sizes };
}

/** What the agent that draws them all is asked. @param {(Drawing & { what: string })[]} list @param {string} home */
export function drawTask(list, home) {
  return `Draw the illustrations that the screens share. Each one is an empty component inside the frame "${home}", and the screens are already placing it: what you draw in the component appears in all of them. So draw them all, one after another, starting now.
${list.map(d => `- "${d.id}" (${d.w}x${d.h}) ${d.name}${d.what ? `: ${d.what}` : ''}`).join('\n')}
How:
- Put the shapes inside the component, with it as parent and x and y from its corner. Set its own fill or gradient as the background (it is gray only while it waits). Do not change its id, its name or its size, and do not make it a layout.
- They are one series by one hand: the same way of drawing, light, line and level of detail in all, with the tokens of the document. What tells one from another is its subject, clear at a glance.
- Paint each one with paint_image, in the size of its component, and put the id in "image" of the component, with update_nodes: it is one layer, and paths and textures give it life. Use the same texture, size and amount in all. Only a flat, simple mark (a logo, a sign) is made of shapes, at most 40 of them, and only that has words.
- The screens are waiting: do not plan them at length.
- When two show the same thing in different sizes, draw the largest and use the same image in the others, or scale_drawing if it is made of shapes: do not draw it again.
- Do not touch the screens. Look at the frame "${home}" once with view_design when all are done, not at the page.`;
}

const SCALED = ['x', 'y', 'w', 'h', 'radius', 'strokeW', 'fontSize', 'gap', 'padX', 'padY'], OWN = ['fill', 'gradient', 'image', 'fit', 'layout', 'align', 'justify'];
const LINK = new Set(['id', 'parent', 'source', 'overrides', 'component', 'variant']);
/**
 * Fills a drawing with the picture of another one, enlarged or reduced until it covers it, centered.
 * @param {Node[]} nodes @param {string} from @param {string} to @returns {any[] | string} the ops, or what is wrong
 */
export function scaled(nodes, from, to) {
  const byId = new Map(nodes.map(n => [n.id, n])), a = byId.get(from), b = byId.get(to);
  if (!a || !b) return `there is no node "${a ? to : from}"`;
  if (from === to || a.type !== 'frame' || b.type !== 'frame') return 'give two different frames';
  if (b.source) return `"${to}" is an instance: give the component that it follows, "${b.source}"`;
  for (const [x, y] of [[a, to], [b, from]]) for (let p = byId.get(x.parent); p; p = byId.get(p.parent)) if (p.id === y) return 'one is inside the other';
  if (!a.image && !nodes.some(n => n.parent === from)) return `"${from}" is still empty: draw it first`;
  if (!(a.w > 0 && a.h > 0)) return `"${from}" has no size`;
  const k = Math.max(b.w / a.w, b.h / a.h), dx = (b.w - a.w * k) / 2, dy = (b.h - a.h * k) / 2;
  const round = (/** @type {number} */ n) => Math.round(n * 100) / 100, size = (/** @type {number} */ v) => round(v * k);
  const ops = nodes.filter(n => n.parent === to).map(n => /** @type {any} */ ({ op: 'delete', id: n.id }));
  const set = Object.fromEntries(OWN.map(f => [f, a[f]]));
  for (const f of ['gap', 'padX', 'padY']) set[f] = size(a[f]);
  ops.push({ op: 'update', id: to, set });
  /** @type {Map<string, string>} */ const copies = new Map([[from, to]]);
  let i = 0;
  for (const n of nodes) { // parents come first
    const parent = copies.get(n.parent);
    if (!parent || n.id === from) continue;
    let id; do id = `${to.slice(0, 56)}-${++i}`; while (byId.has(id));
    copies.set(n.id, id);
    const node = Object.fromEntries(Object.entries(n).filter(([f, v]) => !LINK.has(f) && v !== null).map(([f, v]) => [f, SCALED.includes(f) ? size(v) : v]));
    if (n.parent === from) { node.x = round(node.x + dx); node.y = round(node.y + dy); }
    ops.push({ op: 'create', node: { ...node, id, parent } });
  }
  return ops;
}
