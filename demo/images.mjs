// Demo pictures drawn in code (no external assets): a small RGB raster with a few shapes, encoded as PNG.
import {deflateSync} from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Deterministic pseudo-random numbers, so the same seed always produces byte-identical files. */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

class Canvas {
  constructor(w, h) { this.w = w; this.h = h; this.px = new Float32Array(w * h * 3); }
  put(x, y, c, a = 1) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 3, k = Math.min(1, a);
    for (let j = 0; j < 3; j++) this.px[i + j] += (c[j] - this.px[i + j]) * k;
  }
  gradient(top, bottom) {
    const a = hex(top), b = hex(bottom);
    for (let y = 0; y < this.h; y++) { const c = mix(a, b, y / (this.h - 1)); for (let x = 0; x < this.w; x++) this.put(x, y, c); }
    return this;
  }
  /** coverage(x, y) gives 0..1 opacity of the shape at a pixel centre, shade(x, y) its colour. */
  fill(box, coverage, shade) {
    const [x0, y0, x1, y1] = box.map(Math.round);
    for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++) { const a = coverage(x + .5, y + .5); if (a > 0) this.put(x, y, shade(x, y), a); }
    return this;
  }
  disc(cx, cy, r, colour, alpha = 1) {
    const c = typeof colour === 'string' ? hex(colour) : null;
    return this.fill([cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1], (x, y) => alpha * Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + .5)), c ? () => c : colour);
  }
  rect(x, y, w, h, colour, radius = 0, alpha = 1) {
    const c = hex(colour), rr = Math.max(radius, .5);
    return this.fill([x - 1, y - 1, x + w + 1, y + h + 1], (px, py) => {
      const qx = Math.max(Math.abs(px - (x + w / 2)) - (w / 2 - rr), 0), qy = Math.max(Math.abs(py - (y + h / 2)) - (h / 2 - rr), 0);
      return alpha * Math.max(0, Math.min(1, rr - Math.hypot(qx, qy) + .5));
    }, () => c);
  }
  glow(cx, cy, r, colour, strength = .6) {
    const c = hex(colour);
    return this.fill([cx - r, cy - r, cx + r, cy + r], (x, y) => { const d = Math.hypot(x - cx, y - cy) / r; return d >= 1 ? 0 : strength * (1 - d) ** 2; }, () => c);
  }
  crescent(cx, cy, r, colour, offset) {
    const c = hex(colour);
    return this.fill([cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1], (x, y) => {
      const inA = Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + .5)), inB = Math.max(0, Math.min(1, r * .86 - Math.hypot(x - cx - offset, y - cy + offset * .35) + .5));
      return inA * (1 - inB);
    }, () => c);
  }
  png() {
    const row = this.w * 3 + 1, raw = Buffer.alloc(row * this.h);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) for (let j = 0; j < 3; j++)
      raw[y * row + 1 + x * 3 + j] = Math.max(0, Math.min(255, Math.round(this.px[(y * this.w + x) * 3 + j])));
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(this.w, 0); ihdr.writeUInt32BE(this.h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
  }
}

/** Moon sphere with soft shading and a few craters. */
function moon(cv, cx, cy, r, tint, seed) {
  const base = hex(tint), dark = mix(base, [40, 32, 24], .55);
  cv.glow(cx, cy, r * 2.4, tint, .35);
  cv.disc(cx, cy, r, (x, y) => mix(dark, base, Math.max(0, Math.min(1, .65 - .55 * (x - cx) / r - .35 * (y - cy) / r))));
  const rand = rng(seed);
  for (let i = 0; i < 14; i++) {
    const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * r * .78, cr = r * (.05 + rand() * .11);
    cv.disc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr, (x, y) => mix(base, [70, 60, 50], .35), .45);
  }
}
function stand(cv, cx, top, width) {
  cv.rect(cx - width * .06, top - width * .18, width * .12, width * .2, '#8C6042', width * .03);
  cv.rect(cx - width / 2, top, width, width * .16, '#7A5236', width * .05);
  cv.rect(cx - width / 2 + 6, top + 4, width - 12, 5, '#A27452', 3, .5);
}

/** Product photo: the lamp on its wooden stand. */
export function productPhoto(tint, seed, bg = ['#1B2233', '#0C0F17']) {
  const cv = new Canvas(900, 900).gradient(bg[0], bg[1]);
  cv.rect(0, 690, 900, 210, '#2A2420').rect(0, 690, 900, 6, '#3A322B');
  moon(cv, 450, 400, 230, tint, seed);
  stand(cv, 450, 650, 300);
  return cv.png();
}
/** Detail shot: the 16-colour remote. */
export function remotePhoto(bg = ['#E9E4DA', '#CFC7B8']) {
  const cv = new Canvas(900, 900).gradient(bg[0], bg[1]);
  cv.rect(250, 140, 400, 620, '#F7F5F0', 60).rect(270, 160, 360, 580, '#FFFFFF', 48);
  const colours = ['#F25C54', '#F7B267', '#F4F1BB', '#9BC1BC', '#5D9CEC', '#B57EDC', '#FFFFFF', '#FFD166', '#06D6A0', '#EF476F', '#118AB2', '#FCA311'];
  colours.forEach((c, i) => cv.disc(340 + (i % 3) * 110, 260 + Math.floor(i / 3) * 105, 34, c));
  cv.disc(450, 690, 26, '#D9D4CA');
  return cv.png();
}
/** Ad frame (9:16 or 4:5): a dark bedroom with the lamp glowing on a bedside table. */
export function adFrame(w, h, tint, seed) {
  const cv = new Canvas(w, h).gradient('#141B2E', '#06080E');
  const floor = Math.round(h * .74);
  cv.rect(0, floor, w, h - floor, '#151210');
  cv.rect(w * .38, floor - h * .2, w * .7, h * .2, '#26304A', 24).rect(w * .42, floor - h * .25, w * .3, h * .07, '#3A4566', 30);
  cv.rect(w * .05, floor - h * .17, w * .3, h * .17, '#3B2A1E', 10);
  const r = w * .11, cx = w * .2, cy = floor - h * .17 - r * 1.25;
  moon(cv, cx, cy, r, tint, seed);
  stand(cv, cx, floor - h * .17 - r * .2, r * 1.3);
  cv.glow(cx, cy, w * .9, tint, .12);
  return cv.png();
}
/** Rendered product page of the competitor store: header, product photo, text lines and a buy button as blocks. */
export function storePage(seed) {
  const cv = new Canvas(1440, 900).gradient('#FFFFFF', '#FFFFFF');
  cv.rect(0, 0, 1440, 72, '#101522').rect(64, 24, 150, 24, '#E8D9B0', 6);
  [0, 1, 2, 3].forEach(i => cv.rect(900 + i * 120, 30, 80, 12, '#5A6378', 6));
  cv.rect(64, 120, 620, 620, '#151B2B', 16);
  moon(cv, 374, 400, 190, '#F4E3B5', seed);
  stand(cv, 374, 610, 240);
  [0, 1, 2].forEach(i => cv.rect(64 + i * 110, 760, 96, 96, i ? '#E3E6EE' : '#151B2B', 10));
  cv.rect(760, 140, 520, 34, '#1A1F2C', 8).rect(760, 190, 380, 34, '#1A1F2C', 8);
  cv.rect(760, 260, 160, 30, '#C0392B', 6).rect(940, 266, 110, 20, '#B0B5C1', 6);
  for (let i = 0; i < 5; i++) cv.rect(760, 330 + i * 30, 560 - (i % 2) * 90, 12, '#C9CDD6', 6);
  [0, 1, 2, 3, 4, 5].forEach(i => cv.disc(780 + i * 46, 520, 16, ['#F4E3B5', '#BFD7FF', '#FFB4A2', '#B57EDC', '#06D6A0', '#FFFFFF'][i]));
  cv.rect(760, 590, 560, 64, '#101522', 12).rect(980, 614, 120, 16, '#FFFFFF', 8);
  for (let i = 0; i < 3; i++) cv.rect(760, 690 + i * 36, 420, 14, '#DADDE4', 7);
  return cv.png();
}
/** Brand mark: crescent on a rounded square. */
export function logoMark(primary, accent, background) {
  const cv = new Canvas(640, 640).gradient(background, background);
  cv.rect(70, 70, 500, 500, primary, 110);
  cv.crescent(320, 320, 170, accent, 70);
  cv.disc(410, 230, 14, accent).disc(440, 300, 8, accent);
  return cv.png();
}
