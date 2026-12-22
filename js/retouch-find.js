// Finds things to remove: the object under a scribble or inside a loop, and people in the background.
import { canvas, clamp } from './util.js';
import { runModel, plain, people, personPart } from './ai.js';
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
  const found = [],
    pl = plain(E, s),
    k = 640 / Math.max(pl.W, pl.H),
    W = Math.round(pl.W * k),
    H = Math.round(pl.H * k),
    list = await people(E, s);
  for (let n = 0; n < Math.min(list.length, 16); n++) {
    const a = await personPart(E, s, 'person', n),
      top = a.data instanceof Uint16Array ? 65535 : 255,
      m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        m[y * W + x] = a.data[Math.floor(((y + 0.5) / H) * a.h) * a.w + Math.floor(((x + 0.5) / W) * a.w)] > top * 0.3 ? 1 : 0;
    // small loose bits belong to something else
    const p = parts(m, W, H).filter((q, i, all) => q.px.length > Math.max(12, all[0].px.length * 0.08));
    if (!p.length) continue;
    m.fill(0);
    let size = 0;
    for (const q of p) {
      size += q.px.length;
      // two pixels more on every side, for hair and soft edges
      for (const i of q.px)
        for (let v = -2; v <= 2; v++)
          for (let u = -2; u <= 2; u++) {
            const x = (i % W) + u,
              y = ((i / W) | 0) + v;
            if (x >= 0 && y >= 0 && x < W && y < H) m[y * W + x] = 1;
          }
    }
    // Not a person: less than their own face, or without a face and lying flat.
    const f = list[n].face,
      b = p[0].box;
    if (f ? size < f[2] * W * f[3] * H * 0.8 : b[2] - b[0] > (b[3] - b[1]) * 2) continue;
    found.push({ size, area: packShape(fillHoles(m, W, H), W, H, [0, 0, 1, 1]) });
  }
  const most = Math.max(0, ...found.map((f) => f.size));
  return found.map((f) => ({ area: f.area, on: !(f.size > most * 0.45 && f.size > W * H * 0.012) }));
}
