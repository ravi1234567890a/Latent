// Color science for RAW files: from a camera's own channels to linear sRGB, and from there to the look of the camera's preview.
import { loadJSON, loadScript, clamp } from './util.js';
import { encS, decS, spline } from './engine.js';

// ---------- 3x3 matrices, row by row ----------
export const mul = (a, b) => {
  const r = [],
    n = b.length / 3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < n; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[n + j] + a[i * 3 + 2] * b[2 * n + j]);
  return r;
};
const ap = (m, v) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const diag = (d) => [d[0], 0, 0, 0, d[1], 0, 0, 0, d[2]];
export const inv = (m) => {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    D = a * A + b * B + c * C;
  if (Math.abs(D) < 1e-12) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / D);
};
const BR = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296],
  BI = inv(BR),
  D50 = [0.96422, 1, 0.82521],
  D65 = [0.95047, 1, 1.08883];
const adapt = (from, to) => {
  const a = ap(BR, from),
    b = ap(BR, to);
  return mul(BI, mul(diag(a.map((x, i) => b[i] / x)), BR));
};
const SRGB_XYZ = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041],
  PRO_XYZ = [0.7976749, 0.1351917, 0.0313534, 0.2880402, 0.7118741, 0.0000857, 0, 0, 0.82521];
const XYZ_PRO = inv(PRO_XYZ);
export const PRO_SRGB = mul(inv(SRGB_XYZ), mul(adapt(D50, D65), PRO_XYZ));
const SRGB_PRO = inv(PRO_SRGB);
const P3_XYZ = [0.4865709, 0.2656677, 0.1982173, 0.2289746, 0.6917385, 0.0792869, 0, 0.0451134, 1.0439444];
export const SRGB_P3 = mul(inv(P3_XYZ), SRGB_XYZ),
  PRO_P3 = mul(SRGB_P3, PRO_SRGB);
const XYZ50_P3 = mul(inv(P3_XYZ), adapt(D50, D65));

// ---------- profiles ----------
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8 };
// Color tags of a DNG file or a .dcp camera profile, which share one format.
export function readProfile(u8) {
  try {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
      le = u8[0] === 0x49,
      o = v.getUint32(4, le),
      t = {};
    const get = (ty, p) =>
      ty === 3 ? v.getUint16(p, le) : ty === 4 ? v.getUint32(p, le) : ty === 11 ? v.getFloat32(p, le) : ty === 12 ? v.getFloat64(p, le) : ty === 10 ? v.getInt32(p, le) / v.getInt32(p + 4, le) : ty === 5 ? v.getUint32(p, le) / v.getUint32(p + 4, le) : u8[p];
    for (let i = 0, n = v.getUint16(o, le); i < n; i++) {
      const p = o + 2 + i * 12,
        tag = v.getUint16(p, le),
        ty = v.getUint16(p + 2, le),
        c = v.getUint32(p + 4, le);
      if ((tag < 50706 || tag > 52600) && tag !== 50708) continue;
      const at = SIZE[ty] * c > 4 ? v.getUint32(p + 8, le) : p + 8;
      if (c > 2e6 || at + SIZE[ty] * c > u8.length) continue;
      t[tag] = new Float32Array(c);
      for (let k = 0; k < c; k++) t[tag][k] = get(ty, at + k * SIZE[ty]);
    }
    if (t[50721]?.length !== 9) return null;
    const m = (x) => (x?.length === 9 ? [...x] : undefined),
      dims = t[50937] && [...t[50937]];
    return { i: [t[50778]?.[0] || 21, t[50779]?.[0] || 0], cm1: m(t[50721]), cm2: m(t[50722]), fm1: m(t[50964]), fm2: m(t[50965]), d: dims, hs1: t[50938], hs2: t[50939], srgb: !!t[51107]?.[0], tone: t[50940] };
  } catch {
    return null;
  }
}
const key = (s) =>
  s
    .toLowerCase()
    .replace('corporation', '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
// Unpacks what tools/pack-camera-profiles.py wrote.
async function tables(p) {
  await loadScript(new URL('../vendor/fflate.js', import.meta.url).href);
  const b = fflate.unzlibSync(Uint8Array.from(atob(p.z), (c) => c.charCodeAt(0))),
    n = b.length / 2,
    a = new Int16Array(n),
    o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (b[i] | (b[n + i] << 8)) + (i > 2 ? a[i - 3] : 0);
    o[i] = a[i] / (i % 3 ? 10000 : 100);
  }
  const k = p.d[0] * p.d[1] * (p.d[2] || 1) * 3;
  return { ...p, hs1: o.subarray(0, k), hs2: n > k ? o.subarray(k) : undefined };
}
export async function bundledProfile(info) {
  try {
    const { names, profiles } = await loadJSON('data/cameras.json'),
      p = profiles[names[key(`${info.nmake} ${info.nmodel}`)] || names[key(`${info.make} ${info.model}`)] || names[key(info.model)]];
    return !p ? null : p.z ? await tables(p) : p;
  } catch {
    return null;
  }
}
const ILLUM = { 1: 5500, 2: 4230, 3: 2856, 4: 5500, 9: 5500, 10: 6500, 11: 7500, 12: 6430, 13: 5000, 14: 4230, 15: 3450, 17: 2856, 18: 4874, 19: 6774, 20: 5503, 21: 6504, 22: 7504, 23: 5003, 24: 3200 };
const cct = (x, y) => {
  const n = (x - 0.332) / (0.1858 - y);
  return clamp(449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33, 1800, 25000);
};
const lerp = (a, b, w) => (a && b ? a.map((v, i) => v * w + b[i] * (1 - w)) : a || b);

// Camera channels, already white balanced, to linear ProPhoto (3 rows of 4), plus the profile's hue table and the light's color temperature.
export function cameraMatrix(info, prof) {
  const pad = (m) => [m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0];
  const cm = info.camXyz.slice(0, 9);
  if (!prof && cm.some((v) => v) && info.colors === 3 && !info.foveon) prof = { i: [21, 0], cm1: cm };
  const g = info.camMul[1] || 1,
    neutral = [g / info.camMul[0], 1, g / info.camMul[2]];
  if (!prof || info.colors !== 3 || info.foveon) return { m: mul(SRGB_PRO, info.rgbCam), kelvin: null };
  if (!neutral.every((v) => isFinite(v) && v > 0)) neutral.splice(0, 3, ...ap(prof.cm2 || prof.cm1, D65).map((v, i, a) => v / a[1]));
  const T1 = ILLUM[prof.i[0]] || 6504,
    T2 = ILLUM[prof.i[1]] || 0,
    dual = !!T2 && T1 !== T2 && !!prof.cm2;
  let w = 1,
    T = 5000,
    xyz = D50;
  for (let k = 0; k < 30; k++) {
    if (dual) w = clamp((1 / T - 1 / T2) / (1 / T1 - 1 / T2), 0, 1);
    const I = inv(lerp(prof.cm1, prof.cm2, w));
    if (!I) return { m: mul(SRGB_PRO, info.rgbCam), kelvin: null };
    xyz = ap(I, neutral);
    const s = xyz[0] + xyz[1] + xyz[2],
      n = cct(xyz[0] / s, xyz[1] / s);
    if (!isFinite(n)) break;
    if (Math.abs(n - T) < 1) break;
    T = (T + n) / 2;
  }
  let M = lerp(prof.fm1, prof.fm2, w);
  if (!M) {
    if (!xyz.every((v) => v > 0)) return { m: mul(SRGB_PRO, info.rgbCam), kelvin: null };
    M = mul(mul(adapt(xyz, D50), inv(lerp(prof.cm1, prof.cm2, w))), diag(neutral));
  }
  const y = M[3] + M[4] + M[5];
  let hs = null;
  if (prof.hs1 && prof.d) hs = { data: Float32Array.from(lerp(prof.hs1, prof.hs2, w)), dims: [prof.d[0], prof.d[1], prof.d[2] || 1], srgb: prof.srgb };
  return { m: pad(mul(XYZ_PRO, M.map((v) => v / y))), hs, kelvin: Math.round(T / 50) * 50 };
}

// ---------- color profiles inside picture files ----------
const be = (u, p) => ((u[p] << 24) | (u[p + 1] << 16) | (u[p + 2] << 8) | u[p + 3]) >>> 0;
const tag4 = (u, p) => String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
// An ICC profile made of three primaries and tone curves: a matrix to linear P3 and three functions to linear light. Null for other kinds.
export function readIcc(u) {
  try {
    if (tag4(u, 16) !== 'RGB ') return null;
    const t = {},
      n = be(u, 128);
    for (let i = 0; i < n && i < 100; i++) t[tag4(u, 132 + i * 12)] = be(u, 136 + i * 12);
    const s15 = (p) => (be(u, p) | 0) / 65536,
      xyz = ['rXYZ', 'gXYZ', 'bXYZ'].map((k) => [8, 12, 16].map((o) => s15(t[k] + o))),
      curve = (p) => {
        if (tag4(u, p) === 'curv') {
          const c = be(u, p + 8),
            at = (i) => ((u[p + 12 + i * 2] << 8) | u[p + 13 + i * 2]) / 65535;
          if (!c) return (x) => x;
          if (c === 1) return (x) => x ** (((u[p + 12] << 8) | u[p + 13]) / 256);
          return (x) => {
            const v = x * (c - 1),
              i = Math.min(v | 0, c - 2);
            return at(i) + (at(i + 1) - at(i)) * (v - i);
          };
        }
        if (tag4(u, p) !== 'para') throw 0;
        const k = (u[p + 8] << 8) | u[p + 9],
          q = Array.from({ length: [1, 3, 4, 5, 7][k] }, (_, i) => s15(p + 12 + i * 4)),
          [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = q;
        if (k === 0) return (x) => x ** g;
        if (k === 1) return (x) => (x >= -b / a ? (a * x + b) ** g : 0);
        if (k === 2) return (x) => (x >= -b / a ? (a * x + b) ** g + c : c);
        return (x) => (x >= d ? (a * x + b) ** g + e : c * x + f);
      };
    const m = mul(XYZ50_P3, [xyz[0][0], xyz[1][0], xyz[2][0], xyz[0][1], xyz[1][1], xyz[2][1], xyz[0][2], xyz[1][2], xyz[2][2]]);
    if (!m.every(isFinite)) return null;
    return profileOf(m, [curve(t.rTRC), curve(t.gTRC), curve(t.bTRC)]);
  } catch {
    return null;
  }
}
const PQ = (x) => {
  const p = x ** (1 / 78.84375);
  return (Math.max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125) * (10000 / 203);
};
const HLG = (x) => ((x <= 0.5 ? (x * x) / 3 : (Math.exp((x - 0.55991073) / 0.17883277) + 0.28466892) / 12) * 1000) / 203;
// The numbered color description HEIF and AVIF files use.
export function readNclx(prim, tr) {
  const X = prim === 12 ? P3_XYZ : prim === 9 ? [0.636958, 0.1446169, 0.1688809, 0.2627002, 0.6779981, 0.0593017, 0, 0.0280727, 1.0609851] : SRGB_XYZ,
    f = tr === 16 ? PQ : tr === 18 ? HLG : tr === 8 ? (x) => x : decS;
  return { ...profileOf(mul(inv(P3_XYZ), X), [f, f, f]), hdr: tr === 16 || tr === 18, system: tr === 18 };
}
export const toP3 = (p) => p.m,
  toSrgb = (p) => mul(inv(SRGB_P3), p.m);
const near = (a, b, e) => a.every((v, i) => Math.abs(v - b[i]) < e);
function profileOf(m, curves) {
  const plain = curves.every((f) => [0.02, 0.2, 0.5, 0.8].every((x) => Math.abs(encS(Math.max(f(x), 0)) - x) < 0.006));
  // wide: holds colors sRGB cannot. p3: its numbers are already what the editor's wide mode uses.
  return { m, curves, wide: Math.min(...mul(inv(SRGB_P3), m)) < -0.02, p3: plain && near(m, [1, 0, 0, 0, 1, 0, 0, 0, 1], 0.012), srgb: plain && near(m, SRGB_P3, 0.012) };
}

// ---------- matching the camera's preview ----------
// Mirrors the highlight roll-off in the color shader, so the fitted curve lands where the editor will apply it.
const KNEE = 0.62;
function shoulder(r, g, b, W, o) {
  if (W > 1.001) {
    const m = Math.max(r, g, b),
      v = encS(m),
      We = encS(W);
    if (v > KNEE) {
      const q = ((We - KNEE) / (1 - KNEE) - 1) / (We - KNEE),
        l = decS(KNEE + (v - KNEE) / (1 + (v - KNEE) * q)),
        t = clamp((v - 1) / (We * 1.1 - 1)),
        k = t * t * (3 - 2 * t) * 0.55;
      ((r = (r * l) / m), (g = (g * l) / m), (b = (b * l) / m));
      ((r += (l - r) * k), (g += (l - g) * k), (b += (l - b) * k));
    }
  }
  o[0] = encS(Math.max(r, 0));
  o[1] = encS(Math.max(g, 0));
  o[2] = encS(Math.max(b, 0));
}
const lum = (a, i) => 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
const sorted = (a) => Float32Array.from(a).sort();
const at = (a, z) => a[Math.min(a.length - 1, (z * a.length) | 0)];
// A usual camera rendering, for files that have no preview to match.
export const BASE_CURVE = [
  [0, 0],
  [0.1, 0.07],
  [0.25, 0.25],
  [0.45, 0.53],
  [0.65, 0.76],
  [0.85, 0.93],
  [1, 1],
];
const spread = (s) => {
  const l = [];
  for (let i = 0; i < s.length; i += 3) l.push(lum(s, i));
  return sorted(l);
};
export function headroomOf(s, gain) {
  const m = [];
  for (let i = 0; i < s.length; i += 3) m.push(Math.max(s[i], s[i + 1], s[i + 2]));
  return clamp(at(sorted(m), 0.999) * gain * 1.03, 1, 32);
}
export function plainStart(s, ev = 0) {
  const q = spread(s),
    gain = clamp(Math.min(1.1 / Math.max(at(q, 0.99), 1e-4), 0.2 / Math.max(at(q, 0.5), 1e-4)), 2 ** ev * 0.7, 2 ** ev * 8);
  return { gain, curve: BASE_CURVE };
}
// How well two small pictures line up, 0 to 1.
export function agreement(s, p) {
  let a = 0,
    b = 0,
    aa = 0,
    bb = 0,
    ab = 0,
    n = s.length / 3;
  for (let i = 0; i < s.length; i += 3) {
    const x = Math.log(Math.max(lum(s, i), 0) + 0.003),
      y = Math.log(lum(p, i) + 0.003);
    ((a += x), (b += y), (aa += x * x), (bb += y * y), (ab += x * y));
  }
  const d = Math.sqrt((aa - (a * a) / n) * (bb - (b * b) / n));
  return d > 1e-9 ? (ab - (a * b) / n) / d : 0;
}
export function fitGain(s, p) {
  const a = spread(s),
    b = spread(p);
  return clamp([0.5, 0.7, 0.85].map((z) => at(b, z) / Math.max(at(a, z), 1e-4)).sort((x, y) => x - y)[1], 0.2, 24);
}
// The tone curve that carries our rendering to the preview's, fitted on all three channels because the editor applies it to each.
export function fitCurve(s, p, gain, W, m) {
  const a = new Float32Array(s.length),
    b = new Float32Array(s.length),
    o = [0, 0, 0];
  for (let i = 0; i < s.length; i += 3) {
    const [r, g, u] = m ? ap(m, [s[i], s[i + 1], s[i + 2]]) : [s[i], s[i + 1], s[i + 2]];
    shoulder(r * gain, g * gain, u * gain, W, o);
    for (let k = 0; k < 3; k++) {
      a[i + k] = o[k];
      b[i + k] = encS(p[i + k]);
    }
  }
  a.sort();
  b.sort();
  const pts = [[0, 0]];
  for (const z of [0.01, 0.04, 0.1, 0.2, 0.32, 0.45, 0.58, 0.7, 0.8, 0.88, 0.94, 0.975, 0.992]) {
    const x = at(a, z),
      y = at(b, z),
      [px, py] = pts.at(-1);
    if (x < px + 0.07 || x > 0.95) continue;
    // Straight to white from here on, so detail above the preview's white point is kept.
    const cap = 1 - (1 - x) * 0.12;
    pts.push([+x.toFixed(3), +clamp(y, py + 0.002, Math.max(cap, py + 0.002)).toFixed(3)]);
  }
  pts.push([1, 1]);
  return pts;
}
// The remaining color difference as a 3x3 matrix. White stays white unless `cast` asks for the overall tint instead.
export function fitColor(s, p, gain, W, curve, cast) {
  const back = new Float32Array(1025),
    f = spline(curve);
  for (let i = 0, j = 0; i <= 1024; i++) {
    while (j < 4096 && f(j / 4096) < i / 1024) j++;
    back[i] = decS(j / 4096);
  }
  const o = [0, 0, 0],
    A = [0, 0, 0],
    V = [0, 0, 0, 0, 0, 0],
    sum = [0, 0, 0];
  let wt = 0,
    e = 0;
  for (let i = 0; i < s.length; i += 3) {
    const x = [s[i] * gain, s[i + 1] * gain, s[i + 2] * gain];
    shoulder(...x, W, o);
    const hi = Math.max(...o),
      q = [encS(p[i]), encS(p[i + 1]), encS(p[i + 2])];
    if (hi > 0.8 || Math.max(...q) > 0.93 || Math.min(...q) < 0.02 || Math.max(...q) < 0.08) continue;
    const y = q.map((v) => back[Math.round(v * 1024)]),
      L = lum(x, 0) + 0.02,
      w = 1 / (L * L);
    if (cast) {
      // near-gray areas say most about the overall tint
      const c = (Math.max(...x) - Math.min(...x)) / (Math.max(...x) + 1e-4),
        k = Math.exp(-c * 3);
      for (let j = 0; j < 3; j++) sum[j] += k * Math.log(clamp(y[j] / Math.max(x[j], 1e-4), 0.25, 4));
      wt += k;
      continue;
    }
    const d0 = x[0] - x[2],
      d1 = x[1] - x[2];
    A[0] += w * d0 * d0;
    A[1] += w * d0 * d1;
    A[2] += w * d1 * d1;
    for (let j = 0; j < 3; j++) {
      const r = clamp(y[j] - x[j], -L, L);
      V[j * 2] += w * r * d0;
      V[j * 2 + 1] += w * r * d1;
    }
    wt++;
    e++;
  }
  if (cast) {
    if (wt < 20) return [1, 1, 1];
    const g = sum.map((v) => Math.exp(v / wt)),
      l = lum(g, 0);
    return g.map((v) => clamp(v / l, 0.6, 1.6));
  }
  if (e < 60) return null;
  const r = 0.004 * wt, // pull toward "no change" when a photo has little color to learn from
    a = A[0] + r,
    b = A[1],
    c = A[2] + r,
    D = a * c - b * b,
    m = [];
  for (let j = 0; j < 3; j++) {
    const u = clamp((V[j * 2] * c - V[j * 2 + 1] * b) / D, -0.8, 0.8),
      v = clamp((V[j * 2 + 1] * a - V[j * 2] * b) / D, -0.8, 0.8);
    m.push(u + (j === 0), v + (j === 1), -u - v + (j === 2));
  }
  return m;
}
