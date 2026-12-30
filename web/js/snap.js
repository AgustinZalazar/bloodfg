// Snapping guides. Lines are {v, a, b}: position on the axis and extent on the other one.

export function snapLines(rects) {
  const xs = [], ys = [];
  for (const r of rects) {
    for (const v of [r.x, r.x + r.w / 2, r.x + r.w]) xs.push({ v, a: r.y, b: r.y + r.h });
    for (const v of [r.y, r.y + r.h / 2, r.y + r.h]) ys.push({ v, a: r.x, b: r.x + r.w });
  }
  return { xs, ys };
}

function best(values, lines, max) {
  let d = null;
  for (const v of values) for (const l of lines) {
    const k = l.v - v;
    if (Math.abs(k) <= max && (d === null || Math.abs(k) < Math.abs(d))) d = k;
  }
  return d;
}

function guidesFor(axis, values, lines, a, b) {
  const out = new Map();
  for (const v of values) for (const l of lines) {
    if (Math.abs(l.v - v) > 0.01) continue;
    const g = out.get(l.v) || { axis, v: l.v, a, b };
    g.a = Math.min(g.a, l.a); g.b = Math.max(g.b, l.b);
    out.set(l.v, g);
  }
  return [...out.values()];
}

/**
 * Snap `r`. `xs`/`ys` choose which of its lines can snap, as fractions of its size
 * (moving: 0, .5, 1; resizing from the right: [1]). Returns the correction and the guides.
 */
export function snapRect(r, lines, max, xf = [0, 0.5, 1], yf = [0, 0.5, 1]) {
  const dx = best(xf.map(f => r.x + r.w * f), lines.xs, max);
  const dy = best(yf.map(f => r.y + r.h * f), lines.ys, max);
  const x = r.x + (dx || 0), y = r.y + (dy || 0);
  const guides = [];
  if (dx !== null) guides.push(...guidesFor('x', xf.map(f => x + r.w * f), lines.xs, y, y + r.h));
  if (dy !== null) guides.push(...guidesFor('y', yf.map(f => y + r.h * f), lines.ys, x, x + r.w));
  return { dx: dx || 0, dy: dy || 0, snappedX: dx !== null, snappedY: dy !== null, guides };
}
