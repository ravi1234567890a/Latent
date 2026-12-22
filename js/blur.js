// Gaussian blur of a one-channel mask without ctx.filter, which Safari on iPhone ignores.
// Three running boxes with the same widths Chrome uses, so results match its filter to within one level in 255.
export function blurMask(m, w, h, sigma) {
  const d = Math.floor((sigma * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5);
  if (!(d > 1)) return m;
  let a = Float32Array.from(m),
    b = new Float32Array(m.length);
  const pass = (f) => {
    f(a, b, h, w, 1, w); // along rows
    [a, b] = [b, a];
  };
  const passV = (f) => {
    f(a, b, w, h, w, 1); // along columns
    [a, b] = [b, a];
  };
  const r = d >> 1,
    boxes =
      d & 1
        ? [
            [r, r],
            [r, r],
            [r, r],
          ]
        : [
            [r, r - 1],
            [r - 1, r],
            [r, r],
          ];
  for (const p of [pass, passV])
    for (const [lo, hi] of boxes)
      p((src, dst, lines, len, step, jump) => {
        const n = lo + hi + 1;
        for (let l = 0; l < lines; l++) {
          let s = 0;
          for (let i = 0; i < hi && i < len; i++) s += src[l * jump + i * step];
          for (let i = 0; i < len; i++) {
            if (i + hi < len) s += src[l * jump + (i + hi) * step];
            if (i - lo > 0) s -= src[l * jump + (i - lo - 1) * step];
            dst[l * jump + i * step] = s / n;
          }
        }
      });
  const o = new Uint8Array(m.length);
  for (let i = 0; i < o.length; i++) o[i] = Math.min(255, Math.max(0, a[i] + 0.5));
  return o;
}
