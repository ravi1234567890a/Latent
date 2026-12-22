// Color tools: camera log conversion and .cube looks. The math has no DOM in it, so it also runs in Node for tests.
import { clamp } from './model.js';

// ---- camera log
// Each decode takes the code value (0 to 1) and returns scene light, where 0.18 is middle gray. The formulas and
// numbers are the camera makers' published ones, and the tests compare them with the colour-science library.
// m is the camera's wide color space to Rec.709, by rows.
const p10 = x => 10 ** x,
  canon = (o, c, k) => v => (0.9 * Math.sign(v - o) * (p10(Math.abs(v - o) / c) - 1)) / k,
  fuji = (cut, a, b, c, d, e, f) => v => (v < cut ? (v - f) / e : (p10((v - d) / c) - b) / a),
  slog = v => (v >= 0.0300012228 ? p10((v - 0.646596) / 0.432699) - 0.037584 : (v - 0.0300012229) / 5),
  slog3 = v => (v >= 171.2102946929 / 1023 ? p10((v * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((v * 1023 - 95) * 0.01125) / 76.2102946929),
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
  if ((n1 && !ok(n1)) || (n3 && (!ok(n3) || n3 > 256)) || !(n1 || n3)) throw new Error('That file is not a .cube look.');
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
        if (n3) c = n3 === n && !n1 ? [0, 1, 2].map(k => at3(v3, n, r, g, b, k)) : tri(v3, n3, c.map(x => clamp(x, 0, 1) * (n3 - 1)));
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
