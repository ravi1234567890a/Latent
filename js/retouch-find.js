// Finds things to remove: the object under a scribble or inside a loop, and people in the background.
import { canvas, clamp } from './util.js';
import { runModel, plain, faces } from './ai.js';
import { healedPixels } from './heal.js';
import { packShape } from './area.js';

const draw = (src, W, H) => {
  const c = canvas(W, H),
    x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, W, H);
  return x;
};
const asCanvas = (id) => {
  const c = canvas(id.width, id.height);
  c.getContext('2d').putImageData(id, 0, 0);
  return c;
};
// Connected parts of a 0/1 grid, largest first: [{ px: indexes, box }]
function parts(m, W, H) {
  const seen = new Uint8Array(W * H),
    out = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || seen[i]) continue;
    const st = [i],
      px = [],
      b = [W, H, 0, 0];
    seen[i] = 1;
    while (st.length) {
      const p = st.pop(),
        x = p % W,
        y = (p / W) | 0;
      px.push(p);
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x + 1);
      b[3] = Math.max(b[3], y + 1);
      for (const [q, ok] of [
        [p - 1, x > 0],
        [p + 1, x < W - 1],
        [p - W, y > 0],
        [p + W, y < H - 1],
      ])
        if (ok && m[q] && !seen[q]) {
          seen[q] = 1;
          st.push(q);
        }
    }
    out.push({ px, box: b });
  }
  return out.sort((a, b) => b.px.length - a.px.length);
}
function fillHoles(m, W, H) {
  const inv = m.map((v) => (v ? 0 : 1));
  for (const p of parts(inv, W, H)) if (p.box[0] > 0 && p.box[1] > 0 && p.box[2] < W && p.box[3] < H) for (const q of p.px) m[q] = 1;
  return m;
}

// Did the person draw round the thing, or across it?
export function isLoop(pts, w, h) {
  if (pts.length < 8) return false;
  let len = 0;
  const X = pts.map((p) => p[0] * w),
    Y = pts.map((p) => p[1] * h);
  for (let i = 1; i < pts.length; i++) len += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    area += X[i] * Y[j] - X[j] * Y[i];
  }
  const gap = Math.hypot(X[0] - X.at(-1), Y[0] - Y.at(-1));
  return gap < len * 0.22 && Math.abs(area) / 2 > len * len * 0.025;
}
// The object under a stroke, as a packed shape. Null when nothing clear is there.
export async function findObject(s, pts, r) {
  const L = Math.max(s.tw, s.th),
    loop = isLoop(pts, s.tw, s.th),
    xs = pts.map((p) => p[0] * s.tw),
    ys = pts.map((p) => p[1] * s.th),
    long = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + r * L,
    S = Math.max(long * (loop ? 1.7 : 3), L * 0.22, 512),
    W = Math.round(Math.min(s.tw, S)),
    H = Math.round(Math.min(s.th, S)),
    x0 = Math.round(clamp((Math.min(...xs) + Math.max(...xs)) / 2 - W / 2, 0, s.tw - W)),
    y0 = Math.round(clamp((Math.min(...ys) + Math.max(...ys)) / 2 - H / 2, 0, s.th - H)),
    N = 512,
    img = draw(asCanvas(healedPixels(s, x0, y0, W, H)), N, N).getImageData(0, 0, N, N).data,
    path = pts.map((_, i) => [((xs[i] - x0) / W) * N, ((ys[i] - y0) / H) * N]);
  const layer = (f) => {
    const x = canvas(N, N).getContext('2d', { willReadFrequently: true });
    x.lineCap = x.lineJoin = 'round';
    x.strokeStyle = x.fillStyle = '#fff';
    x.beginPath();
    f(x);
    const d = x.getImageData(0, 0, N, N).data;
    return Uint8Array.from({ length: N * N }, (_, i) => (d[i * 4 + 3] > 127 ? 1 : 0));
  };
  const trace = (x, k = 1, c = [0, 0]) =>
    path.forEach(([a, b], i) =>
      i ? x.lineTo(c[0] + (a - c[0]) * k, c[1] + (b - c[1]) * k) : x.moveTo(c[0] + (a - c[0]) * k, c[1] + (b - c[1]) * k),
    );
  const mid = [path.reduce((a, p) => a + p[0], 0) / path.length, path.reduce((a, p) => a + p[1], 0) / path.length];
  const hint = layer((x) => {
    x.lineWidth = 10;
    if (loop) {
      trace(x, 0.35, mid);
      x.closePath();
      x.fill();
    } else trace(x);
    if (path.length === 1) x.lineTo(path[0][0] + 0.01, path[0][1]);
    x.stroke();
  });
  const d = new Float32Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    for (let c = 0; c < 3; c++) d[i * 4 + c] = img[i * 4 + c] / 255;
    d[i * 4 + 3] = hint[i];
  }
  const [o] = await runModel('touch', [{ data: d, dims: [1, N, N, 4] }]);
  let m = Uint8Array.from(o.data, (v) => (v > 0.5 ? 1 : 0));
  const inside =
    loop &&
    layer((x) => {
      trace(x);
      x.closePath();
      x.fill();
      x.lineWidth = Math.max(4, ((r * L) / W) * N * 2);
      x.stroke();
    });
  if (loop) m = m.map((v, i) => v && inside[i]);
  const keep = new Uint8Array(N * N);
  let n = 0;
  for (const p of parts(m, N, N))
    if (loop ? p.px.length > 40 : p.px.some((q) => hint[q])) {
      for (const q of p.px) keep[q] = 1;
      n += p.px.length;
    }
  const room = loop ? inside.reduce((a, b) => a + b, 0) : N * N;
  if (n < 60 || (!loop && n > room * 0.6) || (loop && n < room * 0.12)) {
    if (!loop) return null;
    return packShape(inside, N, N, [x0 / s.tw, y0 / s.th, W / s.tw, H / s.th]); // take everything inside the loop
  }
  return packShape(fillHoles(keep, N, N), N, N, [x0 / s.tw, y0 / s.th, W / s.tw, H / s.th]);
}

// People, one shape each. The largest person, and anyone nearly as large, is taken to be the subject and starts unticked.
export async function findPeople(E, s) {
  const pl = plain(E, s),
    N = 513,
    big = asCanvas(healedPixels(s, 0, 0, s.tw, s.th)),
    G = 640,
    k = G / Math.max(pl.W, pl.H),
    W = Math.round(pl.W * k),
    H = Math.round(pl.H * k),
    sum = new Uint8Array(W * H);
  // the whole photo first, then closer looks so that small figures are found too
  const views = [[0, 0, 1, 1]];
  const wide = s.tw >= s.th;
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < (wide ? 3 : 2); i++) views.push(wide ? [i * 0.3, j * 0.4, 0.4, 0.6] : [i * 0.4, j * 0.4, 0.6, 0.6]);
  for (const [a, b, w, h] of views) {
    const c = canvas(N, N),
      x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(big, a * s.tw, b * s.th, w * s.tw, h * s.th, 0, 0, N, N);
    const d = x.getImageData(0, 0, N, N).data,
      f = new Float32Array(N * N * 3);
    for (let i = 0; i < N * N; i++) for (let z = 0; z < 3; z++) f[i * 3 + z] = d[i * 4 + z] / 127.5 - 1;
    const [cls] = await runModel('scene', [{ data: f, dims: [1, N, N, 3] }], 'argmax');
    for (let y = Math.ceil(b * H); y < Math.min(H, (b + h) * H); y++)
      for (let q = Math.ceil(a * W); q < Math.min(W, (a + w) * W); q++) {
        const u = clamp(Math.floor((((q + 0.5) / W - a) / w) * N), 0, N - 1),
          v = clamp(Math.floor((((y + 0.5) / H - b) / h) * N), 0, N - 1);
        if (cls.data[v * N + u] === 13) sum[y * W + q] = 1;
      }
  }
  const ps = parts(sum, W, H).filter((p) => p.px.length > 14 && (p.box[3] - p.box[1]) / H > 0.012),
    most = ps[0]?.px.length || 0,
    fs = await faces(E, s).catch(() => []);
  return ps.slice(0, 40).map((p) => {
    const m = new Uint8Array(W * H);
    for (const q of p.px) m[q] = 1;
    const main = p.px.length > most * 0.45 && p.px.length > W * H * 0.012,
      face = fs.some((f) => {
        const x = Math.round((f.box[0] + f.box[2] / 2) * W),
          y = Math.round((f.box[1] + f.box[3] / 2) * H);
        return f.box[2] > 0.09 && m[clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)];
      });
    return { area: packShape(fillHoles(m, W, H), W, H, [0, 0, 1, 1]), on: !main && !face };
  });
}
