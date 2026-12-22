// AI tools that run on the device: subject, sky, scene parts, people, depth, click-to-select, faces, upscaling.
import { canvas, clamp, loadJSON, b64file, hash } from './util.js';
import { defaults } from './params.js';
import { guided, boxf } from './engine.js';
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
// Snap a coarse mask to edges in colour, then apply it to a larger render, so hair and branches keep their shape.
const bigSide = matchMedia('(pointer:coarse)').matches ? 1400 : 2048;
function matte(E, s, m, mw, mh, { r = 10, eps = 2e-4, hard = 1.5 } = {}) {
  const { W, H, id } = plain(E, s),
    n = W * H,
    I = [0, 1, 2].map((c) => Float32Array.from({ length: n }, (_, i) => id.data[i * 4 + c] / 255));
  let P = resample(m, mw, mh, W, H),
    fit;
  for (const [rad, gain] of [
    [r, 2.2],
    [Math.max(2, Math.round(r / 3)), 1],
  ]) {
    fit = colourFit(I, P, W, H, rad, eps);
    if (gain > 1)
      P = Float32Array.from(P, (_, i) =>
        clamp((fit[0][i] * I[0][i] + fit[1][i] * I[1][i] + fit[2][i] * I[2][i] + fit[3][i] - 0.5) * gain + 0.5),
      );
  }
  const k = Math.min(1, bigSide / Math.max(s.w, s.h)),
    w = Math.round(s.w * k),
    h = Math.round(s.h * k),
    big = w > W * 1.1 ? E.pixels(s, { ...defaults(), lensOn: false }, w, h).data : null;
  const N = big ? w * h : n,
    o = new Uint8Array(N);
  if (!big)
    for (let i = 0; i < n; i++)
      o[i] = clamp((fit[0][i] * I[0][i] + fit[1][i] * I[1][i] + fit[2][i] * I[2][i] + fit[3][i] - 0.5) * hard + 0.5) * 255;
  else {
    const [a, b, c, d] = fit;
    for (let y = 0; y < h; y++) {
      const v = clamp(((y + 0.5) * H) / h - 0.5, 0, H - 1),
        y0 = v | 0,
        y1 = Math.min(H - 1, y0 + 1),
        fy = v - y0;
      for (let x = 0; x < w; x++) {
        const u = clamp(((x + 0.5) * W) / w - 0.5, 0, W - 1),
          x0 = u | 0,
          x1 = Math.min(W - 1, x0 + 1),
          fx = u - x0,
          p = y0 * W + x0,
          q = y0 * W + x1,
          e = y1 * W + x0,
          g = y1 * W + x1,
          wp = (1 - fx) * (1 - fy),
          wq = fx * (1 - fy),
          we = (1 - fx) * fy,
          wg = fx * fy,
          j = (y * w + x) * 4,
          val =
            ((a[p] * wp + a[q] * wq + a[e] * we + a[g] * wg) * big[j] +
              (b[p] * wp + b[q] * wq + b[e] * we + b[g] * wg) * big[j + 1] +
              (c[p] * wp + c[q] * wq + c[e] * we + c[g] * wg) * big[j + 2]) /
              255 +
            d[p] * wp +
            d[q] * wq +
            d[e] * we +
            d[g] * wg;
        o[j / 4] = clamp((val - 0.5) * hard + 0.5) * 255;
      }
    }
  }
  return big ? { data: o, w, h } : { data: o, w: W, h: H };
}
// Local linear model from colour to mask: mask = a*red + b*green + c*blue + d.
function colourFit(I, P, w, h, r, eps) {
  const n = w * h,
    t = new Float32Array(n),
    box = (f) => {
      for (let i = 0; i < n; i++) t[i] = f(i);
      return boxf(t, w, h, r);
    },
    [R, G, B] = I,
    mP = box((i) => P[i]),
    M = I.map((c) => box((i) => c[i])),
    C = I.map((c) => box((i) => c[i] * P[i])),
    V = [
      [R, R],
      [R, G],
      [R, B],
      [G, G],
      [G, B],
      [B, B],
    ].map(([x, y]) => box((i) => x[i] * y[i])),
    o = [0, 1, 2, 3].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const r = M[0][i],
      g = M[1][i],
      b = M[2][i],
      p = mP[i],
      a11 = V[0][i] - r * r + eps,
      a12 = V[1][i] - r * g,
      a13 = V[2][i] - r * b,
      a22 = V[3][i] - g * g + eps,
      a23 = V[4][i] - g * b,
      a33 = V[5][i] - b * b + eps,
      x = C[0][i] - r * p,
      y = C[1][i] - g * p,
      z = C[2][i] - b * p,
      c11 = a22 * a33 - a23 * a23,
      c12 = a13 * a23 - a12 * a33,
      c13 = a12 * a23 - a13 * a22,
      c22 = a11 * a33 - a13 * a13,
      c23 = a12 * a13 - a11 * a23,
      c33 = a11 * a22 - a12 * a12,
      det = a11 * c11 + a12 * c12 + a13 * c13,
      u = (c11 * x + c12 * y + c13 * z) / det,
      v = (c12 * x + c22 * y + c23 * z) / det,
      q = (c13 * x + c23 * y + c33 * z) / det;
    o[0][i] = u;
    o[1][i] = v;
    o[2][i] = q;
    o[3][i] = p - u * r - v * g - q * b;
  }
  return o.map((a) => boxf(a, w, h, r));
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

async function lookForSubject(c, sx, sy, sw, sh) {
  const [o] = await run('subject', [{ data: fit(c, 320, 320, nchw(102400), sx, sy, sw, sh), dims: [1, 3, 320, 320] }]);
  let mn = 9,
    mx = -9;
  for (const v of o.data) {
    mn = Math.min(mn, v);
    mx = Math.max(mx, v);
  }
  return { m: Float32Array.from(o.data, (v) => (v - mn) / (mx - mn || 1)), mx };
}
export const subject = (E, s) =>
  cached(E, s, 'subject', async () => {
    const { c, W, H } = plain(E, s),
      { m, mx } = await lookForSubject(c, 0, 0, W, H),
      N = 512;
    let P = resample(m, 320, 320, N, N);
    // A subject that fills only part of the frame gets a second, closer look.
    const [x0, y0, x1, y1] = bounds(m, 320, 320, 0.5),
      pad = 0.12 * Math.max(x1 - x0, y1 - y0) + 0.02,
      a = Math.max(0, x0 - pad),
      b = Math.max(0, y0 - pad),
      w = Math.min(1, x1 + pad) - a,
      h = Math.min(1, y1 + pad) - b;
    if (mx > 0.35 && w > 0.04 && h > 0.04 && w * h < 0.7) {
      const near = resample((await lookForSubject(c, a * W, b * H, w * W, h * H)).m, 320, 320, Math.round(w * N), Math.round(h * N)),
        nw = Math.round(w * N),
        nh = Math.round(h * N),
        ox = Math.min(N - nw, Math.round(a * N)),
        oy = Math.min(N - nh, Math.round(b * N));
      let both = 0,
        any = 0;
      for (let y = 0; y < nh; y++)
        for (let x = 0; x < nw; x++) {
          const u = near[y * nw + x] > 0.5,
            v = P[(y + oy) * N + x + ox] > 0.5;
          both += u && v;
          any += u || v;
        }
      if (both / any > 0.65)
        for (let y = 0; y < nh; y++)
          for (let x = 0; x < nw; x++) P[(y + oy) * N + x + ox] = P[(y + oy) * N + x + ox] * 0.25 + near[y * nw + x] * 0.75;
    }
    // People who are mostly selected are selected completely.
    if (mx > 0.35) {
      const { cls } = await sceneRaw(E, s);
      let n = 0;
      for (const v of cls) n += v === 13;
      if (n > cls.length * 0.004) {
        const q = await peopleRaw(E, s),
          at = (i) => P[(((((i / q.w) | 0) * N) / q.h) | 0) * N + ((((i % q.w) * N) / q.w) | 0)],
          part = q.seeds.map(() => [0, 0]);
        for (let i = 0; i < q.who.length; i++)
          if (q.who[i] < 255 && q.P[0][i] < 0.5) {
            part[q.who[i]][0] += at(i);
            part[q.who[i]][1]++;
          }
        const keep = part.map(([a, b]) => a / (b || 1) > 0.35),
          body = resample(
            Float32Array.from(q.P[0], (v, i) => (keep[q.who[i]] ? 1 - v : 0)),
            q.w,
            q.h,
            N,
            N,
          );
        for (let i = 0; i < P.length; i++) P[i] = Math.max(P[i], body[i]);
      }
    }
    const o = matte(E, s, P, N, N);
    o.found = mx > 0.35;
    return o;
  });
// Box around everything above a level, in 0..1.
function bounds(m, w, h, level) {
  let a = w,
    b = h,
    c = 0,
    d = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x] > level) {
        a = Math.min(a, x);
        c = Math.max(c, x + 1);
        b = Math.min(b, y);
        d = Math.max(d, y + 1);
      }
  return [a / w, b / h, c / w, d / h];
}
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
// Scene parts that cover at least half a percent of this photo, largest first.
export async function sceneFound(E, s) {
  const { cls, sky } = await sceneRaw(E, s),
    n = {};
  for (const v of cls) n[v] = (n[v] || 0) + 1;
  let up = 0;
  for (const v of sky) up += v > 0.5;
  return Object.entries(SCENE)
    .map(([k, d]) => [k, d.label, (k === 'sky' ? up : d.ids.reduce((a, i) => a + (n[i] || 0), 0)) / cls.length])
    .filter((x) => x[2] > 0.005 && x[0] !== 'person')
    .sort((a, b) => b[2] - a[2]);
}
export const scenePart = (E, s, part) =>
  cached(E, s, 'scene-' + part, async () => {
    const r = await sceneRaw(E, s),
      pl = plain(E, s);
    if (part === 'sky') {
      const b = matte(E, s, fillIslands(r.sky), 513, 513, { r: 12, hard: 1.6 });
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
// Body parts for the whole photo, with a closer look at each person. Every person also gets a number, left to right.
async function peopleRaw(E, s) {
  return (s.people ||= (async () => {
    const { c, W, H } = plain(E, s),
      look = async (sx, sy, sw, sh) => {
        const [o] = await run('people', [{ data: fit(c, 256, 256, nhwc(65536, 1 / 255, 0), sx, sy, sw, sh), dims: [1, 256, 256, 3] }]),
          P = PEOPLE.map(() => new Float32Array(65536));
        for (let i = 0; i < 65536; i++) {
          let z = 0;
          const e = [];
          for (let k = 0; k < 6; k++) z += e[k] = Math.exp(o.data[i * 6 + k]);
          for (let k = 0; k < 6; k++) P[k][i] = e[k] / z;
        }
        return P;
      };
    const k = 512 / Math.max(W, H),
      w = Math.round(W * k),
      h = Math.round(H * k),
      P = (await look(0, 0, W, H)).map((m) => resample(m, 256, 256, w, h)),
      fs = (await faces(E, s)).map((f) => ({
        x: (f.box[0] + f.box[2] / 2) * w,
        y: (f.box[1] + f.box[3] / 2) * h,
        z: Math.max(f.box[2] * w, f.box[3] * h),
      })),
      { cls } = await sceneRaw(E, s),
      isPerson = (x, y) => cls[Math.min(512, (((y + 0.5) / h) * 513) | 0) * 513 + Math.min(512, (((x + 0.5) / w) * 513) | 0)] === 13;
    // Places to look closer: around each face, and around bodies whose face is hidden.
    const scene = Float32Array.from({ length: w * h }, (_, i) => +isPerson(i % w, (i / w) | 0)),
      crops = fs.map((f) => [f.x - f.z * 3, f.y - f.z * 1.6, f.z * 6, f.z * 7.5]);
    for (const g of blobs(scene, w, h))
      if (g.n > w * h * 0.002 && !fs.some((f) => g.has(f.x, f.y))) {
        const m = 0.15 * Math.max(g.x1 - g.x0, g.y1 - g.y0) + 4;
        crops.push([g.x0 - m, g.y0 - m, g.x1 - g.x0 + m * 2, g.y1 - g.y0 + m * 2]);
      }
    const sum = P.map((m) => m.map((v) => v * 0.35)),
      wt = new Float32Array(w * h).fill(0.35);
    for (const q of crops.slice(0, 10)) {
      const a = Math.max(0, Math.round(q[0])),
        b = Math.max(0, Math.round(q[1])),
        cw = Math.min(w, Math.round(q[0] + q[2])) - a,
        ch = Math.min(h, Math.round(q[1] + q[3])) - b;
      if (cw < 8 || ch < 8 || cw * ch > w * h * 0.8) continue;
      const near = (await look(a / k, b / k, cw / k, ch / k)).map((m) => resample(m, 256, 256, cw, ch));
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const side = Math.min(a ? x : 1e9, b ? y : 1e9, a + cw < w ? cw - 1 - x : 1e9, b + ch < h ? ch - 1 - y : 1e9),
            g = clamp(side / (Math.min(cw, ch) * 0.15)),
            i = (y + b) * w + x + a,
            j = y * cw + x;
          for (let n = 0; n < 6; n++) sum[n][i] += near[n][j] * g;
          wt[i] += g;
        }
    }
    for (const m of sum) for (let i = 0; i < m.length; i++) m[i] /= wt[i];
    // Two models agree better than one: a likely body part that the scene model also calls a person is kept, as clothes if unsure.
    const inside = boxf(scene, w, h, 4); // well inside, because the scene model is rough at the edges
    for (let i = 0; i < scene.length; i++) {
      const bg = sum[0][i];
      if (inside[i] < 0.9 || bg < 0.05) continue;
      const to = Math.max(0, bg - 0.4),
        k = (1 - to) / Math.max(1e-3, 1 - bg);
      sum[0][i] = to;
      if (k < 3) for (let n = 1; n < 6; n++) sum[n][i] *= k;
      else sum[4][i] += bg - to;
    }
    // Drop blobs that neither show a face nor look like a person to the scene model.
    const body = sum[0].map((v) => 1 - v),
      seeds = fs.map((f) => ({ ...f })),
      kept = new Float32Array(w * h);
    for (const g of blobs(body, w, h)) {
      if (fs.some((f) => g.has(f.x, f.y))) {
        for (const i of g.at) kept[i] = 1;
        continue;
      }
      let hit = 0;
      for (const i of g.at) hit += scene[i];
      if (hit / g.n >= 0.25 && g.n > w * h * 0.0004) {
        for (const i of g.at) kept[i] = 1;
        const z = Math.sqrt(g.n) / 3,
          near = fs.some((f) => g.at.some((i) => Math.hypot((i % w) - f.x, ((i / w) | 0) - f.y) < f.z * 2.5));
        if (g.n > w * h * 0.004 && !near) seeds.push({ x: (g.x0 + g.x1) / 2, y: g.y0 + z * 0.5, z, at: g.at });
      }
    }
    const close = boxf(kept, w, h, 4);
    for (let i = 0; i < close.length; i++) if (close[i] < 0.01) for (let n = 0; n < 6; n++) sum[n][i] = n ? 0 : 1;
    seeds.sort((a, b) => a.x - b.x);
    return { P: sum, w, h, seeds, who: assign(sum[0], seeds, c, w, h) };
  })().catch((e) => {
    s.people = null;
    throw e;
  }));
}
// Connected areas above one half.
function blobs(m, w, h) {
  const id = new Int32Array(w * h),
    out = [];
  for (let i = 0; i < m.length; i++) {
    if (id[i] || m[i] <= 0.5) continue;
    const n = out.length + 1,
      at = [i];
    id[i] = n;
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    for (let j = 0; j < at.length; j++) {
      const q = at[j],
        x = q % w,
        y = (q / w) | 0;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + 1);
      for (const [z, ok] of [
        [q - 1, x > 0],
        [q + 1, x < w - 1],
        [q - w, y > 0],
        [q + w, y < h - 1],
      ])
        if (ok && !id[z] && m[z] > 0.5) {
          id[z] = n;
          at.push(z);
        }
    }
    out.push({ at, n: at.length, x0, y0, x1, y1, has: (x, y) => id[clamp(y | 0, 0, h - 1) * w + clamp(x | 0, 0, w - 1)] === n });
  }
  return out;
}
// Give every pixel to the person it is best connected to. Crossing a strong edge or background costs more than following a body.
function assign(bg, seeds, c, w, h) {
  const who = new Uint8Array(w * h).fill(255);
  if (seeds.length < 2) return who.fill(seeds.length ? 0 : 255);
  const px = fit(c, w, h, (d) => d),
    best = new Float32Array(w * h).fill(1e9),
    step = 0.05,
    buckets = [];
  const push = (i, d, n) => {
    if (d >= best[i]) return;
    best[i] = d;
    who[i] = n;
    (buckets[(d / step) | 0] ||= []).push(i, d);
  };
  seeds.forEach((s, n) => {
    if (s.at) return s.at.forEach((i) => push(i, 0, n));
    // Face, then a line down through the chest.
    for (let y = -0.5; y < 2.2; y += 0.5 / s.z)
      for (let x = -0.4; x < 0.4; x += 0.5 / s.z) {
        const X = Math.round(s.x + x * s.z),
          Y = Math.round(s.y + y * s.z);
        if (X < 0 || Y < 0 || X >= w || Y >= h || bg[Y * w + X] > 0.5) continue;
        push(Y * w + X, y < 0.6 ? 0 : (y - 0.6) * 0.8, n);
      }
  });
  for (let b = 0; b < buckets.length; b++) {
    const l = buckets[b];
    if (!l) continue;
    for (let j = 0; j < l.length; j += 2) {
      const i = l[j],
        d = l[j + 1];
      if (d > best[i]) continue;
      const n = who[i],
        x = i % w,
        y = (i / w) | 0;
      for (const [z, ok] of [
        [i - 1, x > 0],
        [i + 1, x < w - 1],
        [i - w, y > 0],
        [i + w, y < h - 1],
      ]) {
        if (!ok) continue;
        const e =
          (Math.abs(px[z * 4] - px[i * 4]) + Math.abs(px[z * 4 + 1] - px[i * 4 + 1]) + Math.abs(px[z * 4 + 2] - px[i * 4 + 2])) / 765;
        push(z, d + ((1 + e * 14) * (bg[z] > 0.5 ? 6 : 1)) / seeds[n].z, n);
      }
    }
    buckets[b] = null;
  }
  return who;
}
// The people in a photo, left to right: { box, face }.
export const people = async (E, s) =>
  (
    await cached(E, s, 'people-list', async () => {
      const { P, w, h, seeds, who } = await peopleRaw(E, s);
      return {
        list: seeds.map((q, n) => {
          const [a, b, c, d] = bounds(
            Float32Array.from(who, (v, i) => (v === n ? 1 - P[0][i] : 0)),
            w,
            h,
            0.5,
          );
          return { box: [a, b, Math.max(0, c - a), Math.max(0, d - b)], face: q.at ? null : [q.x / w, q.y / h, q.z / w, q.z / h] };
        }),
      };
    })
  ).list;
// who: number of one person from people(), or nothing for everyone.
export const personPart = (E, s, part, who) =>
  cached(E, s, 'person-' + part + (who == null ? '' : '@' + who), async () => {
    const pl = plain(E, s);
    if (['eyes', 'iris', 'lips', 'teeth', 'brows'].includes(part)) {
      const f = who == null ? null : (await people(E, s))[who]?.face;
      return facePart(E, s, pl, part, who == null ? undefined : f || [-9, -9]);
    }
    const q = await peopleRaw(E, s),
      n = PEOPLE.indexOf(part);
    const m = Float32Array.from(q.P[0], (bg, i) => (who == null || q.who[i] === who ? (part === 'person' ? 1 - bg : q.P[n][i]) : 0));
    return matte(E, s, m, q.w, q.h, { r: 8 });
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
    return matte(E, s, o.data, 512, 512, { r: 6 });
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
async function facePart(E, s, pl, part, only) {
  const fs = (await faces(E, s)).filter(
      (f) => !only || Math.hypot(f.box[0] + f.box[2] / 2 - only[0], f.box[1] + f.box[3] / 2 - only[1]) < 0.004,
    ),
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
