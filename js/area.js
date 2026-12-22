// Areas picked for a repair: brush strokes, a found shape, and later additions or cuts, as one mask.
import { canvas, clamp } from './util.js';

// A found shape travels inside the recipe as run lengths, so it copies, syncs and backs up like any other edit.
export function packShape(m, w, h, box) {
  // m: 0/1 over the whole w×h grid; box: where that grid sits in the photo, in photo units
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return null;
  const k = Math.min(1, 220 / Math.max(x1 - x0 + 1, y1 - y0 + 1)),
    W = Math.max(1, Math.round((x1 - x0 + 1) * k)),
    H = Math.max(1, Math.round((y1 - y0 + 1) * k)),
    runs = [];
  let on = 0,
    n = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = m[Math.min(h - 1, y0 + Math.floor((y + 0.5) / k)) * w + Math.min(w - 1, x0 + Math.floor((x + 0.5) / k))] ? 1 : 0;
      if (v !== on) {
        runs.push(n);
        n = 0;
        on = v;
      }
      n++;
    }
  runs.push(n);
  return {
    box: [box[0] + (x0 / w) * box[2], box[1] + (y0 / h) * box[3], ((x1 - x0 + 1) / w) * box[2], ((y1 - y0 + 1) / h) * box[3]].map(
      (v) => +v.toFixed(5),
    ),
    w: W,
    h: H,
    runs: runs.map((v) => v.toString(36)).join(' '),
  };
}
function shapeCanvas(a) {
  const c = canvas(a.w, a.h),
    im = new ImageData(a.w, a.h);
  let i = 0,
    on = false;
  for (const r of a.runs.split(' ')) {
    const n = parseInt(r, 36);
    if (on) for (let k = 0; k < n; k++) im.data.fill(255, (i + k) * 4, (i + k) * 4 + 4);
    i += n;
    on = !on;
  }
  c.getContext('2d').putImageData(im, 0, 0);
  return c;
}
const strokes = (hl) => [...(hl.pts?.length && !hl.area?.only ? [{ pts: hl.pts, r: hl.r }] : []), ...(hl.more || [])];

// Where the area is, in photo units: [x0, y0, x1, y1]. w and h are the photo's size.
export function areaBox(hl, w, h) {
  const L = Math.max(w, h),
    b = [1, 1, 0, 0],
    add = (x0, y0, x1, y1) => {
      b[0] = Math.min(b[0], x0);
      b[1] = Math.min(b[1], y0);
      b[2] = Math.max(b[2], x1);
      b[3] = Math.max(b[3], y1);
    };
  for (const s of strokes(hl))
    if (!s.cut) for (const [x, y] of s.pts) add(x - (s.r * L) / w, y - (s.r * L) / h, x + (s.r * L) / w, y + (s.r * L) / h);
  if (hl.area) add(hl.area.box[0], hl.area.box[1], hl.area.box[0] + hl.area.box[2], hl.area.box[1] + hl.area.box[3]);
  return b.map((v) => clamp(v));
}
// The mask of an area inside the rectangle x0,y0,W,H of a photo w×h pixels big. 0..255.
export function areaMask(hl, w, h, x0, y0, W, H) {
  const c = canvas(W, H),
    x = c.getContext('2d', { willReadFrequently: true }),
    L = Math.max(w, h);
  x.translate(-x0, -y0);
  if (hl.area) {
    x.imageSmoothingQuality = 'high';
    const [a, b, d, e] = hl.area.box;
    x.drawImage(shapeCanvas(hl.area), a * w, b * h, d * w, e * h);
  }
  x.strokeStyle = '#fff';
  x.lineCap = x.lineJoin = 'round';
  for (const s of strokes(hl)) {
    x.globalCompositeOperation = s.cut ? 'destination-out' : 'source-over';
    x.lineWidth = s.r * L * 2;
    x.beginPath();
    s.pts.forEach(([a, b], i) => (i ? x.lineTo(a * w, b * h) : x.moveTo(a * w, b * h)));
    if (s.pts.length === 1) x.lineTo(s.pts[0][0] * w + 0.01, s.pts[0][1] * h);
    x.stroke();
  }
  const d = x.getImageData(0, 0, c.width, c.height).data,
    m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
  return m;
}
// Closed outlines of the area as lists of points in photo units, for drawing.
const seen = new Map();
export function outline(hl, w, h) {
  const key = JSON.stringify([hl.pts, hl.r, hl.area, hl.more, w, h]);
  if (seen.has(key)) return seen.get(key);
  const [a, b, c, d] = areaBox(hl, w, h),
    k = 180 / Math.max((c - a) * w, (d - b) * h, 1),
    pad = 2,
    W = Math.ceil((c - a) * w * k) + pad * 2,
    H = Math.ceil((d - b) * h * k) + pad * 2,
    m = areaMask(hl, w * k, h * k, a * w * k - pad, b * h * k - pad, W, H),
    on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] > 100,
    out = [],
    next = new Map(); // walk along pixel edges with the area on the left
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (on(x, y)) {
        const e = (x0, y0, x1, y1) => next.set(y0 * (W + 1) + x0, [...(next.get(y0 * (W + 1) + x0) || []), y1 * (W + 1) + x1]);
        if (!on(x, y - 1)) e(x, y, x + 1, y);
        if (!on(x + 1, y)) e(x + 1, y, x + 1, y + 1);
        if (!on(x, y + 1)) e(x + 1, y + 1, x, y + 1);
        if (!on(x - 1, y)) e(x, y + 1, x, y);
      }
  while (next.size) {
    const s = next.keys().next().value,
      l = [];
    let p = s;
    do {
      const q = next.get(p);
      if (!q) break;
      l.push([p % (W + 1), Math.floor(p / (W + 1))]);
      const t = q.pop();
      if (!q.length) next.delete(p);
      p = t;
    } while (p !== s);
    if (l.length > 6) {
      const n = l.length, // average over a few steps, so stairs become curves
        z = l.map((_, i) => {
          let u = 0,
            v = 0;
          for (let j = -2; j <= 2; j++) {
            const g = l[(i + j + n) % n];
            u += g[0];
            v += g[1];
          }
          return [((u / 5 - pad) / k + a * w) / w, ((v / 5 - pad) / k + b * h) / h];
        });
      out.push(z.filter((_, i) => i % 3 === 0));
    }
  }
  if (seen.size > 40) seen.clear();
  seen.set(key, out);
  return out;
}
export const shift = (hl, o, dx, dy) => {
  // move an area; o is the untouched copy taken when the drag began
  if (o.pts) hl.pts = o.pts.map(([x, y]) => [x + dx, y + dy]);
  if (o.area) hl.area = { ...o.area, box: [o.area.box[0] + dx, o.area.box[1] + dy, o.area.box[2], o.area.box[3]] };
  if (o.more) hl.more = o.more.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) }));
};
