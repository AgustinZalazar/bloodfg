// Colour maths for the picker. Hex in and out, HSV inside.
export function parseHex(s) {
  let m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(s).trim());
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length === 3) h = [...h].map(c => c + c).join('');
  if (h.length === 8 && h.endsWith('ff')) h = h.slice(0, 6);
  return '#' + h;
}

export function hexToHsva(hex) {
  const n = i => parseInt(hex.slice(i, i + 2), 16) / 255;
  const r = n(1), g = n(3), b = n(5), a = hex.length === 9 ? n(7) : 1;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max, a };
}

export function hsvaToHex({ h, s, v, a }) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  const to = x => Math.round(x * 255).toString(16).padStart(2, '0');
  const alpha = to(a);
  return '#' + to(f(5)) + to(f(3)) + to(f(1)) + (alpha === 'ff' ? '' : alpha);
}
