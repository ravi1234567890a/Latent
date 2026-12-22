// Straightening and squaring up buildings, from lines found in the photo or drawn by hand.
//
// Points here are in the picture plane: origin at the centre, 1 = half the long edge, lens distortion already removed.
// Lines that are parallel in the scene meet at one vanishing point. A point (r, k) stands for "verticals meet along the
// direction r radians from straight down, and k is how close they meet": k = 0 means they are parallel already.
import { vec3, warpMatrix } from './geometry.js';
import { clamp } from './util.js';

const RAD = Math.PI / 180,
  SIGMA = 0.9 * RAD, // how far off a line may point and still count
  KMAX = 0.9;

export function toSegment([x1, y1, x2, y2], kind) {
  const dx = x2 - x1,
    dy = y2 - y1,
    len = Math.hypot(dx, dy) || 1e-9;
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, dx: dx / len, dy: dy / len, len, kind };
}
// Sine of the angle between a segment and the direction from its middle to the vanishing point.
const off = (s, X, Y, k) => {
  const a = X + k * s.x,
    b = Y + k * s.y;
  return (s.dx * b - s.dy * a) / (Math.hypot(a, b) || 1e-9);
};
const offV = (s, r, k) => off(s, Math.sin(r), Math.cos(r), k);
const offH = (s, r, k) => off(s, Math.cos(r), -Math.sin(r), k);

// Turn the two vanishing points into slider values. f is the focal length in half-long-edge units.
function toSliders(rv, kv, rh, kh, f) {
  const d = -Math.cos(rv - rh),
    h = (-Math.sin(rh) * kv - Math.cos(rv) * kh) / d,
    v = (Math.sin(rv) * kh - Math.cos(rh) * kv) / d,
    q = rh - rv;
  const p = { gRot: rv / RAD, gVert: (v / 0.55) * 100, gHorz: (h / 0.55) * 100, gSkew: q / RAD, gAsp: 0, gScale: 100, gX: 0, gY: 0 };
  // Tilting a camera also squashes what it sees. Compare with a true camera turn to restore the proportions.
  const unit = (a) => {
    const l = Math.hypot(...a);
    return a.map((t) => t / l);
  };
  const Y = unit([Math.sin(rv), Math.cos(rv), -kv * f]),
    X0 = unit([Math.cos(rh), -Math.sin(rh), -kh * f]),
    dot = X0[0] * Y[0] + X0[1] * Y[1] + X0[2] * Y[2],
    X = unit(X0.map((t, i) => t - dot * Y[i])),
    Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
  const cam = (x, y) => {
    const e = [x, y, f],
      a = X[0] * e[0] + X[1] * e[1] + X[2] * e[2],
      b = Y[0] * e[0] + Y[1] * e[1] + Y[2] * e[2],
      c = Z[0] * e[0] + Z[1] * e[1] + Z[2] * e[2];
    return [a / c, b / c];
  };
  const M = warpMatrix(p),
    e = 0.05;
  const size = (g) => {
    const l = g(-e, 0),
      r = g(e, 0),
      t = g(0, -e),
      b = g(0, e);
    return [Math.hypot(r[0] - l[0], t[0] - b[0]), Math.hypot(r[1] - l[1], b[1] - t[1])];
  };
  const [ax, ay] = size((x, y) => vec3(M, x, y)),
    [bx, by] = size(cam);
  p.gAsp = 200 * Math.log((bx * ay) / (by * ax));
  return p;
}
const round = (p) => {
  const lim = { gRot: [15, 10], gVert: [100, 1], gHorz: [100, 1], gSkew: [30, 10], gAsp: [100, 1] },
    o = {};
  for (const k in lim) o[k] = clamp(Math.round(p[k] * lim[k][1]) / lim[k][1], -lim[k][0], lim[k][0]) + 0;
  return o;
};

// Best vanishing point for one family of lines, as a table over direction and closeness.
const RS = 1 * RAD,
  RN = 18,
  KS = 0.03,
  KN = Math.round(KMAX / KS);
function table(seg, offset) {
  const nk = 2 * KN + 1,
    t = new Float32Array((2 * RN + 1) * nk),
    s2 = 1 / (1.4 * SIGMA) ** 2;
  for (let i = -RN; i <= RN; i++)
    for (let j = -KN; j <= KN; j++) {
      let s = 0;
      for (const q of seg) {
        const o = offset(q, i * RS, j * KS),
          e = o * o * s2;
        if (e < 6) s += q.len * Math.exp(-e);
      }
      t[(i + RN) * nk + j + KN] = s;
    }
  return (r, k) => {
    const i = Math.round(r / RS) + RN,
      j = Math.round(k / KS) + KN;
    return i < 0 || i > 2 * RN || j < 0 || j >= nk ? 0 : t[i * nk + j];
  };
}
const support = (seg, offset, r, k) => {
  const on = seg.filter((q) => Math.abs(offset(q, r, k)) < 1.6 * SIGMA),
    len = on.reduce((t, q) => t + q.len, 0);
  const spread = (k) => {
    const a = on.reduce((t, q) => t + q[k] * q.len, 0) / (len || 1);
    return Math.sqrt(on.reduce((t, q) => t + q.len * (q[k] - a) ** 2, 0) / (len || 1));
  };
  return { len, n: on.length, wide: spread('x'), tall: spread('y') };
};
// Settle on the exact answer with small steps in every free direction.
function climb(x, steps, score) {
  let best = score(x);
  for (let z = 0; z < 9; z++) {
    for (let it = 0; it < 24; it++) {
      let moved = false;
      for (let i = 0; i < x.length; i++)
        for (const d of [1, -1]) {
          if (!steps[i]) continue;
          const y = [...x];
          y[i] += (d * steps[i]) / 2 ** z;
          const s = score(y);
          if (s > best + 1e-12) {
            best = s;
            x = y;
            moved = true;
          }
        }
      if (!moved) break;
    }
  }
  return x;
}

// segs: from toSegment. mode: level | vertical | auto | full. Returns slider values, or null when there is nothing to go by.
export function solveAuto(segs, mode, f = 1.9) {
  const seg = segs
    .filter((s) => s.len > 0.03)
    .sort((a, b) => b.len - a.len)
    .slice(0, 320);
  const steep = seg.filter((s) => Math.abs(s.dy) > Math.sin(40 * RAD)),
    flat = seg.filter((s) => Math.abs(s.dx) > Math.sin(48 * RAD));
  const V = table(steep, offV),
    H = table(flat, offH);
  const prior = (r, k) => Math.exp(-((r / (13 * RAD)) ** 2) - (k / 0.75) ** 2),
    skew = (kv, kh) => Math.asin(clamp(f * f * kv * kh, -0.5, 0.5));
  // Strongest pair of vanishing points that one camera could have produced.
  let best = { s: 0 };
  for (let i = -RN; i <= RN; i++)
    for (let j = -KN; j <= KN; j++) {
      const r = i * RS,
        kv = j * KS,
        a = V(r, kv) * prior(r, kv);
      if (a < best.s * 0.25) continue;
      for (let m = -KN; m <= KN; m++) {
        const kh = m * KS,
          s = a + 0.8 * H(r + skew(kv, kh), kh) * Math.exp(-((r / (13 * RAD)) ** 2) - (kh / (mode === 'full' ? 0.9 : 0.4)) ** 2);
        if (s > best.s) best = { s, r, kv, kh };
      }
    }
  if (!best.s) return null;
  const g = (o) => Math.exp(-((o / SIGMA) ** 2));
  const joint = ([r, kv, kh]) => {
    const rh = r + skew(kv, kh);
    let s = 0;
    for (const q of steep) s += q.len * g(offV(q, r, kv));
    for (const q of flat) s += 0.8 * q.len * g(offH(q, rh, kh));
    return s * Math.exp(-0.15 * (r * r * 8 + kv * kv + kh * kh));
  };
  let [r, kv, kh] = climb([best.r, best.kv, best.kh], [RS / 2, KS / 2, KS / 2], joint);
  // The focal length may be missing or wrong, for example after an earlier crop. Full then trusts the level lines alone.
  let rh = r + skew(kv, kh);
  if (mode === 'full') {
    let top = { s: 0 };
    for (let i = -RN; i <= RN; i++)
      for (let m = -KN; m <= KN; m++) {
        const s = H(i * RS, m * KS);
        if (s > top.s && Math.abs(i * RS - r) < 24 * RAD) top = { s, rh: i * RS, kh: m * KS };
      }
    if (top.s > 1.6 * support(flat, offH, rh, kh).len)
      [rh, kh] = climb([top.rh, top.kh], [RS / 2, KS / 2], ([a, b]) => flat.reduce((t, q) => t + q.len * g(offH(q, a, b)), 0));
  }
  const sv = support(steep, offV, r, kv),
    sh = support(flat, offH, rh, kh),
    tv = steep.reduce((a, s) => a + s.len, 0),
    th = flat.reduce((a, s) => a + s.len, 0);
  // Enough lines must agree, in enough of the picture, or the answer is noise from rocks, waves and clouds.
  const h0 = support(flat, offH, r, 0);
  const okV = sv.n >= 6 && sv.len > 0.8 && sv.len > 0.3 * tv && sv.wide > 0.12,
    okH = sh.n >= 8 && sh.len > 1.2 && sh.len > 0.3 * th && sh.tall > 0.1 && sh.len > 1.3 * h0.len;
  if (!okV) return horizon(flat, th);
  if (!okH || mode === 'vertical') kh = 0;
  if (mode === 'level') return round(toSliders(r, 0, r, 0, f));
  if (mode === 'auto') {
    // Strong corrections stretch the picture, so Auto stops short of the full amount.
    const ease = (k, lim) => (Math.abs(k) < lim ? k : Math.sign(k) * (lim + (Math.abs(k) - lim) * 0.4));
    kv = ease(kv, 0.4);
    if (Math.abs(kh) > 0.2 || sh.len < 0.45 * th || sh.wide < 0.25) kh = 0;
  }
  if (mode !== 'full' || !kh) rh = r + skew(kv, kh);
  return { ...round(toSliders(r, kv, rh, kh, f)), lines: sv.n + (kh ? sh.n : 0) };
}
// A horizon or other long level line.
function horizon(flat, total) {
  let best = { s: 0 };
  for (let d = -12; d <= 12; d += 0.1) {
    let s = 0;
    for (const q of flat) s += q.len * Math.exp(-((offH(q, d * RAD, 0) / (0.5 * RAD)) ** 2));
    s *= Math.exp(-((d / 10) ** 2));
    if (s > best.s) best = { s, d };
  }
  if (!best.s) return null;
  const on = flat.filter((q) => Math.abs(offH(q, best.d * RAD, 0)) < 0.8 * RAD),
    len = on.reduce((a, q) => a + q.len, 0),
    lo = Math.min(...on.map((q) => q.x - (Math.abs(q.dx) * q.len) / 2)),
    hi = Math.max(...on.map((q) => q.x + (Math.abs(q.dx) * q.len) / 2));
  if (len < 0.5 || len < 0.3 * total || hi - lo < 0.7) return null;
  return { ...round(toSliders(best.d * RAD, 0, best.d * RAD, 0, 1.9)), lines: on.length };
}

// Lines drawn by hand are trusted completely. kind 'v' should end up upright, 'h' level.
export function solveGuided(segs, f = 1.9) {
  const v = segs.filter((s) => s.kind === 'v'),
    h = segs.filter((s) => s.kind === 'h');
  if (!v.length && !h.length) return null;
  const err = (list, offset, r, k) => list.reduce((a, s) => a + offset(s, r, k) ** 2, 0),
    lean = (s, up) =>
      up ? Math.atan2(s.dx * Math.sign(s.dy || 1), Math.abs(s.dy)) : Math.atan2(-s.dy * Math.sign(s.dx || 1), Math.abs(s.dx));
  const point = (list, offset, up) => {
    let r = list.reduce((a, s) => a + lean(s, up), 0) / (list.length || 1),
      k = 0;
    if (list.length > 1) [r, k] = climb([r, 0], [2 * RAD, 0.1], ([a, b]) => -err(list, offset, a, clamp(b, -1.4, 1.4)) - 1e-9 * b * b);
    return [r, clamp(k, -1.4, 1.4)];
  };
  const skew = (a, b) => Math.asin(clamp(f * f * a * b, -0.5, 0.5));
  let [rv, kv] = point(v, offV, true),
    [rh, kh] = point(h, offH, false);
  // With one line of a kind, turn the camera just enough to make that line true as well.
  const one = (s, offset, at) => {
    let b = { e: 1e9, k: 0 };
    for (let k = -KMAX; k <= KMAX; k += 0.005) {
      const e = offset(s, at(k), k) ** 2 + 2e-5 * k * k;
      if (e < b.e) b = { e, k };
    }
    return b.k;
  };
  if (!v.length) {
    rv = rh;
    kv = 0;
  } else if (!h.length) {
    rh = rv;
    kh = 0;
  } else if (h.length === 1) {
    kh = one(h[0], offH, (k) => rv + skew(kv, k));
    rh = rv + skew(kv, kh);
  } else if (v.length === 1) {
    kv = one(v[0], offV, (k) => rh - skew(k, kh));
    rv = rh - skew(kv, kh);
  }
  return round(toSliders(rv, kv, rh, kh, f));
}

// How far a segment ends up from upright or level after a correction, in degrees. Used by the tests.
export function residual(seg, p) {
  const M = warpMatrix({ gScale: 100, gX: 0, gY: 0, ...p }),
    a = vec3(M, seg.x - (seg.dx * seg.len) / 2, seg.y - (seg.dy * seg.len) / 2),
    b = vec3(M, seg.x + (seg.dx * seg.len) / 2, seg.y + (seg.dy * seg.len) / 2),
    t = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) / RAD;
  return seg.kind === 'v' ? Math.abs(t - 90) : Math.min(t, 180 - t);
}
// Focal length in half-long-edge units, from the photo's camera data where it has any.
export function focalOf(exif, cropFactor) {
  const mm = exif?.fl;
  if (!mm) return 1.9;
  if (cropFactor) return clamp((mm * cropFactor) / 18, 0.6, 12);
  return mm < 10 ? 1.45 : clamp((mm * 1.3) / 18, 0.6, 12); // phones and unknown cameras
}
