// How the newer kinds of paint are drawn on the canvas. render.js decides what and where.
import { ICON_PATHS } from './icons.js';

const TAU = Math.PI * 2;
function outline(ctx, r, radius, oval) {
  if (oval) ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, TAU);
  else if (radius > 0) ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
  else ctx.rect(r.x, r.y, r.w, r.h);
}

/** How far the shadows of a node reach past its box. */
export const reach = n => (n.shadow ? Math.max(...n.shadow.map(([x, y, blur, spread]) => Math.max(Math.abs(x), Math.abs(y)) + blur + Math.max(0, spread))) : 0);

/** Like CSS box-shadow: only outside the box, the first one on top. */
export function drawShadows(ctx, list, r, radius, oval) {
  const z = ctx.getTransform().a;
  for (const [x, y, blur, spread, color] of [...list].reverse()) {
    const s = { x: r.x - spread, y: r.y - spread, w: r.w + spread * 2, h: r.h + spread * 2 }, far = blur * 2 + Math.max(Math.abs(x), Math.abs(y)) + 10;
    if (!(s.w > 0 && s.h > 0) || (Math.max(Math.abs(x), Math.abs(y)) + blur + Math.abs(spread)) * z < 0.4) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(s.x - far, s.y - far, s.w + far * 2, s.h + far * 2);
    outline(ctx, r, radius, oval);
    ctx.clip('evenodd');
    // The shape itself stays far to the left; only its shadow lands here. Offsets ignore the zoom.
    const away = s.w + far * 4;
    ctx.shadowColor = color; ctx.shadowBlur = blur * z; ctx.shadowOffsetX = (x + away) * z; ctx.shadowOffsetY = y * z;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    outline(ctx, { ...s, x: s.x - away }, radius > 0 ? Math.max(0, radius + spread) : 0, oval);
    ctx.fill();
    ctx.restore();
  }
}

const rgba = h => [1, 3, 5, 7].map((i, k) => (k === 3 && h.length < 9 ? 1 : parseInt(h.slice(i, i + 2), 16) / 255));
/** A canvas gradient with the geometry and the color mixing of CSS linear-gradient. */
export function linear(ctx, { angle, stops }, r) {
  const a = angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), half = (Math.abs(r.w * dx) + Math.abs(r.h * dy)) / 2;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  stops.forEach(([color, at], i) => {
    g.addColorStop(at, color);
    const next = stops[i + 1], p = rgba(color), q = next && rgba(next[0]);
    if (!next || p[3] === q[3] || at === next[1]) return;
    // CSS mixes colors multiplied by their opacity, the canvas does not: steps in between make up for it.
    for (let k = 1; k < 16; k++) {
      const t = k / 16, o = p[3] + (q[3] - p[3]) * t, c = [0, 1, 2].map(j => Math.round((p[j] * p[3] * (1 - t) + q[j] * q[3] * t) / (o || 1) * 255));
      g.addColorStop(at + (next[1] - at) * t, `rgba(${c.join()},${o})`);
    }
  });
  return g;
}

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
