// The page that plays a design: its screens with their motion, in one file without anything outside.
// The editor shows it inside a frame and downloads it. The HTML of each screen comes from the engine;
// a state (`hover state [State=hover]`) is the same screen exported once more with those instances
// changed to that variant, and what differs becomes the CSS of the state.
// Everything that people wrote is already escaped by the engine, and is only copied from there.
import fs from 'node:fs';
import { AIMED, EASES, readMotion, usual } from '../../web/js/motion.js';
import { Refusal } from './refusal.mjs';

const RUNTIME = fs.readFileSync(new URL('../../web/js/play-runtime.js', import.meta.url), 'utf8');
const MAX_SCREENS = 60;

/** @typedef {{ tag: string, open: string, id: string, n: number, kids: El[], text: string, cls: string, attrs: Record<string, string> }} El */

/** The engine's page as a tree and the rules of each class. @param {string} html @param {string[]} ids */
export function readPage(html, ids) {
  /** @type {Map<number, Map<string, string>>} */
  const rules = new Map();
  const at = html.indexOf('<style>'), end = html.indexOf('</style>');
  for (const [, n, body] of html.slice(at, end).matchAll(/^\.n(\d+)\{(.*)\}$/gm)) {
    const map = new Map();
    for (const d of body.split(';')) { const k = d.indexOf(':'); if (k > 0) map.set(d.slice(0, k), d.slice(k + 1)); }
    rules.set(Number(n), map);
  }
  /** @type {El} */
  const top = { tag: '', open: '', id: '', n: -1, kids: [], text: '', cls: '', attrs: {} };
  const stack = [top];
  const body = html.slice(html.indexOf('<body>') + 6, html.lastIndexOf('</body>'));
  for (const [all, close, tag, attrs, text] of body.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>([^<]*)/g)) {
    if (close) { stack.pop(); continue; }
    const up = /** @type {El} */ (stack.at(-1));
    if (tag === 'path') { up.text = all; continue; } // the drawing of an icon
    const n = Number(/class="n(\d+)"/.exec(attrs)?.[1]);
    const el = { tag, open: attrs.replace(/ ?class="n\d+"/, ''), id: ids[n], n, kids: [], text: text === '\n' ? '' : text, cls: '', attrs: {} };
    up.kids.push(el);
    stack.push(el);
  }
  return { root: top.kids[0], rules };
}

/** What a property goes back to when a state does not have it. @type {Record<string, string>} */
const NONE = {
  'box-shadow': 'none', 'border-radius': '0', opacity: '1', gap: '0', padding: '0', width: 'auto', height: 'auto', overflow: 'visible', 'text-align': 'left', flex: 'none', 'align-self': 'auto',
  'min-width': 'auto', 'min-height': 'auto', left: 'auto', top: 'auto', 'font-family': 'inherit', 'font-variant-ligatures': 'normal', 'flex-direction': 'row', 'align-items': 'normal', 'justify-content': 'normal',
};
const css = (/** @type {Map<string, string>} */ m) => [...m].map(([k, v]) => `${k}:${v};`).join('');
/** @param {Map<string, string>} a @param {Map<string, string>} b */
function difference(a, b) {
  const out = new Map();
  for (const [k, v] of b) if (a.get(k) !== v) out.set(k, v);
  for (const k of a.keys()) if (!b.has(k)) out.set(k, NONE[k] ?? 'initial');
  return out;
}

/**
 * @param {import('./engine.mjs').EngineHost} engine an engine of its own, empty: what is changed here is thrown away
 * @param {{ nodes: any[], tokens: Record<string, string> }} doc
 * @param {string} start the first screen
 */
export function buildPlay(engine, doc, start) {
  const call = (/** @type {any} */ req) => { const r = engine.call(req); if (!r.ok) throw new Refusal(r.error.code, r.error.message); return r; };
  call({ cmd: 'load', file: { version: 1, nodes: doc.nodes, tokens: doc.tokens } });
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  /** @type {Map<string, any[]>} */
  const kids = new Map();
  for (const n of doc.nodes) (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent))?.push(n);
  if (byId.get(start)?.type !== 'frame') throw new Refusal('unknown_node', 'Choose a frame to play.');
  /** @param {any} n @returns {any[]} */
  const inside = n => [n, ...(kids.get(n.id) ?? []).flatMap(inside)];
  const up = (/** @type {any} */ n) => byId.get(n.parent);
  const screenOf = (/** @type {any} */ n) => { while (up(n)) n = up(n); return n; };
  /** The nodes that it follows, nearest first. @param {any} n */
  const followed = n => { const out = []; for (let s = byId.get(n?.source); s && !out.includes(s); s = byId.get(s.source)) out.push(s); return out; };
  /** The component of an instance, also of one inside another; null for any other node. @param {any} n */
  const mainOf = n => followed(n).find(s => s.component === 'main') ?? null;

  /** Its rules, and those of its component for the moments that it says nothing about. @type {Map<string, any[]>} */
  const known = new Map();
  const rulesOf = (/** @type {any} */ n) => {
    const had = known.get(n.id);
    if (had) return had;
    const own = readMotion(n.motion), main = readMotion(mainOf(n)?.motion);
    const out = [...own, ...main.filter(r => r.what === 'state' && !own.some(o => o.when === r.when && o.what === 'state'))]
      .map(r => ({ ...r, ms: r.ms ?? usual(r.when, r.what).ms, ease: r.ease || usual(r.when, r.what).ease }));
    known.set(n.id, out);
    return out;
  };
  /** The node that a rule means: inside an instance, the layer that follows the one of the component. @param {any} n @param {string} to */
  const aim = (n, to) => {
    if (!byId.has(to)) return null;
    for (let a = n; a?.source; a = up(a)) { const hit = inside(a).find(x => followed(x).some(s => s.id === to)); if (hit) return hit; }
    return byId.get(to);
  };
  /** The variant that a rule asks for, or null. @param {any} main @param {string} want */
  const variantOf = (main, want) => {
    const set = main && up(main);
    if (set?.component !== 'set') return null;
    const read = (/** @type {string} */ s) => new Map(s.split(', ').map(p => /** @type {[string, string]} */ ([p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])));
    const all = new Map([...read(main.variant), ...read(want)]);
    return (kids.get(set.id) ?? []).find(v => { const have = read(v.variant); return have.size === all.size && [...have].every(([k, x]) => all.get(k) === x); }) ?? null;
  };

  // ---- which screens: the first and all that can be reached from it
  /** @type {Map<string, 'screen' | 'layer'>} */
  const screens = new Map([[start, 'screen']]);
  const shown = new Set(), keys = new Set([start]);
  /** @type {string[]} */
  const missing = [];
  for (const [id] of screens) {
    const nodes = inside(byId.get(id));
    // A state may bring layers that lead to other screens.
    for (const n of nodes) for (const r of rulesOf(n)) { const v = r.what === 'state' && nodes.length < 20_000 && variantOf(mainOf(n), r.variant); if (v) nodes.push(...inside(v).slice(1)); }
    for (const n of new Set(nodes)) for (const r of rulesOf(n)) {
      if (!AIMED.includes(r.what)) continue;
      const hit = aim(n, r.to), home = hit && (hit.id === start ? hit : screenOf(hit));
      if (!hit || (r.what === 'open' && hit.type !== 'frame')) { missing.push(r.to); continue; }
      keys.add(hit.id);
      if (r.what === 'show') shown.add(hit.id);
      const page = r.what === 'open' ? hit.id : r.what === 'go' ? home.id : '';
      if (page && !screens.has(page)) {
        if (screens.size >= MAX_SCREENS) throw new Refusal('limit', `A design plays at most ${MAX_SCREENS} screens.`);
        screens.set(page, r.what === 'open' ? 'layer' : 'screen');
      }
    }
  }
  // A panel that waits its turn is hidden in the design, and must be in the page.
  const waiting = [...new Set([...shown, ...screens.keys()])].filter(id => !byId.get(id).visible);
  if (waiting.length) call({ cmd: 'apply', ops: waiting.map(id => ({ op: 'update', id, set: { visible: true } })) });
  const base = call({ cmd: 'save' }).file;
  /** @type {Map<string, any>} */
  const boxes = new Map(call({ cmd: 'resolve' }).nodes.map((/** @type {any} */ n) => [n.id, n]));

  // ---- states: each moment is one more export
  /** @type {Map<string, any>} */
  const hosts = new Map();
  for (const [id] of screens) for (const n of inside(byId.get(id))) {
    const main = mainOf(n);
    if (!main) continue;
    for (const when of ['click', 'hover', 'press']) {
      const rule = rulesOf(n).find(r => r.when === when && r.what === 'state'), to = rule && variantOf(main, rule.variant);
      if (!to) continue;
      const h = hosts.get(n.id) ?? hosts.set(n.id, { node: n, main, to: {}, rule: {} }).get(n.id);
      h.to[when] = to; h.rule[when] = rule;
    }
  }
  // "one": only one of its siblings at a time. The one that is already so gets the state of the others.
  for (const h of [...hosts.values()]) {
    if (!h.rule.click?.one) continue;
    const set = up(h.main).id;
    // When both variants say "one", the one that opens is the one that leads away from the first variant.
    if (kids.get(set)?.[0] === h.to.click && rulesOf(h.to.click).some(r => r.when === 'click' && r.what === 'state' && r.one)) continue;
    for (const s of kids.get(h.node.parent) ?? []) {
      const main = mainOf(s);
      if (!main || up(main)?.id !== set) continue;
      let x = hosts.get(s.id);
      if (main === h.to.click) {
        const shuts = !!x?.to.click;
        if (!x) hosts.set(s.id, x = { node: s, main, to: {}, rule: {} });
        if (!shuts) { x.to.click = h.main; x.rule.click = { ...h.rule.click, variant: h.main.variant }; }
        x.active = true; x.shuts ??= shuts;
      } else if (x) x.shuts ??= rulesOf(h.to.click).some(r => r.when === 'click' && r.what === 'state');
      if (x) x.group = `${set}-${h.node.parent}`;
    }
  }
  const depth = (/** @type {any} */ n) => { let d = 0; while ((n = up(n))) d += 1; return d; };
  const list = [...hosts.values()].sort((a, b) => depth(a.node) - depth(b.node));

  /** @type {Map<string, { page: ReturnType<typeof readPage>, when: Record<string, ReturnType<typeof readPage>> }>} */
  const pages = new Map();
  const draw = (/** @type {string} */ id) => { const r = call({ cmd: 'export_html', id }); return readPage(r.html, r.ids); };
  let head = '';
  for (const [id] of screens) {
    const r = call({ cmd: 'export_html', id });
    head ||= r.html.slice(r.html.indexOf('<style>') + 8, r.html.indexOf('\n.n0{') + 1);
    pages.set(id, { page: readPage(r.html, r.ids), when: {} });
  }
  for (const when of ['click', 'hover', 'press']) {
    const some = list.filter(h => h.to[when]);
    if (!some.length) continue;
    call({ cmd: 'load', file: base });
    for (const h of some) {
      // An instance inside another one can only change when the outer one is loose.
      for (let a = up(h.node), out = []; ; a = up(a)) {
        if (a) { if (a.source) out.push(a); continue; }
        for (const o of out.reverse()) engine.call({ cmd: 'apply', ops: [{ op: 'detach', id: o.id }] });
        break;
      }
      h.done ??= {};
      h.done[when] = engine.call({ cmd: 'apply', ops: [{ op: 'swap', id: h.node.id, component: h.to[when].id }] }).ok;
    }
    // What only the state has: its rules are played too.
    for (const n of call({ cmd: 'doc' }).nodes) if (!byId.has(n.id)) byId.set(n.id, n);
    for (const id of new Set(some.filter(h => h.done[when]).flatMap(h => pathOf(h.node).filter(a => screens.has(a))))) /** @type {any} */ (pages.get(id)).when[when] = draw(id);
  }
  /** @param {any} n */
  function pathOf(n) { const out = []; for (let a = n; a; a = up(a)) out.push(a.id); return out; }

  // ---- writing
  /** @type {string[]} */
  const style = [], html = [];
  let extra = 0;
  const visible = (/** @type {any} */ n) => { for (let a = n; a; a = up(a)) if (!a.visible) return false; return true; };
  [...screens].forEach(([id, kind], s) => {
    const { page, when } = /** @type {any} */ (pages.get(id)), root = page.root, screen = byId.get(id);
    /** @type {Map<string, El>} */
    const els = new Map();
    /** @param {El} el */
    const name = el => { el.cls = `s${s}n${el.n}`; els.set(el.id, el); style.push(`.${el.cls}{${css(page.rules.get(el.n))}}`); el.kids.forEach(name); };
    name(root);
    /** @type {string[]} */
    const later = [];
    /** @type {[string, El][]} */
    const brought = [];
    for (const [moment, other] of Object.entries(when)) {
      /** @type {Map<string, El>} */
      const theirs = new Map();
      (function walk(/** @type {El} */ el) { theirs.set(el.id, el); el.kids.forEach(walk); })(/** @type {any} */ (other).root);
      for (const h of list) if (h.done?.[moment] && els.has(h.node.id) && theirs.has(h.node.id)) stateRules(h, moment, /** @type {any} */ (other).rules, theirs);
    }
    /** @param {any} h @param {string} moment @param {Map<number, Map<string, string>>} rules @param {Map<string, El>} theirs */
    function stateRules(h, moment, rules, theirs) {
      const host = /** @type {El} */ (els.get(h.node.id)), r = h.rule[moment];
      const on = { click: '.on', hover: ':hover:not(.on)', press: ':active:not(.on)' }[moment];
      const eased = [host.cls], time = `${r.ms}ms ${EASES[/** @type {keyof typeof EASES} */ (r.ease)]}${r.wait ? ` ${r.wait}ms` : ''}`;
      const put = (/** @type {string} */ cls, /** @type {string} */ body) => later.push(cls === host.cls ? `.${host.cls}${on}{${body}}` : `.${host.cls}${on} .${cls}{${body}}`);
      const same = (/** @type {El} */ a, /** @type {El} */ b) => a.id === b.id && a.text === b.text && a.tag === b.tag;
      /** @param {El} a @param {El} b */
      const pair = (a, b) => {
        const diff = difference(page.rules.get(a.n) ?? new Map(), rules.get(b.n) ?? new Map());
        if (a === host) for (const k of ['position', 'left', 'top', 'flex', 'align-self']) diff.delete(k); // its place is not part of the state
        if (diff.size) { put(a.cls, css(diff)); eased.push(a.cls); }
        const used = new Set();
        let place = 0;
        for (const k of b.kids) {
          const mine = a.kids.find(x => x.n >= 0 && !used.has(x) && same(x, k));
          if (mine) { used.add(mine); place = a.kids.indexOf(mine) + 1; if (!(hosts.has(mine.id) && mine !== host && hosts.get(mine.id).to[moment])) pair(mine, k); continue; }
          // Only in the state: it waits in the page, without being seen.
          const fresh = arrive(k);
          a.kids.splice(place++, 0, fresh);
          put(fresh.cls, `display:${rules.get(k.n)?.get('display') ?? 'block'};animation:come ${time} backwards;`);
        }
        for (const x of a.kids) if (x.n >= 0 && !used.has(x)) put(x.cls, 'display:none;');
      };
      /** @param {El} k @returns {El} */
      const arrive = (k, top = true) => {
        const cls = `x${extra++}`, own = new Map(rules.get(k.n));
        style.push(`.${cls}{${css(own)}${top ? 'display:none;' : ''}}`);
        const el = { ...k, n: -1, cls, attrs: {}, kids: k.kids.map(c => arrive(c, false)) };
        brought.push([k.id, el]);
        return el;
      };
      pair(host, /** @type {El} */ (theirs.get(h.node.id)));
      later.push(`${[...new Set(eased)].map(c => `.${c}`).join(',')}{transition:all ${time};}`);
      if (moment === 'click' && h.group) { host.attrs['data-one'] = h.group; if (h.active) host.attrs['data-active'] = ''; if (h.shuts) host.attrs['data-shuts'] = ''; }
      if (moment === 'click' && (!h.group || h.shuts)) host.attrs['aria-expanded'] = String(!!h.active);
    }
    for (const [node, el] of [...els, ...brought]) {
      const n = byId.get(node), own = el.n < 0 ? null : hosts.get(node);
      const rules = rulesOf(n).filter(r => r.what !== 'state' || (r.when === 'click' && own?.done?.click));
      if (own?.rule.click && own.done?.click && !rules.some(r => r.what === 'state')) rules.push({ ...own.rule.click });
      const plain = rules.filter(r => (r.when === 'hover' || r.when === 'press') && r.what !== 'state');
      for (const r of plain) {
        const change = { lift: 'translate:0 -4px;', grow: 'scale:1.04;', shrink: 'scale:.96;', dim: 'opacity:.6;' }[/** @type {'lift'} */ (r.what)];
        later.push(`.${el.cls}{transition:all ${r.ms}ms ${EASES[/** @type {'out'} */ (r.ease)]};}`, `.${el.cls}${r.when === 'hover' ? ':hover' : ':active'}{${change}}`);
      }
      const left = rules.filter(r => !plain.includes(r)).map(r => {
        const hit = r.to ? aim(n, r.to) : null;
        return r.to && !hit ? null : { when: r.when, what: r.what, ...(hit && { key: hit.id }), ...(r.way && { way: r.way }), ...(r.url && { url: r.url }), ...(r.far !== null && { far: r.far }), ...(r.size !== null && { size: r.size }), ...(r.part && { part: r.part }), ms: r.ms, ease: r.ease, wait: r.wait };
      }).filter(Boolean);
      if (left.length) el.attrs['data-do'] = JSON.stringify(left);
      if (left.some(r => r?.when === 'click')) { el.attrs['data-click'] = ''; if (el.tag !== 'button') Object.assign(el.attrs, { role: 'button', tabindex: '0' }); }
      if (keys.has(node) && el.n >= 0) el.attrs['data-key'] = node;
      if (shown.has(node) && el.n >= 0) { el.attrs['data-panel'] = ''; if (!visible(n)) el.cls += ' off'; }
    }
    style.push(...later);
    const box = page.rules.get(0), back = byId.get(id).fill.startsWith('$') ? `var(--${screen.fill.slice(1)})` : screen.fill || '#ffffff';
    const width = parseFloat(box?.get('width') ?? '') || screen.w;
    if (kind === 'layer') root.cls += ' sheet'; else root.cls += ' screen';
    // A menu drawn inside a screen, under its bar, opens at that height.
    const down = Math.round((boxes.get(id)?.y ?? 0) - (boxes.get(screenOf(screen).id)?.y ?? 0));
    if (kind === 'layer' && down > 0) root.attrs['data-down'] = String(down);
    Object.assign(root.attrs, { 'data-w': String(width), 'data-key': id, 'data-back': back });
    if (id !== start && kind === 'screen') root.attrs.hidden = '';
    html.push(kind === 'layer' ? `<div class="layer" hidden>${write(root)}</div>` : write(root));
  });

  const page = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${plainText(byId.get(start).name)}</title>
<style>
${head}${style.join('\n')}
${COMMON}</style>
</head>
<body>
${html.join('\n')}
<script>${RUNTIME}</script>
</body>
</html>
`;
  return { html: page, screens: [...screens.keys()], missing: [...new Set(missing)] };
}

const plainText = (/** @type {string} */ s) => s.replace(/[&<>"'\0-\x08\x0b-\x1f]/g, c => `&#${c.charCodeAt(0) < 32 ? 65533 : c.charCodeAt(0)};`);
/** @param {El} el @returns {string} */
function write(el) {
  const attrs = Object.entries(el.attrs).map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${plainText(v)}"`)).join('');
  return `<${el.tag} class="${el.cls}"${el.open}${attrs}>${el.text}${el.kids.map(write).join('')}</${el.tag}>`;
}

const COMMON = `[hidden],.off{display:none!important}
body{overflow-x:clip}
.screen{margin:0 auto}
.leaving{position:fixed;inset:0 0 auto;overflow:clip;z-index:0}
.leaving+.screen,.leaving~.screen{z-index:1}
.layer{position:fixed;inset:0;z-index:10;display:flex;overflow:auto;padding:24px;background:#0b0f1466}
.layer>.sheet{margin:auto;flex:none;outline:none}
.layer.wide{padding:0}
.layer.wide>.sheet{margin:0 auto auto}
.unseen{opacity:0!important}
.still,.still *{transition:none!important;animation:none!important}
.rail{position:absolute;pointer-events:none}
.rail>*{pointer-events:auto}
.word{transition:opacity .15s linear}
.band{display:flex;height:100%;width:max-content;will-change:transform}
[data-click]{cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}
[data-click]:focus-visible{outline:2px solid #2f6df6;outline-offset:2px}
@keyframes come{from{opacity:0}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

/** The policy of the page: its own script and nothing from outside, and no access to the editor. @param {string} hash of the script */
export const playPolicy = hash => `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`;
export { RUNTIME };
