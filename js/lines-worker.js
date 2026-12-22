// Finds straight edges. Neighbouring pixels whose edge runs the same way are grown into regions, and a region counts
// as a line when it is long, thin and well filled (after von Gioi et al., "LSD: a Line Segment Detector", IPOL 2012).
function findLines({ data, width: w, height: h }) {
  const g = new Float32Array(w * h),
    t = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  // Light blur, so sensor noise and JPEG blocks do not break edges up.
  const K = [0.06, 0.24, 0.4, 0.24, 0.06];
  for (let y = 0; y < h; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      t[i] = K[0] * (g[i - 2] + g[i + 2]) + K[1] * (g[i - 1] + g[i + 1]) + K[2] * g[i];
    }
  for (let y = 2; y < h - 2; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      g[i] = K[0] * (t[i - 2 * w] + t[i + 2 * w]) + K[1] * (t[i - w] + t[i + w]) + K[2] * t[i];
    }
  const mag = new Float32Array(w * h),
    ang = new Float32Array(w * h),
    list = [];
  for (let y = 4; y < h - 5; y++)
    for (let x = 4; x < w - 5; x++) {
      const i = y * w + x,
        a = g[i + w + 1] - g[i],
        b = g[i + 1] - g[i + w],
        gx = (a + b) / 2,
        gy = (a - b) / 2,
        m = Math.hypot(gx, gy);
      if (m > 3.2) {
        mag[i] = m;
        ang[i] = Math.atan2(gx, -gy);
        list.push(i);
      }
    }
  const bins = Array.from({ length: 64 }, () => []);
  for (const i of list) bins[Math.min(63, mag[i] | 0)].push(i);
  const used = new Uint8Array(w * h),
    out = [],
    TOL = Math.PI / 8,
    least = Math.max(w, h) * 0.018,
    near = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  for (let b = 63; b >= 0; b--)
    for (const seed of bins[b]) {
      if (used[seed]) continue;
      used[seed] = 1;
      const reg = [seed];
      let a = ang[seed],
        sx = Math.cos(a),
        sy = Math.sin(a);
      for (let k = 0; k < reg.length; k++)
        for (const n of near) {
          const j = reg[k] + n;
          if (used[j] || !mag[j]) continue;
          let d = Math.abs(ang[j] - a);
          if (d > Math.PI) d = 2 * Math.PI - d;
          if (d > TOL) continue;
          used[j] = 1;
          reg.push(j);
          sx += Math.cos(ang[j]);
          sy += Math.sin(ang[j]);
          a = Math.atan2(sy, sx);
        }
      if (reg.length < least) continue;
      let cx = 0,
        cy = 0,
        m = 0;
      for (const i of reg) {
        cx += (i % w) * mag[i];
        cy += ((i / w) | 0) * mag[i];
        m += mag[i];
      }
      cx /= m;
      cy /= m;
      let xx = 0,
        yy = 0,
        xy = 0;
      for (const i of reg) {
        const x = (i % w) - cx,
          y = ((i / w) | 0) - cy;
        xx += mag[i] * x * x;
        yy += mag[i] * y * y;
        xy += mag[i] * x * y;
      }
      const th = 0.5 * Math.atan2(2 * xy, xx - yy),
        dx = Math.cos(th),
        dy = Math.sin(th);
      let lo = 1e9,
        hi = -1e9,
        wide = 0;
      for (const i of reg) {
        const x = (i % w) - cx,
          y = ((i / w) | 0) - cy,
          l = x * dx + y * dy;
        lo = Math.min(lo, l);
        hi = Math.max(hi, l);
        wide += mag[i] * (y * dx - x * dy) ** 2;
      }
      const len = hi - lo,
        dev = Math.sqrt(wide / m); // spread across the line, in pixels
      if (len < least || dev > Math.max(1.5, Math.min(2.4, len * 0.012)) || reg.length < len * 1.1) continue;
      out.push([cx + lo * dx + 0.5, cy + lo * dy + 0.5, cx + hi * dx + 0.5, cy + hi * dy + 0.5]);
    }
  return out;
}
onmessage = ({ data: m }) => {
  try {
    postMessage({ r: findLines(m) });
  } catch (e) {
    postMessage({ error: String(e.message || e) });
  }
};
