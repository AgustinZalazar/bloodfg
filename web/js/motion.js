// The rules of the field `motion` (docs/CONTRACT.md, section 2), for the editor and the server. Pure.
// The engine has already checked and tidied the text: see engine/motion.blood.

/** What can happen at each moment. */
export const DEEDS = {
  click: ['go', 'open', 'close', 'back', 'show', 'state', 'next', 'prev', 'visit'],
  hover: ['state', 'lift', 'grow', 'shrink', 'dim'],
  press: ['state', 'shrink', 'dim', 'grow', 'lift'],
  load: ['fade', 'up', 'down', 'left', 'right', 'zoom', 'count'],
  view: ['up', 'fade', 'down', 'left', 'right', 'zoom', 'count'],
  loop: ['left', 'right', 'float', 'pulse', 'spin', 'sway', 'drift'],
  scroll: ['pin', 'up', 'down', 'left', 'right', 'grow', 'shrink', 'appear', 'fade', 'words'],
  mouse: ['follow', 'away'],
};
export const WAYS = ['none', 'fade', 'left', 'right', 'up', 'down', 'zoom'];
export const EASES = { linear: 'linear', ease: 'ease', in: 'cubic-bezier(.4,0,1,1)', out: 'cubic-bezier(.2,0,0,1)', 'in-out': 'cubic-bezier(.45,0,.55,1)', spring: 'cubic-bezier(.34,1.56,.64,1)' };
/** Those that name another node. */
export const AIMED = ['go', 'open', 'show', 'next', 'prev'];
export const SCREENS = ['go', 'open', 'show'];
/** Those of the scroll and the mouse that move the layer, so they have a distance. */
export const FAR = ['up', 'down', 'left', 'right', 'follow', 'away'];
export const usualFar = what => (what === 'follow' || what === 'away' ? 16 : 80);
/** Those of the scroll that change its size, and how much when the rule does not say. */
export const SIZED = ['grow', 'shrink'];
export const USUAL_SIZE = 125;
/** The moments whose rules have no time. */
export const TIED = ['scroll', 'mouse'];

/** How long it takes and how it eases when the rule does not say. */
export function usual(when, what) {
  if (when === 'loop') return { ms: { left: 24000, right: 24000, float: 4000, pulse: 2000, spin: 8000, sway: 7000, drift: 18000 }[what], ease: ['left', 'right', 'spin'].includes(what) ? 'linear' : 'in-out' };
  if (TIED.includes(when)) return { ms: 0, ease: 'linear' };
  if (when === 'load' || when === 'view') return { ms: what === 'count' ? 1200 : 600, ease: 'out' };
  if (when === 'click') return { ms: what === 'state' ? 300 : 400, ease: 'out' };
  return { ms: 150, ease: 'out' };
}

/**
 * @param {string} s
 * @returns {{ when: string, what: string, to: string, variant: string, way: string, one: boolean, ms: number | null, ease: string, wait: number, url: string, far: number | null, size: number | null, part: [number, number] | null }[]}
 *   url: what `visit` opens; far: px, size: % of its own, and part: from and to, in % of the way, of the rules of the scroll
 */
export function readMotion(s) {
  if (!s) return [];
  return (s.match(/(?:\[[^\]]*\]|[^,[])+/g) || []).map(text => {
    const words = text.match(/\[[^\]]*\]|[^\s[]+/g) || [], [when, what] = words;
    const rule = { when, what, to: '', variant: '', way: '', one: false, ms: /** @type {number | null} */ (null), ease: '', wait: 0, url: '', far: /** @type {number | null} */ (null), size: /** @type {number | null} */ (null), part: /** @type {[number, number] | null} */ (null) };
    let rest = words.slice(2);
    if (AIMED.includes(what)) rule.to = rest.shift() ?? '';
    if (what === 'state') rule.variant = (rest.shift() ?? '').slice(1, -1);
    if (what === 'visit') rule.url = rest.shift() ?? '';
    for (const w of rest) {
      if (/^\+[\d.]+ms$/.test(w)) rule.wait = parseFloat(w.slice(1));
      else if (/^[\d.]+ms$/.test(w)) rule.ms = parseFloat(w);
      else if (/^[\d.]+px$/.test(w)) rule.far = parseFloat(w);
      else if (/^[\d.]+-[\d.]+%$/.test(w)) rule.part = /** @type {[number, number]} */ (w.slice(0, -1).split('-').map(Number));
      else if (/^[\d.]+%$/.test(w)) rule.size = parseFloat(w);
      else if (w === 'one') rule.one = true;
      else if (w in EASES) rule.ease = w;
      else rule.way = w;
    }
    return rule;
  });
}

/** @param {ReturnType<typeof readMotion>} rules */
export const writeMotion = rules => rules.map(r => [
  r.when, r.what, AIMED.includes(r.what) && r.to, r.what === 'state' && `[${r.variant}]`, r.what === 'visit' && r.url, SCREENS.includes(r.what) && r.way,
  r.far != null && TIED.includes(r.when) && FAR.includes(r.what) && `${r.far}px`, r.size != null && r.when === 'scroll' && SIZED.includes(r.what) && `${r.size}%`, r.part && r.when === 'scroll' && `${r.part[0]}-${r.part[1]}%`,
  r.one && r.when === 'click' && r.what === 'state' && 'one', r.ms !== null && `${r.ms}ms`, r.ease, r.wait && `+${r.wait}ms`,
].filter(Boolean).join(' ')).join(', ');

/** The same text with other ids. @param {string} s @param {(id: string) => string} change */
export const aimAgain = (s, change) => (s ? writeMotion(readMotion(s).map(r => (r.to ? { ...r, to: change(r.to) } : r))) : s);
