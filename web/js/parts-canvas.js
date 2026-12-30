// How components show on the canvas: a mark beside the name, and the outline and values of the variants.
import { state } from './store.js';
import { rectToScreen } from './geometry.js';
import { kidsOf } from './tree.js';
import { roleOf, variantLabel } from './parts.js';

/** Solid = component, outline = instance; the same drawing as in the layers. */
function diamond(ctx, x, y, r, solid) {
  ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
  if (solid) ctx.fill(); else { ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1.4; ctx.stroke(); }
}

/** Draws the mark of a frame above its box `s` and returns the room it takes. */
export function partLabel(ctx, d, n, s) {
  const raw = d.tree.byId.get(n.id), role = raw && roleOf(d.tree, raw);
  if (!role) return 0;
  diamond(ctx, s.x + 5, s.y - 11, 4.5, role !== 'instance');
  return 15;
}

export function drawParts(o, d) {
  const { ctx } = o;
  for (const n of d.nodes) {
    if (n.component !== 'set') continue;
    const r = d.resById.get(n.id);
    if (!r) continue;
    const s = rectToScreen(state.viewport, o.rect(r));
    if (s.x > o.w || s.y > o.h || s.x + s.w < 0 || s.y + s.h < 0) continue;
    ctx.beginPath(); ctx.roundRect(s.x - 3, s.y - 3, s.w + 6, s.h + 6, 8 * Math.min(1, state.viewport.z) + 3);
    ctx.setLineDash([6, 4]); ctx.strokeStyle = o.c['booth-ink']; ctx.lineWidth = 1.25; ctx.stroke(); ctx.setLineDash([]);
    if (n.gap * state.viewport.z < 15) continue;
    for (const id of kidsOf(d.tree, n.id)) {
      const v = d.resById.get(id);
      if (!v) continue;
      const b = rectToScreen(state.viewport, o.rect(v)), text = variantLabel(d.tree.byId.get(id).variant);
      o.ui(11, 500);
      // The group can have any color, so the text carries its own background.
      const w = ctx.measureText(text).width + 8;
      ctx.fillStyle = 'rgba(255, 255, 255, .9)'; ctx.beginPath(); ctx.roundRect(b.x, b.y - 17, w, 14, 4); ctx.fill();
      ctx.fillStyle = '#3c4046'; ctx.fillText(text, b.x + 4, b.y - 9.5);
    }
  }
  // A component inside a design has no label above it: it shows its name when it is pointed at or selected.
  for (const id of new Set([o.overlay.hover, ...(state.selection.size === 1 && !state.preview.size ? state.selection : [])])) {
    const n = d.tree.byId.get(id), r = d.resById.get(id);
    if (!n?.parent || !r || state.editing) continue;
    const role = roleOf(d.tree, n);
    if (!role || role === 'variant') continue;
    const s = rectToScreen(state.viewport, o.rect(r));
    o.ui(11, 600);
    const text = n.name.length > 32 ? `${n.name.slice(0, 31)}…` : n.name, w = ctx.measureText(text).width + 26, y = s.y - 24;
    ctx.beginPath(); ctx.roundRect(s.x, y, w, 18, 6);
    ctx.strokeStyle = 'rgba(255, 255, 255, .9)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = o.c.hand; ctx.fill();
    ctx.fillStyle = '#fff'; diamond(ctx, s.x + 11, y + 9, 4, role !== 'instance'); ctx.fillText(text, s.x + 19, y + 9.5);
  }
}
