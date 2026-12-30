// AIs know CSS better than this document's short forms, so what they write in CSS is translated
// instead of refused. The engine still validates the result.
import { findIcon } from './icons.mjs';

const hex2 = (/** @type {number} */ v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
/** @param {string} s */
const colors = s => s
  .replace(/rgba?\(([^()]*)\)/gi, (all, inner) => {
    const [r, g, b, a = '1'] = inner.split(/[\s,/]+/).filter(Boolean), alpha = a.endsWith('%') ? parseFloat(a) / 100 : Number(a);
    const v = [r, g, b].map(Number);
    return v.every(Number.isFinite) && Number.isFinite(alpha) ? `#${v.map(hex2).join('')}${alpha >= 1 ? '' : hex2(alpha * 255)}` : all;
  })
  .replace(/#([0-9a-f]{3,4})(?![0-9a-z])/gi, (_, h) => `#${[...h].map(c => c + c).join('')}`);

/** @type {Record<string, number>} */
const SIDES = {
  'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to bottom right': 135, 'to bottom left': 225, 'to top left': 315,
  'to right top': 45, 'to right bottom': 135, 'to left bottom': 225, 'to left top': 315,
};

/** @param {string} s */
export function tidyGradient(s) {
  let t = colors(s.trim()).replace(/^linear-gradient\((.*)\)$/i, '$1').trim();
  if (!t || t.toLowerCase() === 'none') return '';
  t = t.replace(/^to [a-z ]+?(?=\s*,)/i, side => String(SIDES[side.toLowerCase().trim()] ?? 180));
  if (/^[#$]/.test(t)) t = `180 ${t}`;
  return t.replace(/^(-?[\d.]+)deg\b/i, '$1').replace(/,/g, ' ').replace(/([#$][\w-]+)\s+(-?[\d.]+)%/g, '$1@$2').replace(/%/g, '').replace(/\s+/g, ' ');
}

/** @param {string} s */
export function tidyShadow(s) {
  const t = colors(s.trim());
  if (!t || t.toLowerCase() === 'none') return '';
  return t.split(',').map(one => {
    const parts = one.trim().replace(/(\d)px\b/gi, '$1').split(/\s+/);
    const paint = parts.filter(p => /^[#$]/.test(p)), rest = parts.filter(p => !/^[#$]/.test(p));
    return [...(rest.length === 2 ? [...rest, '0'] : rest), ...paint].join(' ');
  }).join(', ');
}

/**
 * @param {any} n a node or the changes of one; not modified
 * @param {Map<string, string>} [changed] collects the icon names that were not in the set
 */
export function tidy(n, changed) {
  if (!n || typeof n !== 'object') return n;
  const out = { ...n };
  if (typeof n.gradient === 'string') out.gradient = tidyGradient(n.gradient);
  if (typeof n.shadow === 'string') out.shadow = tidyShadow(n.shadow);
  if (typeof n.icon === 'string' && n.icon) {
    out.icon = findIcon(n.icon);
    if (out.icon !== n.icon) changed?.set(n.icon, out.icon);
  }
  return out;
}
