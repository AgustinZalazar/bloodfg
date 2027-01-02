// Pictures that an AI paints: it writes an SVG, the hidden browser turns it into an image with a
// texture, and it becomes one more image of the project.
import { fail } from './engine.mjs';

export const TEXTURES = /** @type {const} */ (['none', 'grain', 'dots', 'brush', 'halftone']);
const MAX_SVG = 120_000, MAX_SIDE = 3000, PIXELS = 5_000_000;

const COLOR = /^#[0-9a-f]{6}$/i;
/**
 * A picture painted again: the same scene with other colors, and perhaps something more in it.
 * @param {any} old what it was painted with @param {any} o { colors?, add?, name?, w?, h?, texture?, size?, amount? }
 * @returns {{ error: ReturnType<typeof fail> } | { ask: any }}
 */
export function repaint(old, o) {
  const bad = (/** @type {string} */ m) => ({ error: fail('bad_value', m) });
  if (!old) return bad('"from" must be the id of a picture that was painted with paint_image in this project.');
  const { colors = {}, add = '' } = o, pairs = Object.entries(colors);
  if (pairs.length > 60 || pairs.some(([a, b]) => !COLOR.test(a) || typeof b !== 'string' || !COLOR.test(b))) return bad('"colors" goes from a color of the picture to another one, both "#rrggbb", at most 60.');
  const change = new Map(pairs.map(([a, b]) => [a.toLowerCase(), b])), used = new Set();
  let svg = old.svg.replace(/#[0-9a-f]{6}(?![0-9a-f])|#[0-9a-f]{3}(?![0-9a-f])/gi, (/** @type {string} */ c) => {
    const long = (c.length === 4 ? `#${[...c.slice(1)].map(x => x + x).join('')}` : c).toLowerCase(), to = change.get(long);
    if (to) used.add(long);
    return to ?? c;
  });
  const lost = [...change.keys()].filter(c => !used.has(c));
  if (lost.length) return bad(`The picture does not have ${lost.slice(0, 8).join(', ')}. Its colors are: ${colorsOf(old.svg).join(', ')}.`);
  if (typeof add !== 'string') return bad('"add" is a piece of SVG.');
  if (add) svg = svg.replace(/<\/svg>\s*$/, () => `${add}</svg>`);
  return { ask: { ...old, ...Object.fromEntries(['name', 'w', 'h', 'texture', 'size', 'amount'].filter(k => o[k] !== undefined).map(k => [k, o[k]])), svg } };
}
/** @param {string} svg */
export const colorsOf = svg => [...new Set((svg.match(/#[0-9a-f]{6}(?![0-9a-f])|#[0-9a-f]{3}(?![0-9a-f])/gi) ?? []).map(c => (c.length === 4 ? `#${[...c.slice(1)].map(x => x + x).join('')}` : c).toLowerCase()))].slice(0, 60);

/** @param {any} o what the AI sent @returns {{ error: ReturnType<typeof fail> } | { job: any, name: string }} */
export function paintJob(o) {
  const bad = (/** @type {string} */ m) => ({ error: fail('bad_value', m) }), num = (/** @type {any} */ v, /** @type {number} */ a, /** @type {number} */ b) => typeof v === 'number' && v >= a && v <= b;
  const { svg, w, h, name = 'Pintura', texture = 'none', size = 5, amount = 0.5 } = o ?? {};
  if (typeof svg !== 'string' || svg.length > MAX_SVG || !/^\s*<svg[\s>][^]*<\/svg>\s*$/.test(svg)) return bad(`"svg" must be one <svg>...</svg> of at most ${MAX_SVG} characters.`);
  if (/<\s*(foreignObject|script|image|iframe)\b/i.test(svg)) return bad('The SVG cannot have foreignObject, script or image elements: paint with paths, shapes, gradients and filters.');
  if (!num(w, 8, MAX_SIDE) || !num(h, 8, MAX_SIDE)) return bad(`"w" and "h" go from 8 to ${MAX_SIDE}.`);
  if (!TEXTURES.includes(texture) || !num(size, 1, 40) || !num(amount, 0, 1)) return bad(`"texture" is one of ${TEXTURES.join(', ')}, "size" goes from 1 to 40 and "amount" from 0 to 1.`);
  // The size is that of the request, and what the picture shows fills it like a cover.
  const head = /** @type {RegExpMatchArray} */ (svg.match(/^\s*<svg([^>]*)>/))[1], own = (/** @type {string} */ a) => head.match(new RegExp(`\\s${a}\\s*=\\s*["']([^"']*)["']`))?.[1];
  const box = own('viewBox') ?? `0 0 ${parseFloat(own('width') ?? '') || w} ${parseFloat(own('height') ?? '') || h}`;
  if (!/^[\d\s.,+-]+$/.test(box)) return bad('The "viewBox" is not valid.');
  const rest = head.replace(/\s(xmlns|viewBox|width|height|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/g, '');
  const clean = svg.replace(/^\s*<svg[^>]*>/, () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"${rest}>`);
  return { job: { svg: clean, w, h, scale: Math.min(1.5, Math.sqrt(PIXELS / (w * h))), texture, size, amount }, name: String(name).slice(0, 100) };
}
