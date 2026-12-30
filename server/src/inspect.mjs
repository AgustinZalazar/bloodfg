// Text report of a computed layout, short enough for a model to read, plus likely mistakes.

/** @typedef {any} Node */
const EPS = 0.75;
const MAX_LINES = 400;
const MAX_WARNINGS = 40;
const r = (/** @type {number} */ n) => Math.round(n * 10) / 10;
const q = (/** @type {string} */ s) => JSON.stringify(s.length > 60 ? s.slice(0, 57) + '...' : s);

/**
 * @param {Node[]} raw nodes of `doc` @param {Node[]} resolved nodes of `resolve` @param {string} [rootId]
 * @returns {{ tree: string, warnings: string[] }}
 */
export function inspect(raw, resolved, rootId = '') {
  const box = new Map(resolved.map(n => [n.id, n]));
  /** @type {Map<string, Node[]>} */
  const kids = new Map();
  for (const n of raw) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  /** @type {string[]} */ const lines = [];
  /** @type {string[]} */ const warnings = [];
  /** @type {string[]} */ const unnamed = [];
  let hidden = 0;
  const label = (/** @type {Node} */ n) => `${n.id} (${q(n.name)})`;

  /** @param {Node} n @param {number} depth */
  const visit = (n, depth) => {
    const b = box.get(n.id);
    if (!b) { hidden++; return; }
    const bits = [`${'  '.repeat(depth)}${n.type} ${n.id} ${q(n.name)}`, `x=${r(b.x)} y=${r(b.y)} w=${r(b.w)} h=${r(b.h)}`];
    if (n.sizeW !== 'fixed' || n.sizeH !== 'fixed') bits.push(`size=${n.sizeW}/${n.sizeH}`);
    if (n.type === 'frame' && n.layout !== 'none') bits.push(`${n.layout} gap=${n.gap} pad=${n.padX},${n.padY} align=${n.align} justify=${n.justify}`);
    if (n.fill) bits.push(`fill=${n.fill}`);
    if (n.type === 'text') bits.push(`font=${n.fontSize}/${n.fontWeight} lines=${b.lines?.length ?? 0} text=${q(n.text)}`);
    lines.push(bits.join(' '));

    if (n.name === n.type) unnamed.push(n.id);
    if (n.type === 'text' && !n.text.trim()) warnings.push(`Empty text: ${label(n)} shows nothing. Set "text" or delete it.`);
    else if (n.type === 'text' && n.sizeH !== 'hug' && b.lines?.length && n.h > 0 && b.lines.length * n.fontSize * n.lineHeight > b.h + EPS) {
      warnings.push(`Text overflow: ${label(n)} needs ${r(b.lines.length * n.fontSize * n.lineHeight)}px of height but has ${r(b.h)}. Use sizeH "hug" or make it wider.`);
    }
    if (n.type !== 'text' && (b.w < 1 || b.h < 1)) warnings.push(`No size: ${label(n)} is ${r(b.w)}x${r(b.h)}. Check sizeW and sizeH ("fill" gets nothing when there is no free space).`);

    const children = (kids.get(n.id) ?? []).filter(k => box.has(k.id));
    for (const k of children) {
      const c = box.get(k.id);
      const over = [['left', b.x - c.x], ['top', b.y - c.y], ['right', c.x + c.w - b.x - b.w], ['bottom', c.y + c.h - b.y - b.h]]
        .filter(([, d]) => /** @type {number} */ (d) > EPS).map(([side, d]) => `${r(/** @type {number} */ (d))}px on the ${side}`);
      if (over.length) warnings.push(`Overflow: ${label(k)} sticks out of ${label(n)} by ${over.join(' and ')}${n.clip ? ' and is cut off' : ''}. Make the parent larger or "hug", or the child smaller or "fill".`);
    }
    if (n.type === 'frame' && n.layout === 'none') {
      overlaps(children, `inside ${label(n)}`);
      if (children.length > 2) warnings.push(`No auto-layout: ${label(n)} places ${children.length} children by coordinates. Set layout "row" or "col" unless that is intended.`);
    }
    for (const k of kids.get(n.id) ?? []) visit(k, depth + 1);
  };

  /** @param {Node[]} list @param {string} where */
  const overlaps = (list, where) => {
    // Pairs are quadratic; a list this long is not a hand-made composition.
    const l = list.slice(0, 200);
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const a = box.get(l[i].id), b = box.get(l[j].id);
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w <= EPS || h <= EPS) continue;
      // Something drawn completely on top of a shape is normal: a label on its background.
      const onTop = l[i].type !== 'text' && w >= b.w - EPS && h >= b.h - EPS;
      if (onTop && l[i].parent) continue;
      warnings.push(`Overlap: ${label(l[j])} covers ${r(w)}x${r(h)}px of ${label(l[i])} ${where}.`);
    }
  };

  const roots = rootId ? raw.filter(n => n.id === rootId) : kids.get('') ?? [];
  if (!rootId) overlaps(roots.filter(n => box.has(n.id)), 'on the page');
  for (const n of roots) visit(n, 0);
  if (unnamed.length) warnings.push(`Default names: ${unnamed.slice(0, 20).join(', ')}${unnamed.length > 20 ? ` and ${unnamed.length - 20} more` : ''}. Set a descriptive "name".`);

  const cut = lines.length > MAX_LINES;
  const tree = lines.slice(0, MAX_LINES).join('\n')
    + (cut ? `\n... ${lines.length - MAX_LINES} more nodes. Pass "id" to inspect one frame.` : '')
    + (hidden ? `\n(${hidden} hidden node(s) not listed)` : '');
  if (warnings.length > MAX_WARNINGS) warnings.splice(MAX_WARNINGS, Infinity, `... and ${warnings.length - MAX_WARNINGS} more. Fix these first.`);
  return { tree, warnings };
}
