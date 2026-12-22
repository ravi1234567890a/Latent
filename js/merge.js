// HDR merge, panorama and focus stacking.
import { canvas, clamp } from './util.js';
import { defaults } from './params.js';
import { mul3, inv3, vec3 } from './geometry.js';
import { stitch, alignFlat } from './pano.js';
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

// items: {s, rec}. Works through the photo in tiles at full size, so memory use stays small.
export async function mergeHDR(E, items, { deghost = true, align = true, onp, signal, side = 8192, area = 5e7 } = {}) {
  const N = items.length,
    p = { ...defaults(), lensOn: false },
    sizes = items.map((it) => {
      const k = Math.min(1, side / Math.max(it.s.w, it.s.h), Math.sqrt(area / (it.s.w * it.s.h)));
      return [Math.round(it.s.w * k), Math.round(it.s.h * k)];
    });
  // Small copies decide everything: order, alignment, brightness steps and what moved.
  const sm = [];
  for (const [i, it] of items.entries()) {
    signal?.throwIfAborted();
    const k = Math.min(1, 1000 / Math.max(...sizes[i])),
      w = Math.round(sizes[i][0] * k),
      h = Math.round(sizes[i][1] * k);
    sm.push({ w, h, f: E.floats(it.s, p, w, h, { out: 2 }), im: E.pixels(it.s, p, w, h) });
    onp?.((0.15 * (i + 1)) / N);
    await tick();
  }
  const ev = items.map(({ rec: { exif: e } }) => (e?.t && e?.iso ? Math.log2((e.t * e.iso) / (e.f || 8) ** 2) : null)),
    mean = sm.map(({ f }) => {
      let s = 0,
        c = 0;
      for (let i = 1; i < f.length; i += 44) {
        s += Math.log2(clamp(f[i], 0.004, 1));
        c++;
      }
      return s / c;
    }),
    useE = ev.every((v) => v != null) && new Set(ev.map((v) => v.toFixed(1))).size > 1,
    rel = useE ? ev : mean,
    ord = [...rel.keys()].sort((a, b) => rel[a] - rel[b]);
  // The reference is the photo with most well exposed pixels; the others follow it.
  const good = sm.map(({ f }) => {
      let c = 0;
      for (let i = 1; i < f.length; i += 44) c += f[i] > 0.02 && f[i] < 0.8;
      return c;
    }),
    ref = ord.reduce((b, i) => (good[i] > good[b] * 1.15 ? i : b), ord[N >> 1]);
  let al = sm.map(() => ({ H: [1, 0, 0, 0, 1, 0, 0, 0, 1] })),
    lost = 0;
  if (align) {
    const pr = await cvRun('pairs', { images: sm.map((x) => x.im) }).catch(() => []),
      first = sm.map(() => null);
    first[ref] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // Neighboring exposures match best, so step from one to the next.
    for (let go = true; go; ) {
      go = false;
      for (const e of [...pr].sort((a, b) => b.inl - a.inl)) {
        if (!!first[e.i] === !!first[e.j]) continue;
        if (first[e.i]) first[e.j] = mul3(inv3(e.H), first[e.i]);
        else first[e.i] = mul3(e.H, first[e.j]);
        go = true;
        break;
      }
    }
    signal?.throwIfAborted();
    onp?.(0.25);
    al = alignFlat(
      sm.map((x) => x.im),
      ref,
      first,
    );
    // A photo too dark or bright to compare follows its neighbor in exposure.
    const at = ord.indexOf(ref);
    for (const dir of [-1, 1])
      for (let k = at + dir; ord[k] !== undefined; k += dir)
        if (!al[ord[k]]) {
          lost++;
          al[ord[k]] = { H: first[ord[k]] ? fromPx(first[ord[k]], sm[ref], sm[ord[k]]) : al[ord[k - dir]].H };
        }
  }
  onp?.(0.35);
  await tick();
  // Small copies again, all lined up with the reference.
  const { w, h } = sm[ref],
    L = Math.max(w, h),
    lum = sm.map((q, i) => {
      const o = new Float32Array(w * h).fill(-1),
        M = al[i].H,
        l = Math.max(q.w, q.h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const v = vec3(M, (x + 0.5 - w / 2) / L, (y + 0.5 - h / 2) / L),
            u = v[0] * l + q.w / 2 - 0.5,
            t = v[1] * l + q.h / 2 - 0.5;
          if (u < 0 || t < 0 || u >= q.w - 1 || t >= q.h - 1) continue;
          const a = u | 0,
            b = t | 0,
            fx = u - a,
            fy = t - b,
            z = (b * q.w + a) * 4,
            Y = (c) => 0.2126 * q.f[c] + 0.7152 * q.f[c + 1] + 0.0722 * q.f[c + 2];
          o[y * w + x] = (Y(z) * (1 - fx) + Y(z + 4) * fx) * (1 - fy) + (Y(z + q.w * 4) * (1 - fx) + Y(z + q.w * 4 + 4) * fx) * fy;
        }
      return o;
    });
  // Brightness steps, measured between neighbors on pixels well exposed in both.
  const mid = (r) => r.sort((a, b) => a - b)[r.length >> 1],
    step = (i, j) => {
      const r = [];
      for (let q = 0; q < w * h; q += 3) {
        const x = lum[i][q],
          y = lum[j][q];
        if (x > 0.02 && x < 0.7 && y > 0.02 && y < 0.7) r.push(Math.log2(x / y));
      }
      return r.length > 200 ? mid(r) : rel[i] - rel[j];
    },
    lg = Array(N).fill(0),
    r0 = ord.indexOf(ref);
  for (const dir of [-1, 1])
    for (let k = r0 + dir; ord[k] !== undefined; k += dir) lg[ord[k]] = lg[ord[k - dir]] + step(ord[k], ord[k - dir]);
  const g = lg.map((v) => 2 ** v);
  // What moved: compare each photo with the best exposed view of every spot. Cameras bend tones in JPEGs, so the usual difference at each brightness is allowed for.
  let still = null;
  if (deghost) {
    const near = [...ord].sort((a, b) => Math.abs(lg[a]) - Math.abs(lg[b])),
      ok = (v) => v > 0.012 && v < 0.8,
      base = new Float32Array(w * h),
      who = new Int16Array(w * h).fill(-1);
    for (let q = 0; q < w * h; q++)
      for (const i of near)
        if (ok(lum[i][q])) {
          base[q] = Math.log2(lum[i][q]) - lg[i];
          who[q] = i;
          break;
        }
    still = lum.map((a, i) => {
      const bins = Array.from({ length: 24 }, () => []),
        bin = (q) => clamp(Math.floor((base[q] + 9) * 2), 0, 23),
        use = (q) => who[q] >= 0 && who[q] !== i && ok(a[q]);
      for (let q = 0; q < w * h; q += 2) if (use(q)) bins[bin(q)].push(Math.log2(a[q]) - lg[i] - base[q]);
      const usual = bins.map((b) => (b.length > 40 ? mid(b) : 0)),
        d = new Float32Array(w * h);
      for (let q = 0; q < w * h; q++) if (use(q)) d[q] = Math.min(3, Math.abs(Math.log2(a[q]) - lg[i] - base[q] - usual[bin(q)]));
      // Single pixels differ from noise and tiny shifts; a moved thing differs over an area.
      const R = Math.max(2, Math.round(L / 260)),
        s = boxBlur(d, w, h, R),
        z = new Float32Array(w * h);
      for (let q = 0; q < w * h; q++) z[q] = clamp((s[q] - 0.28) / 0.22);
      const wide = boxBlur(z, w, h, R * 2);
      return wide.map((v) => 1 - clamp(v * 2.5));
    });
  }
  signal?.throwIfAborted();
  onp?.(0.42);
  // The area every photo covers.
  const [W, H] = sizes[ref],
    LL = Math.max(W, H),
    maps = al.map(({ H: M }, i) => {
      const [iw, ih] = sizes[i],
        l = Math.max(iw, ih);
      return i === ref
        ? null
        : mul3(
            [l, 0, iw / 2 - 0.5, 0, l, ih / 2 - 0.5, 0, 0, 1],
            mul3(M, [1 / LL, 0, (0.5 - W / 2) / LL, 0, 1 / LL, (0.5 - H / 2) / LL, 0, 0, 1]),
          );
    }),
    box = common(maps, sizes, W, H),
    cw = box.r - box.l,
    ch = box.b - box.t,
    head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${ch} +X ${cw}\n`),
    file = new Uint8Array(head.length + cw * ch * 4);
  file.set(head);
  const T = 1024,
    dark = ord[0],
    bright = ord.at(-1),
    piece = (i, x, y, tw, th) =>
      E.floats(items[i].s, p, tw, th, { out: 2, snap: true, view: [x / sizes[i][0], y / sizes[i][1], tw / sizes[i][0], th / sizes[i][1]] });
  let done = 0;
  for (let ty = 0; ty < ch; ty += T)
    for (let tx = 0; tx < cw; tx += T) {
      signal?.throwIfAborted();
      const tw = Math.min(T, cw - tx),
        th = Math.min(T, ch - ty),
        X = box.l + tx,
        Y = box.t + ty,
        o = new Float32Array(tw * th * 3),
        wt = new Float32Array(tw * th),
        c = [0, 0, 0],
        kx = [0, 0, 0, 0],
        ky = [0, 0, 0, 0];
      for (let i = 0; i < N; i++) {
        const M = maps[i];
        let a,
          ax = X,
          ay = Y,
          aw = tw,
          ah = th;
        if (M) {
          const q = [
            [X, Y],
            [X + tw, Y],
            [X, Y + th],
            [X + tw, Y + th],
          ].map((v) => vec3(M, ...v));
          ax = clamp(Math.floor(Math.min(...q.map((v) => v[0]))) - 3, 0, sizes[i][0] - 8);
          ay = clamp(Math.floor(Math.min(...q.map((v) => v[1]))) - 3, 0, sizes[i][1] - 8);
          aw = clamp(Math.ceil(Math.max(...q.map((v) => v[0]))) + 4, ax + 8, sizes[i][0]) - ax;
          ah = clamp(Math.ceil(Math.max(...q.map((v) => v[1]))) + 4, ay + 8, sizes[i][1]) - ay;
        }
        a = piece(i, ax, ay, aw, ah);
        const gi = g[i],
          keep = still?.[i];
        for (let y = 0; y < th; y++)
          for (let x = 0; x < tw; x++) {
            const d = y * tw + x;
            if (M) {
              const D = M[6] * (X + x) + M[7] * (Y + y) + M[8],
                u = clamp((M[0] * (X + x) + M[1] * (Y + y) + M[2]) / D - ax, 0, aw - 1),
                v = clamp((M[3] * (X + x) + M[4] * (Y + y) + M[5]) / D - ay, 0, ah - 1),
                A = clamp(u | 0, 1, aw - 3),
                B = clamp(v | 0, 1, ah - 3);
              cubic(u - A, kx);
              cubic(v - B, ky);
              for (let z = 0; z < 3; z++) {
                let s = 0;
                for (let r = 0; r < 4; r++) {
                  const q = ((B + r - 1) * aw + A - 1) * 4 + z;
                  s += ky[r] * (kx[0] * a[q] + kx[1] * a[q + 4] + kx[2] * a[q + 8] + kx[3] * a[q + 12]);
                }
                c[z] = s > 0 ? s : 0;
              }
            } else for (let z = 0; z < 3; z++) c[z] = a[d * 4 + z];
            const m = Math.max(c[0], c[1], c[2]),
              l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            // Longer exposures carry less noise, until they clip.
            let ww = Math.min(1, l * 22 + 0.002) * (1 - clamp((m - 0.72) / 0.24)) * gi;
            if (i === bright && m < 0.7) ww = Math.max(ww, 0.25 * gi);
            if (i === dark) ww = Math.max(ww, (0.02 + clamp((m - 0.5) * 2) * 0.5) * gi * 0.1);
            if (keep) {
              const u = clamp(((X + x + 0.5) / W) * w - 0.5, 0, w - 1.001),
                v = clamp(((Y + y + 0.5) / H) * h - 0.5, 0, h - 1.001),
                A = u | 0,
                B = v | 0,
                q = B * w + A,
                fx = u - A,
                fy = v - B;
              ww *= (keep[q] * (1 - fx) + keep[q + 1] * fx) * (1 - fy) + (keep[q + w] * (1 - fx) + keep[q + w + 1] * fx) * fy;
            }
            if (i === ref) ww = Math.max(ww, 1e-5);
            for (let z = 0; z < 3; z++) o[d * 3 + z] += (c[z] / gi) * ww;
            wt[d] += ww;
          }
        await tick();
      }
      for (let y = 0; y < th; y++)
        for (let x = 0; x < tw; x++) {
          const d = y * tw + x,
            k = 1 / wt[d],
            R = o[d * 3] * k,
            G = o[d * 3 + 1] * k,
            B = o[d * 3 + 2] * k,
            m = Math.max(R, G, B);
          if (!(m > 1e-32)) continue;
          const e = Math.ceil(Math.log2(m) + 1e-9),
            s = (256 / 2 ** e) * 0.9999,
            q = head.length + ((ty + y) * cw + tx + x) * 4;
          file[q] = R * s;
          file[q + 1] = G * s;
          file[q + 2] = B * s;
          file[q + 3] = e + 128;
        }
      done += tw * th;
      onp?.(0.42 + (0.56 * done) / (cw * ch));
    }
  return {
    blob: new Blob([file], { type: 'image/vnd.radiance' }),
    w: cw,
    h: ch,
    lost,
    ref,
    align: al,
    stops: +Math.log2(Math.max(...g) / Math.min(...g)).toFixed(1),
  };
}
const cubic = (f, k) => {
  k[0] = f * (-0.5 + f * (1 - 0.5 * f));
  k[1] = 1 + f * f * (-2.5 + 1.5 * f);
  k[2] = f * (0.5 + f * (2 - 1.5 * f));
  k[3] = f * f * (-0.5 + 0.5 * f);
};
// A match in pixels of the small copies, as positions from the middle in units of the long side.
const fromPx = (H, A, B) => {
  const m = (g) => [Math.max(g.w, g.h), 0, g.w / 2 - 0.5, 0, Math.max(g.w, g.h), g.h / 2 - 0.5, 0, 0, 1];
  return mul3(inv3(m(B)), mul3(H, m(A)));
};
function boxBlur(a, w, h, r) {
  const t = new Float32Array(w * h),
    o = new Float32Array(w * h),
    k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += a[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      t[y * w + x] = s * k;
      s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s * k;
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
  return o;
}
// The largest frame, shrinking from the edges, that lies inside every lined up photo.
function common(maps, sizes, W, H) {
  const f = { l: 0, t: 0, r: W, b: H },
    out = (x, y) =>
      maps.some((M, i) => {
        if (!M) return false;
        const v = vec3(M, x, y);
        return v[0] < -0.5 || v[1] < -0.5 || v[0] > sizes[i][0] - 0.5 || v[1] > sizes[i][1] - 0.5;
      }),
    n = 40;
  for (let k = 0; k < (W + H) / 2; k++) {
    const c = { l: 0, r: 0, t: 0, b: 0 };
    for (let q = 0; q <= n; q++) {
      const x = f.l + ((f.r - 1 - f.l) * q) / n,
        y = f.t + ((f.b - 1 - f.t) * q) / n;
      c.l += out(f.l, y);
      c.r += out(f.r - 1, y);
      c.t += out(x, f.t);
      c.b += out(x, f.b - 1);
    }
    const [e, v] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    if (!v) break;
    f[e] += e === 'l' || e === 't' ? 1 : -1;
  }
  return f;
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
