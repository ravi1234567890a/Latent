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
  if (p.gSkew) m = mul3([1, 0, 0, Math.tan((p.gSkew * Math.PI) / 180), 1, 0, 0, 0, 1], m); // uprights stay upright
  m = mul3([k * Math.sqrt(a), 0, 0, 0, k / Math.sqrt(a), 0, 0, 0, 1], m);
  return mul3([1, 0, p.gX / 100, 0, 1, p.gY / 100, 0, 0, 1], m);
}
const distortion = (l, q) => (l.m === 1 ? l.a * q ** 3 + l.b * q * q + l.c * q + 1 - l.a - l.b - l.c : 1 + l.a * q * q + l.b * q ** 4);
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
  const l = p.lensOn && lens?.dist ? lens.dist : null,
    amt = (p.lpDist ?? 100) / 100;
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
      k = 1 + (distortion(l, q) * (l.s || 1) - 1) * amt;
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
  // Source uv to the picture plane before perspective: where solvers and guides work, in half-long-edge units.
  const srcToPlane = (s, t) => {
    const X = ((s - 0.5) * w) / L,
      Y = ((t - 0.5) * h) / L,
      x = A[0] * X + A[2] * Y,
      y = A[1] * X + A[3] * Y,
      R = Math.hypot(x, y);
    if (R < 1e-6) return [x, y];
    let r = R;
    for (let i = 0; i < 20; i++) {
      const v = lensF(r, 0)[0],
        d = (lensF(r + 1e-4, 0)[0] - v) / 1e-4;
      const e = (v - R) / (Math.abs(d) > 0.05 ? d : 1);
      r = clamp(r - e, 0, 4);
      if (Math.abs(e) < 1e-7) break;
    }
    return [(x * r) / R, (y * r) / R];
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
  return { ow, oh, L, hm, A, man, proj, lens: l, toSrc, toOut, planeToSrc, srcToPlane, amt, outW: p.crop.w * ow, outH: p.crop.h * oh };
}
// Does a crop hold only picture? Returns a test that is quick to repeat for many crops of one photo.
function cropTester(p, w, h, lens) {
  const c = { ...p.crop },
    m = mapping({ ...p, crop: c }, w, h, lens),
    e = 3e-4,
    pts = [];
  for (let i = 0; i <= 12; i++) pts.push([i / 12, 0], [i / 12, 1], [0, i / 12], [1, i / 12]);
  const set = (q) => {
    c.x = q.x;
    c.y = q.y;
    c.w = q.w;
    c.h = q.h;
  };
  const inside = (q) => {
    set(q);
    return pts.every(([u, v]) => {
      const [a, b] = m.toSrc(u, v);
      return a >= -e && b >= -e && a <= 1 + e && b <= 1 + e;
    });
  };
  // How much of the photo a crop keeps, as a length (1 = all of it), and where its middle sits in the photo.
  inside.keeps = (q) => {
    set(q);
    const l = [];
    for (let i = 0; i < 6; i++) l.push([i / 6, 0]);
    for (let i = 0; i < 6; i++) l.push([1, i / 6]);
    for (let i = 6; i > 0; i--) l.push([i / 6, 1]);
    for (let i = 6; i > 0; i--) l.push([0, i / 6]);
    const s = l.map(([u, v]) => m.toSrc(u, v));
    let a = 0;
    for (let i = 0; i < s.length; i++) {
      const [x, y] = s[i],
        [X, Y] = s[(i + 1) % s.length];
      a += x * Y - X * y;
    }
    return [Math.sqrt(Math.abs(a) / 2), ...m.toSrc(0.5, 0.5)];
  };
  return inside;
}
export const cropInside = (p, w, h, lens) => cropTester(p, w, h, lens)(p.crop);
// The crop of the same shape that keeps the most of the photo without empty corners, close to where it was.
// most > 1 lets it grow past its own size. quick is for use while a finger is still moving.
export function constrainCrop(p, w, h, lens, most = 1, quick = false) {
  const c = p.crop,
    ok = cropTester(p, w, h, lens);
  if (most === 1 && ok(c)) return c;
  const at = (x, y, k) => ({ ...c, x, y, w: c.w * k, h: c.h * k });
  const size = (x, y) => {
    if (!ok(at(x, y, 0.03))) return 0;
    let lo = 0.03,
      hi = most;
    if (ok(at(x, y, hi))) return hi;
    for (let i = 0; i < (quick ? 9 : 12); i++) {
      const k = (lo + hi) / 2;
      ok(at(x, y, k)) ? (lo = k) : (hi = k);
    }
    return lo;
  };
  // Where the middle of the crop was in the photo, before anything was warped.
  const flat = mapping({ ...p, gVert: 0, gHorz: 0, gRot: 0, gSkew: 0, gAsp: 0, gScale: 100, gX: 0, gY: 0 }, w, h, lens).toSrc(0.5, 0.5);
  const score = (x, y) => {
    const k = size(x, y);
    if (!k) return 0;
    const [part, u, v] = ok.keeps(at(x, y, k));
    return part - 0.12 * Math.hypot(u - flat[0], v - flat[1]);
  };
  // A strong correction can leave the old middle outside the picture, so also start from the middle of what is left.
  const left = [];
  for (let i = -10; i <= 20; i++) for (let j = -10; j <= 20; j++) if (ok(at(i / 10, j / 10, 0.03))) left.push([i / 10, j / 10]);
  const mid = left.length && [0, 1].map((k) => left.reduce((a, q) => a + q[k], 0) / left.length);
  let best = { s: 0, x: c.x, y: c.y };
  for (const [x0, y0] of [[c.x, c.y], mid].filter(Boolean)) {
    let x = x0,
      y = y0,
      s = score(x, y);
    for (let st = 0.16; st > (quick ? 0.015 : 0.002); st /= 2)
      for (let moved = true, n = 0; moved && n < 12; n++) {
        moved = false;
        for (const [a, b] of [
          [st, 0],
          [-st, 0],
          [0, st],
          [0, -st],
          [st, st],
          [-st, st],
          [st, -st],
          [-st, -st],
        ]) {
          const t = score(x + a, y + b);
          if (t > s + 1e-5) {
            s = t;
            x += a;
            y += b;
            moved = true;
          }
        }
      }
    if (s > best.s) best = { s, x, y };
  }
  return at(best.x, best.y, size(best.x, best.y) || 0.03);
}
// Fit the crop after the photo was turned or warped. crop.o remembers the crop the person chose, so it grows back
// as soon as there is room again.
export function refit(p, w, h, lens, quick) {
  const { o, ...now } = p.crop,
    want = o ? { ...now, x: o[0], y: o[1], w: o[2], h: o[3] } : now,
    got = constrainCrop({ ...p, crop: want }, w, h, lens);
  return got.w > want.w - 1e-4 && got.x === want.x && got.y === want.y ? want : { ...got, o: [want.x, want.y, want.w, want.h] };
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
    // Some corrections pull the edges inwards. Zoom in just enough that no empty border shows.
    let most = 1;
    for (let i = 0; i <= 24; i++) {
      const x = long,
        y = short,
        t = i / 24;
      for (const r of [Math.hypot(x, y * t), Math.hypot(x * t, y)]) most = Math.max(most, distortion(o.dist, (r / long) * o.dist.n));
    }
    o.dist.s = 1 / most;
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
