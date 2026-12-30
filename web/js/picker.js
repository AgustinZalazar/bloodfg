// Colour picker popover: area + sliders (keyboard), hex, and the document's tokens.
import { parseHex, hexToHsva, hsvaToHex } from './color.js';
import { el, popover, closePopover } from './dom.js';

export function swatch(value) {
  const inner = el('i');
  inner.style.background = value || '';
  return el('span', { class: value ? 'swatch' : 'swatch none' }, inner);
}

/**
 * `value` is what the field holds (maybe "$token"), `hex` the colour it shows.
 * Closing with a colour being tried keeps it; Escape throws it away.
 */
export function picker(anchor, { title, value, hex: start, tokens = {}, none, onPreview, onPick, onCancel }) {
  const c = hexToHsva(parseHex(start) || '#d9d9d9');
  let dirty = false, sent = false;
  const knob = el('i'), pad = el('div', { class: 'pad' }, knob);
  const slider = (label, max, get, put) => {
    const r = el('input', { type: 'range', min: 0, max, 'aria-label': label, oninput: () => { put(+r.value); touch(); } });
    return { r, sync: () => { r.value = get(); }, row: el('label', { class: 'slide' }, el('span', {}, label), r) };
  };
  const sliders = [
    slider('Tono', 360, () => Math.round(c.h), v => { c.h = v; }),
    slider('Saturación', 100, () => Math.round(c.s * 100), v => { c.s = v / 100; }),
    slider('Brillo', 100, () => Math.round(c.v * 100), v => { c.v = v / 100; }),
    slider('Opacidad', 100, () => Math.round(c.a * 100), v => { c.a = v / 100; }),
  ];
  ['hue', 'sat', 'val', 'alpha'].forEach((c, i) => { sliders[i].r.className = c; });
  const hex = el('input', { 'aria-label': 'Color hexadecimal', maxLength: 9, spellcheck: false, autocomplete: 'off' });
  const paint = () => {
    pad.style.setProperty('--hue', `hsl(${c.h} 100% 50%)`);
    pad.parentNode?.style.setProperty('--now', hsvaToHex({ ...c, a: 1 }));
    knob.style.left = `${c.s * 100}%`; knob.style.top = `${(1 - c.v) * 100}%`;
    sliders.forEach(s => s.sync());
    if (document.activeElement !== hex) hex.value = hsvaToHex(c);
  };
  const touch = () => { dirty = true; hex.removeAttribute('aria-invalid'); paint(); onPreview?.(hsvaToHex(c)); };
  const pick = v => { sent = true; closePopover(true); onPick(v); };

  hex.addEventListener('input', () => { const h = parseHex(hex.value); if (h) { Object.assign(c, hexToHsva(h)); touch(); } });
  hex.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const h = parseHex(hex.value);
    if (h) pick(h); else hex.setAttribute('aria-invalid', 'true');
  });
  pad.addEventListener('pointerdown', e => {
    pad.setPointerCapture(e.pointerId);
    const unit = x => Math.min(1, Math.max(0, x));
    const go = ev => {
      const r = pad.getBoundingClientRect();
      c.s = unit((ev.clientX - r.left) / r.width); c.v = 1 - unit((ev.clientY - r.top) / r.height);
      touch();
    };
    go(e);
    pad.addEventListener('pointermove', go);
    pad.addEventListener('lostpointercapture', () => pad.removeEventListener('pointermove', go), { once: true });
  });

  const names = Object.keys(tokens);
  const node = el('div', { class: 'picker', role: 'dialog', 'aria-label': title },
    pad, sliders.map(s => s.row),
    el('div', { class: 'picker-row' }, hex,
      el('button', { type: 'button', class: 'small', onclick: () => pick(hsvaToHex(c)) }, 'Usar'),
      none && el('button', { type: 'button', class: 'small', onclick: () => pick('') }, 'Sin color')),
    names.length > 0 && el('div', { class: 'picker-tokens' }, el('h4', {}, 'Tokens'), names.map(n =>
      el('button', { type: 'button', 'aria-pressed': String(value === `$${n}`), onclick: () => pick(`$${n}`) }, swatch(tokens[n]), n))));
  const opened = popover(anchor, node, { onClose(escaped) {
    if (sent) return;
    if (dirty && !escaped) onPick(hsvaToHex(c)); else onCancel?.();
  } });
  if (opened) { hex.value = hsvaToHex(c); paint(); hex.focus(); hex.select(); }
}
