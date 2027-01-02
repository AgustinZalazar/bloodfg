// What is drawn over the document: labels, selection, guides, rulers and draft marks.
// Every line has a white casing, so the two inks read over any design and in both themes.
import { state, readOnly, talkKey } from './store.js';
import { Renderer, RULER } from './render.js';
import { partLabel, drawParts } from './parts-canvas.js';
import { rectToScreen, rulerStep, union, HANDLES } from './geometry.js';

const CASING = 'rgba(255, 255, 255, .9)';
const num = v => String(Math.round(v * 10) / 10).replace('.', ',');
const inks = () => {
  const css = getComputedStyle(document.documentElement), names = { hand: 'hand-mark', machine: 'machine-mark' };
  return new Proxy({}, { get: (o, k) => (o[k] ??= css.getPropertyValue(`--${names[k] || k}`).trim()) });
};

export class Overlay extends Renderer {
  constructor(canvas) {
    super(canvas);
    this.c = inks();
    addEventListener('themechange', () => { this.c = inks(); this.paint(); });
    document.fonts?.load('500 12px "Hanken Grotesk"').then(() => this.paint(), () => {});
  }

  /** Top frames rest on the desk like sheets of paper. */
  nodes(d, view) {
    const { ctx } = this, sheets = d.res.filter(n => !n.parent && n.type === 'frame' && n.fill);
    if (sheets.length <= 40) {
      ctx.save();
      ctx.fillStyle = this.c.booth; ctx.shadowColor = this.c['sheet-shadow'];
      ctx.shadowBlur = 28 * this.dpr; ctx.shadowOffsetY = 8 * this.dpr; // shadows ignore the zoom
      for (const n of sheets) {
        const r = this.rect(n);
        if (r.x > view.x + view.w || r.y > view.y + view.h || r.x + r.w < view.x || r.y + r.h < view.y) continue;
        ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(n.radius, r.w / 2, r.h / 2)); ctx.fill();
      }
      ctx.restore();
    }
    super.nodes(d, view);
  }

  frameLabels(d) {
    const { ctx } = this;
    this.ui(12, 500);
    for (const n of d.res) {
      if (n.parent || n.type !== 'frame') continue;
      const s = rectToScreen(state.viewport, this.rect(n));
      if (s.w < 24 || s.x > this.w || s.x + s.w < 0 || s.y < 0 || s.y - 16 > this.h) continue;
      ctx.fillStyle = state.selection.has(n.id) ? this.c['hand-text'] : this.c['booth-ink'];
      const mark = partLabel(ctx, d, n, s), text = fit(ctx, n.name, s.w - mark);
      ctx.fillText(text, s.x + mark, s.y - 11);
      const wide = mark + ctx.measureText(text).width;
      this.labels.push({ id: n.id, x: s.x, y: s.y - 21, w: wide, h: 21 });
      const by = state.teams.get(state.view)?.find(a => a.screen === n.id), t = by && state.talks.get(talkKey(state.view, by.id));
      if (t?.run && s.w > wide + 100) { this.tagAt(t.waiting ? 'En espera' : 'Dibujando', s.x + s.w - 48, s.y - 23, this.c.machine); this.ui(12, 500); }
    }
  }

  box(r, color, width = 1, dash = [], grow = 0) {
    const { ctx } = this, s = rectToScreen(state.viewport, r);
    ctx.beginPath();
    grow ? ctx.roundRect(s.x - grow, s.y - grow, s.w + grow * 2, s.h + grow * 2, 3) : ctx.rect(s.x, s.y, s.w, s.h);
    ctx.setLineDash([]); ctx.strokeStyle = CASING; ctx.lineWidth = width + 1.5; ctx.stroke();
    ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    ctx.setLineDash([]);
    return s;
  }

  /** Small sheet with + ± or −, the same sign as in the review and the layers. */
  tab(s, sign, color) {
    if (s.w < 14 && s.h < 14) return;
    const { ctx } = this, x = s.x + s.w - 9, y = s.y - 11;
    ctx.beginPath(); ctx.roundRect(x, y, 17, 17, 5);
    ctx.strokeStyle = CASING; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = '#fff'; this.ui(14, 600); ctx.textAlign = 'center';
    ctx.fillText(sign, x + 8.5, y + 9);
    ctx.textAlign = 'left';
  }

  tagAt(text, x, y, color) {
    const { ctx } = this;
    this.ui(11, 600);
    const w = ctx.measureText(text).width + 14;
    ctx.beginPath(); ctx.roundRect(x - w / 2, y, w, 19, 6);
    ctx.strokeStyle = CASING; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(text, x - w / 2 + 7, y + 10.5);
  }

  selection(d) {
    const { ctx } = this, red = this.c.hand;
    drawParts(this, d);
    this.attached(d);
    const scope = d.resById.get(state.scope);
    if (scope) this.box(this.rect(scope), red, 1, [2, 4]);
    const hover = d.resById.get(this.overlay.hover);
    if (hover && !state.selection.has(hover.id)) this.box(this.rect(hover), red, 1.5);
    const drop = d.resById.get(this.overlay.drop);
    if (drop) this.box(this.rect(drop), red, 2.5);
    const rects = this.selectedRects(d);
    if (!rects.length || state.editing) return;
    for (const r of rects) this.box(r, red, rects.length > 1 ? 1 : 1.5);
    const b = union(rects), s = rectToScreen(state.viewport, b);
    if (rects.length > 1) this.box(b, red, 1, [5, 4]);
    if (!readOnly() && !state.preview.size) {
      ctx.save();
      ctx.fillStyle = '#fff'; ctx.strokeStyle = red; ctx.lineWidth = 1.5;
      ctx.shadowColor = 'rgba(0, 0, 0, .28)'; ctx.shadowBlur = 3 * this.dpr; ctx.shadowOffsetY = this.dpr;
      for (const h of HANDLES) {
        const side = h.length === 1, wide = h === 'n' || h === 's';
        if (side && (wide ? s.w : s.h) < 32) continue;
        const x = h.includes('w') ? s.x : h.includes('e') ? s.x + s.w : s.x + s.w / 2;
        const y = h.includes('n') ? s.y : h.includes('s') ? s.y + s.h : s.y + s.h / 2;
        const w = side ? (wide ? 14 : 5) : 9, t = side ? (wide ? 5 : 14) : 9; // bars on the sides, squares on the corners
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - t / 2, w, t, 2.5); ctx.fill();
        ctx.save(); ctx.shadowColor = 'transparent'; ctx.stroke(); ctx.restore();
      }
      ctx.restore();
    }
    this.tagAt(`${num(b.w)} × ${num(b.h)}`, s.x + s.w / 2, s.y + s.h + 11, red);
  }

  /** What is in the chat, with the number that it has there. */
  attached(d) {
    const list = state.attached.map(id => d.resById.get(id)).filter(Boolean);
    list.forEach((n, i) => {
      const s = this.box(this.rect(n), this.c.machine, 1.5, [2, 3], 3);
      this.tagAt(list.length > 1 ? String(i + 1) : 'En el chat', s.x + (list.length > 1 ? 8 : 34), s.y - 24, this.c.machine);
    });
  }

  tools() {
    const { ctx, overlay: o } = this, red = this.c.hand, v = state.viewport;
    const tint = s => { ctx.fillStyle = red; ctx.globalAlpha = 0.1; ctx.fillRect(s.x, s.y, s.w, s.h); ctx.globalAlpha = 1; };
    if (o.draft) {
      const s = this.box(o.draft, red, 1.5);
      tint(s); this.tagAt(`${num(o.draft.w)} × ${num(o.draft.h)}`, s.x + s.w / 2, s.y + s.h + 11, red);
    }
    if (o.marquee) tint(this.box(o.marquee, red, 1));
    const line = (x0, y0, x1, y1, width) => {
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ctx.strokeStyle = CASING; ctx.lineWidth = width + 1.5; ctx.stroke(); ctx.strokeStyle = red; ctx.lineWidth = width; ctx.stroke();
    };
    for (const g of o.guides) {
      if (g.axis === 'x') { const x = Math.round(g.v * v.z + v.x) + 0.5; line(x, g.a * v.z + v.y, x, g.b * v.z + v.y, 1); }
      else { const y = Math.round(g.v * v.z + v.y) + 0.5; line(g.a * v.z + v.x, y, g.b * v.z + v.x, y, 1); }
    }
    if (o.insert) {
      const i = o.insert;
      ctx.lineCap = 'round'; line(i.x0 * v.z + v.x, i.y0 * v.z + v.y, i.x1 * v.z + v.x, i.y1 * v.z + v.y, 3); ctx.lineCap = 'butt';
    }
  }

  // Rulers carry the two inks: red for the selection, blue for the agent's changes.
  rulers(d) {
    const { ctx } = this, v = state.viewport, step = rulerStep(v.z, 80), minor = step / 5;
    ctx.fillStyle = this.c.ruler;
    ctx.fillRect(0, 0, this.w, RULER); ctx.fillRect(0, 0, RULER, this.h);
    const picked = d && union(this.selectedRects(d));
    if (d) {
      const diff = readOnly() && state.marks && state.diffs[state.view];
      if (diff) for (const id of [...diff.added, ...diff.changed]) { const n = d.resById.get(id); if (n) this.span(n, this.c.machine, 1, 3); }
      if (picked) { this.span(picked, this.c.hand, 0.16, RULER); this.span(picked, this.c.hand, 1, 2); }
    }
    const s = picked && rectToScreen(v, picked), busy = (at, from, size) => s && at > from - 34 && at < from + size + 40;
    ctx.strokeStyle = this.c['ruler-ink']; ctx.fillStyle = this.c['ink-3']; ctx.lineWidth = 1;
    this.ui(10, 500);
    ctx.beginPath();
    const down = (text, y) => { ctx.save(); ctx.translate(8.5, y); ctx.rotate(-Math.PI / 2); ctx.fillText(text, 0, 0); ctx.restore(); };
    for (let k = Math.ceil((RULER - v.x) / v.z / minor); ; k++) {
      const x = Math.round(k * minor * v.z + v.x) + 0.5;
      if (x > this.w) break;
      const major = k % 5 === 0;
      ctx.moveTo(x, RULER - (major ? 7 : 4)); ctx.lineTo(x, RULER - 1);
      if (major && !busy(x, s?.x, s?.w)) ctx.fillText(num(k * minor), x + 3, 8);
    }
    for (let k = Math.ceil((RULER - v.y) / v.z / minor); ; k++) {
      const y = Math.round(k * minor * v.z + v.y) + 0.5;
      if (y > this.h) break;
      const major = k % 5 === 0;
      ctx.moveTo(RULER - (major ? 7 : 4), y); ctx.lineTo(RULER - 1, y);
      if (major && !busy(y, s?.y, s?.h)) down(num(k * minor), y - 3);
    }
    ctx.stroke();
    if (s) { // where the selection starts and ends
      ctx.fillStyle = this.c['hand-text']; this.ui(10, 600);
      ctx.textAlign = 'right'; ctx.fillText(num(picked.x), s.x - 3, 8); down(num(picked.y + picked.h), s.y + s.h + 3);
      ctx.textAlign = 'left'; ctx.fillText(num(picked.x + picked.w), s.x + s.w + 3, 8); down(num(picked.y), s.y - 3);
    }
    ctx.fillStyle = this.c.ruler; ctx.fillRect(0, 0, RULER, RULER);
    ctx.fillStyle = this.c['ruler-line'];
    ctx.fillRect(RULER, RULER - 1, this.w, 1); ctx.fillRect(RULER - 1, RULER, 1, this.h);
  }
}

function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(text.slice(0, n) + '…').width > max) n = Math.floor(n * 0.8);
  return text.slice(0, n) + '…';
}
