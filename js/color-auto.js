// Automatic black and white mix: sets the eight color sliders so colors that differ in the photo also differ in gray.
import { HUE_DEG } from './params.js';
import { rgb2lab } from './engine.js';
import { recipeAt } from './color-sample.js';
import { clamp } from './util.js';

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
// How much each of the eight color bands claims this hue. Mirrors band() in the color shader.
export const bandWeights = (deg) =>
  HUE_DEG.map((a, i) => {
    const next = (HUE_DEG[(i + 1) % 8] - a + 360) % 360,
      prev = (a - HUE_DEG[(i + 7) % 8] + 360) % 360,
      q = ((((deg - a + 540) % 360) + 360) % 360) - 180;
    return q >= 0 ? 1 - smooth(0, 1, q / next) : 1 - smooth(0, 1, -q / prev);
  });

// Solve A x = b by elimination. A is small and symmetric with a positive diagonal.
function solve(A, b) {
  const n = b.length,
    m = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    for (let r = i + 1; r < n; r++) {
      const f = m[r][i] / m[i][i];
      for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (m[i][n] - m[i].reduce((s, v, c) => (c > i && c < n ? s + v * x[c] : s), 0)) / m[i][i];
  return x;
}

export function autoMono(E, s, p) {
  const [fw, fh] = E.size(s, p),
    k = 150 / Math.max(fw, fh),
    W = Math.max(8, Math.round(fw * k)),
    H = Math.max(8, Math.round(fh * k)),
    d = E.floats(s, recipeAt(p, 'mixer'), W, H, { out: 2, fast: true }),
    N = W * H,
    lab = [],
    F = []; // F[i][band]: how much gray changes when that slider goes to 100
  for (let i = 0; i < N; i++) {
    const l = rgb2lab(Math.min(1, d[i * 4]), Math.min(1, d[i * 4 + 1]), Math.min(1, d[i * 4 + 2])),
      C = Math.hypot(l[1], l[2]),
      g = l[0] * 0.75 * smooth(0.01, 0.16, C);
    lab.push(l);
    F.push(bandWeights((Math.atan2(l[2], l[1]) * 180) / Math.PI).map((w) => w * g));
  }
  const A = Array.from({ length: 8 }, () => Array(8).fill(0)),
    b = Array(8).fill(0);
  // Compare each spot with others near and far. Where two spots differ in color but not in brightness, ask for a gray step.
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [6, 3],
    [-9, 14],
    [31, 11],
    [-17, 38],
  ])
    for (let y = 0; y < H - dy; y += 2)
      for (let x = Math.max(0, -dx); x < W - Math.max(0, dx); x += 2) {
        const i = y * W + x,
          j = i + dy * W + dx,
          dl = lab[j][0] - lab[i][0],
          da = lab[j][1] - lab[i][1],
          db = lab[j][2] - lab[i][2],
          dc = Math.hypot(da, db);
        if (dc < 0.01) continue;
        const dir = dl + 0.6 * (da + db) >= 0 ? 1 : -1, // near ties, warm colors go lighter than cool ones
          want = dir * Math.hypot(dl, 2 * dc) - dl;
        for (let r = 0; r < 8; r++) {
          const fr = F[j][r] - F[i][r];
          if (!fr) continue;
          b[r] += fr * want;
          for (let c = 0; c < 8; c++) A[r][c] += fr * (F[j][c] - F[i][c]);
        }
      }
  const total = A.reduce((t, r, i) => t + r[i], 0);
  if (total < 1e-3) return null; // nothing in the photo has color
  for (let i = 0; i < 8; i++) {
    A[i][i] += total * 0.03 + 1e-6;
    // Neighbouring bands should not pull far apart, or smooth skies and skin break into steps.
    const j = (i + 1) % 8,
      t = total * 0.03;
    A[i][i] += t;
    A[j][j] += t;
    A[i][j] -= t;
    A[j][i] -= t;
  }
  // Do not push a color past white: leave room for the brighter spots that have it.
  const room = HUE_DEG.map((_, r) => {
    const v = [];
    for (let i = 0; i < N; i++) if (F[i][r] > 0.15 * lab[i][0]) v.push((0.97 - lab[i][0]) / F[i][r]);
    v.sort((x, y) => x - y);
    return v.length ? Math.max(0, v[Math.floor(v.length * 0.1)]) : 1;
  });
  return Object.fromEntries(solve(A, b).map((v, i) => ['bw' + i, Math.round(clamp(Math.min(v, room[i]) * 100, -65, 65))]));
}
