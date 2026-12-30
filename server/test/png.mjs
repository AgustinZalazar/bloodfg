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

/** An RGB PNG whose pixels come from `color(x, y)`. */
export function encode(w, h, color) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(color(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
    b.writeUInt32BE(data.length, 0); b.writeUInt32BE(zlib.crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
