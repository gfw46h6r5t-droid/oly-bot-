'use strict';
const zlib = require('node:zlib');

// ── Encodeur PNG minimal (aucune dépendance) ──
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
    rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

/** Courbe avec aire dégradée (vert si hausse, rouge si baisse). Retourne un PNG 720×300. */
function lineChartPng(points, { width = 720, height = 300 } = {}) {
  const px = Buffer.alloc(width * height * 3);
  const BG = hex(0x171a23); const GRID = hex(0x2a2f3d);
  for (let i = 0; i < width * height; i += 1) { px[i * 3] = BG[0]; px[i * 3 + 1] = BG[1]; px[i * 3 + 2] = BG[2]; }
  const blend = (x, y, c, a) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 3;
    for (let k = 0; k < 3; k += 1) px[o + k] = Math.round(px[o + k] * (1 - a) + c[k] * a);
  };
  const L = 16; const R = 16; const T = 18; const B = 18;
  const pw = width - L - R; const ph = height - T - B;
  for (let g = 0; g <= 4; g += 1) {
    const y = Math.round(T + (ph * g) / 4);
    for (let x = L; x < width - R; x += 1) blend(x, y, GRID, 1);
  }
  const data = points.length > 1 ? points : [points[0] ?? 0, points[0] ?? 0];
  const min = Math.min(...data); const max = Math.max(...data);
  const span = max - min || Math.abs(max) * 0.02 || 1;
  const lo = min - span * 0.08; const hi = max + span * 0.08;
  const X = (i) => L + (pw * i) / (data.length - 1);
  const Y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph;
  const color = hex(data.at(-1) >= data[0] ? 0x1fb57a : 0xe5484d);
  for (let x = L; x < width - R; x += 1) {
    const f = ((x - L) / pw) * (data.length - 1);
    const i = Math.min(data.length - 2, Math.floor(f));
    const v = data[i] + (data[i + 1] - data[i]) * (f - i);
    const top = Math.round(Y(v));
    for (let y = top; y < T + ph; y += 1) blend(x, y, color, 0.28 * (1 - (y - top) / (T + ph - top + 1)) + 0.02);
  }
  const dot = (x, y) => { for (let dx = -2; dx <= 2; dx += 1) for (let dy = -2; dy <= 2; dy += 1) { const d = Math.hypot(dx, dy); if (d < 2.1) blend(Math.round(x) + dx, Math.round(y) + dy, color, Math.max(0, Math.min(1, 1.8 - d * 0.8))); } };
  for (let i = 0; i < data.length - 1; i += 1) {
    const x0 = X(i); const y0 = Y(data[i]); const x1 = X(i + 1); const y1 = Y(data[i + 1]);
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
    for (let s = 0; s <= steps; s += 1) dot(x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps);
  }
  for (let dx = -4; dx <= 4; dx += 1) for (let dy = -4; dy <= 4; dy += 1) if (Math.hypot(dx, dy) <= 4) blend(Math.round(X(data.length - 1)) + dx - 2, Math.round(Y(data.at(-1))) + dy, hex(0xffffff), 0.9);
  return encodePng(width, height, px);
}

/** Réduit une série à `n` points au plus (dernier point conservé). */
function downsample(values, n = 120) {
  if (values.length <= n) return values;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(values[Math.round((i * (values.length - 1)) / (n - 1))]);
  return out;
}

module.exports = { lineChartPng, downsample, encodePng };
