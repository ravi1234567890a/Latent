// Panorama stitching: finds where the camera pointed in each photo, then warps and blends at full size.
// The same file is the page's side (stitch) and the worker that does the heavy work.

// ---------- small math ----------
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mul = (a, b) => {
  const o = new Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
};
const app = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const tr = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const inv = (m) => {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    k = 1 / (a * A + b * B + c * C);
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v * k);
};
// Rotation from a small turn around an axis.
const turn = ([x, y, z]) => {
  const t = Math.hypot(x, y, z);
  if (t < 1e-12) return I3;
  const a = x / t,
    b = y / t,
    c = z / t,
    s = Math.sin(t),
    k = 1 - Math.cos(t);
  return [
    1 - k * (b * b + c * c),
    k * a * b - s * c,
    k * a * c + s * b,
    k * a * b + s * c,
    1 - k * (a * a + c * c),
    k * b * c - s * a,
    k * a * c - s * b,
    k * b * c + s * a,
    1 - k * (a * a + b * b),
  ];
};
// Eigenvectors of a symmetric matrix (rows of rows), smallest value first.
function eigen(A) {
  const n = A.length,
    V = A.map((_, i) => A.map((_, j) => +(i === j)));
  A = A.map((r) => [...r]);
  for (let s = 0; s < 40; s++) {
    let off = 0;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        off += A[p][q] ** 2;
        if (Math.abs(A[p][q]) < 1e-18) continue;
        const h = (A[q][q] - A[p][p]) / (2 * A[p][q]),
          t = (h >= 0 ? 1 : -1) / (Math.abs(h) + Math.sqrt(h * h + 1)),
          c = 1 / Math.sqrt(t * t + 1),
          d = t * c;
        for (let k = 0; k < n; k++) {
          const a = A[k][p],
            b = A[k][q];
          A[k][p] = c * a - d * b;
          A[k][q] = d * a + c * b;
        }
        for (let k = 0; k < n; k++) {
          const a = A[p][k],
            b = A[q][k];
          A[p][k] = c * a - d * b;
          A[q][k] = d * a + c * b;
        }
        for (let k = 0; k < n; k++) {
          const a = V[k][p],
            b = V[k][q];
          V[k][p] = c * a - d * b;
          V[k][q] = d * a + c * b;
        }
      }
    if (off < 1e-24) break;
  }
  return A.map((r, i) => ({ l: r[i], v: V.map((x) => x[i]) })).sort((a, b) => a.l - b.l);
}
// Best rotation taking directions b onto directions a (Horn's method).
function rotation(a, b) {
  const S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < a.length; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) S[j * 3 + k] += b[i][j] * a[i][k];
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = S,
    [w, x, y, z] = eigen([
      [xx + yy + zz, yz - zy, zx - xz, xy - yx],
      [yz - zy, xx - yy - zz, xy + yx, zx + xz],
      [zx - xz, xy + yx, yy - xx - zz, yz + zy],
      [xy - yx, zx + xz, yz + zy, zz - xx - yy],
    ])[3].v;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ];
}
// Solves A x = b for a symmetric positive matrix.
function solve(A, b) {
  const n = b.length,
    L = A.map((r) => [...r]),
    x = [...b];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = L[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) return null;
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= L[i][k] * x[k];
    x[i] /= L[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k][i] * x[k];
    x[i] /= L[i][i];
  }
  return x;
}

// ---------- where each camera pointed ----------
// Positions are measured from the middle of a photo, in units of its long side. A photo has a focal length f (same units),
// a rotation R, and one lens bend k shared by all.
const ray = (p, f, k) => {
  const s = 1 + k * (p[0] * p[0] + p[1] * p[1]);
  return [p[0] * s, p[1] * s, f];
};
// pairs: [{i, j, a: [[x, y]...], b: [[x, y]...]}] with a in photo i and b in photo j. focal: known focal length, or none.
export function solveCameras(n, pairs, focal, refine) {
  const PX = 1000; // errors are reported as if photos were 1000 px long
  const fit = (e, f) => {
    let A = e.a.map((p) => unit(ray(p, f, 0))),
      B = e.b.map((p) => unit(ray(p, f, 0))),
      R = rotation(A, B),
      er;
    for (let t = 0; t < 4; t++) {
      er = A.map((a, i) => Math.hypot(...app(R, B[i]).map((v, j) => v - a[j])) * f * PX);
      const lim = Math.max(3, [...er].sort((x, y) => x - y)[er.length >> 1] * 2.5),
        ok = er.map((v) => v < lim);
      if (ok.filter(Boolean).length < 6) break;
      R = rotation(
        A.filter((_, i) => ok[i]),
        B.filter((_, i) => ok[i]),
      );
    }
    return { R, med: [...er].sort((x, y) => x - y)[er.length >> 1] };
  };
  let f0 = focal;
  if (!f0) {
    let best = 1e9;
    for (let f = 0.4; f < 6; f *= 1.12) {
      const v = pairs.reduce((s, e) => s + Math.min(20, fit(e, f).med) * Math.sqrt(e.a.length), 0);
      if (v < best) {
        best = v;
        f0 = f;
      }
    }
  }
  const sorted = [...pairs].sort((a, b) => b.a.length - a.a.length),
    link = sorted.map((e) => ({ ...e, ...fit(e, f0) }));
  // Grow from the best connected photo, along the pairs with most matches.
  const deg = Array(n).fill(0);
  for (const e of link) {
    deg[e.i] += e.a.length;
    deg[e.j] += e.a.length;
  }
  const cam = Array(n).fill(null);
  cam[deg.indexOf(Math.max(...deg))] = { R: I3, f: f0 };
  let k = 0;
  const P = () => cam.flatMap((c, i) => (c ? [i] : []));
  const bundle = (rounds, free, huber) => {
    const id = P(),
      at = new Map(id.map((v, i) => [v, i])),
      one = 3 * id.length, // one focal length for all, then the lens bend
      m = one + 2,
      use = link.filter((e) => at.has(e.i) && at.has(e.j));
    const errs = (e, A, B, k) => {
      const M = mul(tr(A.R), B.R),
        N = tr(M),
        o = new Float64Array(e.a.length * 4);
      for (let q = 0; q < e.a.length; q++) {
        const a = ray(e.a[q], A.f, k),
          b = ray(e.b[q], B.f, k),
          u = app(M, b),
          v = app(N, a);
        o[q * 4] = (u[0] / u[2]) * A.f - a[0];
        o[q * 4 + 1] = (u[1] / u[2]) * A.f - a[1];
        o[q * 4 + 2] = (v[0] / v[2]) * B.f - b[0];
        o[q * 4 + 3] = (v[1] / v[2]) * B.f - b[1];
      }
      return o;
    };
    const cost = (cs, k) => {
      let s = 0;
      for (const e of use) {
        const r = errs(e, cs[e.i], cs[e.j], k);
        for (let q = 0; q < r.length; q += 2) {
          const d = Math.hypot(r[q], r[q + 1]) * PX;
          s += d < huber ? d * d : 2 * huber * d - huber * huber;
        }
      }
      return s;
    };
    let lam = 1e-3,
      c0 = cost(cam, k);
    for (let it = 0; it < rounds; it++) {
      const A = Array.from({ length: m }, () => new Float64Array(m)),
        g = new Float64Array(m),
        h = 1e-6;
      for (const e of use) {
        const r = errs(e, cam[e.i], cam[e.j], k),
          J = [],
          idx = [];
        const add = (i, v) => {
          idx.push(i);
          J.push(v.map((x, q) => (x - r[q]) / h));
        };
        for (const [who, z] of [
          [e.i, 0],
          [e.j, 1],
        ])
          for (let t = 0; t < 3; t++) {
            const d = [0, 0, 0];
            d[t] = h;
            const c = { ...cam[who], R: mul(cam[who].R, turn(d)) };
            add(at.get(who) * 3 + t, z ? errs(e, cam[e.i], c, k) : errs(e, c, cam[e.j], k));
          }
        if (free) {
          add(one, errs(e, { ...cam[e.i], f: cam[e.i].f + h }, { ...cam[e.j], f: cam[e.j].f + h }, k));
          add(one + 1, errs(e, cam[e.i], cam[e.j], k + h));
        }
        for (let q = 0; q < r.length; q += 2) {
          const d = Math.hypot(r[q], r[q + 1]) * PX,
            w = d < huber ? 1 : huber / d;
          for (let x = 0; x < idx.length; x++) {
            g[idx[x]] -= w * (J[x][q] * r[q] + J[x][q + 1] * r[q + 1]);
            for (let y = 0; y <= x; y++) {
              const v = w * (J[x][q] * J[y][q] + J[x][q + 1] * J[y][q + 1]);
              A[idx[x]][idx[y]] += v;
              if (x !== y) A[idx[y]][idx[x]] += v;
            }
          }
        }
      }
      // Focal length and lens bend hold still unless the photos say otherwise.
      const cnt = use.reduce((s, e) => s + e.a.length, 0);
      A[one][one] += cnt * 1e-5;
      g[one] += cnt * 1e-5 * (f0 - cam[id[0]].f);
      A[one + 1][one + 1] += cnt * 1e-5;
      g[one + 1] -= cnt * 1e-5 * k;
      let ok = false;
      for (let t = 0; t < 8 && !ok; t++) {
        const M = A.map((r, i) => {
          const o = [...r];
          o[i] += lam * r[i] + 1e-9;
          return o;
        });
        const x = solve(M, [...g]);
        if (!x) {
          lam *= 10;
          continue;
        }
        const next = cam.map((c, i) => (c ? { R: mul(c.R, turn(x.slice(at.get(i) * 3, at.get(i) * 3 + 3))), f: c.f + x[one] } : null)),
          k2 = k + x[one + 1],
          c1 = next[id[0]].f > 0.2 && Math.abs(k2) < 0.6 ? cost(next, k2) : Infinity;
        if (c1 < c0) {
          ok = true;
          next.forEach((c, i) => (cam[i] = c));
          k = k2;
          lam /= 8;
          if (c0 - c1 < c0 * 1e-6) it = rounds;
          c0 = c1;
        } else lam *= 8;
      }
      if (!ok) break;
    }
    const all = [];
    for (const e of use) {
      const r = errs(e, cam[e.i], cam[e.j], k);
      for (let q = 0; q < r.length; q += 4) all.push(Math.hypot(r[q], r[q + 1]) * PX);
    }
    return all.sort((a, b) => a - b);
  };
  let more = true;
  while (more) {
    more = false;
    for (const e of link) {
      if (!!cam[e.i] === !!cam[e.j]) continue;
      if (cam[e.i]) cam[e.j] = { R: mul(cam[e.i].R, e.R), f: cam[e.i].f };
      else cam[e.i] = { R: mul(cam[e.j].R, tr(e.R)), f: cam[e.j].f };
      more = true;
      break;
    }
    if (more && P().length > 2) bundle(4, false, 8);
  }
  bundle(30, true, 10);
  let er = bundle(30, true, 2.5);
  if (refine && er.filter((v) => v < 4).length > er.length * 0.5)
    for (let t = 0; t < 2; t++) {
      const better = refine(cam, k);
      const seen = new Set([0]); // still one connected set?
      const id = P();
      for (let go = true; go; ) {
        go = false;
        for (const e of better) {
          const a = id.indexOf(e.i),
            b = id.indexOf(e.j);
          if (seen.has(a) !== seen.has(b)) {
            seen.add(a).add(b);
            go = true;
          }
        }
      }
      if (seen.size < id.length) break;
      link.length = 0;
      link.push(...better);
      er = bundle(30, true, 0.6);
    }
  return { cam, k, error: er[er.length >> 1] ?? 99, good: er.filter((v) => v < 4).length / (er.length || 1) };
}
// Measures matches again to a fraction of a pixel: corners of one photo are looked up in the next through the cameras found so far.
function refiner(small, ax, ay) {
  const G = small.map(({ width: w, height: h, data: d }) => {
    const a = new Float32Array(w * h),
      b = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        b[i] =
          (4 * a[i] + 2 * (a[i - 1] + a[i + 1] + a[i - w] + a[i + w]) + a[i - w - 1] + a[i - w + 1] + a[i + w - 1] + a[i + w + 1]) / 16;
      }
    return { a: b, w, h, L: Math.max(w, h) };
  });
  // The strongest corner of each part of a photo.
  const spots = G.map(({ a, w, h }) => {
    const o = [],
      st = Math.round(w / 34);
    for (let Y = 10; Y + st < h - 10; Y += st)
      for (let X = 10; X + st < w - 10; X += st) {
        let best = 60,
          at = null;
        for (let y = Y; y < Y + st; y += 2)
          for (let x = X; x < X + st; x += 2) {
            let xx = 0,
              yy = 0,
              xy = 0;
            for (let v = -3; v <= 3; v += 2)
              for (let u = -3; u <= 3; u += 2) {
                const i = (y + v) * w + x + u,
                  p = a[i + 1] - a[i - 1],
                  q = a[i + w] - a[i - w];
                xx += p * p;
                yy += q * q;
                xy += p * q;
              }
            const e = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
            if (e > best) {
              best = e;
              at = [x, y];
            }
          }
        if (at) o.push(at);
      }
    return o;
  });
  const read = (g, x, y) => {
    const a = x | 0,
      b = y | 0,
      p = x - a,
      q = y - b,
      i = b * g.w + a;
    return (g.a[i] * (1 - p) + g.a[i + 1] * p) * (1 - q) + (g.a[i + g.w] * (1 - p) + g.a[i + g.w + 1] * p) * q;
  };
  // Looks up the corners of photo i in photo j. look(x, y) sets o to the expected place in j, or returns false.
  const track = (i, j, look, o) => {
    const A = G[i],
      B = G[j],
      r = 7,
      m = (2 * r + 1) ** 2,
      a = [],
      b = [];
    for (const [x, y] of spots[i]) {
      if (!look(x, y)) continue;
      const mid = [...o],
        T = new Float32Array(m);
      let ok = true,
        ms = 0;
      for (let v = -r, n = 0; v <= r && ok; v++)
        for (let u = -r; u <= r; u++, n++) {
          if (!look(x + u, y + v)) {
            ok = false;
            break;
          }
          ms += T[n] = read(B, o[0], o[1]);
        }
      if (!ok) continue;
      ms /= m;
      let dx = 0,
        dy = 0,
        like = 0;
      for (let t = 0; t < 12; t++) {
        const V = new Float32Array(m),
          gx = new Float32Array(m),
          gy = new Float32Array(m);
        let s = 0,
          vv = 0,
          tt = 0,
          vt = 0;
        for (let v = -r, n = 0; v <= r; v++)
          for (let u = -r; u <= r; u++, n++) {
            const X = x + u + dx,
              Y = y + v + dy;
            s += V[n] = read(A, X, Y);
            gx[n] = read(A, X + 0.5, Y) - read(A, X - 0.5, Y) || 0;
            gy[n] = read(A, X, Y + 0.5) - read(A, X, Y - 0.5) || 0;
          }
        s /= m;
        for (let n = 0; n < m; n++) {
          vv += (V[n] - s) ** 2;
          tt += (T[n] - ms) ** 2;
          vt += (V[n] - s) * (T[n] - ms);
        }
        like = vt / Math.sqrt(vv * tt || 1);
        const g = Math.sqrt(vv / (tt || 1)); // brightness may differ
        let xx = 0,
          yy = 0,
          xy = 0,
          ex = 0,
          ey = 0;
        for (let n = 0; n < m; n++) {
          const e = (T[n] - ms) * g - (V[n] - s);
          xx += gx[n] * gx[n];
          yy += gy[n] * gy[n];
          xy += gx[n] * gy[n];
          ex += gx[n] * e;
          ey += gy[n] * e;
        }
        const D = xx * yy - xy * xy;
        if (D < 1e-3) break;
        const p = (yy * ex - xy * ey) / D,
          q = (xx * ey - xy * ex) / D;
        dx += p;
        dy += q;
        if (!(Math.hypot(dx, dy) < 9) || x + dx < r + 2 || y + dy < r + 2 || x + dx > A.w - r - 3 || y + dy > A.h - r - 3) {
          like = 0;
          break;
        }
        if (Math.hypot(p, q) < 0.01) break;
      }
      if (like < 0.9) continue;
      a.push([(x + dx + 0.5 - A.w / 2) / A.L, (y + dy + 0.5 - A.h / 2) / A.L]);
      b.push([(mid[0] + 0.5 - B.w / 2) / B.L, (mid[1] + 0.5 - B.h / 2) / B.L]);
    }
    return { i, j, a, b };
  };
  return Object.assign(
    (cam, k) => {
      const out = [];
      for (let i = 0; i < G.length; i++)
        for (let j = 0; j < G.length; j++) {
          if (i === j || !cam[i] || !cam[j]) continue;
          const A = G[i],
            B = G[j],
            to = place(cam[j], k, [ax[j], ay[j]]),
            o = [0, 0];
          const look = (x, y) => {
            const p = [(x + 0.5 - A.w / 2) / A.L, (y + 0.5 - A.h / 2) / A.L];
            if (!to(app(cam[i].R, ray(p, cam[i].f, k)), o)) return false;
            o[0] = o[0] * B.w - 0.5;
            o[1] = o[1] * B.h - 0.5;
            return o[0] > 1 && o[1] > 1 && o[0] < B.w - 2 && o[1] < B.h - 2;
          };
          const t = track(i, j, look, o);
          if (t.a.length >= 8) out.push(t);
        }
      return out;
    },
    { track, G },
  );
}
// Lines photos of the same view up with photo ref. small: ImageData about 1000 px long. first[i]: rough 3x3 match from ref to photo i, or null.
// Gives, per photo, a 3x3 map from ref to it, with positions counted from the middle in units of the long side.
export function alignFlat(small, ref, first) {
  const R = refiner(small, [], []),
    A = R.G[ref];
  return small.map((_, i) => {
    if (i === ref) return { H: I3, n: 1e4, error: 0 };
    const B = R.G[i],
      toPx = (g) => [g.L, 0, g.w / 2 - 0.5, 0, g.L, g.h / 2 - 0.5, 0, 0, 1],
      start = [I3];
    if (first[i]) start.push(mul(inv(toPx(B)), mul(first[i], toPx(A))));
    let best = null;
    for (let H of start) {
      let res = null;
      for (let round = 0; round < 3; round++) {
        const o = [0, 0],
          t = R.track(
            ref,
            i,
            (x, y) => {
              const p = app(H, [(x + 0.5 - A.w / 2) / A.L, (y + 0.5 - A.h / 2) / A.L, 1]);
              o[0] = (p[0] / p[2]) * B.L + B.w / 2 - 0.5;
              o[1] = (p[1] / p[2]) * B.L + B.h / 2 - 0.5;
              return o[0] > 1 && o[1] > 1 && o[0] < B.w - 2 && o[1] < B.h - 2;
            },
            o,
          );
        if (t.a.length < 10) break;
        // least squares, with moving things losing their say
        const off = (M) =>
          t.a.map((p, q) => {
            const v = app(M, [p[0], p[1], 1]);
            return Math.hypot(v[0] / v[2] - t.b[q][0], v[1] / v[2] - t.b[q][1]) * B.L;
          });
        let e = off(H);
        for (let it = 0; it < 12; it++) {
          const lim = Math.max(0.3, [...e].sort((x, y) => x - y)[e.length >> 1] * 1.5),
            N = Array.from({ length: 8 }, () => new Array(8).fill(0)),
            g = new Array(8).fill(0);
          t.a.forEach(([x, y], q) => {
            const [u, v] = t.b[q],
              w = 1 / (1 + (e[q] / lim) ** 2) ** 2;
            for (const [row, val] of [
              [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
              [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
            ])
              for (let c = 0; c < 8; c++) {
                g[c] += w * row[c] * val;
                for (let d = 0; d < 8; d++) N[c][d] += w * row[c] * row[d];
              }
          });
          for (let c = 0; c < 8; c++) {
            // few matches must not twist the picture
            const still = 1e-3 + (c > 5 ? 0.02 : 0);
            N[c][c] += still;
            g[c] += still * I3[c];
          }
          const h = solve(N, g);
          if (!h) break;
          H = [...h, 1];
          e = off(H);
        }
        const near = e.filter((v) => v < 1.5).length;
        res = { H, n: near, share: near / e.length, error: [...e].sort((x, y) => x - y)[e.length >> 1] };
      }
      if (!res || res.n < 10 || res.share < 0.4) continue;
      // a sane match moves no corner far
      const far = Math.max(
        ...[
          [-0.5, -0.4],
          [0.5, -0.4],
          [-0.5, 0.4],
          [0.5, 0.4],
        ].map(([x, y]) => {
          const v = app(res.H, [x, y, 1]);
          return Math.hypot(v[0] / v[2] - x, v[1] / v[2] - y);
        }),
      );
      if (far < 0.2 && (!best || res.n > best.n)) best = res;
    }
    return best;
  });
}
// Turns everything so the horizon is level and the middle of the view is straight ahead.
export function level(cam) {
  const cs = cam.filter(Boolean),
    X = cs.map((c) => app(c.R, [1, 0, 0])),
    Y = unit(cs.map((c) => app(c.R, [0, 1, 0])).reduce((s, v) => s.map((x, i) => x + v[i]), [0, 0, 0])),
    M = [0, 1, 2].map((a) => [0, 1, 2].map((b) => X.reduce((s, x) => s + x[a] * x[b], 0) / X.length - 0.05 * Y[a] * Y[b]));
  let d = eigen(M)[0].v;
  if (dot(d, Y) < 0) d = d.map((v) => -v);
  let z = cs.map((c) => app(c.R, [0, 0, 1])).reduce((s, v) => s.map((x, i) => x + v[i]), [0, 0, 0]);
  if (Math.hypot(...z) < 0.2 * cs.length) z = app(cs[cs.length >> 1].R, [0, 0, 1]);
  const flat = z.map((v, i) => v - d[i] * dot(z, d)),
    pitch = Math.atan2(dot(unit(z), d), Math.hypot(...flat) / Math.hypot(...z)),
    f = unit(flat),
    x = cross(d, f),
    W = [...x, ...d, ...f];
  return { cam: cam.map((c) => c && { ...c, R: mul(W, c.R) }), pitch };
}

// ---------- shapes ----------
// Each takes a position on the flat result (in focal lengths) to a direction, x right, y down, z ahead.
const SHAPES = {
  spherical: (x, y) => [Math.sin(x) * Math.cos(y), Math.sin(y), Math.cos(x) * Math.cos(y)],
  cylindrical: (x, y) => [Math.sin(x), y, Math.cos(x)],
  perspective: (x, y) => [x, y, 1],
};
const RANGE = { spherical: [Math.PI, Math.PI / 2], cylindrical: [Math.PI, 3], perspective: [3.2, 3.2] };
// Position in a photo (0 to 1 each way) for a direction, or null behind the camera or outside.
const place = (c, k, asp) => {
  const T = tr(c.R),
    [ax, ay] = asp;
  return (d, o) => {
    const z = T[6] * d[0] + T[7] * d[1] + T[8] * d[2];
    if (z <= 0.02) return false;
    const x = ((T[0] * d[0] + T[1] * d[1] + T[2] * d[2]) / z) * c.f,
      y = ((T[3] * d[0] + T[4] * d[1] + T[5] * d[2]) / z) * c.f,
      R = Math.hypot(x, y);
    if (R > 1.6) return false;
    // undo the bend: r (1 + k r²) = R
    let r = R;
    for (let i = 0; i < 6; i++) r -= (r * (1 + k * r * r) - R) / Math.max(0.2, 1 + 3 * k * r * r);
    const s = R > 1e-9 ? r / R : 1;
    o[0] = (x * s) / ax + 0.5;
    o[1] = (y * s) / ay + 0.5;
    return true;
  };
};

// ---------- worker ----------
if (typeof document === 'undefined' && typeof WorkerGlobalScope !== 'undefined') {
  let S = null; // the plan between messages
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  // Average of a float image over a box, in place, one channel.
  const blur = (a, w, h, r) => {
    const t = new Float32Array(Math.max(w, h));
    const line = (at, st, n) => {
      let s = 0;
      for (let i = -r; i <= r; i++) s += a[at + clamp(i, 0, n - 1) * st];
      for (let i = 0; i < n; i++) {
        t[i] = s / (2 * r + 1);
        s += a[at + Math.min(n - 1, i + r + 1) * st] - a[at + Math.max(0, i - r) * st];
      }
      for (let i = 0; i < n; i++) a[at + i * st] = t[i];
    };
    for (let i = 0; i < 2; i++) {
      for (let y = 0; y < h; y++) line(y * w, 1, w);
      for (let x = 0; x < w; x++) line(x, w, h);
    }
    return a;
  };
  // Cheapest cut between two photos, so seams avoid people and edges. cost per cell; side: 1 keeps the old photo, 2 takes the new one, 0 decides.
  function cut(cost, side, w, h) {
    const n = w * h,
      cap = new Float32Array(n * 4), // right, left, down, up
      D = [1, -1, w, -w];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (side[i] === 3) continue;
        if (x + 1 < w && side[i + 1] !== 3) cap[i * 4] = cap[(i + 1) * 4 + 1] = cost[i] + cost[i + 1];
        if (y + 1 < h && side[i + w] !== 3) cap[i * 4 + 2] = cap[(i + w) * 4 + 3] = cost[i] + cost[i + w];
      }
    const lev = new Int32Array(n),
      q = new Int32Array(n),
      it = new Uint8Array(n),
      path = new Int32Array(n);
    const src = [];
    for (let i = 0; i < n; i++) if (side[i] === 1) src.push(i);
    for (let round = 0; round < 400; round++) {
      lev.fill(0);
      let a = 0,
        b = 0,
        hit = false;
      for (const i of src) {
        lev[i] = 1;
        q[b++] = i;
      }
      while (a < b) {
        const i = q[a++];
        if (side[i] === 2) {
          hit = true;
          continue;
        }
        for (let d = 0; d < 4; d++) {
          const j = i + D[d];
          if (cap[i * 4 + d] > 1e-4 && !lev[j]) {
            lev[j] = lev[i] + 1;
            q[b++] = j;
          }
        }
      }
      if (!hit) break;
      it.fill(0);
      for (const s of src) {
        // walk forward, back up at dead ends
        let len = 0,
          i = s;
        while (true) {
          if (side[i] === 2) {
            let m = Infinity;
            for (let p = 0, c = s; p < len; p++) {
              m = Math.min(m, cap[c * 4 + path[p]]);
              c += D[path[p]];
            }
            for (let p = 0, c = s; p < len; p++) {
              const d = path[p];
              cap[c * 4 + d] -= m;
              c += D[d];
              cap[c * 4 + (d ^ 1)] += m;
            }
            len = 0;
            i = s;
            continue;
          }
          let go = false;
          while (it[i] < 4) {
            const d = it[i],
              j = i + D[d];
            if (cap[i * 4 + d] > 1e-4 && lev[j] === lev[i] + 1) {
              path[len++] = d;
              i = j;
              go = true;
              break;
            }
            it[i]++;
          }
          if (go) continue;
          if (!len) break;
          i -= D[path[--len]];
          it[i]++;
        }
      }
    }
    return lev; // cells still reached belong to the old photo
  }
  // Direction to photo position for photo i at result cell coordinates.
  const mapper = (i) => {
    const p = S.items[i],
      o = [0, 0];
    if (p.H) {
      return (x, y) => {
        const [a, b, c] = app(p.H, [x, y, 1]);
        if (c <= 1e-6) return null;
        o[0] = a / c / p.ax + 0.5;
        o[1] = b / c / p.ay + 0.5;
        return o;
      };
    }
    const f = place(p, S.k, [p.ax, p.ay]),
      sh = SHAPES[S.shape];
    return (x, y) => (f(sh(x, y), o) ? o : null);
  };
  const inside = (o) => o && o[0] > 0.002 && o[1] > 0.002 && o[0] < 0.998 && o[1] < 0.998;
  // Result position after the edges are stretched to the frame.
  const bend = (u, v) => {
    const { l, r, t, b } = S.warp || {};
    if (!l) return [u, v];
    const at = (a, z) => {
      const p = clamp(z * (a.length - 1), 0, a.length - 1.001),
        i = p | 0;
      return a[i] + (a[i + 1] - a[i]) * (p - i);
    };
    const L = at(l, v),
      x = L + (at(r, v) - L) * u,
      T = at(t, x);
    return [x, T + (at(b, x) - T) * v];
  };
  const ops = {
    // items: [{im, ax, ay, R, f, H}] with small pictures. Decides the frame, the seams and the brightness match.
    plan({ items, k, shape, warp, flat, want, max }) {
      S = { items, k, shape, warp: null };
      const N = items.length,
        [rx, ry] = flat ? [flat, flat] : RANGE[shape];
      // coarse map of what is covered, then a frame around it
      const cw = 720,
        ch = Math.round((720 * ry) / rx),
        hit = new Uint8Array(cw * ch),
        maps = items.map((_, i) => mapper(i));
      const scan = () => {
        let a = cw,
          b = -1,
          c = ch,
          d = -1;
        hit.fill(0);
        for (let y = 0; y < ch; y++)
          for (let x = 0; x < cw; x++) {
            const X = (((x + 0.5) / cw) * 2 - 1) * rx,
              Y = (((y + 0.5) / ch) * 2 - 1) * ry;
            if (maps.some((m) => inside(m(X, Y)))) {
              hit[y * cw + x] = 1;
              a = Math.min(a, x);
              b = Math.max(b, x);
              c = Math.min(c, y);
              d = Math.max(d, y);
            }
          }
        return [a, b + 1, c, d + 1];
      };
      let [a, b, c, d] = scan();
      if (b <= a) throw new Error('These photos could not be lined up.');
      const full = shape !== 'perspective' && a === 0 && b === cw;
      if (full) {
        // The view passes behind the camera: start at the widest gap.
        const col = Array.from({ length: cw }, (_, x) => {
          for (let y = 0; y < ch; y++) if (hit[y * cw + x]) return 1;
          return 0;
        });
        let best = 0,
          at = 0,
          run = 0;
        for (let i = 0; i < cw * 2; i++) {
          run = col[i % cw] ? 0 : run + 1;
          if (run > best && run <= cw) {
            best = run;
            at = i - run / 2;
          }
        }
        if (best > 2) {
          const T = turn([0, -((at / cw) * 2 * Math.PI), 0]);
          items.forEach((p) => (p.R = mul(T, p.R)));
          items.forEach((_, i) => (maps[i] = mapper(i)));
          [a, b, c, d] = scan();
        }
      }
      if (shape === 'perspective' && !flat && (a === 0 || b === cw || c === 0 || d === ch)) throw new Error('wide');
      let x0 = (a / cw) * 2 * rx - rx,
        x1 = (b / cw) * 2 * rx - rx,
        y0 = (c / ch) * 2 * ry - ry,
        y1 = (d / ch) * 2 * ry - ry;
      // Working grid for coverage, seams and brightness.
      const frame = () => {
        const as = (x1 - x0) / (y1 - y0),
          w = Math.round(Math.sqrt(180000 * as)),
          h = Math.round(180000 / w);
        return [Math.max(24, w), Math.max(24, h)];
      };
      let [w, h] = frame();
      const cover = () => {
        const m = new Uint8Array(w * h);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const [u, v] = bend((x + 0.5) / w, (y + 0.5) / h),
              X = x0 + u * (x1 - x0),
              Y = y0 + v * (y1 - y0);
            m[y * w + x] = maps.some((q) => inside(q(X, Y))) ? 1 : 0;
          }
        return m;
      };
      let m = cover();
      if (warp > 0) {
        // Drop thin ends first, where stretching would smear.
        const keep = (n, q, at) => {
          const s = Array.from({ length: n }, (_, i) => {
              let t = 0;
              for (let j = 0; j < q; j++) t += at(i, j);
              return t;
            }),
            z = Math.max(...s) * 0.8;
          let a = 0,
            b = n;
          while (a < b && s[a] < z) a++;
          while (b > a && s[b - 1] < z) b--;
          return b - a < n * 0.4 ? [0, 1] : [a / n, b / n];
        };
        const [l, r] = keep(w, h, (i, j) => m[j * w + i]),
          [t, b] = keep(h, w, (i, j) => m[i * w + j]),
          W = x1 - x0,
          H = y1 - y0;
        [x0, x1, y0, y1] = [x0 + l * W, x0 + r * W, y0 + t * H, y0 + b * H];
        [w, h] = frame();
        m = cover();
        // Edge of the covered area along each column (then each row), smoothed but never outside it.
        const edge = (n, q, at, amt) => {
          const lo = [],
            hi = [];
          for (let i = 0; i < n; i++) {
            let s = 0,
              e = q - 1;
            while (s < q && !at(i, s)) s++;
            while (e > s && !at(i, e)) e--;
            lo.push(s >= q ? null : s + (s ? 1 : 0));
            hi.push(s >= q ? null : e + 1 - (e < q - 1 ? 1 : 0));
          }
          const fill = (v) => {
            let z = v.find((x) => x != null) ?? 0;
            return v.map((x) => (z = x ?? z));
          };
          const R = Math.max(2, Math.round(n / 50)),
            sm = (v, f) => {
              const g = v.map((_, i) => f(...v.slice(Math.max(0, i - R), i + R + 1)));
              return g.map((_, i) => {
                let s = 0;
                for (let k = -R; k <= R; k++) s += g[clamp(i + k, 0, n - 1)];
                return s / (2 * R + 1) / q;
              });
            };
          return [sm(fill(lo), Math.max).map((v) => v * amt), sm(fill(hi), Math.min).map((v) => 1 - (1 - v) * amt)];
        };
        const flatEdge = [
            [0, 0],
            [1, 1],
          ],
          [T, B] = edge(w, h, (i, j) => m[j * w + i], warp);
        S.warp = { l: flatEdge[0], r: flatEdge[1], t: T, b: B };
        m = cover();
        const [L, Q] = edge(h, w, (i, j) => m[i * w + j], warp);
        S.warp = { l: L, r: Q, t: T, b: B };
        m = cover();
      }
      // Trim what is still empty.
      let f = { l: 0, t: 0, r: w, b: h };
      for (;;) {
        const n = { l: 0, r: 0, t: 0, b: 0 };
        for (let y = f.t; y < f.b; y++) {
          n.l += !m[y * w + f.l];
          n.r += !m[y * w + f.r - 1];
        }
        for (let x = f.l; x < f.r; x++) {
          n.t += !m[f.t * w + x];
          n.b += !m[(f.b - 1) * w + x];
        }
        const fr = [
          ['l', n.l / (f.b - f.t)],
          ['r', n.r / (f.b - f.t)],
          ['t', n.t / (f.r - f.l)],
          ['b', n.b / (f.r - f.l)],
        ].sort((p, q) => q[1] - p[1])[0];
        if (!fr[1]) break;
        f[fr[0]] += fr[0] === 'l' || fr[0] === 't' ? 1 : -1;
        if (f.r - f.l < 8 || f.b - f.t < 8) throw new Error('These photos overlap too little to make one picture.');
      }
      S.view = { u0: f.l / w, v0: f.t / h, u1: f.r / w, v1: f.b / h, x0, y0, x1, y1 };
      // size of the result, at the detail of the photos
      const V = S.view;
      let W = (V.u1 - V.u0) * (x1 - x0) * want,
        H = (V.v1 - V.v0) * (y1 - y0) * want;
      const z = Math.min(1, Math.sqrt(max.area / (W * H)), max.side / Math.max(W, H));
      S.W = W = Math.max(16, Math.round(W * z));
      S.H = H = Math.max(16, Math.round(H * z));
      this.seams();
      return { W, H, order: S.order, shape, scale: z };
    },
    toFlat(x, y) {
      const V = S.view,
        [u, v] = bend(V.u0 + (V.u1 - V.u0) * x, V.v0 + (V.v1 - V.v0) * y);
      return [V.x0 + u * (V.x1 - V.x0), V.y0 + v * (V.y1 - V.y0)];
    },
    seams() {
      const N = S.items.length,
        w = Math.max(24, Math.round(Math.sqrt((170000 * S.W) / S.H))),
        h = Math.max(24, Math.round((w * S.H) / S.W)),
        n = w * h,
        pics = S.items.map(() => new Float32Array(n * 3)),
        near = S.items.map(() => new Float32Array(n)); // distance from the photo's edge, 0 outside
      S.items.forEach((p, i) => {
        const m = mapper(i),
          { width: iw, height: ih, data: d } = p.im;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const o = m(...ops.toFlat((x + 0.5) / w, (y + 0.5) / h));
            if (!inside(o)) continue;
            const q = (Math.min(ih - 1, (o[1] * ih) | 0) * iw + Math.min(iw - 1, (o[0] * iw) | 0)) * 4,
              t = y * w + x;
            for (let c = 0; c < 3; c++) pics[i][t * 3 + c] = d[q + c];
            near[i][t] = Math.min(o[0], 1 - o[0]) * Math.min(o[1], 1 - o[1]) * 4 + 1e-4;
          }
      });
      // brightness match: least squares over every overlap, one factor per color, held near 1
      const g = S.items.map(() => [1, 1, 1]);
      for (let c = 0; c < 3; c++) {
        const A = Array.from({ length: N }, () => new Array(N).fill(0)),
          b = new Array(N).fill(0);
        for (let i = 0; i < N; i++) {
          A[i][i] += 20;
          for (let j = i + 1; j < N; j++) {
            const r = [];
            for (let t = 0; t < n; t += 3)
              if (near[i][t] > 0.01 && near[j][t] > 0.01) {
                const p = pics[i][t * 3 + c],
                  q = pics[j][t * 3 + c];
                if (p > 12 && q > 12 && p < 243 && q < 243) r.push(Math.log(p / q));
              }
            if (r.length < 20) continue;
            r.sort((x, y) => x - y);
            const v = r[r.length >> 1],
              k = r.length;
            A[i][i] += k;
            A[j][j] += k;
            A[i][j] -= k;
            A[j][i] -= k;
            b[i] -= k * v;
            b[j] += k * v;
          }
        }
        (solve(A, b) || b.fill(0)).forEach((v, i) => (g[i][c] = Math.exp(clamp(v, -0.7, 0.7))));
      }
      S.g = g;
      pics.forEach((p, i) => {
        for (let t = 0; t < n * 3; t++) p[t] *= g[i][t % 3];
      });
      // add photos one at a time, most covered first, each joined along its cheapest seam
      const lab = new Int16Array(n).fill(-1),
        order = S.items
          .map((_, i) => i)
          .sort((a, b) => near[b].reduce((s, v) => s + (v > 0), 0) - near[a].reduce((s, v) => s + (v > 0), 0)),
        left = new Set(order);
      const comp = new Float32Array(n * 3);
      const overlap = (i) => {
        let s = 0;
        for (let t = 0; t < n; t++) s += lab[t] >= 0 && near[i][t] > 0;
        return s;
      };
      while (left.size) {
        const i = [...left].sort((a, b) => overlap(b) - overlap(a))[0];
        left.delete(i);
        const side = new Uint8Array(n).fill(3),
          cost = new Float32Array(n);
        let both = 0;
        for (let t = 0; t < n; t++) {
          const a = lab[t] >= 0,
            b = near[i][t] > 0;
          if (a && b) {
            side[t] = 0;
            both++;
            let s = 0;
            for (let c = 0; c < 3; c++) s += Math.abs(comp[t * 3 + c] - pics[i][t * 3 + c]);
            // a small pull keeps seams away from photo edges, where lenses are weakest
            cost[t] = s + 2 + 3 * (1 - clamp(near[i][t] * 3)) + 3 * (1 - clamp(near[lab[t]][t] * 3));
          } else if (a) side[t] = 1;
          else if (b) side[t] = 2;
        }
        let take = null;
        if (both) {
          blur(cost, w, h, 1);
          let fresh = 0;
          for (let t = 0; t < n; t++) fresh += side[t] === 2;
          if (fresh < n * 0.0005) continue; // adds nothing new
          // Cells where only one photo exists fix the seam's ends. If the new photo covers all of the old one, its center does.
          let old = 0;
          for (let t = 0; t < n; t++) old += side[t] === 1;
          if (!old) for (let t = 0; t < n; t++) if (side[t] === 0 && near[lab[t]][t] > 0.7) side[t] = 1;
          const lev = cut(cost, side, w, h);
          take = (t) => side[t] === 2 || (side[t] === 0 && !lev[t]);
        } else take = (t) => near[i][t] > 0;
        for (let t = 0; t < n; t++)
          if (near[i][t] > 0 && take(t)) {
            lab[t] = i;
            for (let c = 0; c < 3; c++) comp[t * 3 + c] = pics[i][t * 3 + c];
          }
      }
      // Three blending widths: fine detail changes over at the seam, soft tones over a wide band.
      const RAD = [1, Math.max(2, Math.round(w / 90)), Math.max(6, Math.round(w / 22))];
      S.w = w;
      S.h = h;
      S.bands = S.items.map(() => []);
      for (const r of RAD) {
        const sum = new Float32Array(n),
          ws = S.items.map((_, i) => {
            const a = new Float32Array(n);
            for (let t = 0; t < n; t++) a[t] = lab[t] === i ? 1 : 0;
            blur(a, w, h, r);
            for (let t = 0; t < n; t++) {
              a[t] *= clamp(near[i][t] * (r > 1 ? 25 : 200));
              if (lab[t] === i) a[t] = Math.max(a[t], 1e-3);
              sum[t] += a[t];
            }
            return a;
          });
        ws.forEach((a, i) => {
          for (let t = 0; t < n; t++) a[t] = sum[t] ? a[t] / sum[t] : 0;
          S.bands[i].push(a);
        });
        // Cells just outside every photo take over their neighbor, so the rim does not fade out.
        for (let pass = 0; pass < 3; pass++) {
          const was = sum.slice();
          for (let t = 0; t < n; t++) {
            if (was[t]) continue;
            const x = t % w,
              q = [x ? t - 1 : -1, x < w - 1 ? t + 1 : -1, t - w, t + w].find((v) => v >= 0 && v < n && was[v]);
            if (q === undefined) continue;
            for (const a of ws) a[t] = a[q];
            sum[t] = 1;
          }
        }
      }
      S.order = S.items.map((_, i) => i).filter((i) => S.bands[i].some((b) => b.some((v) => v > 0)));
      S.acc = new Int16Array(S.W * S.H * 3);
    },
    // One full size photo, added to the result.
    add({ i, px, width: iw, height: ih }) {
      const { W, H, w, h, acc } = S,
        d = new Uint8ClampedArray(px),
        g = S.g[i],
        m = mapper(i),
        [b0, b1, b2] = S.bands[i];
      // soft copies: averages over s pixels, read back smoothly
      const soft = (s, from) => {
        const cw = Math.max(2, Math.ceil(iw / s)),
          ch = Math.max(2, Math.ceil(ih / s)),
          o = new Float32Array(cw * ch * 3),
          n = new Float32Array(cw * ch);
        for (let y = 0; y < ih; y++) {
          const Y = Math.min(ch - 1, (y / s) | 0) * cw;
          for (let x = 0; x < iw; x++) {
            const q = Y + Math.min(cw - 1, (x / s) | 0),
              p = (y * iw + x) * 4;
            o[q * 3] += d[p];
            o[q * 3 + 1] += d[p + 1];
            o[q * 3 + 2] += d[p + 2];
            n[q]++;
          }
        }
        for (let q = 0; q < n.length; q++) for (let c = 0; c < 3; c++) o[q * 3 + c] /= n[q] || 1;
        const smooth = [0, 1, 2].map((c) => {
          const a = new Float32Array(n.length);
          for (let q = 0; q < a.length; q++) a[q] = o[q * 3 + c];
          return blur(a, cw, ch, 1);
        });
        return { a: smooth, cw, ch, sx: 1 / s, sy: 1 / s };
      };
      const s1 = Math.max(4, Math.round(Math.max(iw, ih) / 500)),
        A = soft(s1),
        B = soft(s1 * 8);
      const read = (q, x, y, o) => {
        const u = clamp(x * q.sx - 0.5, 0, q.cw - 1.001),
          v = clamp(y * q.sy - 0.5, 0, q.ch - 1.001),
          a = u | 0,
          b = v | 0,
          fx = u - a,
          fy = v - b,
          p = b * q.cw + a;
        for (let c = 0; c < 3; c++) {
          const z = q.a[c];
          o[c] = (z[p] * (1 - fx) + z[p + 1] * fx) * (1 - fy) + (z[p + q.cw] * (1 - fx) + z[p + q.cw + 1] * fx) * fy;
        }
      };
      const wt = (a, x, y) => {
        const u = clamp(((x + 0.5) / W) * w - 0.5, 0, w - 1.001),
          v = clamp(((y + 0.5) / H) * h - 0.5, 0, h - 1.001),
          p = u | 0,
          q = v | 0,
          fx = u - p,
          fy = v - q,
          t = q * w + p;
        return (a[t] * (1 - fx) + a[t + 1] * fx) * (1 - fy) + (a[t + w] * (1 - fx) + a[t + w + 1] * fx) * fy;
      };
      // The position in the photo is exact every 16 pixels and even in between.
      const G = 16,
        gw = Math.ceil(W / G) + 1,
        gh = Math.ceil(H / G) + 1,
        gx = new Float64Array(gw * gh),
        gy = new Float64Array(gw * gh),
        ok = new Uint8Array(gw * gh);
      for (let y = 0; y < gh; y++)
        for (let x = 0; x < gw; x++) {
          const o = m(...ops.toFlat((x * G + 0.5) / W, (y * G + 0.5) / H));
          if (!o) continue;
          gx[y * gw + x] = o[0] * iw - 0.5;
          gy[y * gw + x] = o[1] * ih - 0.5;
          ok[y * gw + x] = 1;
        }
      const z = iw * 4,
        P = [0, 0, 0],
        Q = [0, 0, 0],
        F = [0, 0, 0],
        kx = new Float64Array(4),
        ky = new Float64Array(4);
      const cub = (f, k) => {
        k[0] = f * (-0.5 + f * (1 - 0.5 * f));
        k[1] = 1 + f * f * (-2.5 + 1.5 * f);
        k[2] = f * (0.5 + f * (2 - 1.5 * f));
        k[3] = f * f * (-0.5 + 0.5 * f);
      };
      for (let Y = 0; Y < gh - 1; Y++)
        for (let X = 0; X < gw - 1; X++) {
          const q = Y * gw + X;
          if (!(ok[q] && ok[q + 1] && ok[q + gw] && ok[q + gw + 1])) continue;
          if (Math.max(gx[q], gx[q + 1], gx[q + gw], gx[q + gw + 1]) < 0 || Math.min(gx[q], gx[q + 1], gx[q + gw], gx[q + gw + 1]) > iw)
            continue;
          if (Math.max(gy[q], gy[q + 1], gy[q + gw], gy[q + gw + 1]) < 0 || Math.min(gy[q], gy[q + 1], gy[q + gw], gy[q + gw + 1]) > ih)
            continue;
          const xe = Math.min(W, (X + 1) * G),
            ye = Math.min(H, (Y + 1) * G);
          for (let y = Y * G; y < ye; y++) {
            const fy = (y - Y * G) / G,
              xa = gx[q] * (1 - fy) + gx[q + gw] * fy,
              xb = gx[q + 1] * (1 - fy) + gx[q + gw + 1] * fy,
              ya = gy[q] * (1 - fy) + gy[q + gw] * fy,
              yb = gy[q + 1] * (1 - fy) + gy[q + gw + 1] * fy;
            for (let x = X * G; x < xe; x++) {
              const w0 = wt(b0, x, y),
                w1 = wt(b1, x, y),
                w2 = wt(b2, x, y);
              if (w0 + w1 + w2 < 1e-4) continue;
              const fx = (x - X * G) / G,
                u = clamp(xa + (xb - xa) * fx, 0, iw - 1),
                v = clamp(ya + (yb - ya) * fx, 0, ih - 1),
                t = (y * W + x) * 3,
                mid = w0 !== w1 || w1 !== w2; // away from seams the three bands add up to the photo itself
              if (mid) {
                read(A, u + 0.5, v + 0.5, P);
                read(B, u + 0.5, v + 0.5, Q);
              }
              if (w0 > 1e-4) {
                const a = u | 0,
                  b = v | 0;
                cub(u - a, kx);
                cub(v - b, ky);
                if (a > 0 && b > 0 && a < iw - 2 && b < ih - 2) {
                  for (let c = 0; c < 3; c++) {
                    let s = 0;
                    for (let r = 0; r < 4; r++) {
                      const p = (b + r - 1) * z + (a - 1) * 4 + c;
                      s += ky[r] * (kx[0] * d[p] + kx[1] * d[p + 4] + kx[2] * d[p + 8] + kx[3] * d[p + 12]);
                    }
                    F[c] = s < 0 ? 0 : s > 255 ? 255 : s;
                  }
                } else {
                  const p = Math.min(ih - 1, Math.round(v)) * z + Math.min(iw - 1, Math.round(u)) * 4;
                  for (let c = 0; c < 3; c++) F[c] = d[p + c];
                }
              }
              for (let c = 0; c < 3; c++) {
                const val = mid ? (w0 > 1e-4 ? (F[c] - P[c]) * w0 : 0) + (P[c] - Q[c]) * w1 + Q[c] * w2 : F[c] * w0;
                acc[t + c] += val * g[c] * 48;
              }
            }
          }
        }
      return true;
    },
    done() {
      const { W, H, acc } = S,
        o = new Uint8ClampedArray(W * H * 4);
      for (let i = 0, j = 0; i < o.length; i += 4, j += 3) {
        o[i] = acc[j] / 48;
        o[i + 1] = acc[j + 1] / 48;
        o[i + 2] = acc[j + 2] / 48;
        o[i + 3] = 255;
      }
      S = null;
      return { px: o.buffer, W, H };
    },
  };
  onmessage = ({ data: m }) => {
    try {
      const r = ops[m.op](m.a);
      postMessage({ id: m.id, r }, r?.px ? [r.px] : []);
    } catch (e) {
      postMessage({ id: m.id, error: String(e.message || e) });
    }
  };
}

// ---------- page side ----------
function helper() {
  const w = new Worker(new URL('./pano.js', import.meta.url), { type: 'module' }),
    wait = new Map();
  let n = 0;
  w.onmessage = ({ data: d }) => {
    const p = wait.get(d.id);
    wait.delete(d.id);
    d.error ? p[1](new Error(d.error)) : p[0](d.r);
  };
  w.onerror = () => {
    for (const p of wait.values()) p[1](new Error('Stitching ran out of memory. Try fewer photos.'));
    wait.clear();
  };
  return {
    run: (op, a, move = []) =>
      new Promise((r, j) => {
        wait.set(++n, [r, j]);
        w.postMessage({ id: n, op, a }, move);
      }),
    end: () => w.terminate(),
  };
}
// small: ImageData of every photo, about 1000 px long. match(images) finds pairs. full(i, scale) gives photo i as ImageData at that share of its full size.
export async function stitch({ small, sizes, focal, match, full, shape = 'auto', warp = 1, max, onp, signal }) {
  const norm = small.map((s) => ({ L: Math.max(s.width, s.height), x: s.width / 2, y: s.height / 2 })),
    n = small.length,
    at = (i, p) => p.map(([x, y]) => [(x + 0.5 - norm[i].x) / norm[i].L, (y + 0.5 - norm[i].y) / norm[i].L]);
  const found = await match(small),
    pairs = found.map((e) => ({ i: e.i, j: e.j, inl: e.inl, H: e.H, a: at(e.i, e.a), b: at(e.j, e.b) }));
  signal?.throwIfAborted();
  onp?.(0.3);
  if (!pairs.length) throw new Error('These photos do not overlap enough to stitch.');
  const ax = sizes.map(([w, h]) => w / Math.max(w, h)),
    ay = sizes.map(([w, h]) => h / Math.max(w, h)),
    fit = solveCameras(n, pairs, focal, refiner(small, ax, ay));
  const flat = fit.good < 0.5; // the camera moved: maps, walls and scans
  let cams,
    kind = shape,
    want = 0,
    far = 0;
  if (flat) {
    // chain of flat matches from the best connected photo
    const T = (i) => [norm[i].L, 0, norm[i].x - 0.5, 0, norm[i].L, norm[i].y - 0.5, 0, 0, 1],
      deg = Array(n).fill(0),
      Hs = Array(n).fill(null);
    pairs.sort((a, b) => b.inl - a.inl).forEach((e) => ((deg[e.i] += e.inl), (deg[e.j] += e.inl)));
    Hs[deg.indexOf(Math.max(...deg))] = I3;
    for (let go = true; go; ) {
      go = false;
      for (const e of pairs) {
        if (!!Hs[e.i] === !!Hs[e.j]) continue;
        const M = mul(inv(T(e.i)), mul(e.H, T(e.j))); // photo j to photo i
        if (Hs[e.i]) Hs[e.j] = mul(Hs[e.i], M);
        else Hs[e.i] = mul(Hs[e.j], inv(M));
        go = true;
        break;
      }
    }
    cams = Hs.map((H) => H && { H: inv(H) });
    Hs.forEach((H, i) => {
      if (H)
        for (const [x, y] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]) {
          const p = app(H, [(x * ax[i]) / 2, (y * ay[i]) / 2, 1]);
          far = Math.max(far, Math.abs(p[0] / p[2]), Math.abs(p[1] / p[2]));
          if (p[2] <= 0) far = 1e9;
        }
    });
    if (far > 14)
      throw new Error(
        'These photos could not be lined up reliably. Stand in one place and turn, with a third of each photo overlapping the next.',
      );
    kind = 'perspective';
    want = Math.max(...sizes.map(([w, h]) => Math.max(w, h)));
  } else {
    const lv = level(fit.cam);
    cams = lv.cam;
    // how wide and tall the view is
    let mx = 0,
      my = 0;
    const z = cams.map((c) => c && app(c.R, [0, 0, 1]));
    cams.forEach((c, i) => {
      if (!c) return;
      for (let q = -1; q <= 1; q++)
        for (let r = -1; r <= 1; r++) {
          const d = unit(app(c.R, [(q * ax[i]) / 2, (r * ay[i]) / 2, c.f]));
          mx = Math.max(mx, Math.abs(Math.atan2(d[0], d[2])));
          my = Math.max(my, Math.abs(Math.asin(d[1]) - (kind === 'perspective' ? lv.pitch : 0)));
        }
    });
    if (kind === 'auto') kind = my > 0.75 ? 'spherical' : mx > 0.6 ? 'cylindrical' : 'perspective';
    if (kind === 'perspective' && mx > 1.13) kind = my > 0.75 ? 'spherical' : 'cylindrical';
    if (kind === 'cylindrical' && my > 1.2) kind = 'spherical';
    if (kind === 'perspective' && Math.abs(lv.pitch) > 0.02) {
      const T = turn([lv.pitch, 0, 0]);
      cams = cams.map((c) => c && { ...c, R: mul(T, c.R) });
    }
    want = Math.max(...sizes.map(([w, h], i) => (cams[i] ? Math.max(w, h) * cams[i].f : 0)));
  }
  const use = cams.flatMap((c, i) => (c ? [i] : []));
  if (use.length < 2) throw new Error('Only one photo could be placed. Try photos with more overlap.');
  const W = helper();
  const stop = () => W.end();
  signal?.addEventListener('abort', stop);
  try {
    const plan = (shape) =>
      W.run('plan', {
        items: use.map((i) => ({ im: small[i], ax: ax[i], ay: ay[i], ...cams[i] })),
        k: fit.k,
        shape,
        flat: flat ? far * 1.02 : 0,
        warp,
        want,
        max,
      });
    const p = await plan(kind).catch((e) => {
      if (e.message !== 'wide') throw e;
      return plan((kind = 'cylindrical'));
    });
    onp?.(0.42);
    for (const [t, i] of p.order.entries()) {
      signal?.throwIfAborted();
      const im = await full(use[i], p.scale);
      signal?.throwIfAborted();
      await W.run('add', { i, px: im.data.buffer, width: im.width, height: im.height }, [im.data.buffer]);
      onp?.(0.42 + (0.5 * (t + 1)) / p.order.length);
    }
    const r = await W.run('done');
    return {
      image: new ImageData(new Uint8ClampedArray(r.px), r.W, r.H),
      used: use.length,
      total: n,
      shape: flat ? 'flat' : kind,
      error: fit.error,
      cams,
      k: fit.k,
    };
  } finally {
    signal?.removeEventListener('abort', stop);
    W.end();
  }
}
