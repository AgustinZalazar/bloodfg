// Pure geometry. Rects are {x,y,w,h}. A view is {x,y,z}: screen = world * z + (x, y).

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round2 = v => Math.round(v * 100) / 100 || 0;

export const rectFrom = (a, b) => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y),
});
export const contains = (r, p) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
export const intersects = (a, b) =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export function union(rects) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const toWorld = (v, p) => ({ x: (p.x - v.x) / v.z, y: (p.y - v.y) / v.z });
export const toScreen = (v, p) => ({ x: p.x * v.z + v.x, y: p.y * v.z + v.y });
export const rectToScreen = (v, r) => ({ x: r.x * v.z + v.x, y: r.y * v.z + v.y, w: r.w * v.z, h: r.h * v.z });

/** Zoom keeping the world point under the screen point `p` still. */
export function zoomAt(v, p, factor) {
  const z = clamp(v.z * factor, MIN_ZOOM, MAX_ZOOM);
  const w = toWorld(v, p);
  return { x: p.x - w.x * z, y: p.y - w.y * z, z };
}

/** View that centres `r` in `area` (screen rect), never above `maxZ`. */
export function fitView(r, area, pad = 48, maxZ = 1) {
  const z = clamp(Math.min(
    Math.max(1, area.w - pad * 2) / Math.max(1, r.w),
    Math.max(1, area.h - pad * 2) / Math.max(1, r.h), maxZ), MIN_ZOOM, MAX_ZOOM);
  return { z, x: area.x + area.w / 2 - (r.x + r.w / 2) * z, y: area.y + area.h / 2 - (r.y + r.h / 2) * z };
}

/** Resize by dragging `handle` by (dx,dy). Sizes stop at 1; they never flip. */
export function resizeRect(r, handle, dx, dy, { ratio = false, center = false } = {}) {
  const west = handle.includes('w'), east = handle.includes('e');
  const north = handle.includes('n'), south = handle.includes('s');
  const k = center ? 2 : 1;
  let w = r.w + (east ? dx * k : west ? -dx * k : 0);
  let h = r.h + (south ? dy * k : north ? -dy * k : 0);
  if (ratio && r.w > 0 && r.h > 0) {
    const sw = w / r.w, sh = h / r.h;
    const horizontal = east || west, vertical = north || south;
    const s = horizontal && vertical ? (Math.abs(sw - 1) > Math.abs(sh - 1) ? sw : sh) : horizontal ? sw : sh;
    const safe = Math.max(s, 1 / r.w, 1 / r.h);
    w = r.w * safe; h = r.h * safe;
  }
  w = Math.max(1, w); h = Math.max(1, h);
  const ax = center || (!east && !west) ? 0.5 : west ? 1 : 0;
  const ay = center || (!north && !south) ? 0.5 : north ? 1 : 0;
  return { x: r.x + (r.w - w) * ax, y: r.y + (r.h - h) * ay, w, h };
}

/** Where `r`, inside bounds `from`, ends up when the bounds become `to`. */
export function scaleInto(r, from, to) {
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  return { x: to.x + (r.x - from.x) * sx, y: to.y + (r.y - from.y) * sy, w: r.w * sx, h: r.h * sy };
}

/** Distance between ruler marks, in world units, so labels stay readable. */
export function rulerStep(z, minPx = 64) {
  const raw = minPx / z, base = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (base * m >= raw) return Math.max(1, base * m);
  return base * 10;
}
