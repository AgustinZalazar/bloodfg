// Pictures that an AI paints: it writes an SVG, the hidden browser turns it into an image with a
// texture, and it becomes one more image of the project.
import { fail } from './engine.mjs';

export const TEXTURES = /** @type {const} */ (['none', 'grain', 'dots', 'brush', 'halftone']);
const MAX_SVG = 120_000, MAX_SIDE = 3000, PIXELS = 5_000_000;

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
