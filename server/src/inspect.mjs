// Text report of a computed layout, short enough for a model to read, plus likely mistakes.
import { AIMED, readMotion } from '../../web/js/motion.js';

/** @typedef {any} Node */
/** @typedef {[number, number, number]} Rgb */
const EPS = 0.75;
const MAX_LINES = 400;
const MAX_WARNINGS = 40;
/** Less space than this between a text and a visible edge beside it looks like a mistake. */
const MIN_SIDE = 4;
const MIN_ABOVE = 2;
const r = (/** @type {number} */ n) => Math.round(n * 10) / 10;
const q = (/** @type {string} */ s) => JSON.stringify(s.length > 60 ? s.slice(0, 57) + '...' : s);
const label = (/** @type {Node} */ n) => `${n.id} (${q(n.name)})`;
const some = (/** @type {string[]} */ l, max = 5) => l.slice(0, max).join(', ') + (l.length > max ? ` and ${l.length - max} more` : '');

/**
 * @param {Node[]} raw nodes of `doc` @param {Node[]} resolved nodes of `resolve` @param {string} [rootId]
 * @returns {{ tree: string, warnings: string[] }}
 */
export function inspect(raw, resolved, rootId = '') {
  const box = new Map(resolved.map(n => [n.id, n]));
  const byId = new Map(raw.map(n => [n.id, n]));
  /** @type {Map<string, Node[]>} */
  const kids = new Map();
  for (const n of raw) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  // Frames without a text anywhere inside are drawings: their shapes overlap and stick out on purpose.
  /** @type {Set<string>} */ const withText = new Set();
  for (const n of raw) if (n.type === 'text' && box.has(n.id)) for (let m = n; m && !withText.has(m.id); m = byId.get(m.parent)) withText.add(m.id);
  /** @type {string[]} */ const lines = [];
  /** @type {string[]} */ const warnings = [];
  /** @type {string[]} */ const unnamed = [];
  /** @type {Node[]} */ const texts = [];
  /** @type {Set<string>} */ const reported = new Set(); // nodes with an overflow warning
  let hidden = 0;

  /** @param {Node} n @param {number} depth */
  const visit = (n, depth) => {
    const b = box.get(n.id);
    if (!b) { hidden++; return; }
    const bits = [`${'  '.repeat(depth)}${n.type} ${n.id} ${q(n.name)}`, `x=${r(b.x)} y=${r(b.y)} w=${r(b.w)} h=${r(b.h)}`];
    if (n.sizeW !== 'fixed' || n.sizeH !== 'fixed') bits.push(`size=${n.sizeW}/${n.sizeH}`);
    if (n.type === 'frame' && n.layout !== 'none') bits.push(`${n.layout} gap=${n.gap} pad=${n.padX},${n.padY} align=${n.align} justify=${n.justify}`);
    if (n.fill) bits.push(`fill=${n.fill}`);
    if (n.component) bits.push(n.component === 'set' ? 'variants' : `component${n.variant ? ` ${q(n.variant)}` : ''}`);
    if (n.source && !byId.get(n.parent)?.source) bits.push(`instance of ${n.source}`);
    if (n.type === 'text') bits.push(`font=${n.fontSize}/${n.fontWeight} lines=${b.lines?.length ?? 0} text=${q(n.text)}`);
    if (n.motion) bits.push(`motion=${q(n.motion)}`);
    lines.push(bits.join(' '));

    if (n.name === n.type) unnamed.push(n.id);
    if (n.type === 'text') {
      if (!n.text.trim()) warnings.push(`Empty text: ${label(n)} shows nothing. Set "text" or delete it.`);
      else {
        texts.push(n);
        if (n.sizeH !== 'hug' && b.lines?.length && n.h > 0 && b.lines.length * n.fontSize * n.lineHeight > b.h + EPS) {
          warnings.push(`Text overflow: ${label(n)} needs ${r(b.lines.length * n.fontSize * n.lineHeight)}px of height but has ${r(b.h)}. Use sizeH "hug" or make it wider.`);
        }
      }
    } else if (b.w < 1 || b.h < 1) warnings.push(`No size: ${label(n)} is ${r(b.w)}x${r(b.h)}. Check sizeW and sizeH ("fill" gets nothing when there is no free space).`);

    const children = (kids.get(n.id) ?? []).filter(k => box.has(k.id));
    if (n.type === 'frame' && n.layout !== 'none') crowded(n, children);
    for (const k of children) {
      if (n.layout === 'none' && n.clip && !withText.has(k.id)) continue; // a drawing cropped by its frame
      const c = box.get(k.id);
      const over = [['left', b.x - c.x], ['top', b.y - c.y], ['right', c.x + c.w - b.x - b.w], ['bottom', c.y + c.h - b.y - b.h]]
        .filter(([, d]) => /** @type {number} */ (d) > EPS).map(([side, d]) => `${r(/** @type {number} */ (d))}px on the ${side}`);
      if (!over.length) continue;
      reported.add(k.id);
      warnings.push(`Overflow: ${label(k)} sticks out of ${label(n)} by ${over.join(' and ')}${n.clip ? ' and is cut off' : ''}. Make the parent larger or "hug", or the child smaller or "fill".`);
    }
    if (n.type === 'frame' && n.layout === 'none' && withText.has(n.id)) {
      overlaps(children, `inside ${label(n)}`);
      const placed = children.filter(k => withText.has(k.id)).length;
      if (placed > 2 && placed > children.length / 2) warnings.push(`No auto-layout: ${label(n)} places ${placed} texts or groups by coordinates. Set layout "row" or "col" unless that is intended.`);
    }
    for (const k of kids.get(n.id) ?? []) visit(k, depth + 1);
  };

  /** Children of an auto-layout that take its padding or its gap. @param {Node} n @param {Node[]} children */
  const crowded = (n, children) => {
    if (!children.length) return;
    const b = box.get(n.id), row = n.layout === 'row', c = children.map(k => box.get(k.id));
    const used = c.reduce((sum, k) => sum + (row ? k.w : k.h), 0) + n.gap * (c.length - 1);
    const size = row ? b.w : b.h, pad = row ? n.padX : n.padY, free = size - 2 * pad - used;
    const axis = row ? 'wide' : 'high', fix = `Make it ${row ? 'wider' : 'taller'} or "hug", let a child "fill", or shorten the content.`;
    if (free < -EPS) {
      // Beyond its own edge, the overflow warning already says it.
      if (used <= size + EPS || n.justify === 'center') warnings.push(`Padding eaten: the content of ${label(n)} needs ${r(used + 2 * pad)}px with its padding but it is ${r(size)}px ${axis}, so it takes ${r(-free)}px of the padding. ${fix}`);
    }
    if (n.justify === 'between' && c.length > 1 && free / (c.length - 1) + n.gap < MIN_SIDE && c.some((k, i) => i && touching(c[i - 1], k, row))) {
      warnings.push(`No space between: "between" leaves ${r(Math.max(0, free / (c.length - 1)) + n.gap)}px between the children of ${label(n)}. Set a gap as a minimum. ${fix}`);
    }
    const cross = row ? b.h - 2 * n.padY : b.w - 2 * n.padX, most = row ? n.padY : n.padX;
    for (const [i, k] of children.entries()) {
      const over = (row ? c[i].h : c[i].w) - cross;
      if (most > 0 && over > EPS && over <= 2 * most + EPS && k.type !== 'text') {
        warnings.push(`Padding eaten: ${label(k)} is ${r(over)}px ${row ? 'taller' : 'wider'} than the space inside the padding of ${label(n)}. Use "fill" or a smaller size.`);
      }
    }
  };
  /** Whether content would visibly touch: plain shapes side by side are a drawing. @param {Node} a @param {Node} b @param {boolean} row */
  const touching = (a, b, row) => withText.has(a.id) && withText.has(b.id) && (row || !!(b.fill || b.stroke));

  /** @param {Node[]} list @param {string} where */
  const overlaps = (list, where) => {
    // Pairs are quadratic; a list this long is not a hand-made composition.
    const l = list.slice(0, 200);
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      if (l[i].parent && !withText.has(l[i].id)) continue; // only a covered text matters; what is behind it is checked as contrast
      const a = box.get(l[i].id), b = box.get(l[j].id);
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w <= EPS || h <= EPS) continue;
      if ([l[i], l[j]].some(n => /scroll (appear|fade)/.test(n.motion ?? ''))) continue; // one after the other, as the page moves
      // Something drawn completely on top of a frame is normal: a badge on its card.
      const onTop = l[i].type !== 'text' && w >= b.w - EPS && h >= b.h - EPS;
      if (onTop && l[i].parent) continue;
      warnings.push(`Overlap: ${label(l[j])} covers ${r(w)}x${r(h)}px of ${label(l[i])} ${where}.`);
    }
  };

  const roots = rootId ? raw.filter(n => n.id === rootId) : kids.get('') ?? [];
  if (!rootId) overlaps(roots.filter(n => box.has(n.id)), 'on the page');
  for (const n of roots) visit(n, 0);
  readable(texts, resolved, box, reported, warnings);
  warnings.push(...motionProblems(roots, byId, kids, box));
  if (unnamed.length) warnings.push(`Default names: ${unnamed.slice(0, 20).join(', ')}${unnamed.length > 20 ? ` and ${unnamed.length - 20} more` : ''}. Set a descriptive "name".`);

  const cut = lines.length > MAX_LINES;
  const tree = lines.slice(0, MAX_LINES).join('\n')
    + (cut ? `\n... ${lines.length - MAX_LINES} more nodes. Pass "id" to inspect one frame.` : '')
    + (hidden ? `\n(${hidden} hidden node(s) not listed)` : '');
  if (warnings.length > MAX_WARNINGS) warnings.splice(MAX_WARNINGS, Infinity, `... and ${warnings.length - MAX_WARNINGS} more. Fix these first.`);
  return { tree, warnings };
}

/**
 * What can only be judged from the painted result: texts glued to an edge, cut off or hard to read.
 * @param {Node[]} texts raw text nodes @param {Node[]} resolved @param {Map<string, Node>} box
 * @param {Set<string>} reported @param {string[]} warnings
 */
function readable(texts, resolved, box, reported, warnings) {
  const order = new Map(resolved.map((n, i) => [n.id, i]));
  /** @type {Map<string, { sides: Map<string, number>, ids: string[] }>} */ const tight = new Map();
  /** @type {Map<string, { ratio: number, need: number, ids: string[] }>} */ const faint = new Map();
  for (const n of texts) {
    const b = box.get(n.id), ink = inkOf(n, b);
    if (!ink || !b.fill) continue;

    let cutOff = false;
    if (b.clipRect && !reported.has(n.id)) {
      const [x, y, w, h] = b.clipRect;
      const lost = Math.max(x - ink.x, y - ink.y, ink.x2 - x - w, ink.y2 - y - h);
      if (lost > 1) {
        cutOff = true;
        warnings.push(`Text cut off: ${label(n)} loses ${r(lost)}px outside the frame that clips it. Give it room, or let it wrap with sizeW "fill".`);
      }
    }

    // The nearest container with an edge that can be seen.
    for (let p = box.get(b.parent); p && !cutOff; p = box.get(p.parent)) {
      if (!edgeShows(p, resolved, /** @type {number} */ (order.get(p.id)))) continue;
      const line = p.stroke ? p.strokeW : 0;
      const space = [['left', ink.x - p.x - line, MIN_SIDE], ['right', p.x + p.w - line - ink.x2, MIN_SIDE], ['top', ink.y - p.y - line, MIN_ABOVE], ['bottom', p.y + p.h - line - ink.y2, MIN_ABOVE]];
      for (const [side, d, min] of /** @type {[string, number, number][]} */ (space)) {
        if (d >= min) continue;
        const t = tight.get(p.id) ?? { sides: new Map(), ids: [] };
        t.sides.set(side, Math.min(d, t.sides.get(side) ?? Infinity));
        if (!t.ids.includes(n.id)) t.ids.push(n.id);
        tight.set(p.id, t);
      }
      break;
    }

    const need = n.fontSize >= 24 || (n.fontSize >= 18.5 && n.fontWeight >= 600) ? 3 : 4.5;
    const y = (ink.y + ink.y2) / 2, at = /** @type {number} */ (order.get(n.id));
    const back = [0.1, 0.5, 0.9].map(k => behind(resolved, at, ink.x + (ink.x2 - ink.x) * k, y)).filter(c => c !== null);
    if (back.length < 3) continue; // nothing opaque below: the page has no color of its own
    let worst = Infinity, on = '';
    for (const c of back) {
      const k = contrast(over(parse(b.fill), b.opacity, c), c);
      if (k < worst) { worst = k; on = hex(c); }
    }
    if (worst >= need - 0.05) continue;
    const key = `${n.fill} on ${on}`, f = faint.get(key) ?? { ratio: worst, need, ids: [] };
    f.ratio = Math.min(f.ratio, worst); f.need = Math.max(f.need, need); f.ids.push(n.id);
    faint.set(key, f);
  }
  for (const [id, { sides, ids }] of tight) {
    const p = box.get(id), across = sides.has('left') || sides.has('right');
    warnings.push(`Text at the edge: in ${label(p)}, ${some(ids)} ${ids.length > 1 ? 'are' : 'is'} ${[...sides].map(([s, d]) => `${r(Math.max(0, d))}px from the ${s}`).join(' and ')}. Give the frame ${across ? 'padX' : 'padY'} and enough ${across ? 'width (or sizeW "hug")' : 'height (or sizeH "hug")'}.`);
  }
  for (const [key, { ratio, need, ids }] of faint) warnings.push(`Low contrast: ${some(ids)}: ${key} is ${r(ratio)}:1, needs ${need}:1. Change the text color or what is behind it.`);
}

/** Bounds of the drawn letters. A width that the engine does not give is left out. @param {Node} n raw @param {Node} b resolved */
function inkOf(n, b) {
  if (!b.lines?.length) return null;
  const x = Math.min(...b.lines.map((/** @type {any} */ l) => l.x));
  let x2 = b.x + b.w;
  if (n.textAlign === 'center') x2 -= x - b.x;
  // One line that starts at the left of a wider box: about how far it gets.
  else if (n.textAlign === 'left' && n.sizeW !== 'hug' && b.lines.length === 1) x2 = Math.min(x2, x + b.lines[0].text.length * n.fontSize * 0.5);
  return { x, x2: Math.max(x, x2), y: b.lines[0].y - n.fontSize * 0.72, y2: b.lines.at(-1).y + (/[gjpqy,;()[\]{}|QÇç]/.test(b.lines.at(-1).text) ? n.fontSize * 0.2 : 0) };
}

/** Whether the box of a frame can be told from what is behind it. @param {Node} p @param {Node[]} resolved @param {number} at */
function edgeShows(p, resolved, at) {
  const back = behind(resolved, at, p.x + p.w / 2, p.y + p.h / 2);
  const differs = (/** @type {string} */ c) => {
    const [, , , a] = parse(c);
    if (!c || a * p.opacity < 0.04) return false;
    return !back || over(parse(c), p.opacity, back).some((v, i) => Math.abs(v - back[i]) > 4);
  };
  return !!(p.image || p.gradient || p.shadow) || differs(p.fill) || (p.strokeW > 0 && differs(p.stroke));
}

/** The color painted at a point by the first `end` nodes, or null if nothing opaque is there or it is a picture. @param {Node[]} resolved @param {number} end @param {number} x @param {number} y @returns {Rgb | null} */
function behind(resolved, end, x, y) {
  /** @type {{ c: number[], k: number }[]} */ const layers = [];
  for (let i = end - 1; i >= 0; i--) {
    const n = resolved[i];
    if (n.type === 'text' || n.type === 'icon' || !(n.fill || n.gradient || n.image) || !paints(n, x, y)) continue;
    // From the top: the gradient, the picture, the fill.
    for (const c of [n.gradient && gradientAt(n, x, y), n.image && 'picture', n.fill && parse(n.fill)]) {
      if (!c) continue;
      if (c === 'picture') return null;
      layers.push({ c, k: n.opacity });
      if (c[3] * n.opacity < 0.999) continue;
      let out = /** @type {Rgb} */ (c.slice(0, 3));
      for (const l of layers.reverse().slice(1)) out = over(l.c, l.k, out);
      return out;
    }
  }
  return null;
}

/** The color of a linear gradient at a point, with the angles of CSS. @param {Node} n @param {number} x @param {number} y @returns {number[]} */
function gradientAt(n, x, y) {
  const a = n.gradient.angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
  const length = Math.abs(n.w * dx) + Math.abs(n.h * dy) || 1;
  const t = ((x - n.x - n.w / 2) * dx + (y - n.y - n.h / 2) * dy) / length + 0.5;
  const stops = n.gradient.stops, next = stops.findIndex((/** @type {any} */ s) => s[1] >= t);
  if (next === 0) return parse(stops[0][0]);
  if (next < 0) return parse(stops.at(-1)[0]);
  const [c0, t0] = stops[next - 1], [c1, t1] = stops[next], k = (t - t0) / (t1 - t0 || 1), to = parse(c1);
  return parse(c0).map((v, i) => v + (to[i] - v) * k);
}

/** @param {Node} n @param {number} x @param {number} y */
function paints(n, x, y) {
  if (n.type === 'ellipse') {
    if (((x - n.x) / n.w * 2 - 1) ** 2 + ((y - n.y) / n.h * 2 - 1) ** 2 > 1) return false;
  } else if (!inRound(n.x, n.y, n.w, n.h, n.radius, x, y)) return false;
  return (n.clips ?? []).every((/** @type {[number, number, number, number, number]} */ c) => inRound(...c, x, y));
}
/** Whether a point is inside a box with rounded corners. @param {number} x @param {number} y @param {number} w @param {number} h @param {number} radius @param {number} px @param {number} py */
function inRound(x, y, w, h, radius, px, py) {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const k = Math.min(radius || 0, w / 2, h / 2);
  const dx = Math.max(x + k - px, px - x - w + k, 0), dy = Math.max(y + k - py, py - y - h + k, 0);
  return dx * dx + dy * dy <= k * k + 1e-6;
}

/** @param {string} c "#rrggbb" or "#rrggbbaa" @returns {[number, number, number, number]} */
const parse = c => [1, 3, 5, 7].map(i => i < 7 ? parseInt(c.slice(i, i + 2), 16) || 0 : c.length > 7 ? parseInt(c.slice(7), 16) / 255 : 1);
/** @param {number[]} c @param {number} opacity @param {Rgb} back @returns {Rgb} */
const over = (c, opacity, back) => /** @type {Rgb} */ (back.map((v, i) => v + (c[i] - v) * c[3] * opacity));
/** @param {Rgb} c */
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
/** @param {Rgb} c */
const light = c => { const [R, G, B] = c.map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * R + 0.7152 * G + 0.0722 * B; };
/** WCAG contrast. @param {Rgb} a @param {Rgb} b */
const contrast = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/**
 * Rules of `motion` that would do nothing when the design is played.
 * @param {Node[]} roots @param {Map<string, Node>} byId @param {Map<string, Node[]>} kids @param {Map<string, any>} box
 */
function motionProblems(roots, byId, kids, box) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const dead = [];
  let moves = false;
  const clicks = (/** @type {Node} */ n) => { for (let m = n, i = 0; m && i < 20; m = byId.get(m.source), i++) if (/(^|, )click /.test(m.motion ?? '')) return true; return false; };
  const inner = (/** @type {Node} */ n) => clicks(n) || (kids.get(n.id) ?? []).some(inner);
  /** Whether what it holds fades with the scroll and nothing else ever moves. @param {Node} n */
  const still = n => {
    const all = (/** @type {Node} */ x) => [...readMotion(x.motion), ...(kids.get(x.id) ?? []).flatMap(all)], held = (kids.get(n.id) ?? []).flatMap(all);
    return held.some(x => x.when === 'scroll' && (x.what === 'appear' || x.what === 'fade')) && !held.some(x => x.when === 'loop' || x.when === 'mouse' || (x.when === 'scroll' && ['up', 'down', 'left', 'right', 'grow', 'shrink'].includes(x.what)));
  };
  const visit = (/** @type {Node} */ n) => {
    if (n.motion) moves = true;
    if (n.type === 'frame' && !byId.get(n.id)?.component && /\b(button|bot[oó]n|cta|link|enlace)\b/i.test(n.name)) {
      let led = inner(n);
      for (let m = byId.get(n.parent); m && !led; m = byId.get(m.parent)) led = clicks(m) || m.component === 'main' || m.component === 'set';
      if (!led) dead.push(n.id);
    }
    // A layer that only repeats the rule of its component is reported there.
    const repeated = n.source && byId.get(n.source)?.motion === n.motion;
    if (n.motion && !repeated) for (const rule of readMotion(n.motion)) {
      if (AIMED.includes(rule.what)) {
        const to = byId.get(rule.to), top = to?.type === 'frame';
        if (!to) out.push(`Motion: ${label(n)} has "${rule.what} ${rule.to}", and there is no node "${rule.to}".`);
        else if ((rule.what === 'go' || rule.what === 'open') && !top) out.push(`Motion: ${label(n)} has "${rule.what} ${rule.to}", which is not a frame.`);
        else if ((rule.what === 'next' || rule.what === 'prev') && (kids.get(to.id)?.length ?? 0) < 2) out.push(`Motion: ${label(n)} moves ${label(to)}, which does not hold several cards. Name the row that holds them.`);
      }
      if (rule.what === 'state') {
        let main = n;
        for (let i = 0; main && main.component !== 'main' && i < 20; i++) main = byId.get(main.source);
        const set = main && byId.get(main.parent), asked = rule.variant.split(', ');
        if (set?.component !== 'set') out.push(`Motion: ${label(n)} has "state [${rule.variant}]" but no variants. Make it a component with variants, or use lift, grow, shrink or dim.`);
        else if (!(kids.get(set.id) ?? []).some(v => asked.every(a => v.variant.split(', ').includes(a)))) out.push(`Motion: ${label(n)} has "state [${rule.variant}]", and ${label(set)} has only: ${(kids.get(set.id) ?? []).map(v => v.variant).join(' | ')}.`);
      }
      if (rule.what === 'pin') {
        const a = box.get(n.id), b = box.get(n.parent);
        if (!b) out.push(`Motion: ${label(n)} has "scroll pin" but it is not inside another frame.`);
        else if (still(n)) out.push(`Motion: in the pinned ${label(n)} things only appear and fade, which looks like slides. Paint the backdrop, the protagonist and what is nearest apart, move each one differently ("scroll up 40px", "scroll grow 135%", "scroll up 420px") and give something a slow loop (sway, drift, float).`);
        if (a && b && b.h < a.h * 1.5) out.push(`Motion: ${label(n)} is ${r(a.h)}px high and stays while its parent passes, but ${label(byId.get(n.parent))} is only ${r(b.h)}px. Make the parent 2 to 5 times as high, with the rest of the scene in it.`);
      }
      if (rule.what === 'words' && n.type !== 'text') out.push(`Motion: ${label(n)} has "scroll words" and is not a text.`);
      if (rule.what === 'count' && !/\d/.test(n.text ?? '')) out.push(`Motion: ${label(n)} counts, but its text has no number.`);
    }
    (kids.get(n.id) ?? []).forEach(visit);
  };
  roots.forEach(visit);
  if (moves && dead.length) out.push(`These lead nowhere when the design is played: ${dead.slice(0, 20).join(', ')}. Give each one "click go <id of a screen or section>", "click open <id>" or "click visit <address that the person gave>". If it shows a button in a picture of the product, change its name.`);
  return out;
}
