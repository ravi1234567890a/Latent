// Retouching maths: patch-based fill, healing with a smooth colour membrane, and spot detection.
const clampi = (v, a, b) => (v < a ? a : v > b ? b : v);
function shrink(d, w, h, W, H, ch) {
  const o = new Float32Array(W * H * ch),
    sx = w / W,
    sy = h / H;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * sy),
      y1 = Math.max(y0 + 1, Math.min(h, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * sx),
        x1 = Math.max(x0 + 1, Math.min(w, Math.ceil((x + 1) * sx)));
      for (let c = 0; c < ch; c++) {
        let s = 0,
          n = 0;
        for (let j = y0; j < y1; j++)
          for (let i = x0; i < x1; i++) {
            s += d[(j * w + i) * ch + c];
            n++;
          }
        o[(y * W + x) * ch + c] = s / n;
      }
    }
  }
  return o;
}
// Fill masked pixels by matching patches from the surroundings, coarse to fine. Returns the offset field at working size.
function patchFill(rgb, mask, w, h, init) {
  const levels = [];
  let W = w,
    H = h,
    a = rgb,
    m = mask;
  levels.push([a, m, W, H]);
  const first = [];
  if (init) first.push(init);
  while (Math.min(W, H) > (init ? 90 : 40) && levels.length < 6) {
    const W2 = W >> 1,
      H2 = H >> 1;
    a = shrink(a, W, H, W2, H2, 3);
    m = shrink(m, W, H, W2, H2, 1).map((v) => (v > 0.05 ? 1 : 0));
    if (init) first.push(shrink(first.at(-1), W, H, W2, H2, 3));
    W = W2;
    H = H2;
    levels.push([a, m, W, H]);
  }
  let nnf = null,
    pw,
    ph,
    img;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let L = levels.length - 1; L >= 0; L--) {
    const R = Math.min(levels[L][2], levels[L][3]) < 80 ? 2 : 3;
    const [src, mk, W, H] = levels[L],
      cur = src.slice(),
      hole = [];
    const ok = new Uint8Array(W * H); // ok: a full known patch is centred here
    const I = new Int32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let x = 0; x < W; x++) {
        s += mk[y * W + x] > 0 ? 1 : 0;
        I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + s;
      }
    }
    const bad = (x, y, r) => {
      const x0 = clampi(x - r, 0, W),
        y0 = clampi(y - r, 0, H),
        x1 = clampi(x + r + 1, 0, W),
        y1 = clampi(y + r + 1, 0, H);
      return I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0];
    };
    const cand = [];
    for (let y = R; y < H - R; y++)
      for (let x = R; x < W - R; x++)
        if (!bad(x, y, R)) {
          ok[y * W + x] = 1;
          cand.push(y * W + x);
        }
    if (!cand.length) {
      continue;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bad(x, y, R)) hole.push(y * W + x);
    const N = new Int32Array(W * H).fill(-1),
      D = new Float32Array(W * H).fill(1e12);
    if (nnf) {
      for (const p of hole) {
        const x = p % W,
          y = (p / W) | 0,
          q = nnf[clampi(y >> 1, 0, ph - 1) * pw + clampi(x >> 1, 0, pw - 1)];
        if (q >= 0) {
          const X = clampi((q % pw) * 2 + (x & 1), 0, W - 1),
            Y = clampi(((q / pw) | 0) * 2 + (y & 1), 0, H - 1);
          if (ok[Y * W + X]) N[p] = Y * W + X;
        }
        if (N[p] < 0) N[p] = cand[(rnd() * cand.length) | 0];
      }
      for (const p of hole)
        if (mk[p]) {
          const q = N[p];
          for (let c = 0; c < 3; c++) cur[p * 3 + c] = src[q * 3 + c];
        }
    } else if (init) {
      for (const p of hole) {
        N[p] = cand[(rnd() * cand.length) | 0];
        if (mk[p]) for (let c = 0; c < 3; c++) cur[p * 3 + c] = first[L][p * 3 + c];
      }
    } else {
      // seed colours inward
      for (const p of hole) N[p] = cand[(rnd() * cand.length) | 0];
      const s2 = new Float32Array(W * H * 4); // blend of the nearest known colours along the row and the column; rows count more, since scenes are layered top to bottom
      const run = (n, m, at, k) => {
        for (let i = 0; i < n; i++) {
          let last = -1;
          const near = new Int32Array(m).fill(-1);
          for (let j = 0; j < m; j++) {
            const p = at(i, j);
            if (!mk[p]) last = j;
            near[j] = last;
          }
          last = -1;
          for (let j = m - 1; j >= 0; j--) {
            const p = at(i, j);
            if (!mk[p]) {
              last = j;
              continue;
            }
            for (const q of [near[j], last]) {
              if (q < 0) continue;
              const w8 = k / Math.abs(q - j) ** 1.5,
                b = at(i, q) * 3;
              for (let c = 0; c < 3; c++) s2[p * 4 + c] += src[b + c] * w8;
              s2[p * 4 + 3] += w8;
            }
          }
        }
      };
      run(H, W, (i, j) => i * W + j, 2.5);
      run(W, H, (i, j) => j * W + i, 1);
      for (const p of hole) if (mk[p] && s2[p * 4 + 3]) for (let c = 0; c < 3; c++) cur[p * 3 + c] = s2[p * 4 + c] / s2[p * 4 + 3];
    }
    const far = 45;
    const dist = (p, q, lim) => {
      const x = p % W,
        y = (p / W) | 0,
        X = q % W,
        Y = (q / W) | 0;
      let s = 147 * (((far * (Y - y)) / H) ** 2 + ((far * 0.3 * (X - x)) / W) ** 2);
      for (let j = -R; j <= R; j++) {
        const yy = y + j;
        if (yy < 0 || yy >= H) continue;
        for (let i = -R; i <= R; i++) {
          const xx = x + i;
          if (xx < 0 || xx >= W) continue;
          const a = (yy * W + xx) * 3,
            b = ((Y + j) * W + X + i) * 3,
            w8 = mk[yy * W + xx] ? 0.6 : 1.4;
          const d0 = cur[a] - src[b],
            d1 = cur[a + 1] - src[b + 1],
            d2 = cur[a + 2] - src[b + 2];
          s += (d0 * d0 + d1 * d1 + d2 * d2) * w8;
        }
        if (s > lim) return s;
      }
      return s;
    };
    const iters = L === 0 ? 3 : 6;
    for (let it = 0; it < iters; it++) {
      for (const p of hole) D[p] = dist(p, N[p], 1e12);
      for (let k = 0; k < 2; k++) {
        const fwd = !(k & 1),
          st = fwd ? 1 : -1;
        for (let z = fwd ? 0 : hole.length - 1; z >= 0 && z < hole.length; z += st) {
          const p = hole[z],
            x = p % W,
            y = (p / W) | 0;
          const tryq = (q) => {
            if (q >= 0 && q < W * H && ok[q] && q !== N[p]) {
              const d = dist(p, q, D[p]);
              if (d < D[p]) {
                D[p] = d;
                N[p] = q;
              }
            }
          };
          const a = x - st,
            b = y - st;
          if (a >= 0 && a < W && N[y * W + a] >= 0) tryq(N[y * W + a] + st);
          if (b >= 0 && b < H && N[b * W + x] >= 0) tryq(N[b * W + x] + st * W);
          for (let r = Math.max(W, H); r >= 1; r >>= 1) {
            const q = N[p],
              X = clampi((q % W) + (((rnd() * 2 - 1) * r) | 0), R, W - R - 1),
              Y = clampi(((q / W) | 0) + (((rnd() * 2 - 1) * r) | 0), R, H - R - 1);
            tryq(Y * W + X);
          }
        }
      }
      const acc = new Float32Array(W * H * 3),
        ws = new Float32Array(W * H);
      let md = 0;
      for (const p of hole) md += D[p];
      md = md / hole.length + 1;
      for (const p of hole) {
        const x = p % W,
          y = (p / W) | 0,
          q = N[p],
          w8 = Math.exp(-D[p] / md);
        for (let j = -R; j <= R; j++)
          for (let i = -R; i <= R; i++) {
            const X = x + i,
              Y = y + j;
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            const a = Y * W + X;
            if (!mk[a]) continue;
            const b = (q + j * W + i) * 3;
            for (let c = 0; c < 3; c++) acc[a * 3 + c] += src[b + c] * w8;
            ws[a] += w8;
          }
      }
      for (const p of hole) if (mk[p] && ws[p]) for (let c = 0; c < 3; c++) cur[p * 3 + c] = acc[p * 3 + c] / ws[p];
    }
    nnf = N;
    pw = W;
    ph = H;
    img = cur;
  }
  return { nnf, img, w: pw, h: ph };
}
// Smoothly spread boundary differences across the hole (Laplace membrane), solved on a small grid.
function membrane(diff, inside, w, h) {
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 96)),
    W = Math.ceil(w / k),
    H = Math.ceil(h / k),
    v = new Float32Array(W * H * 3),
    fix = new Uint8Array(W * H),
    cnt = new Float32Array(W * H);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (inside[p] > 0) continue;
      const q = ((y / k) | 0) * W + ((x / k) | 0);
      for (let c = 0; c < 3; c++) v[q * 3 + c] += diff[p * 3 + c];
      cnt[q]++;
    }
  let mean = [0, 0, 0],
    n = 0;
  for (let q = 0; q < W * H; q++)
    if (cnt[q]) {
      fix[q] = 1;
      n++;
      for (let c = 0; c < 3; c++) {
        v[q * 3 + c] /= cnt[q];
        mean[c] += v[q * 3 + c];
      }
    }
  for (let q = 0; q < W * H; q++) if (!fix[q]) for (let c = 0; c < 3; c++) v[q * 3 + c] = mean[c] / (n || 1);
  for (let it = 0; it < 220; it++)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const q = y * W + x;
        if (fix[q]) continue;
        const l = x ? q - 1 : q,
          r = x < W - 1 ? q + 1 : q,
          u = y ? q - W : q,
          d = y < H - 1 ? q + W : q;
        for (let c = 0; c < 3; c++) {
          const t = (v[l * 3 + c] + v[r * 3 + c] + v[u * 3 + c] + v[d * 3 + c]) / 4;
          v[q * 3 + c] += 1.7 * (t - v[q * 3 + c]);
        }
      }
  return (x, y, c) => {
    const u = clampi((x + 0.5) / k - 0.5, 0, W - 1),
      t = clampi((y + 0.5) / k - 0.5, 0, H - 1),
      x0 = u | 0,
      y0 = t | 0,
      x1 = Math.min(W - 1, x0 + 1),
      y1 = Math.min(H - 1, y0 + 1),
      a = u - x0,
      b = t - y0;
    return (
      (v[(y0 * W + x0) * 3 + c] * (1 - a) + v[(y0 * W + x1) * 3 + c] * a) * (1 - b) +
      (v[(y1 * W + x0) * 3 + c] * (1 - a) + v[(y1 * W + x1) * 3 + c] * a) * b
    );
  };
}
const hard = (m) => {
  const o = new Float32Array(m.length);
  for (let i = 0; i < m.length; i++) o[i] = m[i] > 8 ? 1 : 0;
  return o;
};
function heal({ mode, data, w, h, mask, src, opacity }) {
  // data: RGBA region; mask: 0..255 soft; src: RGBA region of the same size for clone/heal
  const out = new Uint8ClampedArray(data),
    M = hard(mask);
  if (mode === 'remove') {
    const k = Math.min(1, 300 / Math.max(w, h)),
      W = Math.max(16, Math.round(w * k)),
      H = Math.max(16, Math.round(h * k)),
      rgb = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = data[i * 4 + c];
    const sm = shrink(rgb, w, h, W, H, 3),
      mk = shrink(M, w, h, W, H, 1).map((v) => (v > 0.01 ? 1 : 0)),
      f = patchFill(sm, mk, W, H);
    if (!f.nnf) return out;
    const sx = w / W,
      sy = h / H;
    const R = 2,
      fill = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!M[p]) continue;
        const cx = clampi((x / sx) | 0, 0, W - 1),
          cy = clampi((y / sy) | 0, 0, H - 1);
        let s = [0, 0, 0],
          n = 0;
        for (let j = -R; j <= R; j += R)
          for (let i = -R; i <= R; i += R) {
            const X = cx + i,
              Y = cy + j;
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            const q = f.nnf[Y * W + X];
            if (q < 0) continue;
            const u = Math.round(x + ((q % W) - X) * sx),
              v = Math.round(y + (((q / W) | 0) - Y) * sy);
            if (u < 0 || v < 0 || u >= w || v >= h || M[v * w + u]) continue;
            const g = i || j ? 0.35 : 1.6,
              b = (v * w + u) * 4;
            for (let c = 0; c < 3; c++) s[c] += data[b + c] * g;
            n += g;
          }
        if (n) for (let c = 0; c < 3; c++) fill[p * 3 + c] = s[c] / n;
        else {
          const q = (cy * W + cx) * 3;
          for (let c = 0; c < 3; c++) fill[p * 3 + c] = f.img[q + c];
        }
      }
    // correct tone at the seam
    const lowF = f.img,
      diff = new Float32Array(w * h * 3);
    const edge = new Float32Array(M);
    for (let i = 0; i < w * h; i++) if (!M[i]) for (let c = 0; c < 3; c++) diff[i * 3 + c] = 0;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (M[p] && (!M[p - 1] || !M[p + 1] || !M[p - w] || !M[p + w])) {
          edge[p] = 0;
          let n = 0,
            s = [0, 0, 0];
          for (const q of [p - 1, p + 1, p - w, p + w])
            if (!M[q]) {
              n++;
              for (let c = 0; c < 3; c++) s[c] += data[q * 4 + c];
            }
          for (let c = 0; c < 3; c++) diff[p * 3 + c] = clampi(s[c] / n - fill[p * 3 + c], -40, 40);
        }
      }
    const inside = M.map((v, i) => (edge[i] ? 1 : 0)),
      mem = membrane(
        diff,
        inside.map((v, i) => v || (M[i] ? 0 : 1)),
        w,
        h,
      );
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!M[p]) continue;
        const a = Math.min(1, mask[p] / 150) * opacity;
        for (let c = 0; c < 3; c++) out[p * 4 + c] = data[p * 4 + c] * (1 - a) + (fill[p * 3 + c] + mem(x, y, c)) * a;
      }
    return out;
  }
  if (mode === 'clone') {
    for (let i = 0; i < w * h; i++) {
      const a = (mask[i] / 255) * opacity;
      if (a) for (let c = 0; c < 3; c++) out[i * 4 + c] = data[i * 4 + c] * (1 - a) + src[i * 4 + c] * a;
    }
    return out;
  }
  const diff = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) diff[i * 3 + c] = data[i * 4 + c] - src[i * 4 + c];
  const mem = membrane(diff, M, w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x,
        a = Math.min(1, mask[p] / 170) * opacity;
      if (a) for (let c = 0; c < 3; c++) out[p * 4 + c] = data[p * 4 + c] * (1 - a) + (src[p * 4 + c] + mem(x, y, c)) * a;
    }
  return out;
}
// Pick a clean nearby area for the healing brush: the offset whose rim matches best and is not itself inside the stroke.
function autoSource({ data, w, h, mask, x0, y0, rw, rh, r }) {
  // data: RGBA of a wide area; stroke region at x0,y0 size rw,rh
  let best = null;
  const pts = [];
  const st = Math.max(1, Math.round(Math.sqrt((rw * rh) / 500)));
  for (let y = 0; y < rh; y += st)
    for (let x = 0; x < rw; x += st) {
      const m = mask[y * rw + x];
      pts.push([x, y, m > 8 ? 0.25 : 1]);
    }
  for (let a = 0; a < 24; a++)
    for (const k of [1.15, 1.7, 2.5]) {
      const dx = Math.round(Math.cos((a / 24) * 6.283) * (rw * 0.5 + r) * k),
        dy = Math.round(Math.sin((a / 24) * 6.283) * (rh * 0.5 + r) * k);
      if (x0 + dx < 0 || y0 + dy < 0 || x0 + dx + rw > w || y0 + dy + rh > h) continue;
      let s = 0,
        bad = 0,
        va = 0,
        mean = 0,
        n = 0;
      for (const [x, y, q] of pts) {
        const A = ((y0 + y) * w + x0 + x) * 4,
          X = x + dx,
          Y = y + dy,
          B = ((y0 + Y) * w + x0 + X) * 4;
        if (X >= 0 && Y >= 0 && X < rw && Y < rh && mask[Y * rw + X] > 8 && mask[y * rw + x] > 8) bad++;
        const l = data[B + 1];
        mean += l;
        va += l * l;
        n++;
        if (q === 1) s += Math.abs(data[A] - data[B]) + Math.abs(data[A + 1] - data[B + 1]) + Math.abs(data[A + 2] - data[B + 2]);
      }
      va = Math.sqrt(Math.max(0, va / n - (mean / n) ** 2));
      const c = s / n + va * 0.5 + (bad / n) * 400 + k * 2;
      if (!best || c < best.c) best = { c, dx, dy };
    }
  return best || { dx: Math.round(rw), dy: 0 };
}
// Small dark (dust) or odd-coloured (blemish) spots on smooth areas.
// Finds dust (dark, round, in smooth areas) and blemishes (darker or redder than the skin around them).
function spots({ data, w, h, limit, kind, allow }) {
  const face = kind === 'blemish',
    L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    L[i] = face ? data[i * 4 + 1] * 1.3 - data[i * 4] * 0.3 : (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) / 4;
  // sums from the top left corner, so that the average of any square takes four reads
  const table = (a) => {
    const t = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = 0; x < w; x++) {
        s += a[y * w + x];
        t[(y + 1) * (w + 1) + x + 1] = t[y * (w + 1) + x + 1] + s;
      }
    }
    return t;
  };
  const mean = (t, x, y, r) => {
    const x0 = Math.max(0, x - r),
      y0 = Math.max(0, y - r),
      x1 = Math.min(w, x + r + 1),
      y1 = Math.min(h, y + r + 1);
    return (t[y1 * (w + 1) + x1] - t[y0 * (w + 1) + x1] - t[y1 * (w + 1) + x0] + t[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  };
  const T = table(L),
    found = [],
    at = (x, y, r) => mean(T, clampi(Math.round(x), 0, w - 1), clampi(Math.round(y), 0, h - 1), r);
  for (const r of face ? [2, 3, 5, 8] : [2, 4, 6, 10, 15]) {
    const d = new Float32Array(w * h),
      a = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        d[i] = mean(T, x, y, r * 3) - mean(T, x, y, r);
        a[i] = Math.abs(d[i]);
      }
    const A = table(a),
      least = face ? 3 : 2,
      m = r + 1;
    for (let y = m; y < h - m; y++)
      for (let x = m; x < w - m; x++) {
        const p = y * w + x,
          v = d[p];
        if (v < least || (allow && allow[p] < 140)) continue;
        if (d[p - 1] > v || d[p + 1] >= v || d[p - w] > v || d[p + w] >= v) continue;
        const busy = mean(A, x, y, r * 6);
        if (v < busy * 3.2) continue;
        // Everything around a real spot is brighter than it, by about the same amount. Lines, corners and branches fail this.
        const q = Math.max(1, r >> 1),
          mid = at(x, y, q);
        let sum = 0,
          sq = 0,
          low = 1e9;
        for (let k = 0; k < 16; k++) {
          const u = (k * Math.PI) / 8,
            z = at(x + Math.cos(u) * r * 2.4, y + Math.sin(u) * r * 2.4, q);
          sum += z;
          sq += z * z;
          low = Math.min(low, z);
        }
        const ring = sum / 16,
          depth = ring - mid,
          uneven = Math.sqrt(Math.max(0, sq / 16 - ring * ring));
        if (depth < least * 1.3 || low - mid < depth * 0.45 || uneven > depth * (face ? 0.35 : 0.28)) continue;
        // out to where most of the darkening has gone
        let R = r * 0.5;
        for (; R < r * 3; R += 0.5) {
          let z = 0;
          for (let k = 0; k < 8; k++) z += at(x + Math.cos((k * Math.PI) / 4) * R, y + Math.sin((k * Math.PI) / 4) * R, 0);
          if (ring - z / 8 < depth * 0.2) break;
        }
        found.push({ x: (x + 0.5) / w, y: (y + 0.5) / h, r: Math.max(r, R * 1.25) / Math.max(w, h), v: depth / (busy + uneven + 0.4) });
      }
  }
  found.sort((a, b) => b.v - a.v);
  const keep = [];
  for (const f of found) {
    if (keep.length >= limit) break;
    if (!keep.some((k) => Math.hypot((k.x - f.x) * w, (k.y - f.y) * h) < (k.r + f.r) * Math.max(w, h) * 0.8)) keep.push(f);
  }
  return keep;
}
// ---------- removal model: before and after ----------
const EN = 512;
const mirror = (a, ch) => {
  const o = new a.constructor(a.length);
  for (let y = 0; y < EN; y++)
    for (let x = 0; x < EN; x++) for (let c = 0; c < ch; c++) o[(y * EN + x) * ch + c] = a[(y * EN + EN - 1 - x) * ch + c];
  return o;
};
// One square of the photo at the size the model wants. A model pixel counts as hole when any of its photo pixels is.
function eraseIn({ data, w, hole, t, flip }) {
  const rgb = new Uint8Array(EN * EN * 3),
    h2 = new Uint8Array(EN * EN),
    sx = t.w / EN,
    sy = t.h / EN;
  for (let y = 0; y < EN; y++) {
    const y0 = t.y + Math.floor(y * sy),
      y1 = Math.max(y0 + 1, t.y + Math.min(t.h, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < EN; x++) {
      const x0 = t.x + Math.floor(x * sx),
        x1 = Math.max(x0 + 1, t.x + Math.min(t.w, Math.ceil((x + 1) * sx)));
      let r = 0,
        g = 0,
        b = 0,
        n = 0,
        bad = 0;
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) {
          const q = j * w + i;
          if (hole[q]) bad = 1;
          r += data[q * 4];
          g += data[q * 4 + 1];
          b += data[q * 4 + 2];
          n++;
        }
      const o = y * EN + x;
      rgb[o * 3] = r / n + 0.5;
      rgb[o * 3 + 1] = g / n + 0.5;
      rgb[o * 3 + 2] = b / n + 0.5;
      h2[o] = bad;
    }
  }
  return flip ? { rgb: mirror(rgb, 3), hole: mirror(h2, 1) } : { rgb, hole: h2 };
}
// For every hole pixel, find the known patch that looks most like what the model drew there.
function matchPatches(img, mk, W, H) {
  const R = 2,
    I = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let s = 0;
    for (let x = 0; x < W; x++) {
      s += mk[y * W + x];
      I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + s;
    }
  }
  const ok = new Uint8Array(W * H),
    cand = [],
    todo = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (mk[p]) todo.push(p);
      if (x < R || y < R || x >= W - R || y >= H - R) continue;
      const a = y - R,
        b = y + R + 1,
        c = x - R,
        d = x + R + 1;
      if (I[b * (W + 1) + d] - I[a * (W + 1) + d] - I[b * (W + 1) + c] + I[a * (W + 1) + c] === 0) {
        ok[p] = 1;
        cand.push(p);
      }
    }
  if (!cand.length) return null;
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const N = new Int32Array(W * H).fill(-1),
    D = new Float32Array(W * H);
  const dist = (p, q, lim) => {
    const x = clampi(p % W, R, W - R - 1),
      y = clampi((p / W) | 0, R, H - R - 1),
      c0 = y * W + x;
    let s = 0;
    for (let j = -R; j <= R; j++)
      for (let i = -R; i <= R; i++) {
        const a = (c0 + j * W + i) * 3,
          b = (q + j * W + i) * 3,
          u = img[a] - img[b],
          v = img[a + 1] - img[b + 1],
          z = img[a + 2] - img[b + 2];
        s += u * u + v * v + z * z;
        if (s > lim) return s;
      }
    return s;
  };
  for (const p of todo) {
    N[p] = cand[(rnd() * cand.length) | 0];
    D[p] = dist(p, N[p], 1e12);
  }
  for (let it = 0; it < 6; it++) {
    const st = it & 1 ? -1 : 1;
    for (let z = st > 0 ? 0 : todo.length - 1; z >= 0 && z < todo.length; z += st) {
      const p = todo[z],
        x = p % W,
        y = (p / W) | 0;
      const tryq = (q) => {
        if (q >= 0 && q < W * H && ok[q] && q !== N[p]) {
          const d = dist(p, q, D[p]);
          if (d < D[p]) {
            D[p] = d;
            N[p] = q;
          }
        }
      };
      const a = x - st,
        b = y - st;
      if (a >= 0 && a < W && N[y * W + a] >= 0) tryq(N[y * W + a] + st);
      if (b >= 0 && b < H && N[b * W + x] >= 0) tryq(N[b * W + x] + st * W);
      for (let r = Math.max(W, H); r >= 1; r >>= 1) {
        const q = N[p];
        tryq(
          clampi(((q / W) | 0) + (((rnd() * 2 - 1) * r) | 0), R, H - R - 1) * W +
            clampi((q % W) + (((rnd() * 2 - 1) * r) | 0), R, W - R - 1),
        );
      }
    }
  }
  // How foreign the model's picture is to this photo: the share of it that nothing nearby resembles.
  let odd = 0;
  for (const p of todo) if (D[p] > 25 * 1400) odd++;
  return { nn: N, odd: odd / (todo.length || 1) };
}
// Patches come from places with slightly different light, which shows as steps in a plain sky. Keep each patch's own
// changes from pixel to pixel, drop the steps between patches, and let the photo around the hole set the level.
function joinPatches(img, nn, src, mk, W, H) {
  const list = [],
    at = new Int32Array(W * H).fill(-1);
  for (let p = 0; p < W * H; p++) if (mk[p] && nn[p] >= 0) at[p] = list.push(p) - 1;
  const n = list.length,
    nb = new Int32Array(n * 4).fill(-1),
    gr = new Float32Array(n * 12),
    cnt = new Uint8Array(n),
    u = Float32Array.from(img),
    step = [-1, 1, -W, W];
  let fixed = 0;
  for (let k = 0; k < n; k++) {
    const p = list[k],
      x = p % W,
      y = (p / W) | 0,
      q = nn[p];
    for (let d = 0; d < 4; d++) {
      if ((d === 0 && !x) || (d === 1 && x === W - 1) || (d === 2 && !y) || (d === 3 && y === H - 1)) continue;
      const r = p + step[d];
      if (mk[r] && at[r] < 0) continue;
      let far = 0;
      for (let c = 0; c < 3; c++) {
        let g = src[q * 3 + c] - src[(q + step[d]) * 3 + c];
        if (mk[r]) g = (g + src[(nn[r] - step[d]) * 3 + c] - src[nn[r] * 3 + c]) / 2;
        else far = Math.max(far, Math.abs(src[r * 3 + c] + g - img[p * 3 + c]));
        gr[k * 12 + d * 3 + c] = g;
      }
      if (far > 32) continue; // something was left standing at the edge; do not let its color run in
      if (!mk[r]) fixed++;
      nb[k * 4 + d] = r;
      cnt[k]++;
    }
  }
  if (fixed < 8) return img;
  for (let it = 0; it < 500; it++)
    for (let z = 0; z < n; z++) {
      const k = it & 1 ? n - 1 - z : z,
        m = cnt[k];
      if (!m) continue;
      const p = list[k] * 3;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let d = 0; d < 4; d++) {
          const r = nb[k * 4 + d];
          if (r >= 0) s += u[r * 3 + c] + gr[k * 12 + d * 3 + c];
        }
        u[p + c] += 1.93 * (s / m - u[p + c]);
      }
    }
  for (const p of list) for (let c = 0; c < 3; c++) u[p * 3 + c] = clampi(u[p * 3 + c], img[p * 3 + c] - 45, img[p * 3 + c] + 45);
  return u;
}
// Put the model's answer back at full size: its picture, real grain and texture from matching places, and a smooth
// correction so that color and light agree with the photo all round the edge.
function eraseOut({ data, w, hole, t, flip, out, low, way }) {
  if (flip && out) {
    out = mirror(out, 3);
  }
  if (flip) low = mirror(low, 3);
  let Q = EN; // size of the pictures that pick() reads
  const pick = (a, x, y, c) => {
    const EN = Q,
      sx = EN / t.w,
      sy = EN / t.h,
      u = clampi((x - t.x + 0.5) * sx - 0.5, 0, EN - 1),
      v = clampi((y - t.y + 0.5) * sy - 0.5, 0, EN - 1),
      x0 = u | 0,
      y0 = v | 0,
      x1 = x0 < EN - 1 ? x0 + 1 : x0,
      y1 = y0 < EN - 1 ? y0 + 1 : y0,
      a1 = u - x0,
      b1 = v - y0;
    return (
      (a[(y0 * EN + x0) * 3 + c] * (1 - a1) + a[(y0 * EN + x1) * 3 + c] * a1) * (1 - b1) +
      (a[(y1 * EN + x0) * 3 + c] * (1 - a1) + a[(y1 * EN + x1) * 3 + c] * a1) * b1
    );
  };
  // patch matching at a quarter of the model's area
  const G = EN / 2,
    mk = new Uint8Array(G * G),
    g = new Float32Array(G * G * 3);
  let nn = null,
    odd = 0;
  {
    for (let y = 0; y < G; y++)
      for (let x = 0; x < G; x++) {
        const X0 = t.x + Math.floor((x * t.w) / G),
          Y0 = t.y + Math.floor((y * t.h) / G),
          X1 = Math.min(t.x + t.w - 1, X0 + Math.ceil(t.w / G)),
          Y1 = Math.min(t.y + t.h - 1, Y0 + Math.ceil(t.h / G));
        let bad = 0;
        for (let j = Y0; j <= Y1 && !bad; j++)
          for (let i = X0; i <= X1; i++)
            if (hole[j * w + i]) {
              bad = 1;
              break;
            }
        mk[y * G + x] = bad;
        const a = bad && out ? out : low;
        for (let c = 0; c < 3; c++) {
          const q = (2 * y * EN + 2 * x) * 3 + c;
          g[(y * G + x) * 3 + c] = (a[q] + a[q + 3] + a[q + EN * 3] + a[q + EN * 3 + 3]) / 4;
        }
      }
    if (out) ({ nn, odd } = matchPatches(g, mk, G, G) || { nn: null, odd: 1 });
    if (way !== 'model') {
      // rebuild the hole from patches of the photo; the model's picture, if there is one, is the starting point
      const f = patchFill(g, mk, G, G, out && g);
      if (f.nnf) {
        nn = f.nnf;
        out = joinPatches(f.img, nn, g, mk, G, G);
        low = g;
        Q = G;
      }
    }
  }
  const [fx0, fy0, fx1, fy1] = t.fill,
    m = Math.ceil(Math.max(6, (t.w / EN) * 5)),
    bx = Math.max(t.x, fx0 - m),
    by = Math.max(t.y, fy0 - m),
    bw = Math.min(t.x + t.w, fx1 + m) - bx,
    bh = Math.min(t.y + t.h, fy1 + m) - by,
    diff = new Float32Array(bw * bh * 3),
    inside = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const p = y * bw + x,
        q = (by + y) * w + bx + x;
      if (hole[q]) inside[p] = 1;
    }
  // The model redraws the whole square, so only its hole pixels mean anything. Compare the photo just outside the edge
  // with the model just inside it, in small blocks, and keep the correction gentle so that real edges are not smeared.
  const B = Math.max(4, Math.ceil(Math.max(bw, bh) / 96)),
    BW = Math.ceil(bw / B),
    BH = Math.ceil(bh / B);
  const known = new Uint8Array(bw * bh).fill(1);
  for (let j = 0; j < BH; j++)
    for (let i = 0; i < BW; i++) {
      const s1 = [0, 0, 0],
        s2 = [0, 0, 0];
      let n1 = 0,
        n2 = 0;
      for (let y = j * B; y < Math.min(bh, j * B + B); y++)
        for (let x = i * B; x < Math.min(bw, i * B + B); x++) {
          const q = (by + y) * w + bx + x;
          if (inside[y * bw + x]) {
            n2++;
            for (let c = 0; c < 3; c++) s2[c] += pick(out, bx + x, by + y, c);
          } else {
            n1++;
            for (let c = 0; c < 3; c++) s1[c] += data[q * 4 + c];
          }
        }
      if (n1 < B || n2 < B) continue;
      const d = s1.map((v, c) => v / n1 - s2[c] / n2);
      if (Math.max(...d.map(Math.abs)) > 26) continue; // a real edge runs along here
      for (let y = j * B; y < Math.min(bh, j * B + B); y++)
        for (let x = i * B; x < Math.min(bw, i * B + B); x++) {
          const p = y * bw + x;
          known[p] = 0;
          for (let c = 0; c < 3; c++) diff[p * 3 + c] = clampi(d[c], -14, 14);
        }
    }
  const mem = membrane(diff, known, bw, bh),
    res = new Uint8ClampedArray(data),
    left = new Uint8Array(hole);
  for (let y = fy0; y < fy1; y++)
    for (let x = fx0; x < fx1; x++) {
      const p = y * w + x;
      if (!hole[p] || x < t.x || y < t.y || x >= t.x + t.w || y >= t.y + t.h) continue;
      left[p] = 0;
      let u = -1,
        v = -1;
      if (nn) {
        const gx = clampi((((x - t.x) * G) / t.w) | 0, 0, G - 1),
          gy = clampi((((y - t.y) * G) / t.h) | 0, 0, G - 1),
          q = nn[gy * G + gx];
        if (q >= 0) {
          u = x + Math.round((((q % G) - gx) * t.w) / G);
          v = y + Math.round(((((q / G) | 0) - gy) * t.h) / G);
          if (u < t.x || v < t.y || u >= t.x + t.w || v >= t.y + t.h || hole[v * w + u]) u = -1;
        }
      }
      for (let c = 0; c < 3; c++) {
        let z = pick(out, x, y, c) + mem(x - bx, y - by, c);
        if (u >= 0) z += data[(v * w + u) * 4 + c] - pick(low, u, v, c);
        res[p * 4 + c] = z;
      }
    }
  return { data: res, left, odd };
}
// Grow a selection by a few pixels and make the soft edge used for blending.
function eraseMask({ mask, w, h, grow }) {
  const run = (a, r, f) => {
    // sliding maximum of a 0/1 mask through counts
    const o = new Uint8Array(a.length);
    for (let l = 0; l < f.lines; l++) {
      let s = 0;
      for (let i = 0; i < r && i < f.len; i++) s += a[l * f.jump + i * f.step];
      for (let i = 0; i < f.len; i++) {
        if (i + r < f.len) s += a[l * f.jump + (i + r) * f.step];
        if (i - r > 0) s -= a[l * f.jump + (i - r - 1) * f.step];
        o[l * f.jump + i * f.step] = s > 0 ? 1 : 0;
      }
    }
    return o;
  };
  let hole = new Uint8Array(w * h);
  for (let i = 0; i < hole.length; i++) hole[i] = mask[i] > 100 ? 1 : 0;
  hole = run(run(hole, grow, { lines: h, len: w, step: 1, jump: w }), grow, { lines: w, len: h, step: w, jump: 1 });
  // distance from the edge, counted up to grow
  const d = new Float32Array(w * h).fill(1e6);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!hole[p]) d[p] = 0;
      else {
        if (x) d[p] = Math.min(d[p], d[p - 1] + 1, y ? d[p - w - 1] + 1.4 : 1e6);
        if (y) d[p] = Math.min(d[p], d[p - w] + 1, x < w - 1 ? d[p - w + 1] + 1.4 : 1e6);
      }
    }
  const soft = new Uint8Array(w * h);
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const p = y * w + x;
      if (!d[p]) continue;
      if (x < w - 1) d[p] = Math.min(d[p], d[p + 1] + 1, y < h - 1 ? d[p + w + 1] + 1.4 : 1e6);
      if (y < h - 1) d[p] = Math.min(d[p], d[p + w] + 1, x ? d[p + w - 1] + 1.4 : 1e6);
      soft[p] = Math.min(1, d[p] / (grow + 1)) * 255;
    }
  return { hole, soft };
}
const mixIn = ({ data, fill, soft, opacity }) => {
  const o = new Uint8ClampedArray(data);
  for (let i = 0; i < soft.length; i++) {
    const a = (soft[i] / 255) * opacity;
    if (a) for (let c = 0; c < 3; c++) o[i * 4 + c] = data[i * 4 + c] * (1 - a) + fill[i * 4 + c] * a;
  }
  return o;
};

// ---------- portrait ----------
// Average of a over a square, three times over, counting only pixels the mask lets in, so hair and background stay out.
function softBlur(a, m, w, h, sigma) {
  const r = Math.max(1, Math.round(sigma * 0.94));
  let u = new Float32Array(w * h),
    v = Float32Array.from(m);
  for (let i = 0; i < u.length; i++) u[i] = a[i] * m[i];
  const run = (src, lines, len, step, jump) => {
    const o = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) {
      let s = 0;
      for (let i = 0; i < r && i < len; i++) s += src[l * jump + i * step];
      for (let i = 0; i < len; i++) {
        if (i + r < len) s += src[l * jump + (i + r) * step];
        if (i - r > 0) s -= src[l * jump + (i - r - 1) * step];
        o[l * jump + i * step] = s;
      }
    }
    return o;
  };
  const k = 1 / (2 * r + 1);
  for (let n = 0; n < 3; n++) {
    u = run(run(u, h, w, 1, w), w, h, w, 1);
    v = run(run(v, h, w, 1, w), w, h, w, 1);
    for (let i = 0; i < u.length; i++) {
      u[i] *= k * k;
      v[i] *= k * k;
    }
  }
  for (let i = 0; i < u.length; i++) u[i] = v[i] > 1e-3 ? u[i] / v[i] : a[i];
  return u;
}
// masks: 0..255 each. f: face width in pixels. The amounts are 0..1.
function portrait({ data, w, h, f, skin, white, iris, teeth, under, skinA, toneA, shineA, underA, eyesA, teethA }) {
  const n = w * h,
    m = new Float32Array(n),
    Y = new Float32Array(n),
    Cr = new Float32Array(n),
    Cb = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = skin[i] / 255;
    const r = data[i * 4],
      g = data[i * 4 + 1],
      b = data[i * 4 + 2];
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    Cr[i] = r - Y[i];
    Cb[i] = b - Y[i];
  }
  const y2 = Float32Array.from(Y),
    r2 = Float32Array.from(Cr),
    b2 = Float32Array.from(Cb);
  const wide = toneA || shineA || underA,
    Yw = wide && softBlur(Y, m, w, h, f * 0.09),
    Rw = wide && softBlur(Cr, m, w, h, f * 0.09),
    Bw = wide && softBlur(Cb, m, w, h, f * 0.09);
  if (skinA) {
    // Three layers: pores, blotches and the shape of the face. Blotches go, most of the pores stay, the shape is left alone.
    const a = softBlur(Y, m, w, h, Math.max(0.8, f * 0.006)),
      b = softBlur(Y, m, w, h, f * 0.03),
      ar = softBlur(Cr, m, w, h, f * 0.012),
      ab = softBlur(Cb, m, w, h, f * 0.012);
    for (let i = 0; i < n; i++)
      if (m[i]) {
        const mid = a[i] - b[i],
          fine = Y[i] - a[i],
          k = skinA * m[i];
        y2[i] -= k * ((0.95 * mid) / (1 + (mid / 20) ** 2) + (0.4 * fine) / (1 + (fine / 26) ** 2));
        r2[i] += k * 0.8 * (ar[i] - Cr[i]);
        b2[i] += k * 0.8 * (ab[i] - Cb[i]);
      }
  }
  if (wide)
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      if (toneA) {
        const k = toneA * m[i] * 0.8;
        r2[i] += k * (Rw[i] - r2[i]);
        b2[i] += k * (Bw[i] - b2[i]);
      }
      if (shineA) {
        // bright patches with little color in them, next to the skin around
        const over = y2[i] - Yw[i] - 7,
          pale = clampi((Rw[i] - Cr[i]) / 9 + 0.55, 0, 1);
        if (over > 0) {
          const k = shineA * m[i] * pale;
          y2[i] -= k * over * 0.8;
          r2[i] += k * 0.8 * (Rw[i] - r2[i]);
          b2[i] += k * 0.8 * (Bw[i] - b2[i]);
        }
      }
    }
  if (underA) {
    // lift the shadow under each eye toward the cheek below it; low frequencies only, so skin texture stays
    const low = softBlur(Y, m, w, h, f * 0.022),
      lr = softBlur(Cr, m, w, h, f * 0.022),
      lb = softBlur(Cb, m, w, h, f * 0.022),
      d = Math.round(f * 0.13);
    for (let i = 0; i < n; i++) {
      if (!under[i]) continue;
      const k = (underA * under[i]) / 255,
        q = i + d * w < n && m[i + d * w] > 0.5 ? i + d * w : i;
      y2[i] += k * 0.75 * clampi(Yw[q] - low[i], 0, 45);
      r2[i] += k * 0.6 * (Rw[q] - lr[i]);
      b2[i] += k * 0.6 * (Bw[q] - lb[i]);
    }
  }
  if (teethA)
    for (let i = 0; i < n; i++) {
      if (!teeth[i]) continue;
      const r = data[i * 4],
        g = data[i * 4 + 1],
        b = data[i * 4 + 2],
        mx = Math.max(r, g, b),
        sat = (mx - Math.min(r, g, b)) / (mx || 1),
        k = ((teethA * teeth[i]) / 255) * clampi((mx / 255 - 0.28) * 5, 0, 1) * clampi((0.6 - sat) * 5, 0, 1); // teeth, not gums or tongue
      r2[i] *= 1 - 0.75 * k;
      b2[i] *= 1 - 0.75 * k;
      y2[i] += k * 0.16 * y2[i] * (1 - y2[i] / 290);
    }
  if (eyesA) {
    const em = Float32Array.from({ length: n }, (_, i) => Math.max(white[i], iris[i]) / 255),
      low = softBlur(Y, em, w, h, f * 0.012);
    for (let i = 0; i < n; i++) {
      if (!em[i]) continue;
      const a = (eyesA * white[i]) / 255,
        c = (eyesA * iris[i]) / 255;
      r2[i] *= 1 - 0.6 * a + 0.35 * c;
      b2[i] *= 1 - 0.6 * a + 0.35 * c;
      y2[i] += a * 0.18 * y2[i] * (1 - y2[i] / 270) + c * (0.45 * y2[i] * (1 - y2[i] / 255) + 0.5 * (Y[i] - low[i]));
    }
  }
  const o = new Uint8ClampedArray(data);
  for (let i = 0; i < n; i++) {
    if (y2[i] === Y[i] && r2[i] === Cr[i] && b2[i] === Cb[i]) continue;
    const r = y2[i] + r2[i],
      b = y2[i] + b2[i];
    o[i * 4] = r;
    o[i * 4 + 2] = b;
    o[i * 4 + 1] = (y2[i] - 0.299 * r - 0.114 * b) / 0.587;
  }
  return o;
}

const OPS = { heal, autoSource, spots, eraseIn, eraseOut, eraseMask, mixIn, portrait };
onmessage = ({ data: m }) => {
  try {
    const r = OPS[m.op](m.a);
    postMessage({ id: m.id, r }, r?.buffer ? [r.buffer] : []);
  } catch (e) {
    postMessage({ id: m.id, error: e.message });
  }
};
