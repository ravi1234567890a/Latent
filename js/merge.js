// HDR merge, panorama and focus stacking.
import { canvas, clamp, toBlob, lerp } from './util.js';
import { defaults } from './params.js';
import { encodeHdr } from './decode.js';
import { decS } from './engine.js';
import { mul3, inv3, vec3 } from './geometry.js';
let w,
  n = 0;
const pend = new Map();
export const cvRun = (op, a) =>
  new Promise((r, j) => {
    if (!w) {
      w = new Worker(new URL('./cv-worker.js', import.meta.url));
      w.onmessage = ({ data: d }) => {
        const p = pend.get(d.id);
        pend.delete(d.id);
        d.error ? p[1](new Error(d.error)) : p[0](d.r);
      };
      w.onerror = (e) => {
        for (const p of pend.values()) p[1](new Error('The alignment library could not start.'));
        pend.clear();
        w = null;
      };
    }
    const id = ++n;
    pend.set(id, [r, j]);
    w.postMessage({ id, op, a });
  });
const smallOf = (c, L) => {
  const k = Math.min(1, L / Math.max(c.width, c.height)),
    t = canvas(c.width * k, c.height * k),
    x = t.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, 0, 0, t.width, t.height);
  return { im: x.getImageData(0, 0, t.width, t.height), k: t.width / c.width };
};
const scaleH = (H, k) => mul3([1 / k, 0, 0, 0, 1 / k, 0, 0, 0, 1], mul3(H, [k, 0, 0, 0, k, 0, 0, 0, 1])); // homography measured at scale k, for full pixels
const tick = () => new Promise((r) => setTimeout(r));

export async function mergeHDR(E, items, { deghost = true, align = true, onp } = {}) {
  // items: {s, rec}
  const L = Math.min(3200, Math.max(items[0].s.w, items[0].s.h)),
    k = L / Math.max(items[0].s.w, items[0].s.h),
    W = Math.round(items[0].s.w * k),
    H = Math.round(items[0].s.h * k);
  const p = { ...defaults(), lensOn: false };
  const f = [],
    sm = [];
  for (const it of items) {
    f.push(E.floats(it.s, p, W, H, { out: 2 }));
    const c = canvas(W, H);
    c.getContext('2d').putImageData(E.pixels(it.s, p, W, H), 0, 0);
    sm.push(smallOf(c, 1000));
    onp?.(0.1 + (0.2 * f.length) / items.length);
    await tick();
  }
  const ev = items.map(({ rec: { exif: e } }) => (e?.t && e?.iso ? Math.log2((e.t * e.iso) / (e.f || 8) ** 2) : null));
  const mean = f.map((a) => {
    let s = 0,
      c = 0;
    for (let i = 1; i < a.length; i += 404) {
      if (a[i] > 0.02 && a[i] < 0.9) {
        s += Math.log2(a[i]);
        c++;
      }
    }
    return c ? s / c : 0;
  });
  const useE = ev.every((v) => v != null) && new Set(ev.map((v) => v.toFixed(1))).size > 1;
  const rel = useE ? ev : mean;
  const ord = [...rel.keys()].sort((a, b) => rel[a] - rel[b]),
    ref = ord[ord.length >> 1];
  // exposure ratio to the reference, measured on pixels well exposed in both
  const g = f.map((a, i) => {
    if (i === ref) return 1;
    const r = [];
    for (let q = 1; q < a.length; q += 404) {
      const x = a[q],
        y = f[ref][q];
      if (x > 0.03 && x < 0.85 && y > 0.03 && y < 0.85) r.push(x / y);
    }
    r.sort((u, v) => u - v);
    return r.length > 60 ? r[r.length >> 1] : 2 ** (rel[i] - rel[ref]);
  });
  const al = align ? await cvRun('align', { images: sm.map((x) => x.im), ref }).catch(() => null) : null;
  onp?.(0.5);
  const o = new Float32Array(W * H * 4),
    wt = new Float32Array(W * H),
    R = f[ref];
  const bright = ord.at(-1),
    dark = ord[0];
  for (let i = 0; i < f.length; i++) {
    const a = f[i],
      Hm = i !== ref && al?.[i] ? inv3(scaleH(al[i].H, sm[i].k)) : null,
      gi = g[i];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let u = x,
          v = y;
        if (Hm) {
          [u, v] = vec3(Hm, x, y);
          if (u < 0 || v < 0 || u > W - 1.01 || v > H - 1.01) continue;
        }
        const x0 = u | 0,
          y0 = v | 0,
          fx = u - x0,
          fy = v - y0,
          q = (y0 * W + x0) * 4,
          d = y * W + x;
        const c = [0, 0, 0];
        for (let z = 0; z < 3; z++)
          c[z] = Hm
            ? (a[q + z] * (1 - fx) + a[q + 4 + z] * fx) * (1 - fy) + (a[q + W * 4 + z] * (1 - fx) + a[q + W * 4 + 4 + z] * fx) * fy
            : a[q + z];
        const m = Math.max(c[0], c[1], c[2]),
          l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        let ww = Math.min(1, Math.max(0, l) * 22) * (1 - clamp((m - 0.72) / 0.24));
        if (i === bright) ww = Math.max(ww, m < 0.7 ? 0.25 : 0);
        if (i === dark) ww = Math.max(ww, 0.02 + clamp((m - 0.5) * 2) * 0.5);
        if (deghost && i !== ref) {
          const e = 0.2126 * R[d * 4] + 0.7152 * R[d * 4 + 1] + 0.0722 * R[d * 4 + 2],
            t = l / gi;
          if (e > 0.02 && e < 0.85) {
            const df = Math.abs(Math.log2((t + 0.01) / (e + 0.01)));
            ww *= Math.exp(-df * df * 2.2);
          }
        }
        if (i === ref) ww = Math.max(ww, 1e-4);
        for (let z = 0; z < 3; z++) o[d * 4 + z] += (c[z] / gi) * ww;
        wt[d] += ww;
      }
    onp?.(0.5 + (0.45 * (i + 1)) / f.length);
    await tick();
  }
  for (let i = 0; i < W * H; i++) for (let z = 0; z < 3; z++) o[i * 4 + z] /= wt[i] || 1;
  // Keep only the area every aligned photo covers.
  const hs = f.map((_, i) => (i !== ref && al?.[i] ? inv3(scaleH(al[i].H, sm[i].k)) : null)).filter(Boolean),
    out = (x, y) =>
      hs.some((m) => {
        const [u, v] = vec3(m, x, y);
        return u < 0 || v < 0 || u > W - 1.01 || v > H - 1.01;
      });
  let l = 0,
    t = 0,
    r = W - 1,
    b = H - 1;
  const side = [
      () => [
        [l, t],
        [l, b],
        [l, (t + b) / 2],
      ],
      () => [
        [r, t],
        [r, b],
        [r, (t + b) / 2],
      ],
      () => [
        [l, t],
        [r, t],
        [(l + r) / 2, t],
      ],
      () => [
        [l, b],
        [r, b],
        [(l + r) / 2, b],
      ],
    ],
    mv = [() => l++, () => r--, () => t++, () => b--];
  if (hs.length)
    for (let i = 0; i < W * 0.15; i++) {
      let any = false;
      side.forEach((q, j) => {
        if (out(...q()[2])) {
          mv[j]();
          any = true;
        }
      });
      if (!any) {
        if (![0, 1, 2, 3].some((j) => side[j]().some((q) => out(...q)))) break;
        mv.forEach((m) => m());
      }
    }
  const cw = r - l + 1,
    ch = b - t + 1,
    oc = new Float32Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) oc.set(o.subarray(((y + t) * W + l) * 4, ((y + t) * W + l + cw) * 4), y * cw * 4);
  return { blob: encodeHdr(oc, cw, ch), w: cw, h: ch, aligned: !!al, stops: +Math.log2(Math.max(...g) / Math.min(...g)).toFixed(1) };
}

const cyl = (c, f) => {
  const W = c.width,
    H = c.height,
    t = canvas(W, H),
    x = t.getContext('2d');
  for (let u = 0; u < W; u++) {
    const th = (u - W / 2) / f;
    if (Math.abs(th) > 1.45) continue;
    const sx = Math.tan(th) * f + W / 2;
    if (sx < 0 || sx >= W - 1) continue;
    const hh = H * Math.cos(th);
    x.drawImage(c, sx, 0, 1, H, u, (H - hh) / 2, 1, hh);
  }
  return t;
};
export async function mergePano(cvs, { projection = 'cylindrical', warp = 100, focal, onp, max = 20e6 } = {}) {
  let im = cvs;
  if (projection === 'cylindrical')
    im = cvs.map((c) => cyl(c, focal ? focal * Math.max(c.width, c.height) : Math.max(c.width, c.height) * 1.05));
  const sm = im.map((c) => smallOf(c, 900));
  onp?.(0.1);
  const pr = await cvRun('pairs', { images: sm.map((s) => s.im) });
  onp?.(0.35);
  if (!pr.length) throw new Error('These photos do not overlap enough to stitch.');
  const N = im.length,
    deg = Array(N).fill(0);
  pr.forEach((p) => {
    deg[p.i] += p.inl;
    deg[p.j] += p.inl;
  });
  const adj = pr.sort((a, b) => b.inl - a.inl);
  let root = 0,
    bestE = 1e9;
  for (let r = 0; r < N; r++) {
    const d = Array(N).fill(99);
    d[r] = 0;
    for (let k = 0; k < N; k++)
      for (const e of adj) {
        d[e.j] = Math.min(d[e.j], d[e.i] + 1);
        d[e.i] = Math.min(d[e.i], d[e.j] + 1);
      }
    const m = Math.max(...d.filter((x) => x < 99));
    if (deg[r] && m < bestE) {
      bestE = m;
      root = r;
    }
  }
  const Hs = Array(N).fill(null);
  Hs[root] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let go = true;
  while (go) {
    go = false;
    for (const e of adj) {
      const H = scaleH(e.H, sm[0].k);
      if (Hs[e.i] && !Hs[e.j]) {
        Hs[e.j] = mul3(Hs[e.i], H);
        go = true;
        break;
      }
      if (Hs[e.j] && !Hs[e.i]) {
        Hs[e.i] = mul3(Hs[e.j], inv3(H));
        go = true;
        break;
      }
    }
  }
  const used = Hs.map((h, i) => (h ? i : -1)).filter((i) => i >= 0);
  if (used.length < 2) throw new Error('Only one photo could be placed. Try photos with more overlap.');
  let x0 = 1e9,
    y0 = 1e9,
    x1 = -1e9,
    y1 = -1e9;
  for (const i of used)
    for (const [a, b] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0.5, 0],
      [0.5, 1],
    ]) {
      const [x, y] = vec3(Hs[i], a * im[i].width, b * im[i].height);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const k = Math.min(1, Math.sqrt(max / ((x1 - x0) * (y1 - y0)))),
    W = Math.round((x1 - x0) * k),
    H = Math.round((y1 - y0) * k);
  if (W * H > 9e7 || x1 - x0 > 12 * im[0].width) throw new Error('The photos could not be aligned reliably.');
  const src = used.map((i) => {
    const c = im[i],
      x = c.getContext('2d', { willReadFrequently: true }),
      d = x.getImageData(0, 0, c.width, c.height),
      l = canvas(Math.max(8, c.width / 24), Math.max(8, c.height / 24)),
      y = l.getContext('2d', { willReadFrequently: true });
    y.imageSmoothingQuality = 'high';
    y.drawImage(c, 0, 0, l.width, l.height);
    return {
      d: d.data,
      w: c.width,
      h: c.height,
      l: y.getImageData(0, 0, l.width, l.height),
      Hi: inv3(mul3([k, 0, -x0 * k, 0, k, -y0 * k, 0, 0, 1], Hs[i])),
      g: [1, 1, 1],
    };
  });
  // gain match on overlaps
  const st = Math.max(4, (W / 260) | 0),
    ov = src.map(() => src.map(() => [0, 0, 0, 0]));
  const samp = (s, x, y) => {
    const [u, v] = vec3(s.Hi, x, y);
    if (u < 2 || v < 2 || u >= s.w - 3 || v >= s.h - 3) return null;
    const q = ((v | 0) * s.w + (u | 0)) * 4;
    return s.d[q + 3] > 250 ? q : null;
  };
  for (let y = 0; y < H; y += st)
    for (let x = 0; x < W; x += st) {
      const q = src.map((s) => samp(s, x, y));
      for (let a = 0; a < q.length; a++)
        if (q[a] != null)
          for (let b = 0; b < q.length; b++)
            if (b !== a && q[b] != null) {
              for (let c = 0; c < 3; c++) ov[a][b][c] += src[a].d[q[a] + c];
              ov[a][b][3]++;
            }
    }
  const r0 = used.indexOf(root);
  for (let it = 0; it < 30; it++)
    for (let a = 0; a < src.length; a++) {
      if (a === r0) continue;
      for (let c = 0; c < 3; c++) {
        let nu = 0,
          de = 0;
        for (let b = 0; b < src.length; b++)
          if (ov[a][b][3] > 5) {
            nu += ov[b][a][c] * src[b].g[c];
            de += ov[a][b][c];
          }
        if (de) src[a].g[c] = clamp(nu / de, 0.5, 2);
      }
    }
  const out = new ImageData(W, H),
    o = out.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let tw = 0,
        best = 0,
        hb = null;
      const lo = [0, 0, 0],
        hi = [0, 0, 0];
      for (const s of src) {
        const [u, v, ww] = vec3(s.Hi, x, y);
        if (ww <= 0 || u < 1 || v < 1 || u >= s.w - 2 || v >= s.h - 2) continue;
        const a = u | 0,
          b = v | 0,
          q = (b * s.w + a) * 4;
        if (s.d[q + 3] < 250 || s.d[q + s.w * 4 + 7] < 250) continue;
        const wt = ((Math.min(u, s.w - u) / s.w) * Math.min(v, s.h - v)) / s.h + 1e-5,
          lx = clamp((u / s.w) * s.l.width - 0.5, 0, s.l.width - 1.01),
          ly = clamp((v / s.h) * s.l.height - 0.5, 0, s.l.height - 1.01),
          A = lx | 0,
          B = ly | 0,
          fx = lx - A,
          fy = ly - B,
          Q = (B * s.l.width + A) * 4,
          ld = s.l.data,
          lw = s.l.width * 4;
        const L = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          L[c] =
            ((ld[Q + c] * (1 - fx) + ld[Q + 4 + c] * fx) * (1 - fy) + (ld[Q + lw + c] * (1 - fx) + ld[Q + lw + 4 + c] * fx) * fy) * s.g[c];
          lo[c] += L[c] * wt;
        }
        tw += wt;
        if (wt > best) {
          best = wt;
          const p = u - a,
            r = v - b,
            z = s.w * 4;
          for (let c = 0; c < 3; c++)
            hi[c] =
              ((s.d[q + c] * (1 - p) + s.d[q + 4 + c] * p) * (1 - r) + (s.d[q + z + c] * (1 - p) + s.d[q + z + 4 + c] * p) * r) * s.g[c] -
              L[c];
        }
      }
      if (tw) {
        const q = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) o[q + c] = lo[c] / tw + hi[c];
        o[q + 3] = 255;
      }
    }
    if (y % 64 === 0) {
      onp?.(0.4 + (0.5 * y) / H);
      await tick();
    }
  }
  let c = canvas(W, H);
  c.getContext('2d').putImageData(out, 0, 0);
  c = warp > 0 ? boundaryWarp(c, warp / 100) : c;
  c = trim(c);
  return { canvas: c, used: used.length, total: N };
}
// Stretch each column, then each row, so an irregular stitched edge meets the frame.
// Drops thin slivers at the sides, where stretching to the frame would smear.
function dropSlivers(c) {
  const W = c.width,
    H = c.height,
    d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const span = (n, m, at) => {
    const o = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j += 4) o[i] += at(i, j) ? 4 : 0;
    return o;
  };
  const keep = (v) => {
    const t = Math.max(...v) * 0.82;
    let a = 0,
      b = v.length;
    while (a < b && v[a] < t) a++;
    while (b > a && v[b - 1] < t) b--;
    return [a, b];
  };
  const al = (x, y) => d[(y * W + x) * 4 + 3] > 200,
    [l, r] = keep(span(W, H, al)),
    [t, b] = keep(span(H, W, (y, x) => al(x, y)));
  if (r - l < W * 0.4 || b - t < H * 0.4) return c;
  const o = canvas(r - l, b - t);
  o.getContext('2d').drawImage(c, -l, -t);
  return o;
}
function boundaryWarp(c0, amt) {
  let c = dropSlivers(c0);
  for (const vert of [true, false]) {
    const W = c.width,
      H = c.height,
      d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data,
      n = vert ? W : H,
      m = vert ? H : W,
      al = (i, j) => d[((vert ? j : i) * W + (vert ? i : j)) * 4 + 3] > 200;
    let a = [],
      b = [];
    for (let i = 0; i < n; i++) {
      let s = 0,
        e = m - 1;
      while (s < m && !al(i, s)) s++;
      while (e > s && !al(i, e)) e--;
      a.push(s >= m ? null : s);
      b.push(s >= m ? null : e + 1);
    }
    const fill = (v, def) => {
      let last = v.find((x) => x != null) ?? def;
      return v.map((x) => (x == null ? last : (last = x)));
    };
    a = fill(a, 0);
    b = fill(b, m);
    const r = Math.max(4, (n / 60) | 0),
      mx = (v, f) =>
        v.map((_, i) => {
          let q = v[i];
          for (let k = -r; k <= r; k++) q = f(q, v[clamp(i + k, 0, n - 1)]);
          return q;
        }),
      sm = (v) =>
        v.map((_, i) => {
          let s = 0;
          for (let k = -r; k <= r; k++) s += v[clamp(i + k, 0, n - 1)];
          return s / (2 * r + 1);
        });
    a = sm(mx(a, Math.max));
    b = sm(mx(b, Math.min));
    const t = canvas(W, H),
      x = t.getContext('2d');
    for (let i = 0; i < n; i++) {
      const s = lerp(0, a[i], amt),
        e = lerp(m, b[i], amt),
        h2 = e - s;
      vert ? x.drawImage(c, i, s, 1, h2, i, 0, 1, H) : x.drawImage(c, s, i, h2, 1, 0, i, W, 1);
    }
    c = t;
  }
  return c;
}
function trim(c) {
  const W = c.width,
    H = c.height,
    d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  let l = 0,
    t = 0,
    r = W,
    b = H;
  const bad = (x, y) => d[(y * W + x) * 4 + 3] < 250;
  const cnt = (side) => {
    let n = 0;
    const S = 160;
    for (let i = 0; i <= S; i++) {
      const x = side < 2 ? clamp(Math.round(lerp(l, r - 1, i / S)), l, r - 1) : side === 2 ? l : r - 1,
        y = side >= 2 ? clamp(Math.round(lerp(t, b - 1, i / S)), t, b - 1) : side ? b - 1 : t;
      n += bad(x, y);
    }
    return n / S;
  };
  for (let i = 0; i < W + H; i++) {
    const q = [0, 1, 2, 3].map(cnt),
      m = Math.max(...q);
    if (m === 0 || r - l < 40 || b - t < 40) break;
    const k = q.indexOf(m),
      st = Math.max(1, Math.round((k < 2 ? H : W) / 500));
    k === 0 ? (t += st) : k === 1 ? (b -= st) : k === 2 ? (l += st) : (r -= st);
  }
  const o = canvas(r - l, b - t);
  o.getContext('2d').drawImage(c, -l, -t);
  return o;
}

export async function mergeFocus(cvs, { onp } = {}) {
  const W = cvs[0].width,
    H = cvs[0].height,
    ref = cvs.length >> 1,
    sm = cvs.map((c) => smallOf(c, 1000));
  const al = await cvRun('align', { images: sm.map((s) => s.im), ref }).catch(() => null);
  onp?.(0.3);
  const acc = new Float32Array(W * H * 3),
    ws = new Float32Array(W * H);
  for (let i = 0; i < cvs.length; i++) {
    const x = cvs[i].getContext('2d', { willReadFrequently: true }),
      d = x.getImageData(0, 0, W, H).data,
      Hm = i !== ref && al?.[i] ? inv3(scaleH(al[i].H, sm[i].k)) : null,
      c = new Float32Array(W * H * 3),
      g = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let X = 0; X < W; X++) {
        let u = X,
          v = y;
        if (Hm) {
          [u, v] = vec3(Hm, X, y);
          u = clamp(u, 0, W - 1.01);
          v = clamp(v, 0, H - 1.01);
        }
        const a = u | 0,
          b = v | 0,
          p = u - a,
          r = v - b,
          q = (b * W + a) * 4,
          z = W * 4,
          o = y * W + X;
        for (let k = 0; k < 3; k++)
          c[o * 3 + k] = Hm
            ? (d[q + k] * (1 - p) + d[q + 4 + k] * p) * (1 - r) + (d[q + z + k] * (1 - p) + d[q + z + 4 + k] * p) * r
            : d[q + k];
        g[o] = c[o * 3 + 1];
      }
    const k = 8,
      w2 = Math.ceil(W / k),
      h2 = Math.ceil(H / k),
      e = new Float32Array(w2 * h2);
    for (let y = 2; y < H - 2; y++)
      for (let X = 2; X < W - 2; X++) {
        const o = y * W + X;
        e[((y / k) | 0) * w2 + ((X / k) | 0)] +=
          Math.abs(2 * g[o] - g[o - 2] - g[o + 2]) + Math.abs(2 * g[o] - g[o - 2 * W] - g[o + 2 * W]);
      }
    const s2 = new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y++)
      for (let X = 0; X < w2; X++) {
        let s = 0;
        for (let j = -2; j <= 2; j++) for (let q = -2; q <= 2; q++) s += e[clamp(y + j, 0, h2 - 1) * w2 + clamp(X + q, 0, w2 - 1)];
        s2[y * w2 + X] = (s / 1600 + 0.05) ** 5;
      }
    for (let y = 0; y < H; y++)
      for (let X = 0; X < W; X++) {
        const u = clamp((X + 0.5) / k - 0.5, 0, w2 - 1.01),
          v = clamp((y + 0.5) / k - 0.5, 0, h2 - 1.01),
          a = u | 0,
          b = v | 0,
          p = u - a,
          r = v - b,
          q = b * w2 + a,
          wv = (s2[q] * (1 - p) + s2[q + 1] * p) * (1 - r) + (s2[q + w2] * (1 - p) + s2[q + w2 + 1] * p) * r,
          o = y * W + X;
        for (let z = 0; z < 3; z++) acc[o * 3 + z] += c[o * 3 + z] * wv;
        ws[o] += wv;
      }
    onp?.(0.3 + (0.65 * (i + 1)) / cvs.length);
    await tick();
  }
  const o = new ImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    for (let z = 0; z < 3; z++) o.data[i * 4 + z] = acc[i * 3 + z] / ws[i];
    o.data[i * 4 + 3] = 255;
  }
  const c = canvas(W, H);
  c.getContext('2d').putImageData(o, 0, 0);
  return c;
}

// Straighten and square up buildings from the lines in the picture, or from lines the user drew.
export function solveUpright(lines, W, H, mode) {
  // lines: [x1,y1,x2,y2,kind?] px. mode: level | vertical | auto | full | guided
  const L = Math.max(W, H) / 2,
    seg = lines
      .map((l) => {
        const a = [(l[0] - W / 2) / L, (l[1] - H / 2) / L],
          b = [(l[2] - W / 2) / L, (l[3] - H / 2) / L],
          ang = Math.atan2(b[1] - a[1], b[0] - a[0]),
          dv = Math.abs(Math.abs(ang) - Math.PI / 2),
          dh = Math.min(Math.abs(ang), Math.PI - Math.abs(ang));
        const kind = l[4] || (dv < 0.38 ? 'v' : dh < 0.3 ? 'h' : null);
        return { a, b, w: Math.hypot(a[0] - b[0], a[1] - b[1]), kind };
      })
      .filter((s) => s.kind);
  if (!seg.length) return null;
  const cost = ([r, v, h]) => {
    let c = 0;
    const R = (r * Math.PI) / 180,
      cs = Math.cos(R),
      sn = Math.sin(R);
    for (const s of seg) {
      const t = ([x, y]) => {
        const w = (h / 100) * 0.55 * x + (v / 100) * 0.55 * y + 1;
        x /= w;
        y /= w;
        return [cs * x - sn * y, sn * x + cs * y];
      };
      const a = t(s.a),
        b = t(s.b),
        an = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const e = s.kind === 'v' ? Math.abs(Math.abs(an) - Math.PI / 2) : Math.min(Math.abs(an), Math.PI - Math.abs(an));
      c += s.w * Math.min(e, mode === 'guided' ? 9 : 0.09);
    }
    return c / seg.reduce((a, s) => a + s.w, 0) + (mode === 'guided' ? 1e-6 : 1.5e-5) * (r * r * 0.4 + v * v * 0.05 + h * h * 0.12);
  };
  const free = { level: [1, 0, 0], vertical: [1, 1, 0], auto: [1, 1, 0.6], full: [1, 1, 1], guided: [1, 1, 1] }[mode];
  if (mode === 'guided') {
    free[1] = seg.filter((s) => s.kind === 'v').length > 1 ? 1 : 0;
    free[2] = seg.filter((s) => s.kind === 'h').length > 1 ? 1 : 0;
  }
  let x = [0, 0, 0],
    best = cost(x);
  for (const st of [
    [6, 40, 40],
    [2, 14, 14],
    [0.7, 5, 5],
    [0.25, 2, 2],
    [0.08, 0.7, 0.7],
  ])
    for (let it = 0; it < 30; it++) {
      let imp = false;
      for (let i = 0; i < 3; i++)
        if (free[i])
          for (const d of [1, -1]) {
            const y = [...x];
            y[i] = clamp(y[i] + d * st[i], i ? -100 : -15, i ? 100 : 15);
            const c = cost(y);
            if (c < best - 1e-9) {
              best = c;
              x = y;
              imp = true;
            }
          }
      if (!imp) break;
    }
  return { gRot: +x[0].toFixed(1), gVert: Math.round(x[1] * (mode === 'auto' ? 0.85 : 1)), gHorz: Math.round(x[2] * free[2]) };
}
