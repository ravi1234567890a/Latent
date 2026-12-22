// Applies the retouching list to the source texture. Each result is cached, so moving a slider never redoes a removal.
import { canvas, clamp, hash } from './util.js';
import { encS, decS, toHalf } from './engine.js';
import { dbGet } from './store.js';
import { blurMask } from './blur.js';
import { areaBox, areaMask } from './area.js';
import { erase, WAYS } from './erase.js';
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
  // RAW: the original stays as float data and each repair sits on top of it, so highlights above white survive.
  const over = [];
  const half = (a, b, W, H) => {
    const o = new Uint16Array(W * H * 4),
      q = s.img.data;
    for (let y = 0; y < H; y++) o.set(q.subarray(((b + y) * s.tw + a) * 4, ((b + y) * s.tw + a + W) * 4), y * W * 4);
    for (const [p, X, Y] of over) {
      const x0 = Math.max(a, X),
        x1 = Math.min(a + W, X + p.w);
      if (x1 > x0)
        for (let y = Math.max(b, Y); y < Math.min(b + H, Y + p.h); y++)
          o.set(p.half.subarray(((y - Y) * p.w + x0 - X) * 4, ((y - Y) * p.w + x1 - X) * 4), ((y - b) * W + x0 - a) * 4);
    }
    return o;
  };
  const luts = new Map();
  const lutFor = (hr) => {
    if (!luts.has(hr)) {
      const l = new Uint8Array(65536);
      for (let i = 0; i < 0x7c00; i++) l[i] = Math.round(clamp(encS(fromHalf(i) / hr)) * 255);
      luts.set(hr, l);
    }
    return luts.get(hr);
  };
  return (s.work = {
    lin: true,
    // Brightest value in an area, in steps, so that repairs in a bright sky keep their real brightness.
    peak(a, b, W, H) {
      const o = half(a, b, W, H);
      let m = 0;
      for (let i = 0; i < o.length; i++) if ((i & 3) < 3 && o[i] > m && o[i] < 0x7c00) m = o[i];
      return clamp(2 ** (Math.ceil(Math.log2(Math.max(1, fromHalf(m))) * 2) / 2), 1, 16);
    },
    get(a, b, W, H, hr = 1) {
      const o = half(a, b, W, H),
        l = lutFor(hr),
        d = new ImageData(W, H);
      for (let i = 0; i < o.length; i++) d.data[i] = (i & 3) === 3 ? 255 : l[o[i]];
      return d;
    },
    // Turn an 8-bit result back into float data. Pixels the repair did not touch keep their exact values.
    bake(d, a, b, hr = 1) {
      const o = half(a, b, d.width, d.height),
        l = lutFor(hr),
        q = d.data,
        back = Uint16Array.from({ length: 256 }, (_, i) => toHalf(decS(i / 255) * hr));
      for (let i = 0; i < o.length; i += 4)
        if (l[o[i]] !== q[i] || l[o[i + 1]] !== q[i + 1] || l[o[i + 2]] !== q[i + 2]) for (let c = 0; c < 3; c++) o[i + c] = back[q[i + c]];
      return { half: o, w: d.width, h: d.height };
    },
    put: (p, a, b) => over.push([p, a, b]),
    reset: () => (over.length = 0),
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
    soft = hl.feather ? Math.max(0.1, ((r * hl.feather) / 100) * 0.5) : 0,
    e = Math.ceil(soft * 3), // room for paint that runs past the edge of the photo
    c = canvas(W + 2 * e, H + 2 * e),
    x = c.getContext('2d', { willReadFrequently: true });
  x.translate(e, e);
  x.strokeStyle = x.fillStyle = '#fff';
  x.lineCap = x.lineJoin = 'round';
  x.lineWidth = r * 2 * (1 - ((hl.feather || 0) / 100) * 0.3);
  x.beginPath();
  xs.forEach((v, i) => (i ? x.lineTo(v - x0, ys[i] - y0) : x.moveTo(v - x0, ys[i] - y0)));
  if (xs.length === 1) x.lineTo(xs[0] - x0 + 0.01, ys[0] - y0);
  x.stroke();
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let q = new Uint8Array(c.width * c.height);
  for (let i = 0; i < q.length; i++) q[i] = d[i * 4 + 3];
  q = blurMask(q, c.width, c.height, soft);
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) m.set(q.subarray((y + e) * c.width + e, (y + e) * c.width + e + W), y * W);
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
        const place = hash(chain + JSON.stringify([hl.pts, hl.r, hl.area, hl.more])); // same place, whatever the answer or opacity
        chain = hash(chain + JSON.stringify({ ...hl, sel: 0 }));
        let p = s.healCache.get(chain),
          hr = 1;
        if (!p && (hl.mode === 'patch' || hl.mode === 'redeye')) {
          p = await (hl.mode === 'patch' ? patch : redEye)(s, b, hl);
          if (!p) continue;
          s.healCache.set(chain, p);
        }
        if (!p && hl.mode === 'remove' && hl.ai) {
          p = await removal(s, b, hl, place);
          if (!p) continue;
        }
        if (!p) {
          const k = strokeMask(s, hl),
            peak = (x, y) => (b.lin ? b.peak(x, y, k.W, k.H) : 1);
          let src = null;
          hr = peak(k.x0, k.y0);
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
            hr = Math.max(hr, peak(sx, sy));
            src = b.get(sx, sy, k.W, k.H, hr).data;
          }
          const d = b.get(k.x0, k.y0, k.W, k.H, hr);
          const r = await work('heal', { mode: hl.mode, data: d.data, w: k.W, h: k.H, mask: k.m, src, opacity: (hl.opacity ?? 100) / 100 });
          p = { d: new ImageData(r, k.W, k.H), x: k.x0, y: k.y0 };
          s.healCache.set(chain, p);
          if (s.healCache.size > 60) s.healCache.delete(s.healCache.keys().next().value);
        }
        if (b.lin && p.d) p = { ...b.bake(p.d, p.x, p.y, p.hr || hr), x: p.x, y: p.y };
        if (b.lin) s.healCache.set(chain, p);
        b.put(b.lin ? p : p.d, p.x, p.y);
        if (!E.sources.has(s.id)) return false;
        E.patchSource(s, p.x, p.y, b.lin ? p : p.d);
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
// The newer Remove. hl.ai is the version of the method, hl.v which of its answers to use.
async function removal(s, b, hl, place) {
  const L = Math.max(s.tw, s.th),
    q = areaBox(hl, s.tw, s.th),
    bw = (q[2] - q[0]) * s.tw,
    bh = (q[3] - q[1]) * s.th;
  if (bw < 1 || bh < 1) return null;
  const pad = Math.max(360, Math.max(bw, bh) * 1.1), // the model looks at a square about three times as wide as the hole
    x0 = Math.floor(clamp(q[0] * s.tw - pad, 0, s.tw - 2)),
    y0 = Math.floor(clamp(q[1] * s.th - pad, 0, s.th - 2)),
    W = Math.ceil(clamp(q[2] * s.tw + pad, x0 + 2, s.tw)) - x0,
    H = Math.ceil(clamp(q[3] * s.th + pad, y0 + 2, s.th)) - y0,
    hr = b.lin ? b.peak(x0, y0, W, H) : 1,
    { data } = b.get(x0, y0, W, H, hr),
    grow = Math.max(2, Math.round(L * (hl.area ? 0.0028 : 0.0016))),
    { hole, soft } = await work('eraseMask', { mask: areaMask(hl, s.tw, s.th, x0, y0, W, H), w: W, h: H, grow }),
    fill = await erase(work, { data, w: W, h: H, hole, way: WAYS[(hl.v || 0) % WAYS.length], key: `${s.file}:erase:${place}` }),
    d = await work('mixIn', { data, fill, soft, opacity: (hl.opacity ?? 100) / 100 });
  return { d: new ImageData(d, W, H), x: x0, y: y0, hr };
}
// Pixels of the photo with its repairs so far, for tools that look for things in it.
export const healedPixels = (s, x, y, w, h) => base(s).get(x, y, w, h);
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
