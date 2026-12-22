// Auto tone, auto colour, look matching, adaptive presets and .cube files. Lightroom preset files are in preset-io.js.
import { clamp, lerp } from './util.js';
import { defaults } from './params.js';
export { parsePreset, toXMP } from './preset-io.js';
import { encS, decS, rgb2lab } from './engine.js';

const pct = (a, q) => a[clamp((a.length * q) | 0, 0, a.length - 1)];
export function autoTone(s) {
  const L = Float32Array.from(s.small.L).sort(),
    e = (q) => encS(2 ** pct(L, q));
  const med = e(0.5),
    hi = e(0.985),
    lo = e(0.015),
    q1 = e(0.2),
    q3 = e(0.8);
  const night = hi < 0.55 || (med < 0.1 && e(0.8) < 0.3);
  const target = lerp(med, 0.44, night ? 0.22 : 0.5);
  let ev = clamp(Math.log2(decS(target) / Math.max(decS(med), 0.002)) * 0.72, -1.6, night ? 0.9 : 1.8);
  const h2 = encS(Math.min(4, decS(hi) * 2 ** ev));
  const o = { exposure: +ev.toFixed(2) };
  o.highlights = -Math.round(clamp((h2 - 0.8) * 210, 0, 75));
  o.shadows = Math.round(clamp((0.3 - q1) * 170, -10, 55) * (night ? 0.5 : 1));
  o.whites = Math.round(clamp((0.94 - h2) * 90, -25, 35));
  o.blacks = -Math.round(clamp((encS(decS(lo) * 2 ** ev) - 0.03) * 200, -8, 40));
  o.contrast = Math.round(clamp((0.5 - (q3 - q1)) * 40, -12, 18));
  o.vibrance = 14;
  o.saturation = 2;
  return o;
}
export function autoWB(s) {
  const { px } = s.small,
    rows = [];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i],
      g = px[i + 1],
      b = px[i + 2],
      m = Math.max(r, g, b);
    if (m < 0.02 || m > 0.96) continue;
    const l = rgb2lab(r, g, b);
    rows.push([Math.hypot(l[1], l[2]), r, g, b]);
  }
  if (rows.length < 50) return { temp: 0, tint: 0 };
  rows.sort((a, b) => a[0] - b[0]);
  const n = (rows.length * 0.35) | 0;
  let r = 0,
    g = 0,
    b = 0;
  for (const x of rows.slice(0, n)) {
    r += x[1];
    g += x[2];
    b += x[3];
  }
  return wbFrom(r / n, g / n, b / n, 0.8);
}
// Temperature and tint that turn this linear colour neutral.
export function wbFrom(r, g, b, k = 1) {
  const f = Math.log2(r / b),
    t = Math.log2(g / Math.sqrt(r * b));
  return { temp: Math.round(clamp(-f * (f > 0 ? 62 : 78) * k, -100, 100)), tint: Math.round(clamp(t * 210 * k, -100, 100)) };
}

// Copy the tone and colour of a reference picture onto this one (both as display ImageData).
export function matchLook(cur, ref) {
  const st = (im) => {
    const d = im.data,
      L = [],
      z = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ];
    let c = 0,
      n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      const l = rgb2lab(decS(d[i] / 255), decS(d[i + 1] / 255), decS(d[i + 2] / 255));
      L.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
      const k = l[0] < 0.42 ? 0 : l[0] < 0.72 ? 1 : 2;
      z[k][0] += l[1];
      z[k][1] += l[2];
      z[k][2]++;
      c += Math.hypot(l[1], l[2]);
      n++;
    }
    L.sort((a, b) => a - b);
    return { L, z: z.map((q) => (q[2] > n * 0.01 ? [q[0] / q[2], q[1] / q[2]] : null)), c: c / n };
  };
  const a = st(cur),
    b = st(ref),
    pts = [[0, clamp(lerp(0, pct(b.L, 0.004), 0.7), 0, 0.2)]];
  for (const q of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const x = pct(a.L, q),
      y = lerp(x, pct(b.L, q), 0.85);
    if (x > pts.at(-1)[0] + 0.07 && x < 0.95) pts.push([+x.toFixed(3), +clamp(y, pts.at(-1)[1] + 0.01, 0.98).toFixed(3)]);
  }
  pts.push([1, clamp(lerp(1, pct(b.L, 0.996), 0.6), 0.8, 1)]);
  const o = { curves: { ...defaults().curves, l: pts }, saturation: Math.round(clamp((b.c / Math.max(a.c, 0.01) - 1) * 70, -60, 50)) };
  ['gs', 'gm', 'gh'].forEach((k, i) => {
    if (!a.z[i] || !b.z[i]) return;
    const da = b.z[i][0] - a.z[i][0],
      db = b.z[i][1] - a.z[i][1];
    o[k + 'H'] = wheelHue(da, db);
    o[k + 'S'] = Math.round(clamp((Math.hypot(da, db) / 0.13) * 100 * 0.9, 0, 90));
  });
  return o;
}
let wt;
export function wheelHue(a, b) {
  if (!wt) {
    wt = [];
    for (let h = 0; h < 360; h += 2) {
      const f = (n) => {
        const k = (n + h / 30) % 12;
        return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      };
      const l = rgb2lab(decS(f(0)), decS(f(8)), decS(f(4)));
      wt.push([h, Math.atan2(l[2], l[1])]);
    }
  }
  const t = Math.atan2(b, a);
  let best = 0,
    bd = 9;
  for (const [h, q] of wt) {
    const d = Math.abs(Math.atan2(Math.sin(q - t), Math.cos(q - t)));
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

// ---------- presets ----------
// Filled from data/presets.json by presets.js. Built by tools/build-presets.mjs from freely licensed Lightroom presets.
export const BUILTIN = [];
// Adaptive presets find the subject, sky or face in each photo, then edit only that.
const M = (name, type, p, o = {}) => ({
  name,
  comps: [{ type, ...o.c }],
  p,
  opacity: 100,
  feather: o.feather || 0,
  edge: o.edge || 0,
  invert: !!o.invert,
});
export const ADAPTIVE = [
  {
    name: 'Pop the subject',
    masks: [
      M('Subject', 'subject', { exposure: 0.3, contrast: 10, clarity: 12, vibrance: 10 }),
      M('Background', 'subject', { exposure: -0.45, saturation: -12, clarity: -10 }, { invert: true }),
    ],
  },
  { name: 'Dramatic sky', masks: [M('Sky', 'sky', { exposure: -0.45, highlights: -45, dehaze: 28, clarity: 22, vibrance: 12 })] },
  { name: 'Sunset sky', masks: [M('Sky', 'sky', { temp: 34, tint: 12, highlights: -35, vibrance: 22, exposure: -0.15 })] },
  { name: 'Bluer sky', masks: [M('Sky', 'sky', { temp: -16, saturation: 18, highlights: -25, dehaze: 10 })] },
  { name: 'Lift the land', masks: [M('Ground', 'sky', { exposure: 0.45, shadows: 30, texture: 14, vibrance: 12 }, { invert: true })] },
  { name: 'Greener plants', masks: [M('Vegetation', 'plants', { hue2: 26, hue3: 8, saturation: 14, shadows: 14 })] },
  { name: 'Clear water', masks: [M('Water', 'water', { dehaze: 20, temp: -10, saturation: 16, clarity: 10 })] },
  { name: 'Black & white background', masks: [M('Background', 'subject', { saturation: -100 }, { invert: true })] },
  { name: 'Blur the background', p: { lbAmount: 55, lbFocus: 90, lbRange: 25 }, focus: true },
  { name: 'Smooth skin', face: true, masks: [M('Skin', 'face', { texture: -45, clarity: -14, exposure: 0.05 }, { feather: 6 })] },
  {
    name: 'Brighten eyes',
    face: true,
    masks: [
      M('Eyes', 'eyes', { exposure: 0.35, contrast: 8, clarity: 14 }),
      M('Iris', 'iris', { exposure: 0.3, saturation: 18, clarity: 20 }),
    ],
  },
  { name: 'Whiten teeth', face: true, masks: [M('Teeth', 'teeth', { exposure: 0.22, saturation: -55, temp: -8 })] },
  {
    name: 'Full portrait polish',
    face: true,
    masks: [
      M('Skin', 'face', { texture: -38, clarity: -10, exposure: 0.08 }, { feather: 6 }),
      M('Eyes', 'eyes', { exposure: 0.3, clarity: 10 }),
      M('Teeth', 'teeth', { exposure: 0.18, saturation: -45 }),
      M('Lips', 'lips', { saturation: 12, clarity: 6 }),
      M('Hair', 'hair', { clarity: 14, texture: 12, exposure: 0.08 }),
      M('Background', 'person', { exposure: -0.25, clarity: -8 }, { invert: true }),
    ],
  },
  { name: 'Light the face', face: true, masks: [M('Face', 'face', { exposure: 0.5, shadows: 18 }, { feather: 14 })] },
].map((a) => ({ ...a, id: 'a-' + a.name.toLowerCase().replace(/[^a-z]+/g, '-'), group: 'Adaptive', adaptive: true }));

// .cube 3D (or 1D) LUT to the engine's 32-point grid.
export function parseCube(t) {
  let N = 0,
    N1 = 0;
  const v = [];
  let lo = [0, 0, 0],
    hi = [1, 1, 1];
  for (const l of t.split(/\r?\n/)) {
    const q = l.trim();
    if (!q || q[0] === '#') continue;
    if (/^LUT_3D_SIZE/i.test(q)) N = +q.split(/\s+/)[1];
    else if (/^LUT_1D_SIZE/i.test(q)) N1 = +q.split(/\s+/)[1];
    else if (/^DOMAIN_MIN/i.test(q)) lo = q.split(/\s+/).slice(1).map(Number);
    else if (/^DOMAIN_MAX/i.test(q)) hi = q.split(/\s+/).slice(1).map(Number);
    else if (/^[-\d.]/.test(q)) for (const x of q.split(/\s+/)) v.push(+x);
  }
  const o = new Uint8Array(32 ** 3 * 3);
  if ((N && v.length < N ** 3 * 3) || (!N && !N1)) throw new Error('This .cube file is incomplete.');
  let k = 0;
  for (let b = 0; b < 32; b++)
    for (let g = 0; g < 32; g++)
      for (let r = 0; r < 32; r++) {
        const c = [r, g, b].map((x, i) => clamp((x / 31 - lo[i]) / (hi[i] - lo[i])));
        for (let ch = 0; ch < 3; ch++) {
          let s = 0;
          if (N) {
            const f = c.map((x) => x * (N - 1)),
              i0 = f.map((x) => Math.min(N - 2, x | 0)),
              t2 = f.map((x, i) => x - i0[i]);
            for (let m = 0; m < 8; m++) {
              const a = m & 1,
                d = (m >> 1) & 1,
                e = m >> 2,
                w = (a ? t2[0] : 1 - t2[0]) * (d ? t2[1] : 1 - t2[1]) * (e ? t2[2] : 1 - t2[2]);
              s += w * v[(((i0[2] + e) * N + i0[1] + d) * N + i0[0] + a) * 3 + ch];
            }
          } else {
            const f = c[ch] * (N1 - 1),
              i = Math.min(N1 - 2, f | 0);
            s = lerp(v[i * 3 + ch], v[(i + 1) * 3 + ch], f - i);
          }
          o[k++] = clamp(s) * 255 + 0.5;
        }
      }
  return o;
}
// The engine's 32-point grid back to a .cube file. The id lets a preset that uses the look find it again after import.
export function toCube(data, name, id) {
  const o = [`TITLE "${String(name).replace(/["\n]/g, '')}"`, `# latent-id ${id}`, 'LUT_3D_SIZE 32'];
  for (let i = 0; i < data.length; i += 3)
    o.push(`${(data[i] / 255).toFixed(6)} ${(data[i + 1] / 255).toFixed(6)} ${(data[i + 2] / 255).toFixed(6)}`);
  return o.join('\n') + '\n';
}
