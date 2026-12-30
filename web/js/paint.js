// How the newer kinds of paint are drawn on the canvas. render.js decides what and where.
import { ICON_PATHS } from './icons.js';

const paths = new Map();
/** A line icon in its 24x24 grid, centred and as large as fits, like an SVG. */
export function drawIcon(ctx, name, r, color, weight) {
  const d = ICON_PATHS[name], s = Math.min(r.w, r.h) / 24;
  if (!d || !color || !(s > 0) || !(weight > 0)) return;
  if (!paths.has(name)) paths.set(name, new Path2D(d));
  ctx.save();
  ctx.translate(r.x + (r.w - 24 * s) / 2, r.y + (r.h - 24 * s) / 2);
  ctx.scale(s, s);
  ctx.strokeStyle = color; ctx.lineWidth = weight; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(paths.get(name));
  ctx.restore();
}
