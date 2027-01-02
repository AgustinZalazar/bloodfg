// Paints an SVG that an AI wrote into a picture, with a texture over it. Only the hidden page that
// draws for the AIs uses it: see server/src/render.mjs. An SVG in an <img> runs no scripts and asks
// for no files.

/** The same numbers every time, so that a scene painted again in other colors has its marks in the same places. */
function dice(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

/** Repaints a picture with marks that take their color from it. */
function marks(ctx, w, h, { kind, size, amount, k }, rnd) {
  const src = ctx.getImageData(0, 0, w, h).data, at = (x, y) => (Math.min(h - 1, Math.max(0, y | 0)) * w + Math.min(w - 1, Math.max(0, x | 0))) * 4;
  const light = i => src[i] * 0.3 + src[i + 1] * 0.59 + src[i + 2] * 0.11;
  // Large ones first, then finer ones: the edges crumble and the shapes stay readable.
  const passes = kind === 'brush' ? [[2.2, 1], [1.2, 1.2], [0.6, 0.8]] : [[1.6, 1], [1, 1.1], [0.55, 0.7]];
  for (const [f, cover] of passes) {
    const r = Math.max(0.7, size * f * k), n = Math.min(260_000, Math.round(w * h * cover / (r * r * (kind === 'brush' ? 5 : 2.4))));
    for (let j = 0; j < n; j++) {
      const x = rnd() * w, y = rnd() * h, far = r * (0.6 + 2.2 * amount), i = at(x + (rnd() - 0.5) * far, y + (rnd() - 0.5) * far);
      if (src[i + 3] < 110) continue;
      const shift = (rnd() - 0.5) * 46 * amount, warm = (rnd() - 0.5) * 14 * amount;
      ctx.fillStyle = `rgba(${clamp(src[i] + shift + warm)},${clamp(src[i + 1] + shift)},${clamp(src[i + 2] + shift - warm)},${src[i + 3] / 255})`;
      ctx.beginPath();
      if (kind === 'brush') { // along the shapes, across the change of light
        const d = Math.max(2, r * 1.5), a = Math.atan2(light(at(x, y + d)) - light(at(x, y - d)), light(at(x + d, y)) - light(at(x - d, y))) + Math.PI / 2 + (rnd() - 0.5) * 0.7;
        ctx.ellipse(x, y, r * (1.8 + rnd() * 1.6), r * (0.3 + rnd() * 0.25), a, 0, 7);
      } else ctx.arc(x, y, r * (0.45 + rnd() * 0.75), 0, 7);
      ctx.fill();
    }
  }
}
function halftone(ctx, w, h, { size, k }) {
  const src = ctx.getImageData(0, 0, w, h).data, step = Math.max(3, size * 2 * k), c = Math.cos(0.5), s = Math.sin(0.5), reach = Math.hypot(w, h);
  ctx.globalAlpha = 0.28; ctx.globalCompositeOperation = 'copy'; ctx.drawImage(ctx.canvas, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  for (let v = -reach; v < reach; v += step) for (let u = -reach; u < reach; u += step) {
    const x = u * c - v * s, y = u * s + v * c;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = ((y | 0) * w + (x | 0)) * 4;
    if (src[i + 3] < 40) continue;
    const l = (src[i] * 0.3 + src[i + 1] * 0.59 + src[i + 2] * 0.11) / 255;
    ctx.fillStyle = `rgb(${src[i]},${src[i + 1]},${src[i + 2]})`; ctx.beginPath(); ctx.arc(x, y, step * (0.28 + 0.42 * Math.abs(l - 0.5) * 2), 0, 7); ctx.fill();
  }
}
function grain(ctx, w, h, amount, rnd) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { const n = (rnd() + rnd() - 1) * 90 * amount; d[i] = clamp(d[i] + n); d[i + 1] = clamp(d[i + 1] + n); d[i + 2] = clamp(d[i + 2] + n); }
  ctx.putImageData(img, 0, 0);
}

/** @param {{ svg: string, w: number, h: number, scale: number, texture: string, size: number, amount: number }} o */
export async function paintSvg(o) {
  const url = URL.createObjectURL(new Blob([o.svg], { type: 'image/svg+xml' })), img = new Image();
  try {
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('BAD_SVG')); img.src = url; });
    const w = Math.round(o.w * o.scale), h = Math.round(o.h * o.scale), canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }), rnd = dice(w * 7919 + h);
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    let seen = 0; for (let i = 3; i < px.length; i += 400) if (px[i]) seen++;
    if (!seen) throw new Error('EMPTY_SVG');
    const t = { kind: o.texture, size: o.size, amount: o.amount, k: o.scale };
    if (o.texture === 'dots' || o.texture === 'brush') marks(ctx, w, h, t, rnd);
    if (o.texture === 'halftone') halftone(ctx, w, h, t);
    if (o.texture === 'grain') grain(ctx, w, h, o.amount, rnd);
    const small = document.createElement('canvas'), f = Math.min(1, 1100 / w, 900 / h);
    small.width = Math.max(1, Math.round(w * f)); small.height = Math.max(1, Math.round(h * f));
    const s = small.getContext('2d'); s.fillStyle = '#b4b6b3'; s.fillRect(0, 0, small.width, small.height); s.drawImage(canvas, 0, 0, small.width, small.height);
    return { webp: canvas.toDataURL('image/webp', 0.88).split(',')[1], look: small.toDataURL('image/jpeg', 0.8).split(',')[1] };
  } finally { URL.revokeObjectURL(url); }
}
