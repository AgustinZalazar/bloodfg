// Hit testing over the resolved nodes (paint order, absolute coordinates).
import { contains, intersects } from './geometry.js';

/** Whether `p` is inside a clip `[x, y, w, h, radius]`. */
export function inRound([x, y, w, h, radius], p) {
  if (!contains({ x, y, w, h }, p)) return false;
  // Distance past the centre of the nearest corner, 0 along the straight sides.
  const dx = Math.max(x + radius - p.x, p.x - x - w + radius, 0), dy = Math.max(y + radius - p.y, p.y - y - h + radius, 0);
  return dx * dx + dy * dy <= radius * radius;
}

export function inNode(n, p, slack = 0) {
  const r = { x: n.x - slack, y: n.y - slack, w: n.w + slack * 2, h: n.h + slack * 2 };
  if (!contains(r, p)) return false;
  if (!n.clips.every(c => inRound(c, p))) return false;
  if (n.type !== 'ellipse') return true;
  const a = r.w / 2, b = r.h / 2;
  if (!a || !b) return false;
  return ((p.x - r.x - a) / a) ** 2 + ((p.y - r.y - b) / b) ** 2 <= 1;
}

/** Id of the topmost node under `p`, or null. */
export function hitTest(resolved, p, slack = 0, accept = null) {
  for (let i = resolved.length - 1; i >= 0; i--) {
    const n = resolved[i];
    if ((!accept || accept(n)) && inNode(n, p, slack)) return n.id;
  }
  return null;
}

/** Children of `scope` touched by the marquee. */
export const inMarquee = (resolved, rect, scope) =>
  resolved.filter(n => n.parent === scope && intersects(n, rect)).map(n => n.id);

/** Handle under a screen point, for a selection box in screen coordinates. */
export function hitHandle(box, p, reach = 6) {
  const { x, y, w, h } = box;
  if (p.x < x - reach || p.y < y - reach || p.x > x + w + reach || p.y > y + h + reach) return null;
  // On small boxes the inside stays free so they can still be dragged.
  const inX = Math.min(reach, w / 4), inY = Math.min(reach, h / 4);
  const v = p.y <= y + inY ? 'n' : p.y >= y + h - inY ? 's' : '';
  const s = p.x <= x + inX ? 'w' : p.x >= x + w - inX ? 'e' : '';
  return v + s || null;
}
