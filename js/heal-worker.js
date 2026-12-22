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
function patchFill(rgb, mask, w, h) {
  const levels = [];
  let W = w,
    H = h,
    a = rgb,
    m = mask;
  levels.push([a, m, W, H]);
  while (Math.min(W, H) > 40 && levels.length < 6) {
    const W2 = W >> 1,
      H2 = H >> 1;
    a = shrink(a, W, H, W2, H2, 3);
    m = shrink(m, W, H, W2, H2, 1).map((v) => (v > 0.05 ? 1 : 0));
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
function spots({ data, w, h, limit, kind, allow }) {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    L[i] = kind === 'blemish' ? data[i * 4 + 1] * 1.3 - data[i * 4] * 0.3 : (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) / 4;
  const box = (a, r) => {
    const t = new Float32Array(a.length),
      o = new Float32Array(a.length);
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -r; x < w; x++) {
        s += a[y * w + Math.min(w - 1, x + r)];
        if (x > 0) s -= a[y * w + Math.max(0, x - r - 1)];
        else if (x <= 0 && x > -r) s += 0;
        if (x >= 0) t[y * w + x] = s / Math.min(2 * r + 1, x + r + 1);
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y < h; y++) {
        s += t[Math.min(h - 1, y + r) * w + x];
        if (y > 0) s -= t[Math.max(0, y - r - 1) * w + x];
        if (y >= 0) o[y * w + x] = s / Math.min(2 * r + 1, y + r + 1);
      }
    }
    return o;
  };
  const found = [];
  for (const r of kind === 'blemish' ? [3, 5, 8] : [3, 6, 10]) {
    const a = box(L, r),
      b = box(L, r * 3),
      d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = b[i] - a[i];
    const va = box(d.map(Math.abs), r * 5),
      th = kind === 'blemish' ? 3.2 : 2.4;
    for (let y = r * 3; y < h - r * 3; y++)
      for (let x = r * 3; x < w - r * 3; x++) {
        const p = y * w + x,
          v = d[p];
        if (v < th || v < va[p] * 4.2 || (kind === 'dust' && va[p] > 1.6)) continue;
        if (allow && allow[p] < 140) continue;
        if (d[p - 1] > v || d[p + 1] >= v || d[p - w] > v || d[p + w] >= v) continue;
        found.push({ x: (x + 0.5) / w, y: (y + 0.5) / h, r: (r * 1.9) / Math.max(w, h), v: v / (va[p] + 0.3) });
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
onmessage = ({ data: m }) => {
  try {
    const r = { heal, autoSource, spots }[m.op](m.a);
    postMessage({ id: m.id, r }, r?.buffer ? [r.buffer] : []);
  } catch (e) {
    postMessage({ id: m.id, error: e.message });
  }
};
