// Applies the retouching list to the source texture. Each result is cached, so moving a slider never redoes a removal.
import { canvas, clamp, hash } from './util.js';
import { encS } from './engine.js';
import { dbGet } from './store.js';
let w,
  n = 0;
const pend = new Map();
export const work = (op, a, tr = []) =>
  new Promise((r, j) => {
    if (!w) {
      w = new Worker(new URL('./heal-worker.js', import.meta.url));
      w.onmessage = ({ data: d }) => {
        const p = pend.get(d.id);
        pend.delete(d.id);
        d.error ? p[1](new Error(d.error)) : p[0](d.r);
      };
    }
    const id = ++n;
    pend.set(id, [r, j]);
    w.postMessage({ id, op, a }, tr);
  });
const fromHalf = (h) => {
  const e = (h >> 10) & 31,
    f = h & 1023;
  return e ? 2 ** (e - 15) * (1 + f / 1024) : (f / 1024) * 2 ** -14;
};
function base(s) {
  // 8-bit working copy of the original
  if (s.work) return s.work;
  if (!s.lin) {
    const c = canvas(s.tw, s.th),
      x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(s.img, 0, 0);
    return (s.work = {
      get: (a, b, W, H) => x.getImageData(a, b, W, H),
      put: (d, a, b) => x.putImageData(d, a, b),
      reset: () => x.drawImage(s.img, 0, 0),
    });
  }
  const lut = new Uint8Array(65536);
  for (let i = 0; i < 0x7c00; i++) lut[i] = clamp(encS(fromHalf(i))) * 255;
  const over = new Map(); // RAW: read from the float data, patches on top
  const read = (a, b, W, H) => {
    const d = new ImageData(W, H),
      q = s.img.data;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = ((b + y) * s.tw + a + x) * 4,
          o = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) d.data[o + c] = lut[q[i + c]];
        d.data[o + 3] = 255;
      }
    for (const [p, X, Y] of over.values())
      for (let y = Math.max(b, Y); y < Math.min(b + H, Y + p.height); y++)
        for (let x = Math.max(a, X); x < Math.min(a + W, X + p.width); x++) {
          const i = ((y - Y) * p.width + x - X) * 4,
            o = ((y - b) * W + x - a) * 4;
          for (let c = 0; c < 3; c++) d.data[o + c] = p.data[i + c];
        }
    return d;
  };
  return (s.work = {
    get: read,
    put: (d, a, b) => over.set(a + ',' + b + ',' + d.width + ',' + over.size, [d, a, b]),
    reset: () => over.clear(),
  });
}
function strokeMask(s, hl) {
  const L = Math.max(s.tw, s.th),
    r = hl.r * L,
    xs = hl.pts.map((p) => p[0] * s.tw),
    ys = hl.pts.map((p) => p[1] * s.th),
    pad = Math.ceil(
      r +
        (hl.mode === 'remove'
          ? Math.min(
              L * 0.35,
              Math.max(24, r * 3 + 40, 0.55 * Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + r),
            )
          : r * 0.7 + 6),
    );
  const x0 = clamp(Math.floor(Math.min(...xs) - pad), 0, s.tw - 2),
    y0 = clamp(Math.floor(Math.min(...ys) - pad), 0, s.th - 2),
    x1 = clamp(Math.ceil(Math.max(...xs) + pad), x0 + 2, s.tw),
    y1 = clamp(Math.ceil(Math.max(...ys) + pad), y0 + 2, s.th),
    W = x1 - x0,
    H = y1 - y0,
    c = canvas(W, H),
    x = c.getContext('2d', { willReadFrequently: true });
  if (hl.feather) x.filter = `blur(${Math.max(0.1, ((r * hl.feather) / 100) * 0.5)}px)`;
  x.strokeStyle = x.fillStyle = '#fff';
  x.lineCap = x.lineJoin = 'round';
  x.lineWidth = r * 2 * (1 - ((hl.feather || 0) / 100) * 0.3);
  x.beginPath();
  xs.forEach((v, i) => (i ? x.lineTo(v - x0, ys[i] - y0) : x.moveTo(v - x0, ys[i] - y0)));
  if (xs.length === 1) x.lineTo(xs[0] - x0 + 0.01, ys[0] - y0);
  x.stroke();
  const d = x.getImageData(0, 0, W, H).data,
    m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
  return { x0, y0, W, H, m, r };
}
export async function applyHeals(E, s, heals) {
  const list = (heals || []).filter((h) => !h.hide),
    sig = hash(JSON.stringify(list));
  if (s.healSig === sig || (!s.healSig && !list.length)) return false;
  if (s.healing) {
    await s.healing.catch(() => {});
    return applyHeals(E, s, heals);
  }
  return (s.healing = (async () => {
    try {
      const b = base(s);
      s.healCache ||= new Map();
      b.reset();
      E.resetSource(s);
      let chain = '';
      for (const hl of list) {
        chain = hash(chain + JSON.stringify({ ...hl, sel: 0 }));
        let p = s.healCache.get(chain);
        if (!p && (hl.mode === 'patch' || hl.mode === 'redeye')) {
          p = await (hl.mode === 'patch' ? patch : redEye)(s, b, hl);
          if (!p) continue;
          s.healCache.set(chain, p);
        }
        if (!p) {
          const k = strokeMask(s, hl),
            d = b.get(k.x0, k.y0, k.W, k.H);
          let src = null;
          if (hl.mode !== 'remove') {
            if (hl.dx == null) {
              const pad = Math.ceil(Math.max(k.W, k.H) * 1.8),
                ax = clamp(k.x0 - pad, 0, s.tw),
                ay = clamp(k.y0 - pad, 0, s.th),
                bw = Math.min(s.tw, k.x0 + k.W + pad) - ax,
                bh = Math.min(s.th, k.y0 + k.H + pad) - ay;
              const o = await work('autoSource', {
                data: b.get(ax, ay, bw, bh).data,
                w: bw,
                h: bh,
                mask: k.m,
                x0: k.x0 - ax,
                y0: k.y0 - ay,
                rw: k.W,
                rh: k.H,
                r: k.r,
              });
              hl.dx = o.dx / s.tw;
              hl.dy = o.dy / s.th;
              chain = hash(chain + hl.dx);
            }
            const sx = clamp(Math.round(k.x0 + hl.dx * s.tw), 0, s.tw - k.W),
              sy = clamp(Math.round(k.y0 + hl.dy * s.th), 0, s.th - k.H);
            src = b.get(sx, sy, k.W, k.H).data;
          }
          const r = await work('heal', { mode: hl.mode, data: d.data, w: k.W, h: k.H, mask: k.m, src, opacity: (hl.opacity ?? 100) / 100 });
          p = { d: new ImageData(r, k.W, k.H), x: k.x0, y: k.y0 };
          s.healCache.set(chain, p);
          if (s.healCache.size > 60) s.healCache.delete(s.healCache.keys().next().value);
        }
        b.put(p.d, p.x, p.y);
        if (!E.sources.has(s.id)) return false;
        E.patchSource(s, p.x, p.y, p.d);
      }
      E.mips(s);
      s.healSig = hash(JSON.stringify(list));
      s.plain = null;
      return true;
    } finally {
      s.healing = null;
    }
  })());
}
export async function findSpots(pl, kind, allow, limit = 60) {
  return work('spots', { data: pl.id.data, w: pl.W, h: pl.H, limit, kind, allow });
}

// A ready-made patch (open eyes, generative fill). Pixels live in the bitmap store as {data RGBA, w, h}; box is in photo units.
async function patch(s, b, hl) {
  const q = await dbGet('bitmaps', hl.key).catch(() => null);
  if (!q) return null;
  const x0 = clamp(Math.round(hl.box[0] * s.tw), 0, s.tw - 2),
    y0 = clamp(Math.round(hl.box[1] * s.th), 0, s.th - 2),
    W = clamp(Math.round(hl.box[2] * s.tw), 1, s.tw - x0),
    H = clamp(Math.round(hl.box[3] * s.th), 1, s.th - y0);
  const a = canvas(q.w, q.h);
  a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(q.data), q.w, q.h), 0, 0);
  const c = canvas(W, H),
    x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(a, 0, 0, W, H);
  const n = x.getImageData(0, 0, W, H).data,
    d = b.get(x0, y0, W, H),
    o = (hl.opacity ?? 100) / 100;
  for (let i = 0; i < n.length; i += 4) {
    const k = (n[i + 3] / 255) * o;
    for (let z = 0; z < 3; z++) d.data[i + z] = d.data[i + z] * (1 - k) + n[i + z] * k;
  }
  return { d, x: x0, y: y0 };
}
async function redEye(s, b, hl) {
  const L = Math.max(s.tw, s.th),
    r = hl.r * L,
    cx = hl.pts[0][0] * s.tw,
    cy = hl.pts[0][1] * s.th,
    x0 = clamp(Math.floor(cx - r), 0, s.tw - 2),
    y0 = clamp(Math.floor(cy - r), 0, s.th - 2),
    W = clamp(Math.ceil(r * 2), 1, s.tw - x0),
    H = clamp(Math.ceil(r * 2), 1, s.th - y0),
    d = b.get(x0, y0, W, H),
    q = d.data;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4,
        f = clamp((1 - Math.hypot(x0 + x - cx, y0 + y - cy) / r) * 4),
        m = Math.max(q[i + 1], q[i + 2]),
        k = (f * clamp((q[i] / (m + 8) - 1.25) * 2.5) * (hl.opacity ?? 100)) / 100;
      if (k > 0) {
        const g = ((q[i + 1] + q[i + 2]) / 2) * 0.75;
        for (let z = 0; z < 3; z++) q[i + z] = q[i + z] * (1 - k) + g * k;
      }
    }
  return { d, x: x0, y: y0 };
}
