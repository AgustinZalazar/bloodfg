// Draws the document and everything on top of it. Only runs when something asked for a frame.
import { state, doc, readOnly } from './store.js';
import { rectToScreen, rulerStep, union, HANDLES } from './geometry.js';
import { topmost } from './tree.js';
import { drawIcon, drawShadows, linear, reach } from './paint.js';
import { load, stack } from './fonts.js';
import { drawImage, loadImage } from './images.js';

export const RULER = 20;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.overlay = { hover: null, guides: [], marquee: null, insert: null, draft: null, drop: null };
    this.labels = [];
    this.w = this.h = 0;
    this.queued = false;
    const css = getComputedStyle(document.documentElement);
    this.c = new Proxy({}, { get: (o, k) => (o[k] ??= css.getPropertyValue(`--${k}`).trim()) });
  }

  resize() {
    const dpr = devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.draw();
  }

  paint() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.draw(); });
  }

  /** Rect of a resolved node with the local preview applied. */
  rect(n) {
    const p = state.preview.get(n.id);
    return p ? { x: n.x + (p.dx || 0), y: n.y + (p.dy || 0), w: p.w ?? n.w, h: p.h ?? n.h } : n;
  }

  draw() {
    const { ctx } = this, d = doc(), v = state.viewport;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.c.booth;
    ctx.fillRect(0, 0, this.w, this.h);
    this.labels = [];
    if (d) {
      ctx.save();
      ctx.translate(v.x, v.y); ctx.scale(v.z, v.z);
      this.nodes(d, { x: -v.x / v.z, y: -v.y / v.z, w: this.w / v.z, h: this.h / v.z });
      ctx.restore();
      this.frameLabels(d);
      if (readOnly() && state.marks) this.marks(d);
      this.selection(d);
    }
    this.tools();
    this.rulers(d);
    this.painted?.();
  }

  // Clipping comes from the ancestors (not from the engine's `clips`) so that previews are right
  // while dragging. A dragged layer is never clipped by what it leaves.
  clips(d, id, memo) {
    if (!id || state.preview.get(id)?.root) return NONE;
    let c = memo.get(id);
    if (c) return c;
    const raw = d.tree.byId.get(id), n = d.resById.get(id);
    const up = raw ? this.clips(d, raw.parent, memo) : NONE;
    c = raw?.clip && n ? [...up, { ...this.rect(n), radius: n.radius }] : up;
    memo.set(id, c);
    return c;
  }

  /** Waits for the fonts and images of a document; the editor does not, it paints again when they come. */
  ready(d) { return Promise.all([...[...new Set(d.res.map(n => n.font))].map(load), ...d.res.filter(n => n.image).map(n => loadImage(n.image))]); }

  nodes(d, view) {
    const { ctx } = this, z = state.viewport.z, memo = new Map();
    let active = NONE, font = '';
    // One glyph after another, as the engine measures: no kerning and no ligatures.
    ctx.fontKerning = 'none'; ctx.textRendering = 'optimizeSpeed';
    ctx.textBaseline = 'alphabetic';
    for (const n of d.res) {
      const p = state.preview.get(n.id), r = this.rect(n), far = reach(n);
      if (r.x - far > view.x + view.w || r.y - far > view.y + view.h || r.x + r.w + far < view.x || r.y + r.h + far < view.y) {
        // Text may overflow its box, so only its lines decide.
        if (!n.lines?.length || r.y + n.lines.at(-1).y - n.y + n.fontSize < view.y || r.y - n.fontSize > view.y + view.h
          || r.x > view.x + view.w || r.x + Math.max(r.w, 4000) < view.x) continue;
      }
      const clip = p?.root ? NONE : this.clips(d, n.parent, memo);
      if (clip !== active) {
        if (active !== NONE) { ctx.restore(); font = ''; }
        if (clip !== NONE) {
          ctx.save();
          for (const c of clip) { ctx.beginPath(); shape(ctx, c, c.radius); ctx.clip(); }
        }
        active = clip;
      }
      ctx.globalAlpha = p?.opacity ?? n.opacity;
      const fill = p?.fill ?? n.fill, stroke = p?.stroke ?? n.stroke;
      if (n.type === 'text') {
        if (!fill || state.editing === n.id || !n.lines) continue;
        ctx.fillStyle = fill;
        const f = `${n.fontWeight >= 600 ? 700 : 400} ${n.fontSize}px ${stack(n.font)}`;
        if (f !== font) {
          ctx.font = font = f;
          if (load(n.font) !== true) load(n.font).then(() => this.paint());
        }
        const dx = p?.dx || 0, dy = p?.dy || 0, tiny = n.fontSize * z < 2.5;
        if (tiny) ctx.globalAlpha *= 0.4;
        for (const l of n.lines) {
          if (tiny) ctx.fillRect(l.x + dx, l.y + dy - n.fontSize * 0.5, l.text.length * n.fontSize * 0.5, n.fontSize * 0.5);
          else ctx.fillText(l.text, l.x + dx, l.y + dy);
        }
        continue;
      }
      if (n.type === 'icon') { drawIcon(ctx, n.icon, r, fill, n.strokeW); continue; }
      if (n.shadow) drawShadows(ctx, n.shadow, r, n.radius, n.type === 'ellipse');
      const picture = n.image ? loadImage(n.image) : null;
      if (picture instanceof Promise) picture.then(() => this.paint());
      for (const paint of [fill, picture, n.gradient && linear(ctx, n.gradient, r)]) {
        if (!paint || paint instanceof Promise) continue;
        if (paint === picture) { drawImage(ctx, picture, r, n.fit, () => (n.type === 'ellipse' ? oval(ctx, r) : shape(ctx, r, n.radius))); continue; }
        ctx.fillStyle = paint;
        if (n.type === 'ellipse' || n.radius) { ctx.beginPath(); n.type === 'ellipse' ? oval(ctx, r) : shape(ctx, r, n.radius); ctx.fill(); }
        else ctx.fillRect(r.x, r.y, r.w, r.h);
      }
      if (stroke && n.strokeW > 0) {
        // Inside the box, like a CSS border.
        const s = Math.min(n.strokeW, r.w, r.h), i = { x: r.x + s / 2, y: r.y + s / 2, w: r.w - s, h: r.h - s };
        ctx.strokeStyle = stroke; ctx.lineWidth = s;
        ctx.beginPath();
        n.type === 'ellipse' ? oval(ctx, i) : shape(ctx, i, Math.max(0, n.radius - s / 2));
        ctx.stroke();
      }
    }
    if (active !== NONE) ctx.restore();
    ctx.globalAlpha = 1;
  }

  ui(size = 11, weight = 400) { this.ctx.font = `${weight} ${size}px ${this.c.face}`; this.ctx.textBaseline = 'middle'; }

  frameLabels(d) {
    const { ctx } = this;
    this.ui(12);
    for (const n of d.res) {
      if (n.parent || n.type !== 'frame') continue;
      const s = rectToScreen(state.viewport, this.rect(n));
      if (s.w < 24 || s.x > this.w || s.x + s.w < 0 || s.y < 0 || s.y - 16 > this.h) continue;
      const text = fit(ctx, n.name, s.w);
      ctx.fillStyle = state.selection.has(n.id) ? this.c.hand : this.c['booth-ink'];
      ctx.fillText(text, s.x, s.y - 10);
      this.labels.push({ id: n.id, x: s.x, y: s.y - 20, w: ctx.measureText(text).width, h: 20 });
    }
  }

  box(r, color, width = 1, dash = [], grow = 0) {
    const { ctx } = this, s = rectToScreen(state.viewport, r);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
    ctx.strokeRect(s.x - grow, s.y - grow, s.w + grow * 2, s.h + grow * 2);
    ctx.setLineDash([]);
    return s;
  }

  // Blue pencil: what the agent did. Solid + added, dashed ± changed, hatched − removed.
  marks(d) {
    const diff = state.diffs[state.view], main = state.docs.main;
    if (!diff) return;
    const blue = this.c.machine;
    if (main) for (const id of topmost(main.tree, diff.removed)) {
      const n = main.resById.get(id);
      if (!n) continue;
      const s = this.box(n, blue, 1);
      this.hatch(s, blue);
      this.tab(s, '−', blue);
    }
    for (const id of diff.changed) {
      const n = d.resById.get(id);
      if (n) this.tab(this.box(n, blue, 1.5, [5, 4], 2), '±', blue);
    }
    for (const id of topmost(d.tree, diff.added)) {
      const n = d.resById.get(id);
      if (n) this.tab(this.box(n, blue, 1.5, [], 2), '+', blue);
    }
  }

  hatch(s, color) {
    const { ctx } = this;
    const x0 = Math.max(s.x, 0), y0 = Math.max(s.y, 0), x1 = Math.min(s.x + s.w, this.w), y1 = Math.min(s.y + s.h, this.h);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
    ctx.globalAlpha = 0.55; ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath();
    const h = y1 - y0;
    for (let x = Math.floor((x0 - h) / 8) * 8; x < x1; x += 8) { ctx.moveTo(x, y1); ctx.lineTo(x + h, y0); }
    ctx.stroke();
    ctx.restore();
  }

  tab(s, sign, color) {
    if (s.w < 10 && s.h < 10) return;
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.fillRect(s.x + s.w - 12, s.y - 17, 15, 15);
    ctx.fillStyle = this.c['on-mark'];
    this.ui(13, 700);
    ctx.textAlign = 'center';
    ctx.fillText(sign, s.x + s.w - 4.5, s.y - 9);
    ctx.textAlign = 'left';
  }

  selection(d) {
    const { ctx } = this, red = this.c.hand;
    const scope = d.resById.get(state.scope);
    if (scope) this.box(this.rect(scope), red, 1, [1, 3]);
    const hover = d.resById.get(this.overlay.hover);
    if (hover && !state.selection.has(hover.id)) this.box(this.rect(hover), red, 1);
    const drop = d.resById.get(this.overlay.drop);
    if (drop) this.box(this.rect(drop), red, 2);
    const rects = this.selectedRects(d);
    if (!rects.length || state.editing) return;
    for (const r of rects) this.box(r, red, rects.length > 1 ? 1 : 1.5);
    const b = union(rects), s = rectToScreen(state.viewport, b);
    if (rects.length > 1) this.box(b, red, 1, [4, 3]);
    if (!readOnly() && !state.preview.size) {
      ctx.fillStyle = this.c.paper; ctx.strokeStyle = red; ctx.lineWidth = 1.25;
      for (const h of HANDLES) {
        const side = h.length === 1;
        if (side && (h === 'n' || h === 's' ? s.w : s.h) < 32) continue;
        const x = h.includes('w') ? s.x : h.includes('e') ? s.x + s.w : s.x + s.w / 2;
        const y = h.includes('n') ? s.y : h.includes('s') ? s.y + s.h : s.y + s.h / 2;
        ctx.beginPath(); ctx.rect(x - 3.5, y - 3.5, 7, 7); ctx.fill(); ctx.stroke();
      }
    }
    // Measurement tag, like the note beside a dimension line.
    const label = `${num(b.w)} × ${num(b.h)}`;
    this.ui(11, 600);
    const w = ctx.measureText(label).width + 10, x = s.x + s.w / 2 - w / 2, y = s.y + s.h + 8;
    ctx.fillStyle = red; ctx.fillRect(x, y, w, 17);
    ctx.fillStyle = this.c['on-mark']; ctx.fillText(label, x + 5, y + 9);
  }

  selectedRects(d) {
    const out = [];
    for (const id of state.selection) { const n = d.resById.get(id); if (n) out.push(this.rect(n)); }
    return out;
  }

  tools() {
    const { ctx, overlay: o } = this, red = this.c.hand, v = state.viewport;
    if (o.draft) {
      const s = this.box(o.draft, red, 1.5);
      ctx.fillStyle = red; ctx.globalAlpha = 0.08; ctx.fillRect(s.x, s.y, s.w, s.h); ctx.globalAlpha = 1;
    }
    if (o.marquee) {
      const s = this.box(o.marquee, red, 1);
      ctx.fillStyle = red; ctx.globalAlpha = 0.1; ctx.fillRect(s.x, s.y, s.w, s.h); ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = red; ctx.lineWidth = 1;
    for (const g of o.guides) {
      ctx.beginPath();
      if (g.axis === 'x') { const x = Math.round(g.v * v.z + v.x) + 0.5; ctx.moveTo(x, g.a * v.z + v.y); ctx.lineTo(x, g.b * v.z + v.y); }
      else { const y = Math.round(g.v * v.z + v.y) + 0.5; ctx.moveTo(g.a * v.z + v.x, y); ctx.lineTo(g.b * v.z + v.x, y); }
      ctx.stroke();
    }
    if (o.insert) {
      const i = o.insert;
      ctx.lineWidth = 3; ctx.beginPath();
      ctx.moveTo(i.x0 * v.z + v.x, i.y0 * v.z + v.y); ctx.lineTo(i.x1 * v.z + v.x, i.y1 * v.z + v.y);
      ctx.stroke();
    }
  }

  // Rulers carry the two pencils: red for the selection, blue for the agent's changes.
  rulers(d) {
    const { ctx } = this, v = state.viewport, step = rulerStep(v.z), minor = step / 5;
    ctx.fillStyle = this.c.board;
    ctx.fillRect(0, 0, this.w, RULER); ctx.fillRect(0, 0, RULER, this.h);
    if (d) {
      const diff = readOnly() && state.marks && state.diffs[state.view];
      if (diff) for (const id of [...diff.added, ...diff.changed]) { const n = d.resById.get(id); if (n) this.span(n, this.c.machine, 0.7, 3); }
      const b = union(this.selectedRects(d));
      if (b) this.span(b, this.c.hand, 1, 3);
    }
    ctx.strokeStyle = this.c['ruler-ink']; ctx.fillStyle = this.c['ink-3']; ctx.lineWidth = 1;
    this.ui(10);
    ctx.beginPath();
    for (let k = Math.floor((RULER - v.x) / v.z / minor); ; k++) {
      const x = Math.round(k * minor * v.z + v.x) + 0.5;
      if (x > this.w) break;
      if (x < RULER) continue;
      const major = k % 5 === 0;
      ctx.moveTo(x, major ? 4 : 13); ctx.lineTo(x, 16);
      if (major) ctx.fillText(String(Math.round(k * minor)), x + 3, 8);
    }
    for (let k = Math.floor((RULER - v.y) / v.z / minor); ; k++) {
      const y = Math.round(k * minor * v.z + v.y) + 0.5;
      if (y > this.h) break;
      if (y < RULER) continue;
      const major = k % 5 === 0;
      ctx.moveTo(major ? 4 : 13, y); ctx.lineTo(16, y);
      if (major) { ctx.save(); ctx.translate(8, y - 3); ctx.rotate(-Math.PI / 2); ctx.fillText(String(Math.round(k * minor)), 0, 0); ctx.restore(); }
    }
    ctx.stroke();
    ctx.fillStyle = this.c.board; ctx.fillRect(0, 0, RULER, RULER);
    ctx.fillStyle = this.c.line;
    ctx.fillRect(0, RULER - 1, this.w, 1); ctx.fillRect(RULER - 1, 0, 1, this.h);
  }

  span(r, color, alpha, thick) {
    const { ctx } = this, s = rectToScreen(state.viewport, r);
    ctx.fillStyle = color; ctx.globalAlpha = alpha;
    ctx.fillRect(s.x, RULER - thick, Math.max(1, s.w), thick);
    ctx.fillRect(RULER - thick, s.y, thick, Math.max(1, s.h));
    ctx.globalAlpha = 1;
  }
}

const NONE = [];
const num = v => String(Math.round(v * 10) / 10).replace('.', ',');
function shape(ctx, r, radius) {
  if (radius > 0) ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
  else ctx.rect(r.x, r.y, r.w, r.h);
}
const oval = (ctx, r) => ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(text.slice(0, n) + '…').width > max) n = Math.floor(n * 0.8);
  return text.slice(0, n) + '…';
}
