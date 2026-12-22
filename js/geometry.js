// Output-to-source mapping. The final shader does the same maths per pixel; this copy drives overlays, tiles and crop limits.
import { clamp } from './util.js';
export const mul3 = (a, b) => {
  const r = Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}; // row major
export function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / D);
}
export const vec3 = (m, x, y) => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w, w];
};

export function warpMatrix(p) {
  // forward: picture plane to corrected plane, in half-long-edge units
  const r = (p.gRot * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r),
    k = p.gScale / 100,
    a = Math.exp((p.gAsp / 100) * 0.5);
  let m = [1, 0, 0, 0, 1, 0, (p.gHorz / 100) * 0.55, (p.gVert / 100) * 0.55, 1];
  m = mul3([c, -s, 0, s, c, 0, 0, 0, 1], m);
  m = mul3([k * Math.sqrt(a), 0, 0, 0, k / Math.sqrt(a), 0, 0, 0, 1], m);
  return mul3([1, 0, p.gX / 100, 0, 1, p.gY / 100, 0, 0, 1], m);
}
// Build the mapping for a photo (w,h are source pixels) and a recipe.
export function mapping(p, w, h, lens) {
  const odd = p.orient % 2,
    ow = odd ? h : w,
    oh = odd ? w : h,
    L = Math.max(ow, oh) / 2;
  const hm = inv3(warpMatrix(p));
  let A = [1, 0, 0, 1]; // row-major 2x2, oriented to source
  for (let i = 0; i < p.orient; i++) A = [A[1] * -1 + 0 * A[0], A[0], -A[3], A[2]].map((v, j) => v); // A * [[0,1],[-1,0]]
  if (p.flipH) A = [-A[0], A[1], -A[2], A[3]];
  if (p.flipV) A = [A[0], -A[1], A[2], -A[3]];
  const ang = (p.crop.a * Math.PI) / 180,
    ca = Math.cos(ang),
    sa = Math.sin(ang),
    man = (p.dist / 100) * -0.28,
    proj = p.gProj / 100;
  const l = p.lensOn && lens?.dist ? lens.dist : null;
  const lensF = (x, y) => {
    let r = Math.hypot(x, y);
    if (proj > 0) {
      const R = 1.2,
        f = (2 * Math.tan(0.5 * Math.atan(r / R))) / Math.max(r / R, 1e-5),
        g = 2 * Math.tan(0.5 * Math.atan(1 / R)) * R,
        k = 1 + (g / f - 1) * proj;
      x *= k;
      y *= k;
      r = Math.hypot(x, y);
    }
    let k = 1;
    if (l) {
      const q = r * l.n;
      k = l.m === 1 ? l.a * q ** 3 + l.b * q * q + l.c * q + 1 - l.a - l.b - l.c : 1 + l.a * q * q + l.b * q ** 4;
    }
    k *= 1 + man * (r * r - 0.35);
    return [x * k, y * k];
  };
  const toSrc = (u, v) => {
    // crop uv (top-left origin) to source uv
    const c = p.crop,
      qx = (u - 0.5) * c.w * ow,
      qy = (v - 0.5) * c.h * oh;
    return planeToSrc(ca * qx - sa * qy + (c.x - 0.5) * ow, sa * qx + ca * qy + (c.y - 0.5) * oh);
  };
  const planeToSrc = (px, py) => {
    const [hx, hy, hw] = vec3(hm, px / L, py / L);
    if (hw < 0.02) return [-9, -9];
    const [x, y] = lensF(hx, hy);
    return [((A[0] * x + A[1] * y) * L) / w + 0.5, ((A[2] * x + A[3] * y) * L) / h + 0.5];
  };
  const toOut = (s, t, u = 0.5, v = 0.5) => {
    // Newton inverse
    for (let i = 0; i < 12; i++) {
      const [a, b] = toSrc(u, v),
        e = 1e-3,
        [a1, b1] = toSrc(u + e, v),
        [a2, b2] = toSrc(u, v + e);
      const j = [(a1 - a) / e, (a2 - a) / e, (b1 - b) / e, (b2 - b) / e],
        D = j[0] * j[3] - j[1] * j[2];
      const dx = s - a,
        dy = t - b;
      const du = (j[3] * dx - j[1] * dy) / D,
        dv = (j[0] * dy - j[2] * dx) / D;
      if (!isFinite(du)) break;
      u += clamp(du, -0.5, 0.5);
      v += clamp(dv, -0.5, 0.5);
      if (Math.abs(du) + Math.abs(dv) < 1e-5) break;
    }
    return [u, v];
  };
  return { ow, oh, L, hm, A, man, proj, lens: l, toSrc, toOut, planeToSrc, outW: p.crop.w * ow, outH: p.crop.h * oh };
}
export function cropInside(p, w, h, lens) {
  const m = mapping(p, w, h, lens),
    e = 1e-3;
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    for (const [u, v] of [
      [t, 0],
      [t, 1],
      [0, t],
      [1, t],
    ]) {
      const [a, b] = m.toSrc(u, v);
      if (a < -e || b < -e || a > 1 + e || b > 1 + e) return false;
    }
  }
  return true;
}
// Shrink (and if needed recentre) the crop until it holds no empty corners.
export function constrainCrop(p, w, h, lens) {
  if (cropInside(p, w, h, lens)) return p.crop;
  const c0 = p.crop;
  let best = null;
  for (const mix of [0, 0.5, 1]) {
    const x = c0.x + (0.5 - c0.x) * mix,
      y = c0.y + (0.5 - c0.y) * mix;
    let lo = 0.05,
      hi = 1;
    for (let i = 0; i < 14; i++) {
      const k = (lo + hi) / 2;
      cropInside({ ...p, crop: { ...c0, x, y, w: c0.w * k, h: c0.h * k } }, w, h, lens) ? (lo = k) : (hi = k);
    }
    if (!best || lo > best.k + 0.02) best = { k: lo, x, y };
  }
  return { ...c0, x: best.x, y: best.y, w: c0.w * best.k, h: c0.h * best.k };
}
// Lens profile numbers for one focal length and aperture, interpolated from the Lensfun table.
export function lensModel(entry, exif, crop, w, h) {
  if (!entry) return null;
  const [name, lcrop, D, T, V] = entry,
    fl = exif?.fl || (D[0] || V[0] || T[0] || [50])[0];
  const near = (tab) => {
    const s = [...tab].sort((a, b) => a[0] - b[0]);
    let i = s.findIndex((r) => r[0] >= fl);
    if (i === 0) return s[0];
    if (i < 0) return s.at(-1);
    const a = s[i - 1],
      b = s[i],
      t = (fl - a[0]) / (b[0] - a[0] || 1);
    return a.length === b.length ? a.map((v, k) => v + (b[k] - v) * t) : b;
  };
  const o = { name },
    cf = crop || lcrop,
    short = Math.min(w, h),
    long = Math.max(w, h);
  if (D.length) {
    const d = near(D);
    o.dist = d.length === 4 ? { m: 1, a: d[1], b: d[2], c: d[3] } : { m: 2, a: d[1], b: d[2], c: 0 };
    o.dist.n = ((long / short) * lcrop) / cf;
  }
  if (T.length) {
    const t = near(T);
    o.ca = [t[1], t[2]];
  }
  if (V.length) {
    const fa = [...new Set(V.map((v) => v[0]))].sort((a, b) => Math.abs(a - fl) - Math.abs(b - fl))[0],
      ap = exif?.f || 5.6;
    const v = V.filter((v) => v[0] === fa).sort((a, b) => Math.abs(Math.log(a[1] / ap)) - Math.abs(Math.log(b[1] / ap)))[0];
    o.vig = v.slice(2);
  }
  return o;
}
