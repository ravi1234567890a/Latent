// HDR merge, panorama and focus stacking.
import { canvas, clamp } from './util.js';
import { defaults } from './params.js';
import { encodeHdr } from './decode.js';
import { decS } from './engine.js';
import { mul3, inv3, vec3 } from './geometry.js';
import { stitch } from './pano.js';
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

// load(i, long) gives photo i with its edits as { canvas, size }, where size is its full [width, height].
export async function mergePano(n, load, { projection = 'auto', warp = 100, focal, onp, signal, side = 8192, area = 6e7 } = {}) {
  const px = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height),
    small = [],
    sizes = [];
  for (let i = 0; i < n; i++) {
    signal?.throwIfAborted();
    const r = await load(i, 1000);
    small.push(px(r.canvas));
    sizes.push(r.size);
    onp?.((0.15 * (i + 1)) / n);
  }
  const r = await stitch({
    small,
    sizes,
    focal,
    warp: warp / 100,
    shape: projection,
    max: { side, area },
    onp,
    signal,
    match: (images) => cvRun('pairs', { images }),
    full: async (i, k) => px((await load(i, Math.ceil(Math.max(...sizes[i]) * k))).canvas),
  });
  const c = canvas(r.image.width, r.image.height);
  c.getContext('2d').putImageData(r.image, 0, 0);
  return { ...r, image: null, canvas: c };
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
