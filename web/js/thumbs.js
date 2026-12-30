// Small pictures of the screens of a project, drawn like the canvas does. For the start screen and
// the dialogs, which only have what `look` returns: `{ nodes, res, screens }`.
import { state } from './store.js';
import { buildTree, subtree } from './tree.js';
import { Renderer } from './render.js';
import { imagesFrom } from './images.js';

const PAD = 16, GAP = 12, MOST = 3;

/** Screens that can be seen, from left to right. */
export function visibleScreens(look, only) {
  return look.res.filter(n => !n.parent && n.w >= 1 && n.h >= 1 && (!only || only.includes(n.id))).sort((a, b) => a.x - b.x || a.y - b.y);
}

/** Where each screen goes in a picture of W x H. Long pages run off the bottom. */
export function arrange(list, W, H) {
  const need = n => Math.min(n.h, n.w * (n.w >= 700 ? 0.64 : 1.2));
  let best = [], s = 0;
  for (let k = 1; k <= Math.min(MOST, list.length); k++) {
    const some = list.slice(0, k), wide = some.reduce((a, n) => a + n.w, 0);
    const z = Math.min(1, (W - 2 * PAD - GAP * (k - 1)) / wide, ...some.map(n => (H - 2 * PAD) / need(n)));
    if (k > 1 && z < s * 0.55) break; // one more would leave them all too small
    best = some; s = z;
  }
  let x = (W - best.reduce((a, n) => a + n.w * s, 0) - GAP * (best.length - 1)) / 2;
  return best.map(n => {
    const w = n.w * s, h = n.h * s, y = h > H - 2 * PAD ? PAD : (H - h) / 2, at = { n, s, x, y, w, h: Math.min(h, H - y) };
    x += w + GAP;
    return at;
  });
}

/** Paints on a canvas of W x H CSS pixels. `only`: ids of screens. Resolves when its images and fonts are in it. */
let queue = Promise.resolve();
export function paintScreens(canvas, project, look, { W, H, scale = devicePixelRatio || 1, only }) {
  const job = queue.then(async () => {
    canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
    const places = arrange(visibleScreens(look, only), W, H);
    const tree = look.tree ??= buildTree(look.nodes), inside = subtree(tree, places.map(p => p.n.id));
    const res = look.res.filter(n => inside.has(n.id)), d = { res, tree, resById: new Map(res.map(n => [n.id, n])) };
    const r = new Renderer(canvas), was = state.viewport;
    imagesFrom(`/p/${project}/assets/`);
    await r.ready(d);
    // From here to the end nothing waits: the renderer reads the zoom of the editor.
    for (const { n, s, x, y, w, h } of places) {
      const z = s * scale;
      r.ctx.save();
      r.ctx.beginPath(); r.ctx.roundRect(x * scale, y * scale, w * scale, h * scale, 3 * scale); r.ctx.clip();
      r.ctx.setTransform(z, 0, 0, z, (x - n.x * s) * scale, (y - n.y * s) * scale);
      state.viewport = { x: 0, y: 0, z };
      r.nodes({ ...d, res: only || places.length === 1 ? res : res.filter(k => belongs(tree, k.id, n.id)) }, { x: n.x, y: n.y, w: n.w, h: h / s });
      r.ctx.restore();
    }
    state.viewport = was;
  });
  queue = job.catch(() => {});
  return job;
}
function belongs(tree, id, root) {
  while (id && id !== root) id = tree.byId.get(id)?.parent;
  return id === root;
}

const W = 320, H = 200;
/** The thumbnail of a project as a file, or null when there is nothing to see. */
export async function thumbnail(project, look) {
  if (!visibleScreens(look).length) return null;
  const canvas = document.createElement('canvas');
  await paintScreens(canvas, project, look, { W, H, scale: 2 });
  return new Promise(done => canvas.toBlob(done, 'image/webp', 0.86));
}
