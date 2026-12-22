// White balance: the exact correction for a color that should be gray, and automatic white balance.
import { wbMatrix, rgb2lab } from './engine.js';
import { clamp } from './util.js';

// Color left over after a correction, measured at one fixed lightness so dark and bright picks compare fairly.
const cast = (M, r, g, b) => {
  const x = M[0] * r + M[1] * g + M[2] * b,
    y = M[3] * r + M[4] * g + M[5] * b,
    z = M[6] * r + M[7] * g + M[8] * b,
    k = 0.2 / Math.max(1e-6, 0.2126 * x + 0.7152 * y + 0.0722 * z),
    l = rgb2lab(x * k, y * k, z * k);
  return Math.hypot(l[1], l[2]);
};

// Temperature and tint that turn this linear color neutral. Searches the real correction, so it stays right if wbMatrix changes.
export function wbFrom(r, g, b) {
  if (!(Math.max(r, g, b) > 1e-5)) return { temp: 0, tint: 0 };
  let best = [0, 0],
    err = cast(wbMatrix(0, 0), r, g, b);
  for (const s of [25, 13, 6, 3, 1])
    for (let moved = true, n = 0; moved && n < 40; n++) {
      moved = false;
      const [t0, i0] = best;
      for (let a = -1; a <= 1; a++)
        for (let c = -1; c <= 1; c++) {
          const t = clamp(t0 + a * s, -100, 100),
            i = clamp(i0 + c * s, -100, 100),
            e = cast(wbMatrix(t, i), r, g, b);
          if (e < err - 1e-7) {
            err = e;
            best = [t, i];
            moved = true;
          }
        }
    }
  return { temp: best[0], tint: best[1] };
}

// Automatic white balance, from two estimates. The first scores each likely light source by how many separate
// brightness levels it turns gray; a strong correction needs much more evidence than a small one. The second
// takes the brightest areas as the color of the light. Tuned on the sample photos with known casts added.
export function autoWB(s) {
  const { px } = s.small,
    rows = [],
    n = px.length / 4,
    st = Math.max(1, Math.floor(n / 1500)),
    sum = [0, 0, 0];
  for (let i = 0; i < n; i += st) {
    const c = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]],
      m = Math.max(...c);
    if (m < 0.015 || m > 0.96) continue;
    c.forEach((v, k) => (sum[k] += v ** 6));
    rows.push([...c, clamp(Math.floor(Math.cbrt(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) * 10), 0, 9)]);
  }
  if (rows.length < 50) return { temp: 0, tint: 0 };
  const score = (t, i) => {
    const M = wbMatrix(t, i),
      bins = new Float32Array(10);
    for (const [r, g, b, k] of rows) {
      const c = cast(M, r, g, b) / 0.01;
      if (c < 3) bins[k] += Math.exp(-c * c);
    }
    let v = 0.05;
    for (const q of bins) v += Math.sqrt(q / rows.length);
    return v * Math.exp(-((t / 50) ** 2) - (i / 20) ** 2);
  };
  const none = score(0, 0);
  let gray = [0, 0],
    top = none;
  for (let t = -60; t <= 60; t += 6)
    for (let i = -24; i <= 24; i += 6) {
      const v = score(t, i);
      if (v > top) {
        top = v;
        gray = [t, i];
      }
    }
  const sure = clamp((top / none - 1.1) / 0.25) * 0.9, // a narrow win is not worth changing the photo for
    bright = wbFrom(...sum.map((v) => (v / rows.length) ** (1 / 6)));
  return {
    temp: Math.round(gray[0] * sure * 0.7 + bright.temp * 0.24),
    tint: Math.round(gray[1] * sure * 0.7 + bright.tint * 0.12),
  };
}
