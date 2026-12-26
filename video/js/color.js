// Color tools: camera log conversion, .cube looks, hue curves and color ranges. The math touches no DOM, so it also runs in Node for tests.
import { clamp, val, uid, end, clipsOn, prevClip } from './model.js';
import { NODE, RANGE, before as stepBefore } from './nodes.js';
export { RANGE };
import { $, h, btn, icon, toast, check, menu, mobile, progress } from './ui.js';

// ---- camera log
// Each decode takes the code value (0 to 1) and returns scene light, where 0.18 is middle gray. The formulas and
// numbers are the camera makers' published ones, and the tests compare them with the colour-science library.
// m is the camera's wide color space to Rec.709, by rows.
const p10 = x => 10 ** x,
  canon = (o, c, k) => v => (0.9 * Math.sign(v - o) * (p10(Math.abs(v - o) / c) - 1)) / k,
  fuji = (cut, a, b, c, d, e, f) => v => (v < cut ? (v - f) / e : (p10((v - d) / c) - b) / a),
  slog = v => (v >= 0.0300012228 ? p10((v - 0.646596) / 0.432699) - 0.037584 : (v - 0.0300012229) / 5),
  slog3 = v =>
    v >= 171.2102946929 / 1023
      ? p10((v * 1023 - 420) / 261.5) * 0.19 - 0.01
      : ((v * 1023 - 95) * 0.01125) / 76.2102946929,
  GAMUT = {
    cine: [1.626947, -0.540139, -0.086809, -0.178516, 1.417941, -0.239425, -0.044436, -0.19592, 1.240356],
    sony: [1.877915, -0.794169, -0.083746, -0.176807, 1.351, -0.174193, -0.026201, -0.148422, 1.174623],
    canon: [1.923861, -0.798761, -0.125101, -0.204311, 1.495899, -0.291588, -0.023685, -0.420127, 1.443812],
    pana: [1.806574, -0.695698, -0.110879, -0.170089, 1.305955, -0.135865, -0.025206, -0.154468, 1.179674],
    wide: [1.660491, -0.587641, -0.07285, -0.12455, 1.1329, -0.008349, -0.018151, -0.100579, 1.11873],
    dji: [1.674842, -0.579967, -0.094927, -0.098125, 1.334046, -0.235877, -0.041009, -0.243022, 1.283755],
    arri3: [1.617524, -0.537286, -0.080238, -0.070573, 1.334613, -0.26404, -0.021102, -0.226954, 1.248056],
    arri4: [1.893123, -0.780882, -0.112242, -0.2057, 1.340257, -0.134557, -0.012706, -0.152185, 1.164891],
  };
export const LOGS = {
  apple: {
    name: 'Apple Log (iPhone)',
    m: GAMUT.wide,
    f: v =>
      v >= 47.28711236 * 0.06641088 ** 2
        ? 2 ** ((v - 0.69336945) / 0.08550479) - 0.00964052
        : Math.sqrt(Math.max(0, v) / 47.28711236) - 0.05641088,
  },
  slog3: { name: 'Sony S-Log3, S-Gamut3.Cine', m: GAMUT.cine, f: slog3 },
  slog3g: { name: 'Sony S-Log3, S-Gamut3', m: GAMUT.sony, f: slog3 },
  slog2: { name: 'Sony S-Log2', m: GAMUT.sony, f: v => (0.9 * 219 * slog((v * 1023 - 64) / 876)) / 155 },
  clog3: {
    name: 'Canon Log 3',
    m: GAMUT.canon,
    f: v =>
      0.9 *
      (v < 0.097465473
        ? -(p10((0.12783901 - v) / 0.36726845) - 1) / 14.98325
        : v <= 0.15277891
          ? (v - 0.12512219) / 1.9754798
          : (p10((v - 0.12240537) / 0.36726845) - 1) / 14.98325),
  },
  clog2: { name: 'Canon Log 2', m: GAMUT.canon, f: canon(0.092864125, 0.24136077, 87.09937546) },
  clog: { name: 'Canon Log', m: GAMUT.canon, f: canon(0.12512248, 0.45310179, 10.1596) },
  vlog: {
    name: 'Panasonic V-Log',
    m: GAMUT.pana,
    f: v => (v < 0.181 ? (v - 0.125) / 5.6 : p10((v - 0.598206) / 0.241514) - 0.00873),
  },
  dlog: {
    name: 'DJI D-Log',
    m: GAMUT.dji,
    f: v => (v <= 0.14 ? (v - 0.0929) / 6.025 : (p10(3.89616 * v - 2.27752) - 0.0108) / 0.9892),
  },
  flog: {
    name: 'Fujifilm F-Log',
    m: GAMUT.wide,
    f: fuji(0.100537775, 0.555556, 0.009468, 0.344676, 0.790453, 8.735631, 0.092864),
  },
  flog2: {
    name: 'Fujifilm F-Log2',
    m: GAMUT.wide,
    f: fuji(0.100686685, 5.555556, 0.064829, 0.245281, 0.384316, 8.799461, 0.092864),
  },
  nlog: {
    name: 'Nikon N-Log',
    m: GAMUT.wide,
    f: v => (v < 0.44183773 ? (v / 0.635386119) ** 3 - 0.0075 : Math.exp((v - 0.605083089) / 0.146627566)),
  },
  logc3: {
    name: 'ARRI LogC3',
    m: GAMUT.arri3,
    f: fuji(5.367655 * 0.010591 + 0.092809, 5.555556, 0.052272, 0.24719, 0.385537, 5.367655, 0.092809),
  },
  logc4: {
    name: 'ARRI LogC4',
    m: GAMUT.arri4,
    f: v => (2 ** ((14 * (v - 0.0928641251)) / 0.9071358749 + 6) - 64) / 2231.82630907,
  },
};
export const LOGN = 1024;
export function logTable(id, legal) {
  const d = new Float32Array(LOGN * 4);
  for (let i = 0; i < LOGN; i++) {
    const v = i / (LOGN - 1);
    d[i * 4] = LOGS[id].f(legal ? (64 + 876 * v) / 1023 : v);
  }
  return d;
}

// ---- .cube looks
// Entries are packed at 10 bits a channel, so a look takes hardly more room in the project than at 8 bits.
// The size is capped at 33, because looks are saved inside the project.
const MAX = 33;
const at3 = (v, n, r, g, b, k) => v[((b * n + g) * n + r) * 3 + k];
function tri(v, n, p) {
  const i = p.map(x => Math.min(n - 2, Math.floor(x))),
    f = p.map((x, k) => x - i[k]);
  return [0, 1, 2].map(k => {
    let s = 0;
    for (let c = 0; c < 8; c++) {
      const o = [c & 1, (c >> 1) & 1, c >> 2],
        w = o.reduce((a, q, j) => a * (q ? f[j] : 1 - f[j]), 1);
      if (w) s += w * at3(v, n, i[0] + o[0], i[1] + o[1], i[2] + o[2], k);
    }
    return s;
  });
}
export const pack10 = c => {
  const q = c.map(x => Math.round(clamp(x, 0, 1) * 1023));
  return (q[0] | (q[1] << 10) | (q[2] << 20) | (3 << 30)) >>> 0;
};
export function parseCube(txt) {
  let n1 = 0,
    n3 = 0,
    lo = [0, 0, 0],
    hi = [1, 1, 1];
  const v = [];
  for (const s of txt.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const l = s.trim();
    if (!l || l[0] === '#') continue;
    const w = l.split(/\s+/),
      x = w.slice(1).map(Number);
    if (w[0] === 'LUT_3D_SIZE') n3 = x[0];
    else if (w[0] === 'LUT_1D_SIZE') n1 = x[0];
    else if (w[0] === 'DOMAIN_MIN') lo = x.slice(0, 3);
    else if (w[0] === 'DOMAIN_MAX') hi = x.slice(0, 3);
    else if (/^LUT_[13]D_INPUT_RANGE$/.test(w[0])) {
      lo = [x[0], x[0], x[0]];
      hi = [x[1], x[1], x[1]];
    } else if (/^[-+.\d]/.test(w[0])) for (let k = 0; k < 3; k++) v.push(Number(w[k]));
  }
  const ok = n => Number.isInteger(n) && n >= 2 && n <= 65536;
  if ((n1 && !ok(n1)) || (n3 && (!ok(n3) || n3 > 256)) || !(n1 || n3))
    throw new Error('That file is not a .cube look.');
  if (v.length !== ((n1 || 0) + (n3 || 0) ** 3) * 3 || v.some(x => !isFinite(x)))
    throw new Error('That .cube file is damaged or incomplete.');
  if ([...lo, ...hi].some(x => !isFinite(x)) || lo.some((x, k) => hi[k] <= x))
    throw new Error('That .cube file has an input range that makes no sense.');
  const v3 = n1 && n3 ? v.slice(n1 * 3) : v,
    curve = (x, k) => {
      const p = clamp(x, 0, 1) * (n1 - 1),
        i = Math.min(n1 - 2, Math.floor(p));
      return v[i * 3 + k] + (v[i * 3 + 3 + k] - v[i * 3 + k]) * (p - i);
    },
    n = n3 && !n1 ? Math.min(n3, MAX) : MAX,
    d = new Uint32Array(n ** 3);
  for (let b = 0, o = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        let c = [r, g, b].map(x => x / (n - 1));
        if (n1) c = c.map(curve);
        if (n3)
          c =
            n3 === n && !n1
              ? [0, 1, 2].map(k => at3(v3, n, r, g, b, k))
              : tri(
                  v3,
                  n3,
                  c.map(x => clamp(x, 0, 1) * (n3 - 1)),
                );
        d[o++] = pack10(c);
      }
  return { n, d, lo, hi };
}
const b64 = u8 => {
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
  return btoa(s);
};
// as saved in the project: older looks have 8 bits a channel and no `b`
export const saveCube = l => ({ n: l.n, b: 10, lo: l.lo, hi: l.hi, d: b64(new Uint8Array(l.d.buffer)) });
export function loadCube(u) {
  const d = Uint8Array.from(atob(u.d), x => x.charCodeAt(0));
  return u.b === 10 ? { n: u.n, lo: u.lo, hi: u.hi, d: new Uint32Array(d.buffer) } : { n: u.n, d };
}
// one color (0 to 1) through a look, for the small previews
export function lookAt({ n, d, lo, hi }, c) {
  const p = c.map((x, k) => clamp((x - (lo?.[k] ?? 0)) / ((hi?.[k] ?? 1) - (lo?.[k] ?? 0)), 0, 1) * (n - 1)),
    i = p.map(x => Math.min(n - 2, Math.floor(x))),
    out = [0, 0, 0];
  for (let q = 0; q < 8; q++) {
    let w = 1,
      o = 0;
    for (let j = 0, m = 1; j < 3; j++, m *= n) {
      const u = (q >> j) & 1,
        f = p[j] - i[j];
      w *= u ? f : 1 - f;
      o += (i[j] + u) * m;
    }
    if (!w) continue;
    if (d instanceof Uint32Array) for (let k = 0; k < 3; k++) out[k] += (w * ((d[o] >>> (k * 10)) & 1023)) / 1023;
    else for (let k = 0; k < 3; k++) out[k] += (w * d[o * 3 + k]) / 255;
  }
  return out;
}

// ---- curves
export const isId = c => !c || (c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1);
export function curveFn(pts) {
  // monotone cubic through the points
  if (isId(pts)) return x => x;
  const n = pts.length,
    X = pts.map(p => p[0]),
    Y = pts.map(p => p[1]),
    D = [],
    M = [];
  for (let i = 0; i < n - 1; i++) D.push((Y[i + 1] - Y[i]) / Math.max(1e-6, X[i + 1] - X[i]));
  M.push(D[0]);
  for (let i = 1; i < n - 1; i++) M.push(D[i - 1] * D[i] <= 0 ? 0 : (D[i - 1] + D[i]) / 2);
  M.push(D[n - 2]);
  for (let i = 0; i < n - 1; i++)
    if (D[i] === 0) M[i] = M[i + 1] = 0;
    else {
      const a = M[i] / D[i],
        b = M[i + 1] / D[i],
        s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        M[i] = t * a * D[i];
        M[i + 1] = t * b * D[i];
      }
    }
  return x => {
    if (x <= X[0]) return Y[0];
    if (x >= X[n - 1]) return Y[n - 1];
    let i = 0;
    while (x > X[i + 1]) i++;
    const h = X[i + 1] - X[i],
      t = (x - X[i]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return (
      Y[i] * (2 * t3 - 3 * t2 + 1) +
      h * M[i] * (t3 - 2 * t2 + t) +
      Y[i + 1] * (3 * t2 - 2 * t3) +
      h * M[i + 1] * (t3 - t2)
    );
  };
}

// ---- hue curves: points [x, y] with y 0.5 meaning no change. The first three run around the color wheel, so they wrap.
export const HUEC = [
  ['hh', 'Hue', 'Shift each hue'],
  ['hs', 'Saturation', 'Saturation of each hue'],
  ['hl', 'Brightness', 'Brightness of each hue'],
  ['ls', 'By light', 'Saturation from dark to bright'],
  ['ss', 'By saturation', 'Saturation from pale to strong'],
];
const round = k => k[0] === 'h';
export const bent = c => !!c && HUEC.some(([k]) => c[k]?.some(p => Math.abs(p[1] - 0.5) > 1e-3));
export function hueFn(k, pts) {
  if (!pts?.length) return () => 0.5;
  if (!round(k))
    return curveFn([
      ...(pts[0][0] > 1e-3 ? [[0, pts[0][1]]] : []),
      ...pts,
      ...(pts.at(-1)[0] < 0.999 ? [[1, pts.at(-1)[1]]] : []),
    ]);
  if (pts.length < 2) return () => pts[0][1];
  return curveFn([-1, 0, 1].flatMap(o => pts.map(([x, y]) => [x + o, y])));
}
export function hueTable(c) {
  const d = new Float32Array(512 * 2 * 4);
  HUEC.forEach(([k], n) => {
    const f = hueFn(k, c[k]),
      o = n < 3 ? n : 2048 + n - 3;
    for (let i = 0; i < 512; i++) d[o + i * 4] = clamp(f(i / 511), 0, 1) * 2 - 1;
  });
  return d;
}
// A new point on a round curve brings a fixed point on each side, so only nearby hues change.
export function huePoint(k, pts, x, y) {
  let l = (pts || []).map(p => [...p]);
  if (!l.length)
    l = round(k)
      ? [-0.09, 0.09].map(o => [(x + o + 1) % 1, 0.5])
      : [
          [0, 0.5],
          [1, 0.5],
        ];
  l = l.filter(p => Math.abs(p[0] - x) > 0.012);
  const n = [x, y];
  l.push(n);
  l.sort((a, b) => a[0] - b[0]);
  return [l, l.indexOf(n)];
}

// ---- color ranges
const hsv = ([r, g, b]) => {
  const x = Math.max(r, g, b),
    d = x - Math.min(r, g, b);
  let u = 0;
  if (d) u = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [u * 60, x ? d / x : 0, 0.2126 * r + 0.7152 * g + 0.0722 * b];
};
// A range around one color (0 to 1), or an existing range widened so that it takes that color in too.
export function rangeFor(rgb, old) {
  const [u, s, l] = hsv(rgb),
    S = s * 100,
    Y = l * 100,
    r = Math.round;
  if (!old) {
    const gray = s < 0.08;
    return {
      h: r(u),
      hw: gray ? 180 : 14,
      s0: gray ? 0 : r(Math.max(0, S - 25)),
      s1: gray ? 14 : r(Math.min(100, S + 25)),
      l0: r(Math.max(0, Y - 28)),
      l1: r(Math.min(100, Y + 28)),
    };
  }
  const o = { ...RANGE, ...old },
    d = ((u - o.h + 540) % 360) - 180,
    p = {
      s0: r(Math.min(o.s0, Math.max(0, S - 5))),
      s1: r(Math.max(o.s1, Math.min(100, S + 5))),
      l0: r(Math.min(o.l0, Math.max(0, Y - 5))),
      l1: r(Math.max(o.l1, Math.min(100, Y + 5))),
    };
  if (s >= 0.08 && Math.abs(d) > o.hw - 3) {
    const far = d + Math.sign(d) * 4,
      near = -Math.sign(d) * o.hw;
    p.h = r((o.h + (far + near) / 2 + 360) % 360);
    p.hw = Math.min(180, r(Math.abs(far - near) / 2));
  }
  return p;
}

// ---- shot matching
// Levels of each channel at seven brightness steps, plus how colorful the picture is.
const STEPS = [0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99];
export function measure(px) {
  const n = px.length / 4,
    H = [0, 1, 2].map(() => new Uint32Array(256));
  let sat = 0;
  for (let i = 0; i < px.length; i += 4) {
    for (let k = 0; k < 3; k++) H[k][px[i + k]]++;
    sat += (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])) / 255;
  }
  const q = H.map(h => {
    const out = [];
    let a = 0;
    for (let v = 0; v < 256 && out.length < STEPS.length; v++) {
      const b = a + h[v];
      while (out.length < STEPS.length && b >= STEPS[out.length] * n)
        out.push((v + (h[v] ? (STEPS[out.length] * n - a) / h[v] - 0.5 : 0)) / 255);
      a = b;
    }
    return out.map(x => clamp(x, 0, 1));
  });
  return { q, sat: sat / n };
}
export const apart = (a, b) =>
  a.q.reduce((s, c, k) => s + c.reduce((t, v, i) => t + Math.abs(v - b.q[k][i]), 0), 0) / (3 * STEPS.length);
// A curve through the wanted levels that never folds back or gets steep enough to tear the picture.
export function safeCurve(X, Y) {
  const p = [];
  X.forEach((x, i) => {
    const l = p.at(-1);
    if (!l) p.push([x, clamp(Y[i], 0, 1)]);
    else if (x - l[0] >= 0.03) p.push([x, clamp(clamp(Y[i], l[1] + (x - l[0]) * 0.25, l[1] + (x - l[0]) * 3), 0, 1)]);
  });
  const a = p[0],
    z = p.at(-1);
  if (a[0] > 0.02) p.unshift([0, clamp(a[1] - a[0], 0, 1)]);
  else a[0] = 0;
  if (z[0] < 0.98) p.push([1, clamp(z[1] + 1 - z[0], 0, 1)]);
  else z[0] = 1;
  return p.map(q => q.map(v => +v.toFixed(4)));
}
// draw(clip) gives the pixels of a clip on its own. Returns the red, green and blue curves and saturation that bring
// it closest to `ref`, checked against the finished picture, so a look or other color work on the clip is allowed for.
export async function fitMatch(c, ref, draw) {
  const c0 = structuredClone(c),
    m = curveFn(c0.curves?.m),
    flat = structuredClone(c0);
  delete c0.curves?.r;
  delete c0.curves?.g;
  delete c0.curves?.b;
  (c0.p ??= {}).sat = 100;
  if (c0.k) delete c0.k.sat;
  for (const n of ['curves', 'hsl', 'huec', 'ranges', 'lut']) delete flat[n];
  for (const n of ['vib', 'fade', 'vig', 'grain', 'sat']) {
    if (flat.p) delete flat.p[n];
    if (flat.k) delete flat.k[n];
  }
  const start = apart(measure(await draw(c)), ref),
    X = measure(await draw(flat)).q.map(q => q.map(m)),
    Y = ref.q.map(q => [...q]);
  let best = null,
    sat = 100;
  for (let i = 0; i < 5; i++) {
    const curves = { ...c0.curves, r: safeCurve(X[0], Y[0]), g: safeCurve(X[1], Y[1]), b: safeCurve(X[2], Y[2]) },
      now = measure(await draw({ ...c0, curves, p: { ...c0.p, sat } })),
      err = apart(now, ref) + Math.abs(now.sat - ref.sat) * 0.5;
    if (!best || err < best.err) best = { err, off: apart(now, ref), curves, sat };
    Y.forEach((q, k) => q.forEach((_, j) => (q[j] = clamp(q[j] + (ref.q[k][j] - now.q[k][j]) * 0.8, 0, 1))));
    sat = Math.round(clamp(sat * clamp((ref.sat + 0.02) / (now.sat + 0.02), 0.7, 1.4), 40, 170));
  }
  return { ...best, start };
}

// ---- scopes
export function drawScope(cv, { px, w, h: ph }, mode, zoom = 1) {
  const x = cv.getContext('2d'),
    W = cv.width,
    H = cv.height,
    N = w * ph,
    y = v => (8 + (H - 17) * (1 - v / 255)) | 0;
  x.globalCompositeOperation = 'source-over';
  x.fillStyle = '#121213';
  x.fillRect(0, 0, W, H);
  if (mode === 'hist') {
    const q = [0, 1, 2, 3].map(() => new Float32Array(256));
    for (let i = 0; i < px.length; i += 4) {
      for (let k = 0; k < 3; k++) q[k][px[i + k]]++;
      q[3][(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) | 0]++;
    }
    const top = Math.max(...q.slice(0, 3).map(a => a.slice().sort().at(-4))) || 1,
      line = k => {
        x.beginPath();
        for (let i = 0; i < 256; i++) x.lineTo((i / 255) * W, H - Math.min(1, q[k][i] / top) * (H - 12));
      };
    x.globalCompositeOperation = 'lighter';
    ['#b8433a', '#4c9444', '#3f6dba'].forEach((c, k) => {
      x.fillStyle = c;
      line(k);
      x.lineTo(W, H);
      x.lineTo(0, H);
      x.fill();
    });
    x.globalCompositeOperation = 'source-over';
    x.strokeStyle = '#ffffffb0';
    x.lineWidth = 1.5;
    line(3);
    x.stroke();
    return;
  }
  // count how much of the picture lands on each dot, then turn the counts into brightness
  const D = new Float32Array(W * H * 3),
    K = 129600 / N, // the same brightness whatever size the picture was read at
    add = (X, Y, r, g, b) => {
      if (X < 0 || Y < 0 || X >= W || Y >= H) return;
      const o = (Y * W + (X | 0)) * 3;
      D[o] += r;
      D[o + 1] += g;
      D[o + 2] += b;
    },
    z = 1.1 * zoom,
    wide = Math.ceil(W / w);
  for (let j = 0, i = 0; j < ph; j++)
    for (let u = 0; u < w; u++, i += 4) {
      const R = px[i],
        G = px[i + 1],
        B = px[i + 2];
      if (mode === 'wave') {
        const Y = y(0.2126 * R + 0.7152 * G + 0.0722 * B),
          X = ((u * W) / w) | 0;
        for (let k = 0; k < wide; k++) add(X + k, Y, 0.16, 0.18, 0.16);
      } else if (mode === 'rgb') {
        const X = ((u * W) / w) | 0;
        for (let k = 0; k < wide; k++) {
          add(X + k, y(R), 0.2, 0.03, 0.03);
          add(X + k, y(G), 0.03, 0.17, 0.03);
          add(X + k, y(B), 0.04, 0.08, 0.24);
        }
      } else if (mode === 'parade') {
        const X = ((u / w) * (W / 3 - 8)) | 0,
          T = (W / 3) | 0;
        add(X + 4, y(R), 0.16, 0.04, 0.035);
        add(X + T + 4, y(G), 0.04, 0.15, 0.04);
        add(X + 2 * T + 4, y(B), 0.05, 0.08, 0.19);
      } else {
        const cb = -0.1146 * R - 0.3854 * G + 0.5 * B,
          cr = 0.5 * R - 0.4542 * G - 0.0458 * B;
        add((W / 2 + cb * z) | 0, (H / 2 - cr * z) | 0, 0.05 + R / 1200, 0.05 + G / 1200, 0.05 + B / 1200);
      }
    }
  const im = x.createImageData(W, H),
    base = [18, 18, 19];
  for (let i = 0, o = 0; i < D.length; i += 3, o += 4) {
    for (let k = 0; k < 3; k++) {
      const v = D[i + k];
      im.data[o + k] = v ? base[k] + (255 - base[k]) * (1 - Math.exp(-v * K)) : base[k];
    }
    im.data[o + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  x.strokeStyle = '#ffffff24';
  x.fillStyle = '#8a8a8e';
  x.font = '18px sans-serif';
  x.lineWidth = 1;
  if (mode === 'vector') {
    x.beginPath();
    x.arc(W / 2, H / 2, 136, 0, 7);
    x.stroke();
    for (const [l, R, G, B] of [
      ['R', 191, 0, 0],
      ['Y', 191, 191, 0],
      ['G', 0, 191, 0],
      ['C', 0, 191, 191],
      ['B', 0, 0, 191],
      ['M', 191, 0, 191],
    ]) {
      const cb = -0.1146 * R - 0.3854 * G + 0.5 * B,
        cr = 0.5 * R - 0.4542 * G - 0.0458 * B;
      x.strokeRect(W / 2 + cb * z - 6, H / 2 - cr * z - 6, 12, 12);
      x.fillText(l, W / 2 + cb * z * 1.18 - 6, H / 2 - cr * z * 1.14 + 6);
    }
    // where skin of every tone falls
    x.beginPath();
    x.moveTo(W / 2, H / 2);
    x.lineTo(W / 2 - 74, H / 2 - 104);
    x.stroke();
    x.fillText(zoom > 1 ? zoom + '×' : 'Skin', zoom > 1 ? 8 : W / 2 - 112, zoom > 1 ? 22 : H / 2 - 108);
    return;
  }
  for (const v of [0, 25, 50, 75, 100]) {
    const Y = y(v * 2.55) + 0.5;
    x.beginPath();
    x.moveTo(0, Y);
    x.lineTo(W, Y);
    x.stroke();
    x.fillText(v, 4, clamp(Y - 3, 16, H));
  }
}
export function clipped(px) {
  let lo = 0,
    hi = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] <= 1 && px[i + 1] <= 1 && px[i + 2] <= 1) lo++;
    if (px[i] >= 254 || px[i + 1] >= 254 || px[i + 2] >= 254) hi++;
  }
  return [lo, hi].map(n => (n * 400) / px.length);
}

// ---- the panel
const HUES = 'linear-gradient(90deg,#f33,#ff3 16.7%,#3f3 33.3%,#3ff 50%,#33f 66.7%,#f3f 83.3%,#f33)';
export function mount(A, P, kit) {
  const S = A.S,
    st = { hc: 'hh', open: null, more: false, show: null },
    raw = id => A.q.clips.find(c => c.id === id),
    find = id => A.graded(raw(id)) || raw(id);
  let wait = null; // { c: clip id, go: rgb => {} }, while the next tap on the picture picks a color

  // The clip on its own, as it looks just before the given step.
  const pixels = (c, W, cut) => {
    if (c[NODE]) {
      const r = raw(c.id),
        n = r.nodes[c[NODE] - 1],
        b = stepBefore(r, c[NODE]);
      c = { ...b, nodes: [...b.nodes, { ...n, ...cut, join: undefined, p: { ...n.p, vig: 0, grain: 0 } }] };
      cut = {};
    }
    const q = A.q,
      H = Math.max(2, Math.round((W * q.h) / q.w)),
      alone = {
        ...c,
        ...cut,
        fx: [],
        masks: [],
        off: false,
        p: { ...c.p, vig: 0, grain: 0, op: 100, blend: 0 },
        k: { ...c.k },
      };
    for (const n of ['tin', 'tout']) delete alone[n];
    for (const n of ['op', 'vig', 'grain']) delete alone.k[n];
    try {
      A.C.render({ ...q, clips: [alone], caps: { items: [] } }, S.f, A.env, W * 2, H * 2);
      return { W, H, px: A.C.read(W, H).px.slice() };
    } finally {
      A.request();
    }
  };
  const stop = () => {
    wait = null;
    $('#over').style.cursor = '';
  };
  const pick = (c, cut, go, msg) => {
    if (wait) stop();
    else {
      wait = { c: c.id, cut, go };
      $('#over').style.cursor = 'crosshair';
      toast(msg);
    }
    P.right();
  };
  addEventListener('keydown', e => e.key === 'Escape' && wait && (stop(), P.right()));
  $('#stage').addEventListener(
    'pointerdown',
    e => {
      if (!wait) return;
      e.stopPropagation();
      e.preventDefault();
      const w = wait,
        c = find(w.c),
        r = $('#over').getBoundingClientRect(),
        x = (e.clientX - r.left - A.box.x) / A.box.w,
        y = (e.clientY - r.top - A.box.y) / A.box.h;
      stop();
      if (c && x >= 0 && y >= 0 && x < 1 && y < 1) {
        const { W, H, px } = pixels(c, 320, w.cut(c)),
          s = [0, 0, 0];
        let n = 0;
        for (let j = -2; j <= 2; j++)
          for (let i = -2; i <= 2; i++) {
            const X = Math.floor(x * W) + i,
              Y = Math.floor(y * H) + j;
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            for (let k = 0; k < 3; k++) s[k] += px[(Y * W + X) * 4 + k] / 255;
            n++;
          }
        w.go(s.map(v => v / n));
      }
      P.right();
    },
    true,
  );

  // ----- hue curves
  const hueUI = c => {
    const W = 560,
      H = 300,
      cv = h('canvas', {
        class: 'curve',
        width: W,
        height: H,
        'aria-label': 'Hue curve',
        style: { aspectRatio: `${W}/${H}` },
      }),
      x = cv.getContext('2d'),
      now = () => (A.gclip || c).huec?.[st.hc],
      note = h('p', { class: 'note', style: { margin: '6px 0 0' } }),
      put = p => {
        for (const k of kit.gsel()) (k.huec ??= {})[st.hc] = structuredClone(p);
        A.live();
        draw();
      };
    let at = -1,
      bf = null;
    const draw = () => {
      const l = now() || [],
        f = hueFn(st.hc, l),
        g = x.createLinearGradient(0, 0, W, 0),
        N = 24;
      for (let i = 0; i <= N; i++)
        g.addColorStop(
          i / N,
          round(st.hc)
            ? `hsl(${(i / N) * 360} 70% 45%)`
            : st.hc === 'ls'
              ? `hsl(0 0% ${(i / N) * 80}%)`
              : `hsl(210 ${(i / N) * 90}% 45%)`,
        );
      x.globalAlpha = 1;
      x.fillStyle = '#1b1b1c';
      x.fillRect(0, 0, W, H);
      x.globalAlpha = 0.45;
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
      x.globalAlpha = 1;
      x.strokeStyle = '#ffffff50';
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(0, H / 2);
      x.lineTo(W, H / 2);
      x.stroke();
      x.strokeStyle = x.fillStyle = '#ededee';
      x.lineWidth = 3;
      x.beginPath();
      for (let i = 0; i <= 200; i++) x.lineTo((i / 200) * W, H - clamp(f(i / 200), 0, 1) * H);
      x.stroke();
      l.forEach((p, i) => {
        x.beginPath();
        x.arc(p[0] * W, H - p[1] * H, i === at ? 12 : 9, 0, 7);
        x.fill();
      });
      note.textContent = HUEC.find(k => k[0] === st.hc)[2] + '. Tap to add a point, double-tap to remove it.';
    };
    const pt = e => {
        const r = cv.getBoundingClientRect();
        return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1), r];
      },
      hit = (e, l) => {
        const [a, b, r] = pt(e);
        return l.findIndex(
          p => Math.hypot((p[0] - a) * r.width, (p[1] - b) * r.height) < (e.pointerType === 'mouse' ? 12 : 22),
        );
      };
    cv.onpointerdown = e => {
      cv.setPointerCapture(e.pointerId);
      bf = A.view();
      at = hit(e, now() || []);
      if (at < 0) {
        const [a, b] = pt(e),
          [l, i] = huePoint(st.hc, now(), a, b);
        at = i;
        put(l);
      } else draw();
    };
    cv.onpointermove = e => {
      if (at < 0 || !bf) return;
      const [a, b] = pt(e),
        l = now().map(p => [...p]);
      l[at] = [
        clamp(a, at ? l[at - 1][0] + 0.013 : 0, at < l.length - 1 ? l[at + 1][0] - 0.013 : 1),
        Math.abs(b - 0.5) < 0.02 ? 0.5 : b,
      ];
      put(l);
    };
    cv.onpointerup = cv.onpointercancel = () => {
      if (!bf) return;
      const b = bf;
      bf = null;
      at = -1;
      A.commit('Hue curve', b);
    };
    cv.ondblclick = e => {
      const l = now() || [],
        i = hit(e, l);
      if (i < 0) return;
      const b = A.view();
      put(l.filter((_, n) => n !== i));
      A.commit('Remove hue curve point', b);
    };
    draw();
    kit.vals().push(draw);
    return h(
      'div',
      { class: 'huec', style: { marginTop: '16px' } },
      h('h3', null, 'Hue curves'),
      h(
        'div',
        { class: 'chips' },
        HUEC.map(([k, l]) =>
          h(
            'button',
            {
              'aria-pressed': String(k === st.hc),
              onclick: e => {
                st.hc = k;
                for (const o of e.target.parentElement.children) o.setAttribute('aria-pressed', String(o === e.target));
                draw();
              },
            },
            l,
          ),
        ),
      ),
      cv,
      note,
      h(
        'div',
        { class: 'bar', style: { marginTop: '6px' } },
        h(
          'button',
          {
            class: 'b' + (wait?.hue ? ' on' : ''),
            onclick: () => {
              pick(
                c,
                () => ({ huec: null, lut: null, ranges: [] }),
                rgb => {
                  const [u, s, l] = hsv(rgb),
                    X = round(st.hc) ? u / 360 : st.hc === 'ls' ? l : s;
                  if (round(st.hc) && s < 0.05)
                    return toast('That spot is gray, so it has no hue. Tap a more colorful part.');
                  A.edit('Hue curve point', () => {
                    for (const k of kit.gsel())
                      (k.huec ??= {})[st.hc] = huePoint(st.hc, k.huec[st.hc], X, hueFn(st.hc, k.huec[st.hc])(X))[0];
                  });
                },
                'Tap a color in the picture to add a point for it.',
              );
              if (wait) wait.hue = true;
              P.right();
            },
          },
          icon('crosshair'),
          wait?.hue ? 'Tap the picture' : 'Pick from picture',
        ),
        btn(
          'rotate-ccw',
          'Reset this hue curve',
          () =>
            A.edit('Reset hue curve', () => {
              for (const k of kit.gsel()) if (k.huec) delete k.huec[st.hc];
            }),
          { class: 'b' },
        ),
      ),
    );
  };

  // ----- color ranges
  const before = id => c => ({
    ranges: (c.ranges || []).slice(
      0,
      (c.ranges || []).findIndex(r => r.id === id),
    ),
  });
  const rangeUI = c => {
    const live = r => find(c.id)?.ranges?.find(x => x.id === r.id) || r;
    const one = (r, i) => {
      const isOpen = st.open === r.id,
        p = { ...RANGE, ...r.p },
        num = (n, l, a, z, step = 1) =>
          kit.slider(
            l,
            () => val(live(r), n, A.local(find(c.id) || c), RANGE[n]),
            v => kit.setParam(live(r), n, v, A.local(find(c.id) || c)),
            a,
            z,
            step,
            RANGE[n],
            { key: kit.keyBtn(r, n, c, l, RANGE[n]) },
          ),
        tap = (l, add) => {
          const on = wait?.r === r.id && wait.add === add;
          return h(
            'button',
            {
              class: 'b' + (on ? ' on' : ''),
              onclick: () => {
                pick(
                  c,
                  before(r.id),
                  rgb =>
                    A.edit(add ? 'Add to color range' : 'Pick color range', () => {
                      const x = live(r);
                      for (const n of ['h', 'hw', 's0', 's1', 'l0', 'l1']) if (x.k) delete x.k[n];
                      Object.assign((x.p ??= {}), rangeFor(rgb, add ? x.p : null));
                    }),
                  add ? 'Tap another part to take in as well.' : 'Tap the color you want to change.',
                );
                if (wait) Object.assign(wait, { r: r.id, add });
                P.right();
              },
            },
            icon(add ? 'plus' : 'crosshair'),
            on ? 'Tap the picture' : l,
          );
        };
      const head = h(
        'h3',
        null,
        h(
          'button',
          {
            'aria-expanded': String(isOpen),
            onclick: () => {
              st.open = isOpen ? null : r.id;
              P.right();
            },
          },
          h('span', {
            class: 'swatch',
            style: {
              display: 'inline-block',
              verticalAlign: 'middle',
              marginRight: '8px',
              background: p.hw >= 180 ? HUES : `hsl(${p.h} 65% 50%)`,
            },
          }),
          'Color range ' + (i + 1),
        ),
        h(
          'span',
          { class: 't' },
          btn(r.off ? 'eye-off' : 'eye', r.off ? 'Turn range on' : 'Turn range off', () =>
            A.edit('Toggle color range', () => {
              r.off = !r.off;
            }),
          ),
          btn('trash-2', 'Delete color range', () =>
            A.edit('Delete color range', () => {
              c.ranges.splice(i, 1);
            }),
          ),
        ),
      );
      if (!isOpen)
        return h('div', { class: 'range', style: { borderTop: '1px solid var(--line)', padding: '8px 0' } }, head);
      const see = h(
        'button',
        {
          class: 'b' + (st.show === r.id ? ' on' : ''),
          'aria-pressed': String(st.show === r.id),
          onclick: () => {
            st.show = st.show === r.id ? null : r.id;
            P.right();
            A.request();
          },
        },
        icon('eye'),
        'Show selection',
      );
      if (st.show === r.id) A.C.matte = () => (see.isConnected && see.offsetParent ? r.id : null);
      return h(
        'div',
        { class: 'range', style: { borderTop: '1px solid var(--line)', padding: '8px 0' } },
        head,
        h('div', { class: 'bar' }, tap('Pick color', false), tap('Add', true), see),
        num('temp', 'Temperature', -100, 100),
        num('tint', 'Tint', -100, 100),
        num('exp', 'Exposure', -3, 3, 0.01),
        num('con', 'Contrast', -100, 100),
        num('sat', 'Saturation', 0, 200),
        num('hue', 'Hue shift', -180, 180),
        num('amt', 'Strength', 0, 100),
        h(
          'details',
          { class: 'refine', open: st.more, ontoggle: e => (st.more = e.target.open) },
          h('summary', null, 'Refine the selection'),
          num('blur', 'Edge blur', 0, 60, 0.5),
          num('h', 'Hue', 0, 360),
          num('hw', 'Hue width', 1, 180),
          num('hs', 'Hue softness', 0, 90),
          num('s0', 'Saturation from', 0, 100),
          num('s1', 'Saturation to', 0, 100),
          num('ss', 'Saturation softness', 0, 50),
          num('l0', 'Light from', 0, 100),
          num('l1', 'Light to', 0, 100),
          num('ls', 'Light softness', 0, 50),
          check('Change everything except this', r.inv, v =>
            A.edit('Invert color range', () => {
              live(r).inv = v;
            }),
          ),
        ),
      );
    };
    return h(
      'div',
      { class: 'ranges', style: { marginTop: '16px' } },
      h('h3', null, 'Change one color only'),
      (c.ranges || []).map(one),
      (c.ranges || []).length < 6 &&
        h(
          'button',
          {
            class: 'b',
            onclick: () => {
              const r = { id: uid(), p: {} };
              pick(
                c,
                () => ({}),
                rgb => {
                  st.open = r.id;
                  A.edit('Add color range', () => {
                    r.p = rangeFor(rgb);
                    (find(c.id).ranges ??= []).push(r);
                  });
                },
                'Tap the color you want to change, such as skin or sky.',
              );
              if (wait) wait.fresh = true;
              P.right();
            },
          },
          icon('crosshair'),
          wait?.fresh ? 'Tap the picture' : 'Pick a color to change',
        ),
    );
  };
  // ----- scopes
  let clipNote = null;
  P.scopes = force => {
    const cv = $('#scope');
    if (!cv || !cv.offsetParent || (S.playing && !force && mobile())) return;
    const k = S.playing || mobile() ? 1 : 2,
      r = A.C.read(280 * k, 158 * k);
    if (!r) return;
    drawScope(cv, r, P.views.sm || 'wave', st.zoom || 1);
    if (!clipNote?.isConnected) return;
    const [lo, hi] = clipped(r.px),
      t = v => (v < 0.05 ? 'none' : v < 1 ? v.toFixed(1) + '%' : Math.round(v) + '%');
    clipNote.textContent = `Pure black: ${t(lo)}. Clipped highlights: ${t(hi)}.`;
  };

  // ----- shot matching
  const inside = c => (S.f >= c.s && S.f < end(c) ? S.f : Math.floor(c.s + c.d / 2));
  // draws clips on their own, filling the frame, in a private compositor
  const studio = async () => {
    const { rig } = await import('./export.js'),
      W = 320,
      H = 180,
      Q = { ...structuredClone(A.q), caps: { items: [] } },
      R = await rig(A.p, Q, A.setup, false);
    return {
      async draw(c, f) {
        const o = structuredClone(c);
        o.off = false;
        o.p = { ...o.p, fit: 1 };
        for (const n of [
          'x',
          'y',
          'scale',
          'sx',
          'sy',
          'rot',
          'ax',
          'ay',
          'op',
          'blend',
          'cl',
          'cr',
          'ct',
          'cb',
          'round',
          'mb',
        ]) {
          delete o.p[n];
          if (o.k) delete o.k[n];
        }
        for (const n of ['tin', 'tout', 'fx', 'masks', 'stab']) delete o[n];
        Q.clips = [o];
        await R.draw(f, W, H);
        return R.C.read(W, H).px.slice();
      },
      close: () => R.close(),
    };
  };
  const matchTo = async (list, ref) => {
    const p = progress('Matching the color');
    let R;
    try {
      R = await studio();
      const m = ref.m || measure(await R.draw(ref.c, ref.f)),
        done = [];
      for (const c of list) {
        const r = await fitMatch(c, m, o => R.draw(o, inside(c)));
        if (r.off < r.start) done.push([c.id, r]);
      }
      if (done.length)
        A.edit('Match color', () => {
          for (const [id, r] of done) {
            const c = raw(id);
            if (!c) continue;
            c.curves = r.curves;
            (c.p ??= {}).sat = r.sat;
            if (c.k) delete c.k.sat;
          }
        });
      toast(done.length ? 'Color matched. Fine-tune it with Curves and Saturation.' : 'These shots already match.');
    } catch (e) {
      console.warn(e);
      toast('The color could not be matched: ' + e.message);
    }
    R?.close();
    p.close();
  };
  const keepRef = async c => {
    let R;
    try {
      R = await studio();
      st.ref = { m: measure(await R.draw(c, inside(c))), name: c.name };
      toast('Reference stored. Select other clips and choose Match to reference.');
    } catch (e) {
      toast('The reference could not be read: ' + e.message);
    }
    R?.close();
  };
  P.matchButton = v => {
    const c = raw(v.id) || v;
    return h(
      'button',
      {
        class: 'b',
        disabled: c.type === 'adjust',
        onclick: e => {
          const b = e.currentTarget.getBoundingClientRect(),
            list = kit.kindSel(false).filter(x => x.type !== 'adjust'),
            first = list.reduce((m, x) => (x.s < m.s ? x : m), c),
            before =
              prevClip(A.q, first) ||
              clipsOn(A.q, first.tr)
                .filter(x => end(x) <= first.s)
                .at(-1);
          menu(b.left, b.bottom + 4, [
            [
              'Match to the shot before',
              () => matchTo(list, { c: before, f: Math.floor(before.s + before.d / 2) }),
              '',
              { disabled: !before || before.type === 'adjust' },
            ],
            [
              st.ref ? `Match to reference (${st.ref.name})` : 'Match to reference',
              () => matchTo(list, st.ref),
              '',
              { disabled: !st.ref },
            ],
            ['Use this shot as the reference', () => keepRef(c)],
          ]);
        },
      },
      icon('blend'),
      'Match',
    );
  };
  // the phone's Adjust sheet takes the buttons from the top of the panel, and the scope when it is switched on
  let bar = null,
    view = null;
  P.colorBar = () => {
    if (!bar || !view) return null;
    bar.append(
      h(
        'button',
        {
          class: 'b' + (st.scope ? ' on' : ''),
          'aria-pressed': String(!!st.scope),
          onclick: () => {
            st.scope = !st.scope;
            P.right();
          },
        },
        icon('activity'),
        'Scopes',
      ),
    );
    return h('div', null, st.scope && view, bar);
  };
  // the scope with its zoom and clipping note
  const dressScope = b => {
    const sc = b.querySelector('#scope');
    if (sc) {
      sc.title = 'Click to zoom the vectorscope';
      sc.onclick = () => {
        if (P.views.sm !== 'vector') return;
        st.zoom = st.zoom === 3 ? 1 : 3;
        P.scopes(true);
      };
      sc.nextElementSibling.after((clipNote = h('p', { class: 'note', style: { margin: '6px 0 10px' } })));
    }
    return sc;
  };
  Object.assign(kit.color, { hueUI, rangeUI, pick, dressScope, studio });
  const base = P.views.color;
  P.views.color = b => {
    A.C.matte = null;
    base(b);
    const c = A.gclip,
      sc = dressScope(b);
    bar = b.querySelector(':scope > .bar');
    view = sc && [sc, sc.nextElementSibling, clipNote];
    if (!c || S.source) return;
    b.querySelector('[data-k="c-curves"]')?.append(hueUI(c));
    b.querySelector('[data-k="c-hsl"]')?.append(rangeUI(c));
  };
  // the selection view goes away with the panel that shows it
  new MutationObserver(() => A.C.matte && A.request()).observe($('#right'), {
    attributes: true,
    attributeFilter: ['class'],
    childList: true,
  });
}
