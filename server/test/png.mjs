import assert from 'node:assert/strict';
import zlib from 'node:zlib';

/** Pixels of an 8-bit RGB or RGBA PNG. */
export function decode(base64) {
  const b = Buffer.from(base64, 'base64');
  assert.equal(b.subarray(1, 4).toString(), 'PNG');
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = b[25] === 6 ? 4 : 3, idat = [];
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) if (b.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)));
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * n), row = w * n;
  for (let y = 0; y < h; y++) for (let i = 0; i < row; i++) {
    const f = raw[y * (row + 1)], a = i >= n ? px[y * row + i - n] : 0, u = y ? px[(y - 1) * row + i] : 0, c = y && i >= n ? px[(y - 1) * row + i - n] : 0;
    const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
    px[y * row + i] = raw[y * (row + 1) + 1 + i] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
  }
  return { w, h, px: (x, y) => px.subarray((y * w + x) * n, (y * w + x) * n + 3), at: (x, y) => '#' + px.subarray((y * w + x) * n, (y * w + x) * n + 3).toString('hex') };
}
