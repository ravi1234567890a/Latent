// AI tools that run on the device: subject, sky, scene parts, people, depth, click-to-select, faces, upscaling.
import { canvas, clamp, loadJSON, b64file, hash } from './util.js';
import { defaults } from './params.js';
import { guided } from './engine.js';
import { dbGet, dbPut } from './store.js';
let w,
  n = 0;
const pend = new Map();
const run = (model, inputs, post) =>
  new Promise((r, j) => {
    if (!w) {
      w = new Worker(new URL('./ai-worker.js', import.meta.url));
      w.onmessage = ({ data: d }) => {
        const p = pend.get(d.id);
        pend.delete(d.id);
        d.error ? p[1](new Error(d.error)) : p[0](d.out);
      };
      w.onerror = (e) => {
        for (const p of pend.values()) p[1](new Error('The AI worker stopped: ' + (e.message || 'out of memory')));
        pend.clear();
        w = null;
      };
    }
    const id = ++n;
    pend.set(id, [r, j]);
    w.postMessage(
      { id, model, inputs, post },
      inputs.map((i) => i.data.buffer),
    );
  });

// Pixels of a neutral render, used as model input. cv has the source's own orientation.
export function plain(E, s, long = 1024) {
  if (s.plain?.long === long) return s.plain;
  const k = Math.min(1, long / Math.max(s.w, s.h)),
    W = Math.round(s.w * k),
    H = Math.round(s.h * k);
  const id = E.pixels(s, { ...defaults(), lensOn: false }, W, H),
    c = canvas(W, H);
  c.getContext('2d', { willReadFrequently: true }).putImageData(id, 0, 0);
  return (s.plain = { long, c, W, H, id });
}
const fit = (c, W, H, f, sx = 0, sy = 0, sw = c.width, sh = c.height) => {
  const t = canvas(W, H),
    x = t.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, sx, sy, sw, sh, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  return f(d);
};
const nhwc = (N, a, b) => (d) => {
  const o = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = d[i * 4 + c] * a + b;
  return o;
};
const nchw = (N) => (d) => {
  const o = new Float32Array(N * 3),
    m = [0.485, 0.456, 0.406],
    s = [0.229, 0.224, 0.225];
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) o[i + c * N] = (d[i * 4 + c] / 255 - m[c]) / s[c];
  return o;
};
export function resample(a, w0, h0, W, H) {
  const o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = clamp(((y + 0.5) * h0) / H - 0.5, 0, h0 - 1),
      y0 = v | 0,
      y1 = Math.min(h0 - 1, y0 + 1),
      fy = v - y0;
    for (let x = 0; x < W; x++) {
      const u = clamp(((x + 0.5) * w0) / W - 0.5, 0, w0 - 1),
        x0 = u | 0,
        x1 = Math.min(w0 - 1, x0 + 1),
        fx = u - x0;
      o[y * W + x] =
        (a[y0 * w0 + x0] * (1 - fx) + a[y0 * w0 + x1] * fx) * (1 - fy) + (a[y1 * w0 + x0] * (1 - fx) + a[y1 * w0 + x1] * fx) * fy;
    }
  }
  return o;
}
// Snap a coarse mask to real edges in the photo.
function refine(pl, m, mw, mh, { r = 10, eps = 4e-4, hard = 1.35 } = {}) {
  const { W, H, id } = pl,
    P = resample(m, mw, mh, W, H),
    I = new Float32Array(W * H);
  for (let i = 0; i < I.length; i++) I[i] = (0.299 * id.data[i * 4] + 0.587 * id.data[i * 4 + 1] + 0.114 * id.data[i * 4 + 2]) / 255;
  const [a, b] = guided(I, P, W, H, r, eps),
    o = new Uint8Array(W * H);
  for (let i = 0; i < o.length; i++) o[i] = clamp((clamp(a[i] * I[i] + b[i]) - 0.5) * hard + 0.5) * 255;
  return { data: o, w: W, h: H };
}
async function cached(E, s, key, make) {
  if (s.bitmaps[key]) return s.bitmaps[key];
  const k = s.file + ':' + key;
  let b = await dbGet('bitmaps', k).catch(() => null);
  if (!b) {
    b = await make();
    dbPut('bitmaps', k, b).catch(() => {});
  }
  if (!E.sources.has(s.id)) return b;
  if (b.data) E.setBitmap(s, key, b.data, b.w, b.h);
  else s.bitmaps[key] = b;
  return b;
}

export const subject = (E, s) =>
  cached(E, s, 'subject', async () => {
    const pl = plain(E, s),
      [o] = await run('subject', [{ data: fit(pl.c, 320, 320, nchw(102400)), dims: [1, 3, 320, 320] }]);
    let mn = 9,
      mx = -9;
    for (const v of o.data) {
      mn = Math.min(mn, v);
      mx = Math.max(mx, v);
    }
    const m = o.data.map((v) => (v - mn) / (mx - mn || 1));
    const b = refine(pl, m, 320, 320);
    b.found = mx > 0.35;
    return b;
  });
async function sceneRaw(E, s) {
  return (s.scene ||= (async () => {
    const pl = plain(E, s);
    const [c, sky] = await run('scene', [{ data: fit(pl.c, 513, 513, nhwc(513 * 513, 1 / 127.5, -1)), dims: [1, 513, 513, 3] }], 'argmax');
    return { cls: c.data, sky: sky.data };
  })());
}
export const SCENE = {
  sky: { label: 'Sky', ids: [3] },
  water: { label: 'Water', ids: [22, 27, 61, 129, 110, 114] },
  plants: { label: 'Vegetation', ids: [5, 10, 18, 73, 67] },
  mountain: { label: 'Mountains', ids: [17, 69, 35] },
  ground: { label: 'Ground', ids: [14, 47, 95, 30, 7, 12, 53, 92] },
  building: { label: 'Architecture', ids: [2, 26, 49, 85, 1, 62, 54, 94, 43] },
  person: { label: 'People', ids: [13] },
  vehicle: { label: 'Vehicles', ids: [21, 81, 84, 103, 91, 77, 128, 104, 117] },
  animal: { label: 'Animals', ids: [127] },
};
// Clouds the model misread sit as islands inside the sky; land always reaches the bottom or a side of the frame.
function fillIslands(a, N = 513) {
  const o = Float32Array.from(a),
    seen = new Uint8Array(N * N),
    st = new Int32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    if (seen[i] || a[i] > 0.5) continue;
    let n = 0,
      k = 1,
      edge = false;
    const from = [];
    st[0] = i;
    seen[i] = 1;
    while (k) {
      const q = st[--k],
        x = q % N,
        y = (q / N) | 0;
      from.push(q);
      n++;
      if (!x || !y || x === N - 1 || y === N - 1) edge = true;
      for (const [z, ok] of [
        [q - 1, x > 0],
        [q + 1, x < N - 1],
        [q - N, y > 0],
        [q + N, y < N - 1],
      ])
        if (ok && !seen[z] && a[z] <= 0.5) {
          seen[z] = 1;
          st[k++] = z;
        }
    }
    if (!edge && n < N * N * 0.02) for (const q of from) o[q] = 1;
  }
  return o;
}
export const scenePart = (E, s, part) =>
  cached(E, s, 'scene-' + part, async () => {
    const r = await sceneRaw(E, s),
      pl = plain(E, s);
    if (part === 'sky') {
      const b = refine(pl, fillIslands(r.sky), 513, 513, { r: 12, eps: 2e-4, hard: 1.6 });
      return b;
    }
    const ids = new Set(SCENE[part].ids),
      m = Float32Array.from(r.cls, (c) => (ids.has(c) ? 1 : 0));
    return refine(pl, m, 513, 513, { r: 8 });
  });
export async function sceneTags(E, s) {
  const r = await sceneRaw(E, s),
    L = await loadJSON('data/scene-labels.json'),
    c = {};
  for (const v of r.cls) c[v] = (c[v] || 0) + 1;
  return Object.entries(c)
    .filter(([k, v]) => +k && v / r.cls.length > 0.015)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => [L[k], +(v / r.cls.length).toFixed(3)]);
}
export const depth = (E, s) =>
  cached(E, s, 'depth', async () => {
    const pl = plain(E, s),
      [o] = await run('depth', [{ data: fit(pl.c, 256, 256, nchw(65536)), dims: [1, 3, 256, 256] }]);
    const q = Float32Array.from(o.data).sort(),
      a = q[(q.length * 0.01) | 0],
      b = q[(q.length * 0.99) | 0];
    return refine(
      pl,
      o.data.map((v) => clamp((v - a) / (b - a || 1))),
      256,
      256,
      { r: 12, eps: 1e-3, hard: 1 },
    );
  });
const PEOPLE = ['background', 'hair', 'body', 'face', 'clothes', 'other'];
export const PEOPLE_PARTS = {
  person: 'Whole person',
  face: 'Face skin',
  body: 'Body skin',
  hair: 'Hair',
  clothes: 'Clothes',
  eyes: 'Eyes',
  iris: 'Iris and pupil',
  lips: 'Lips',
  teeth: 'Teeth',
  brows: 'Eyebrows',
};
async function peopleRaw(E, s) {
  return (s.people ||= (async () => {
    const pl = plain(E, s);
    const [o] = await run('people', [{ data: fit(pl.c, 256, 256, nhwc(65536, 1 / 255, 0)), dims: [1, 256, 256, 3] }]);
    const P = PEOPLE.map(() => new Float32Array(65536));
    for (let i = 0; i < 65536; i++) {
      let z = 0;
      const e = [];
      for (let k = 0; k < 6; k++) z += e[k] = Math.exp(o.data[i * 6 + k]);
      for (let k = 0; k < 6; k++) P[k][i] = e[k] / z;
    }
    return P;
  })());
}
export const personPart = (E, s, part) =>
  cached(E, s, 'person-' + part, async () => {
    const pl = plain(E, s);
    if (['eyes', 'iris', 'lips', 'teeth', 'brows'].includes(part)) return facePart(E, s, pl, part);
    const P = await peopleRaw(E, s),
      m = part === 'person' ? P[0].map((v) => 1 - v) : P[PEOPLE.indexOf(part)];
    return refine(pl, m, 256, 256, { r: 9 });
  });
// Click or scribble to select an object. pts: [[x,y]] in source uv.
export async function object(E, s, pts, key) {
  return cached(E, s, key, async () => {
    const pl = plain(E, s),
      hint = canvas(512, 512),
      x = hint.getContext('2d', { willReadFrequently: true });
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineCap = x.lineJoin = 'round';
    x.lineWidth = 10;
    x.beginPath();
    pts.forEach(([a, b], i) => (i ? x.lineTo(a * 512, b * 512) : x.moveTo(a * 512, b * 512)));
    x.stroke();
    for (const [a, b] of [pts[0]]) {
      x.beginPath();
      x.arc(a * 512, b * 512, 6, 0, 7);
      x.fill();
    }
    const h = x.getImageData(0, 0, 512, 512).data;
    const d = fit(pl.c, 512, 512, (d) => {
      const o = new Float32Array(512 * 512 * 4);
      for (let i = 0; i < 512 * 512; i++) {
        for (let c = 0; c < 3; c++) o[i * 4 + c] = d[i * 4 + c] / 255;
        o[i * 4 + 3] = h[i * 4] > 127 ? 1 : 0;
      }
      return o;
    });
    const [o] = await run('touch', [{ data: d, dims: [1, 512, 512, 4] }]);
    return refine(pl, o.data, 512, 512, { r: 6 });
  });
}

// ---------- faces ----------
const anchors = (() => {
  const a = [];
  for (const [g, k] of [
    [16, 2],
    [8, 6],
  ])
    for (let y = 0; y < g; y++) for (let x = 0; x < g; x++) for (let i = 0; i < k; i++) a.push([(x + 0.5) / g, (y + 0.5) / g]);
  return a;
})();
async function detect(c, sx, sy, S) {
  const d = fit(c, 128, 128, nhwc(16384, 1 / 127.5, -1), sx, sy, S, S);
  const [R, K] = await run('facedet', [{ data: d, dims: [1, 128, 128, 3] }]),
    o = [];
  for (let i = 0; i < 896; i++) {
    const p = 1 / (1 + Math.exp(-K.data[i]));
    if (p < 0.6) continue;
    const r = R.data.subarray(i * 16, i * 16 + 16),
      [ax, ay] = anchors[i],
      px = (j, a) => r[j] / 128 + a;
    const g = (u, v) => [sx + u * S, sy + v * S];
    const [cx, cy] = g(px(0, ax), px(1, ay));
    o.push({ p, cx, cy, w: (r[2] / 128) * S, h: (r[3] / 128) * S, e: [g(px(4, ax), px(5, ay)), g(px(6, ax), px(7, ay))] });
  }
  return o;
}
const iou = (a, b) => {
  const x = Math.min(a.cx + a.w / 2, b.cx + b.w / 2) - Math.max(a.cx - a.w / 2, b.cx - b.w / 2),
    y = Math.min(a.cy + a.h / 2, b.cy + b.h / 2) - Math.max(a.cy - a.h / 2, b.cy - b.h / 2);
  if (x <= 0 || y <= 0) return 0;
  return (x * y) / (a.w * a.h + b.w * b.h - x * y);
};
export async function faces(E, s) {
  const c0 = await cached(E, s, 'faces', async () => {
    const pl = plain(E, s),
      { c, W, H } = pl,
      S = Math.max(W, H);
    let all = await detect(c, (W - S) / 2, (H - S) / 2, S);
    const k = S * 0.55;
    for (let y = 0; y < H - k * 0.3; y += k * 0.7)
      for (let x = 0; x < W - k * 0.3; x += k * 0.7)
        all.push(...(await detect(c, Math.min(x, Math.max(0, W - k)), Math.min(y, Math.max(0, H - k)), k)));
    all.sort((a, b) => b.p - a.p);
    const keep = [];
    for (const f of all) if (!keep.some((g) => iou(f, g) > 0.25)) keep.push(f);
    const out = [];
    for (const f of keep.slice(0, 12)) {
      const ang = Math.atan2(f.e[1][1] - f.e[0][1], f.e[1][0] - f.e[0][0]),
        z = Math.max(f.w, f.h) * 1.5,
        t = canvas(256, 256),
        x = t.getContext('2d', { willReadFrequently: true });
      x.translate(128, 128);
      x.scale(256 / z, 256 / z);
      x.rotate(-ang);
      x.translate(-f.cx, -f.cy);
      x.drawImage(c, 0, 0);
      const d = x.getImageData(0, 0, 256, 256).data;
      const r = await run('facemesh', [{ data: nhwc(65536, 1 / 255, 0)(d), dims: [1, 256, 256, 3] }]);
      const L = r.find((o) => o.data.length === 1434).data,
        score = r.find((o) => o.data.length === 1).data[0];
      if (score < 0.4) continue;
      const pt = (i) => {
        const u = (L[i * 3] / 256 - 0.5) * z,
          v = (L[i * 3 + 1] / 256 - 0.5) * z;
        return [(f.cx + u * Math.cos(ang) - v * Math.sin(ang)) / W, (f.cy + u * Math.sin(ang) + v * Math.cos(ang)) / H];
      };
      const lm = Array.from({ length: 478 }, (_, i) => pt(i));
      const dd = (a, b) => Math.hypot((lm[a][0] - lm[b][0]) * W, (lm[a][1] - lm[b][1]) * H),
        ear = (a, b, c2, d2, e, g) => (dd(b, g) + dd(c2, e)) / (2 * dd(a, d2));
      const open = [ear(33, 160, 158, 133, 153, 144), ear(362, 385, 387, 263, 373, 380)].map((v) => clamp((v - 0.1) / 0.17));
      const eb = canvas(48, 32),
        ex = eb.getContext('2d', { willReadFrequently: true });
      const [ix, iy] = lm[468],
        ew = Math.max(6, dd(33, 133) * 1.3);
      ex.drawImage(c, ix * W - ew / 2, iy * H - ew / 3, ew, ew * 0.667, 0, 0, 48, 32);
      const g = ex.getImageData(0, 0, 48, 32).data;
      let sh = 0;
      for (let y2 = 1; y2 < 31; y2++)
        for (let x2 = 1; x2 < 47; x2++) {
          const q = (a, b) => g[(b * 48 + a) * 4 + 1];
          sh += Math.abs(4 * q(x2, y2) - q(x2 - 1, y2) - q(x2 + 1, y2) - q(x2, y2 - 1) - q(x2, y2 + 1));
        }
      const idc = canvas(112, 112),
        ix2 = idc.getContext('2d', { willReadFrequently: true }),
        z2 = Math.max(f.w, f.h) * 1.15;
      ix2.translate(56, 56);
      ix2.scale(112 / z2, 112 / z2);
      ix2.rotate(-ang);
      ix2.translate(-f.cx, -f.cy);
      ix2.drawImage(c, 0, 0);
      let emb = null;
      try {
        const [q] = await run('faceid', [{ data: nhwc(12544, 1 / 255, 0)(ix2.getImageData(0, 0, 112, 112).data), dims: [1, 112, 112, 3] }]);
        const l = Math.hypot(...q.data);
        emb = Array.from(q.data, (v) => +(v / l).toFixed(4));
      } catch {}
      out.push({ box: [(f.cx - f.w / 2) / W, (f.cy - f.h / 2) / H, f.w / W, f.h / H], lm, open, focus: clamp(sh / (46 * 30) / 28), emb });
    }
    return { list: out };
  });
  return c0.list;
}
const IDX = {
  eyeR: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  eyeL: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  lipsO: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  lipsI: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
  browR: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  browL: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
};
export { IDX, run as runModel };
// Gaussian blur of the red channel. Safari has no canvas blur, so this is done by hand.
function blurred(rgba, W, H, sg) {
  const n = Math.ceil(sg * 2.6),
    k = Array.from({ length: n + 1 }, (_, i) => Math.exp((-i * i) / (2 * sg * sg))),
    sum = k.reduce((a, b, i) => a + b * (i ? 2 : 1), 0);
  let a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4];
  for (const step of [1, W]) {
    const o = new Float32Array(W * H),
      len = step === 1 ? W : H;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          at = step === 1 ? x : y;
        let s = a[i] * k[0];
        for (let j = 1; j <= n; j++) s += (a[i - Math.min(j, at) * step] + a[i + Math.min(j, len - 1 - at) * step]) * k[j];
        o[i] = s / sum;
      }
    a = o;
  }
  return Uint8Array.from(a, (v) => v + 0.5);
}
async function facePart(E, s, pl, part) {
  const fs = await faces(E, s),
    k = Math.min(3, 2048 / pl.W),
    c = canvas(pl.W * k, pl.H * k),
    x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  let fw = 0;
  for (const f of fs) {
    fw = Math.max(fw, f.box[2] * c.width);
    const poly = (ids, rule) => {
      ids.forEach((i, j) => {
        const [a, b] = f.lm[i];
        j ? x.lineTo(a * c.width, b * c.height) : x.moveTo(a * c.width, b * c.height);
      });
      x.closePath();
    };
    x.fillStyle = '#fff';
    x.beginPath();
    if (part === 'eyes') {
      poly(IDX.eyeR);
      poly(IDX.eyeL);
      x.fill();
    } else if (part === 'iris') {
      x.save();
      poly(IDX.eyeR);
      poly(IDX.eyeL);
      x.clip();
      x.beginPath();
      for (const [o, e] of [
        [468, 469],
        [473, 474],
      ]) {
        const [a, b] = f.lm[o],
          r = Math.hypot((f.lm[e][0] - a) * c.width, (f.lm[e][1] - b) * c.height);
        x.moveTo(a * c.width + r, b * c.height);
        x.arc(a * c.width, b * c.height, r, 0, 7);
      }
      x.fill();
      x.restore();
    } else if (part === 'lips') {
      poly(IDX.lipsO);
      poly(IDX.lipsI);
      x.fill('evenodd');
    } else if (part === 'teeth') {
      poly(IDX.lipsI);
      x.fill();
    } else {
      poly(IDX.browR);
      poly(IDX.browL);
      x.fill();
    }
  }
  const t = c,
    d = blurred(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, Math.max(0.6, fw * 0.006)),
    o = new Uint8Array(t.width * t.height);
  if (part === 'teeth') {
    const z = canvas(t.width, t.height),
      q = z.getContext('2d', { willReadFrequently: true });
    q.drawImage(pl.c, 0, 0, t.width, t.height);
    const g = q.getImageData(0, 0, t.width, t.height).data;
    for (let i = 0; i < o.length; i++)
      if (d[i]) {
        const r = g[i * 4],
          gg = g[i * 4 + 1],
          b = g[i * 4 + 2],
          mx = Math.max(r, gg, b),
          sa = (mx - Math.min(r, gg, b)) / (mx || 1);
        o[i] = d[i] * clamp((mx / 255 - 0.28) * 5) * clamp((0.62 - sa) * 5);
      }
  } else o.set(d);
  return { data: o, w: t.width, h: t.height };
}
export const samePerson = (a, b) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
};

// Super resolution in overlapping tiles. src: canvas. Returns a canvas.
export async function upscale(src, k, onp, signal) {
  const m = k === 2 ? 'upscale-x2' : 'upscale-x4',
    f = k === 2 ? 2 : 4,
    W = src.width,
    H = src.height,
    T = 192,
    P = 8,
    out = canvas(W * f, H * f),
    x = out.getContext('2d'),
    sx = src.getContext('2d', { willReadFrequently: true });
  const nx = Math.ceil(W / T),
    ny = Math.ceil(H / T);
  let done = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const a = Math.max(0, i * T - P),
        b = Math.max(0, j * T - P),
        c = Math.min(W, (i + 1) * T + P),
        d = Math.min(H, (j + 1) * T + P),
        w1 = c - a,
        h1 = d - b,
        g = sx.getImageData(a, b, w1, h1).data,
        inp = nhwc(w1 * h1, 1 / 255, 0)(g);
      const [o] = await run(m, [{ data: inp, dims: [1, h1, w1, 3] }]);
      const im = new ImageData(w1 * f, h1 * f);
      for (let q = 0; q < w1 * h1 * f * f; q++) {
        for (let z = 0; z < 3; z++) im.data[q * 4 + z] = o.data[q * 3 + z] * 255;
        im.data[q * 4 + 3] = 255;
      }
      const px = (i * T - a) * f,
        py = (j * T - b) * f,
        pw = Math.min(T, W - i * T) * f,
        ph = Math.min(T, H - j * T) * f;
      x.putImageData(im, i * T * f - px, j * T * f - py, px, py, pw, ph);
      onp?.(++done / (nx * ny));
    }
  return out;
}
