// Applies the retouching list to the source texture. Each result is cached, so moving a slider never redoes a removal.
import { canvas, clamp, hash } from './util.js';
import { encS, decS, toHalf } from './engine.js';
import { dbGet } from './store.js';
import { blurMask } from './blur.js';
import { areaBox, areaMask } from './area.js';
import { faces, personPart, IDX } from './ai.js';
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
      if (list.some((q) => q.mode === 'portrait')) {
        // both are kept after the first time
        await faces(E, s);
        await personPart(E, s, 'face');
      }
      b.reset();
      E.resetSource(s);
      let chain = '';
      for (const hl of list) {
        const place = hash(chain + JSON.stringify([hl.pts, hl.r, hl.area, hl.more])); // same place, whatever the answer or opacity
        chain = hash(chain + JSON.stringify({ ...hl, sel: 0 }));
        let p = s.healCache.get(chain),
          hr = 1;
        if (!p && (hl.mode === 'patch' || hl.mode === 'redeye')) {
          p = await (hl.mode === 'patch' ? patch : hl.v ? fixEye : redEye)(s, b, hl);
          if (!p) continue;
          s.healCache.set(chain, p);
        }
        if (!p && hl.mode === 'portrait') {
          p = await polish(E, s, b, hl);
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
        }
        if (b.lin && p.d) p = { ...b.bake(p.d, p.x, p.y, p.hr || hr), x: p.x, y: p.y };
        keep(s.healCache, chain, p);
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
// Results stay in memory up to a limit; the ones used longest ago go first.
const ROOM = matchMedia('(pointer:coarse)').matches ? 90e6 : 300e6;
function keep(cache, key, p) {
  cache.delete(key);
  cache.set(key, p);
  let n = 0;
  for (const q of cache.values()) n += q.half?.byteLength || q.d?.data.length || 0;
  for (const [k, q] of cache) {
    if (n < ROOM || k === key) break;
    n -= q.half?.byteLength || q.d?.data.length || 0;
    cache.delete(k);
  }
}

// ---------- portrait ----------
export const POLISH = ['skin', 'tone', 'shine', 'under', 'teeth', 'eyes'];
const EYES = [
  { ring: IDX.eyeR, low: [33, 7, 163, 144, 145, 153, 154, 155, 133], c: 468, e: 469 },
  { ring: IDX.eyeL, low: [263, 249, 390, 373, 374, 380, 381, 382, 362], c: 473, e: 474 },
];
const OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93,
  234, 127, 162, 21, 54, 103, 67, 109,
];
// hl.face is the centre and width of the face the settings belong to; the nearest face in the photo gets them.
async function polish(E, s, b, hl) {
  if (!POLISH.some((k) => hl[k])) return null;
  const list = await faces(E, s),
    mid = (f) => [f.box[0] + f.box[2] / 2, f.box[1] + f.box[3] / 2],
    off = (f) => Math.hypot(mid(f)[0] - hl.face[0], mid(f)[1] - hl.face[1]),
    f = [...list].sort((p, q) => off(p) - off(q))[0];
  if (!f || off(f) > 0.25) return null;
  const P = f.lm.map(([x, y]) => [x * s.tw, y * s.th]),
    dist = (p, q) => Math.hypot(P[p][0] - P[q][0], P[p][1] - P[q][1]),
    fw = dist(234, 454), // cheek to cheek
    fh = dist(10, 152),
    size = Math.max(fw, fh),
    xs = OVAL.map((i) => P[i][0]),
    ys = OVAL.map((i) => P[i][1]),
    x0 = Math.floor(clamp(Math.min(...xs) - size * 0.2, 0, s.tw - 2)),
    y0 = Math.floor(clamp(Math.min(...ys) - size * 0.3, 0, s.th - 2)),
    W = Math.ceil(clamp(Math.max(...xs) + size * 0.2, x0 + 2, s.tw)) - x0,
    H = Math.ceil(clamp(Math.max(...ys) + size * 0.2, y0 + 2, s.th)) - y0,
    hr = b.lin ? b.peak(x0, y0, W, H) : 1;
  const layer = (draw, blur) => {
    const c = canvas(W, H),
      x = c.getContext('2d', { willReadFrequently: true });
    x.translate(-x0, -y0);
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineJoin = 'round';
    x.beginPath();
    draw(x);
    const d = x.getImageData(0, 0, c.width, c.height).data,
      m = new Uint8Array(W * H);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
    return blurMask(m, W, H, blur);
  };
  const poly = (x, ids) => {
    ids.forEach((i, j) => (j ? x.lineTo(...P[i]) : x.moveTo(...P[i])));
    x.closePath();
  };
  const part = s.bitmaps['person-face'],
    top = part.data instanceof Uint8Array || part.data instanceof Uint8ClampedArray ? 255 : 65535,
    around = layer((x) => {
      poly(x, OVAL);
      x.fill();
      x.lineWidth = size * 0.2; // the outline misses the hairline and ears
      x.stroke();
    }, size * 0.03),
    keepOut = layer((x) => {
      for (const e of EYES) poly(x, e.ring);
      poly(x, IDX.lipsO);
      poly(x, IDX.browR);
      poly(x, IDX.browL);
      x.fill();
      x.lineWidth = fw * 0.025;
      x.stroke();
    }, fw * 0.008),
    skin = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!around[i]) continue;
      const u = clamp(((x0 + x + 0.5) / s.tw) * part.w - 0.5, 0, part.w - 1.001),
        v = clamp(((y0 + y + 0.5) / s.th) * part.h - 0.5, 0, part.h - 1.001),
        a = u | 0,
        c = v | 0,
        q = c * part.w + a,
        fx = u - a,
        fy = v - c,
        z =
          (part.data[q] * (1 - fx) + part.data[q + 1] * fx) * (1 - fy) +
          (part.data[q + part.w] * (1 - fx) + part.data[q + part.w + 1] * fx) * fy;
      skin[i] = (((z / top) * around[i]) / 255) * (255 - keepOut[i]);
    }
  const disc = (x, k) =>
    EYES.forEach((e) => {
      const r = dist(e.c, e.e) * k;
      x.moveTo(P[e.c][0] + r, P[e.c][1]);
      x.arc(...P[e.c], r, 0, 7);
    });
  const clipEyes = (x) => {
    for (const e of EYES) poly(x, e.ring);
    x.clip();
    x.beginPath();
  };
  const iris = layer((x) => {
      clipEyes(x);
      disc(x, 1);
      x.fill();
    }, fw * 0.004),
    white = layer((x) => {
      for (const e of EYES) poly(x, e.ring);
      x.fill();
      x.globalCompositeOperation = 'destination-out';
      x.beginPath();
      disc(x, 1.06);
      x.fill();
    }, fw * 0.004),
    teeth = layer((x) => {
      poly(x, IDX.lipsI);
      x.fill();
    }, fw * 0.005),
    down = [(P[152][0] - P[10][0]) / fh, (P[152][1] - P[10][1]) / fh],
    under = layer((x) => {
      for (const e of EYES) {
        const w = dist(e.low[0], e.low.at(-1)),
          at = (i, k) => [P[i][0] + down[0] * w * k, P[i][1] + down[1] * w * k];
        e.low.forEach((i, j) => (j ? x.lineTo(...at(i, 0.1)) : x.moveTo(...at(i, 0.1))));
        [...e.low].reverse().forEach((i, j) => x.lineTo(...at(i, 0.12 + 0.36 * Math.sin((Math.PI * (j + 0.5)) / e.low.length))));
        x.closePath();
      }
      x.fill();
    }, fw * 0.018);
  for (let i = 0; i < under.length; i++) under[i] = (under[i] * skin[i]) / 255;
  const amt = Object.fromEntries(POLISH.map((k) => [k + 'A', (hl[k] || 0) / 100]));
  const d = await work('portrait', { data: b.get(x0, y0, W, H, hr).data, w: W, h: H, f: fw, skin, white, iris, teeth, under, ...amt });
  return { d: new ImageData(d, W, H), x: x0, y: y0, hr };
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
// Flash in an eye. The glow itself is found, so the tap and the brush size don't have to be exact.
// People: pixels much redder than the skin. Pets: pixels closer to the color at the tap than to the color around the eye.
async function fixEye(s, b, hl) {
  if (!hl.pet) return eyeAt(s, b, hl, 1);
  // a glow larger than the brush: look wider until its surroundings come into view
  for (const k of [1, 1.6, 2.5, 4, 6]) {
    const p = await eyeAt(s, b, hl, k);
    if (p) return p;
  }
  return null;
}
async function eyeAt(s, b, hl, wider) {
  const L = Math.max(s.tw, s.th),
    r = Math.max(2, hl.r * L * wider),
    cx = hl.pts[0][0] * s.tw,
    cy = hl.pts[0][1] * s.th,
    z = r * 1.8,
    x0 = clamp(Math.floor(cx - z), 0, s.tw - 2),
    y0 = clamp(Math.floor(cy - z), 0, s.th - 2),
    W = clamp(Math.ceil(z * 2), 2, s.tw - x0),
    H = clamp(Math.ceil(z * 2), 2, s.th - y0),
    d = b.get(x0, y0, W, H),
    q = d.data,
    n = W * H,
    k = new Float32Array(n),
    far = (i) => Math.hypot(x0 + (i % W) + 0.5 - cx, y0 + ((i / W) | 0) + 0.5 - cy) / r,
    red = (i) => q[i * 4] / (Math.max(q[i * 4 + 1], q[i * 4 + 2]) + 8);
  const mid = [0, 0, 0, 0],
    rim = [[], [], []];
  for (let i = 0; i < n; i++) {
    const f = far(i);
    if (f < 0.3) {
      for (let c = 0; c < 3; c++) mid[c] += q[i * 4 + c];
      mid[3]++;
    } else if (f > 1.2 && f < 1.75) for (let c = 0; c < 3; c++) rim[c].push(q[i * 4 + c]);
  }
  const A = mid.slice(0, 3).map((v) => v / (mid[3] || 1)),
    B = rim.map((a) => a.sort((u, v) => u - v)[a.length >> 1] || 0),
    ax = A.map((v, c) => v - B[c]),
    len = ax.reduce((t, v) => t + v * v, 0);
  if (hl.pet && (len < 1600 || A[0] + A[1] + A[2] < B[0] + B[1] + B[2])) return null; // no glow in view
  for (let i = 0; i < n; i++) {
    if (far(i) > 1.7) continue;
    if (hl.pet) k[i] = clamp((((q[i * 4] - B[0]) * ax[0] + (q[i * 4 + 1] - B[1]) * ax[1] + (q[i * 4 + 2] - B[2]) * ax[2]) / len - 0.4) * 4);
    else if (q[i * 4] > 45) k[i] = clamp((red(i) - 1.55) * 3);
  }
  // the glow nearest the tap, and nothing else that happens to match
  let seed = -1,
    best = 1.1;
  for (let i = 0; i < n; i++) if (k[i] > 0.5 && far(i) < best) best = far((seed = i));
  if (seed < 0) return null;
  const m = new Uint8Array(n),
    todo = [seed];
  m[seed] = 1;
  while (todo.length) {
    const i = todo.pop(),
      x = i % W;
    for (const j of [x && i - 1, x < W - 1 && i + 1, i - W, i + W]) if (j > 0 && j < n && !m[j] && k[j] > 0.25) todo.push(((m[j] = 1), j));
  }
  // Close the holes: whatever the outside can't reach is part of the pupil. That includes the reflection of the lamp.
  const out = new Uint8Array(n),
    edge = [];
  for (let i = 0; i < n; i++) if (!m[i] && (i < W || i >= n - W || i % W === 0 || i % W === W - 1)) edge.push(((out[i] = 1), i));
  while (edge.length) {
    const i = edge.pop(),
      x = i % W;
    for (const j of [x && i - 1, x < W - 1 && i + 1, i - W, i + W]) if (j >= 0 && j < n && !m[j] && !out[j]) edge.push(((out[j] = 1), j));
  }
  let count = 0,
    mx = 0,
    my = 0;
  for (let i = 0; i < n; i++) {
    if (out[i]) continue;
    count++;
    mx += i % W;
    my += (i / W) | 0;
  }
  const R = Math.sqrt(count / Math.PI);
  if (hl.pet && R > r * 1.15 && wider < 6) return null; // it runs out of view
  const soft = await blurMask(
      Uint8Array.from(out, (v) => (v ? 0 : 255)),
      W,
      H,
      Math.max(0.6, R * 0.1),
    ),
    dark = (hl.dark ?? 70) / 100,
    lx = mx / count - R * 0.3,
    ly = my / count - R * 0.35;
  for (let i = 0; i < n; i++) {
    const glow = hl.pet ? 1 : clamp((red(i) - 1.2) * 4), // people keep the reflection, which isn't red
      a = clamp((soft[i] / 255) * (hl.pet ? 3 : 1.6)) * glow * ((hl.opacity ?? 100) / 100);
    if (!a) continue;
    const p = i * 4,
      g = hl.pet
        ? (0.3 * q[p] + 0.59 * q[p + 1] + 0.11 * q[p + 2]) * 0.35 * (1 - dark) + 9
        : ((q[p + 1] + q[p + 2]) / 2) * (1.25 - dark * 0.75),
      spark = hl.pet && hl.spark !== 0 ? clamp((1 - Math.hypot((i % W) - lx, ((i / W) | 0) - ly) / Math.max(1.2, R * 0.2)) * 2.5) : 0;
    for (let c = 0; c < 3; c++) q[p + c] = q[p + c] * (1 - a) + (g * (1 - spark) + 235 * spark) * a;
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
