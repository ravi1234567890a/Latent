// Finds color fringes. Many lenses draw red and blue at a slightly different size than green, so edges near the corners
// get colored rims. Small patches with strong edges each vote for the size that lines red or blue up with green.
import { engine } from './core.js';
import { defaults } from './params.js';
import { clamp } from './util.js';

const UNIT = 0.00003; // one step of the red / cyan and blue / yellow sliders

export function measureFringe(im, base = [1, 1]) {
  const { data: d, width: W, height: H } = im,
    cx = W / 2,
    cy = H / 2,
    N = 24,
    half = 8;
  // The strongest edges that run across the direction to the centre; only those show the shift.
  const patches = [];
  for (let gy = 0; gy < N; gy++)
    for (let gx = 0; gx < N; gx++) {
      const x0 = (((gx + 0.5) * W) / N) | 0,
        y0 = (((gy + 0.5) * H) / N) | 0,
        R = Math.hypot(x0 - cx, y0 - cy);
      if (R < 0.35 * Math.hypot(cx, cy)) continue;
      const ux = (x0 - cx) / R,
        uy = (y0 - cy) / R;
      let best = { e: 0 };
      for (let y = (y0 - H / N / 2) | 0; y < y0 + H / N / 2; y += 6)
        for (let x = (x0 - W / N / 2) | 0; x < x0 + W / N / 2; x += 6) {
          if (x < 26 || y < 26 || x > W - 27 || y > H - 27) continue;
          let e = 0,
            top = 0;
          for (const [a, b] of [
            [0, 0],
            [-4, -4],
            [4, 4],
            [-4, 4],
            [4, -4],
          ]) {
            const i = ((y + b) * W + x + a) * 4 + 1;
            e += Math.abs((d[i + 8] - d[i - 8]) * ux + (d[i + 8 * W] - d[i - 8 * W]) * uy);
            top = Math.max(top, d[i], d[i - 1], d[i + 1]);
          }
          if (top < 250 && e > best.e) best = { e, x, y };
        }
      if (best.e > 90) patches.push(best);
    }
  const sample = (x, y, c) => {
    const a = x | 0,
      b = y | 0,
      p = x - a,
      q = y - b,
      i = (b * W + a) * 4 + c;
    return (d[i] * (1 - p) + d[i + 4] * p) * (1 - q) + (d[i + 4 * W] * (1 - p) + d[i + 4 * W + 4] * p) * q;
  };
  const fit = (c) => {
    const votes = [];
    for (const { x, y } of patches) {
      const match = (k) => {
        let sa = 0,
          sb = 0,
          aa = 0,
          bb = 0,
          ab = 0,
          n = 0;
        for (let j = -half; j <= half; j += 1)
          for (let i = -half; i <= half; i += 1) {
            const g = d[((y + j) * W + x + i) * 4 + 1],
              v = sample(cx + (x + i - cx) * k, cy + (y + j - cy) * k, c);
            sa += g;
            sb += v;
            aa += g * g;
            bb += v * v;
            ab += g * v;
            n++;
          }
        const va = aa - (sa * sa) / n,
          vb = bb - (sb * sb) / n;
        return va > 1 && vb > 1 ? (ab - (sa * sb) / n) / Math.sqrt(va * vb) : 0;
      };
      const R = Math.hypot(x - cx, y - cy),
        st = 0.5 / R; // half a pixel at this distance
      let best = 0,
        bk = 0;
      const got = [];
      for (let i = -14; i <= 14; i++) {
        const v = match(1 + i * st);
        got.push(v);
        if (v > best) {
          best = v;
          bk = i;
        }
      }
      if (best < 0.85 || Math.abs(bk) > 13) continue;
      const [l, m, r] = [got[bk + 13], got[bk + 14], got[bk + 15]],
        off = (l - r) / (2 * (l - 2 * m + r) || 1);
      votes.push([(bk + clamp(off, -0.5, 0.5)) * st, R]);
    }
    if (votes.length < 8) return null;
    votes.sort((a, b) => a[0] - b[0]);
    const total = votes.reduce((a, v) => a + v[1], 0);
    let acc = 0,
      mid = 0;
    for (const v of votes) {
      acc += v[1];
      if (acc >= total / 2) {
        mid = v[0];
        break;
      }
    }
    const spread = votes.map((v) => Math.abs(v[0] - mid)).sort((a, b) => a - b)[votes.length >> 1];
    return { k: mid, spread, n: votes.length, px: Math.abs(mid) * Math.hypot(cx, cy) };
  };
  const r = fit(0),
    b = fit(2);
  const steps = (q, had) => (q && q.spread < Math.max(0.0004, Math.abs(q.k)) ? clamp(Math.round((1 + q.k - had) / UNIT), -100, 100) : 0);
  return { caR: steps(r, base[0]), caB: steps(b, base[1]), r, b, patches: patches.length };
}
// Share of strong edges that carry a purple or a green rim, after red and blue were lined up.
export function rims(im) {
  const { data: d, width: W, height: H } = im;
  let n = 0,
    pu = 0,
    gr = 0;
  for (let y = 6; y < H - 6; y += 2)
    for (let x = 6; x < W - 6; x += 2) {
      const i = (y * W + x) * 4,
        e = Math.max(Math.abs(d[i + 13] - d[i - 11]), Math.abs(d[i + 12 * W + 1] - d[i - 12 * W + 1]));
      if (e < 110) continue;
      n++;
      const p = Math.min(d[i], d[i + 2]) - d[i + 1],
        g = d[i + 1] - Math.max(d[i], d[i + 2]);
      // A rim is colored where both sides a few pixels away are not.
      const calm = (j) => Math.max(d[j], d[j + 1], d[j + 2]) - Math.min(d[j], d[j + 1], d[j + 2]) < 40;
      const flat = (calm(i - 24) && calm(i + 24)) || (calm(i - 24 * W) && calm(i + 24 * W));
      // and it sits against something bright, which colored leaves or fabric need not.
      const lit = Math.max(d[i - 23], d[i + 25], d[i - 24 * W + 1], d[i + 24 * W + 1]) > 170;
      if (!lit) continue;
      if (flat && p > 28) pu++;
      if (flat && g > 28) gr++;
    }
  return n < 200 ? { pu: 0, gr: 0 } : { pu: pu / n, gr: gr / n };
}
const render = (s, p) => {
  const k = Math.min(1, 3600 / Math.max(s.w, s.h));
  return engine().pixels(s, { ...defaults(), lensOn: false, ...p }, Math.round(s.w * k), Math.round(s.h * k));
};
// Slider values that take the fringes out of an open photo.
export function autoFringe(s, p) {
  const had = (p.lensOn && s.lens?.ca) || [1, 1],
    { caR, caB, ...how } = measureFringe(render(s), had);
  const lined = rims(render(s, { caR: Math.round(caR + (had[0] - 1) / UNIT), caB: Math.round(caB + (had[1] - 1) / UNIT) })),
    amount = (v) => (v > 0.012 ? clamp(Math.round(35 + v * 900), 35, 80) : 0);
  return { caR, caB, dfP: amount(lined.pu), dfG: amount(lined.gr), how };
}
