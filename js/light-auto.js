// Auto for the Light section. It judges the photo as it will look, with its crop, curve and look, and moves the sliders until the tones land well.
import { engine } from './core.js';
import { clamp, lerp } from './util.js';
import { effective } from './params.js';

export const AUTO_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'];
const QUIET = {
  masks: [],
  grain: 0,
  vig: 0,
  bloom: 0,
  halation: 0,
  diffusion: 0,
  lbAmount: 0,
  nr: 0,
  cnr: 0,
  sharp: 0,
  texture: 0,
  clarity: 0,
};

function meter(s, p) {
  const E = engine(),
    base = { ...effective({ ...p, off: { ...p.off, light: false }, amt: { ...p.amt, light: 100 } }), ...QUIET },
    [w, h] = E.size(s, base),
    k = 160 / Math.max(w, h),
    W = Math.max(8, Math.round(w * k)),
    H = Math.max(8, Math.round(h * k));
  return (q) => {
    const d = E.pixels(s, { ...base, ...q }, W, H, { fast: true }).data,
      L = [],
      M = [];
    let sat = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      const m = Math.max(d[i], d[i + 1], d[i + 2]);
      L.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
      M.push(m / 255); // the brightest channel clips first
      if (m > 12) sat += (m - Math.min(d[i], d[i + 1], d[i + 2])) / m;
    }
    L.sort((a, b) => a - b);
    M.sort((a, b) => a - b);
    const n = L.length || 1,
      at = (f) => L[Math.min(n - 1, (n * f) | 0)] ?? 0.5,
      top = (f) => M[Math.min(n - 1, (n * f) | 0)] ?? 0.5;
    const cut = L.slice((n * 0.1) | 0, (n * 0.9) | 0 || 1);
    return {
      at,
      top,
      sat: sat / n,
      mid: (at(0.5) + cut.reduce((a, b) => a + b, 0) / (cut.length || 1)) / 2,
      part: (f) => L.filter(f).length / n,
      partTop: (v) => M.filter((x) => x > v).length / n,
    };
  };
}
// Largest value in the range that still passes, for tests that fail only as the value rises.
const climb = (lo, hi, ok, n = 6) => {
  for (let i = 0; i < n; i++) {
    const m = (lo + hi) / 2;
    ok(m) ? (lo = m) : (hi = m);
  }
  return (lo + hi) / 2;
};

// only: one slider to set, leaving the others where they are.
export function autoLight(s, p, only) {
  const at = meter(s, p),
    q = only ? Object.fromEntries(AUTO_KEYS.map((k) => [k, p[k]])) : Object.fromEntries(AUTO_KEYS.map((k) => [k, 0]));
  q.lightV = only ? (p.lightV ?? 1) : 2;
  const o = at({ ...q, ...Object.fromEntries(AUTO_KEYS.map((k) => [k, 0])) }), // the photo before any light edits
    dark = o.at(0.97) < 0.55 || (o.at(0.5) < 0.13 && o.at(0.8) < 0.32),
    night = dark && o.top(0.998) > 0.6, // a dark scene with lights in it. With no lights it is only underexposed
    bright = o.at(0.2) > 0.5,
    aim = lerp(o.mid, 0.46, night ? 0.2 : o.mid > 0.46 ? 0.3 : 0.55);
  const run = {
    exposure(lo = -2, hi = 2.5) {
      const cap = Math.max(0.9, o.top(0.96) + 0.02);
      const lit = (m) => m.partTop(0.93);
      const room = Math.max(0.02, lit(o) + 0.02); // do not grow areas that are already bright
      q.exposure = +climb(lo, night ? Math.min(hi, 1) : hi, (v) => {
        const m = at({ ...q, exposure: v });
        return m.mid < aim && m.top(0.96) <= cap && lit(m) <= room;
      }).toFixed(2);
      if (Math.abs(q.exposure) < 0.05) q.exposure = 0;
    },
    highlights() {
      const m = at({ ...q, highlights: 0 });
      q.highlights = -Math.round(clamp(m.part((v) => v > 0.84) * 160 + (m.top(0.97) - 0.9) * 260, 0, 70) * (night ? 0.5 : 1));
    },
    shadows() {
      const m = at({ ...q, shadows: 0 });
      q.shadows = Math.round(clamp(m.part((v) => v < 0.17) * 120, 0, 55) * (night ? 0.3 : 1));
    },
    contrast() {
      const m = at({ ...q, contrast: 0 });
      q.contrast = Math.round(clamp((0.42 - (m.at(0.8) - m.at(0.2))) * 70, -10, 20) * (night ? 0.4 : 1));
    },
    whites() {
      q.whites = Math.round(climb(-35, night ? 15 : 30, (v) => at({ ...q, whites: v }).top(0.995) < 0.985));
    },
    blacks() {
      q.blacks = Math.round(climb(bright ? -12 : -25, 20, (v) => at({ ...q, blacks: v }).at(0.005) < 0.022));
    },
  };
  if (only) {
    run[only]();
    return { [only]: q[only] };
  }
  run.exposure();
  run.highlights();
  run.shadows();
  run.contrast();
  run.whites();
  run.blacks();
  run.exposure(q.exposure - 0.3, q.exposure + 0.3); // the other sliders moved the middle a little
  const vib = p.mono ? 0 : Math.round(clamp((0.5 - o.sat) * 45, 0, 20));
  return { ...q, vibrance: vib, saturation: Math.round(vib / 7) };
}
