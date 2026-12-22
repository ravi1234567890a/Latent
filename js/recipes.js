// Auto tone, auto colour, look matching, built-in and adaptive presets, Lightroom preset and .cube import/export.
import { clamp, lerp, clone, uid } from './util.js';
import { defaults, HUES, SLIDER, lin } from './params.js';
import { encS, decS, rgb2lab } from './engine.js';
import { stampPreset } from './light-tone.js';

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
const P = (group, name, p) => ({
  id: 'b-' + (group + '-' + name).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  group,
  name,
  p,
  builtin: true,
});
const C = (l, r, g, b) => ({ curves: { l: l || lin(), r: r || lin(), g: g || lin(), b: b || lin(), y: lin() } });
const FADE = [
    [0, 0.055],
    [0.25, 0.235],
    [0.5, 0.5],
    [0.75, 0.77],
    [1, 0.97],
  ],
  SC = [
    [0, 0],
    [0.25, 0.2],
    [0.5, 0.5],
    [0.75, 0.81],
    [1, 1],
  ];
export const BUILTIN = [
  P('Everyday', 'Clean and bright', {
    exposure: 0.35,
    contrast: 8,
    highlights: -35,
    shadows: 25,
    whites: 12,
    blacks: -8,
    vibrance: 18,
    clarity: 6,
  }),
  P('Everyday', 'Punchy', { contrast: 22, highlights: -30, shadows: 15, whites: 18, blacks: -18, vibrance: 28, clarity: 18, texture: 10 }),
  P('Everyday', 'Soft matte', { contrast: -12, highlights: -25, shadows: 22, saturation: -10, ...C(FADE) }),
  P('Everyday', 'Warm afternoon', { temp: 18, tint: 4, highlights: -25, shadows: 18, vibrance: 14, ghH: 42, ghS: 18 }),
  P('Everyday', 'Cool morning', { temp: -16, exposure: 0.15, contrast: -6, shadows: 15, gsH: 215, gsS: 14, vibrance: 8 }),
  P('Everyday', 'Rescue the shadows', { exposure: 0.3, highlights: -70, shadows: 75, whites: 8, blacks: 10, cnr: 25, nr: 15 }),
  P('Portrait', 'Natural skin', { highlights: -20, shadows: 14, vibrance: 8, texture: -12, clarity: -4, lum1: 12, sat1: -8, hue0: 10 }),
  P('Portrait', 'Warm glow', {
    temp: 10,
    exposure: 0.15,
    highlights: -30,
    texture: -15,
    clarity: -10,
    bloom: 18,
    ghH: 36,
    ghS: 16,
    lum1: 8,
  }),
  P('Portrait', 'Editorial', { contrast: 16, saturation: -14, clarity: 10, texture: 8, gsH: 205, gsS: 12, lum1: 6, ...C(SC) }),
  P('Portrait', 'Peach', { temp: 6, tint: 6, highlights: -20, hue0: 14, hue1: -8, lum1: 14, sat3: -25, ghH: 24, ghS: 20 }),
  P('Portrait', 'Deep tones', {
    contrast: 10,
    exposure: -0.1,
    highlights: -20,
    blacks: -14,
    lum1: -8,
    sat1: 6,
    clarity: 8,
    gsH: 28,
    gsS: 8,
  }),
  P('Landscape', 'Big sky', { highlights: -55, shadows: 25, dehaze: 18, clarity: 14, vibrance: 22, hue5: -8, sat5: 14, lum5: -18 }),
  P('Landscape', 'Autumn', { temp: 10, vibrance: 18, hue2: -28, hue3: -40, sat1: 18, lum1: 8, clarity: 10, highlights: -30 }),
  P('Landscape', 'Lush green', { hue3: 12, sat3: 14, lum3: 10, hue2: 18, vibrance: 14, shadows: 18, dehaze: 8, texture: 14 }),
  P('Landscape', 'Golden hour', {
    temp: 22,
    tint: 5,
    highlights: -40,
    shadows: 22,
    ghH: 40,
    ghS: 30,
    gsH: 260,
    gsS: 12,
    vibrance: 12,
    bloom: 12,
  }),
  P('Landscape', 'Misty', { dehaze: -22, contrast: -10, clarity: -14, saturation: -16, gsH: 210, gsS: 14, exposure: 0.1 }),
  P('Landscape', 'Crisp detail', { texture: 30, clarity: 22, dehaze: 10, sharp: 60, sharpM: 40, highlights: -35, shadows: 20 }),
  P('Cinematic', 'Teal and orange', { contrast: 12, gsH: 192, gsS: 34, ghH: 32, ghS: 30, hue5: -22, sat3: -30, vibrance: 6, ...C(SC) }),
  P('Cinematic', 'Night city', {
    temp: -14,
    contrast: 14,
    highlights: -35,
    shadows: 20,
    gsH: 220,
    gsS: 30,
    ghH: 330,
    ghS: 14,
    halation: 30,
    bloom: 16,
  }),
  P('Cinematic', 'Bleach bypass', { contrast: 30, saturation: -48, clarity: 20, highlights: -10, grain: 18 }),
  P('Cinematic', 'Faded print', { saturation: -12, gsH: 185, gsS: 18, ghH: 48, ghS: 18, grain: 24, ...C(FADE) }),
  P('Cinematic', 'Desert epic', {
    temp: 14,
    contrast: 14,
    highlights: -35,
    dehaze: 10,
    hue2: -20,
    sat5: -20,
    ghH: 38,
    ghS: 28,
    gsH: 14,
    gsS: 12,
    vig: -18,
  }),
  P('Cinematic', 'Moonlight', { exposure: -0.5, temp: -34, saturation: -22, contrast: 10, gsH: 225, gsS: 32, highlights: -20, vig: -25 }),
  P('Film', 'Portrait film', { look: 'kodak-portra-400', lookAmt: 85, grain: 14, highlights: -15 }),
  P('Film', 'Slide film', { look: 'fuji-velvia-50', lookAmt: 70, shadows: 15 }),
  P('Film', 'Kodachrome days', { look: 'kodak-kodachrome-64', lookAmt: 80, grain: 12 }),
  P('Film', 'Consumer negative', { look: 'fuji-superia-400', lookAmt: 85, grain: 28, grainSize: 32 }),
  P('Film', 'Instant', { look: 'polaroid-690', lookAmt: 75, vig: -14, vigFeather: 70, bloom: 14, ...C(FADE) }),
  P('Film', 'Halation 800', { look: 'kodak-portra-800', lookAmt: 80, halation: 45, bloom: 12, grain: 30, temp: -8 }),
  P('Film', 'Expired roll', { look: 'kodak-elite-color-400', lookAmt: 70, tint: 10, grain: 36, saturation: -10, ...C(FADE) }),
  P('Black & white', 'Neutral', { mono: true, contrast: 8 }),
  P('Black & white', 'Red filter', { mono: true, bw0: 45, bw1: 35, bw2: 20, bw4: -40, bw5: -65, contrast: 16, clarity: 14 }),
  P('Black & white', 'Portrait mono', { mono: true, bw0: 22, bw1: 26, bw5: -14, texture: -10, contrast: 8, grain: 12 }),
  P('Black & white', 'High key', { mono: true, exposure: 0.6, contrast: -8, shadows: 40, whites: 20 }),
  P('Black & white', 'Low key', { mono: true, exposure: -0.6, contrast: 34, blacks: -25, clarity: 16, vig: -28 }),
  P('Black & white', 'Tri-X street', { look: 'kodak-tri-x-400', mono: true, grain: 42, grainSize: 34, contrast: 14, clarity: 16 }),
  P('Black & white', 'Selenium', { mono: true, contrast: 14, gsH: 270, gsS: 12, gmH: 280, gmS: 5 }),
  P('Black & white', 'Sepia', { mono: true, contrast: 4, gsH: 32, gsS: 20, gmH: 36, gmS: 14, ghH: 44, ghS: 10 }),
  P('Night', 'Stars', { exposure: 0.3, contrast: 14, clarity: 26, dehaze: 18, texture: 18, temp: -10, blacks: -12, cnr: 40, nr: 18 }),
  P('Night', 'Clean high ISO', { nr: 45, cnr: 55, nrD: 40, sharp: 35, sharpM: 60, texture: 8 }),
  P('Night', 'Neon', { vibrance: 30, clarity: 12, bloom: 28, halation: 24, gsH: 265, gsS: 26, highlights: -25 }),
];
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

// ---------- Lightroom .xmp / .lrtemplate ----------
const X = {
  exposure: 'Exposure2012',
  contrast: 'Contrast2012',
  highlights: 'Highlights2012',
  shadows: 'Shadows2012',
  whites: 'Whites2012',
  blacks: 'Blacks2012',
  texture: 'Texture',
  clarity: 'Clarity2012',
  dehaze: 'Dehaze',
  vibrance: 'Vibrance',
  saturation: 'Saturation',
  temp: 'IncrementalTemperature',
  tint: 'IncrementalTint',
  pSh: 'ParametricShadows',
  pS1: 'ParametricShadowSplit',
  pS2: 'ParametricMidtoneSplit',
  pS3: 'ParametricHighlightSplit',
  cSat: 'CurveRefineSaturation',
  pDa: 'ParametricDarks',
  pLi: 'ParametricLights',
  pHi: 'ParametricHighlights',
  sharp: 'Sharpness',
  sharpR: 'SharpenRadius',
  sharpD: 'SharpenDetail',
  sharpM: 'SharpenEdgeMasking',
  nr: 'LuminanceSmoothing',
  nrD: 'LuminanceNoiseReductionDetail',
  cnr: 'ColorNoiseReduction',
  grain: 'GrainAmount',
  grainSize: 'GrainSize',
  grainRough: 'GrainFrequency',
  vig: 'PostCropVignetteAmount',
  vigMid: 'PostCropVignetteMidpoint',
  vigFeather: 'PostCropVignetteFeather',
  vigRound: 'PostCropVignetteRoundness',
  vigHi: 'PostCropVignetteHighlightContrast',
  cSh: 'ShadowTint',
  cRh: 'RedHue',
  cRs: 'RedSaturation',
  cGh: 'GreenHue',
  cGs: 'GreenSaturation',
  cBh: 'BlueHue',
  cBs: 'BlueSaturation',
  gVert: 'PerspectiveVertical',
  gHorz: 'PerspectiveHorizontal',
  gRot: 'PerspectiveRotate',
  gScale: 'PerspectiveScale',
  gAsp: 'PerspectiveAspect',
  dist: 'LensManualDistortionAmount',
  lvig: 'VignetteAmount',
  gsH: 'SplitToningShadowHue',
  gsS: 'SplitToningShadowSaturation',
  ghH: 'SplitToningHighlightHue',
  ghS: 'SplitToningHighlightSaturation',
  gBal: 'SplitToningBalance',
  gsL: 'ColorGradeShadowLum',
  ghL: 'ColorGradeHighlightLum',
  gmH: 'ColorGradeMidtoneHue',
  gmS: 'ColorGradeMidtoneSat',
  gmL: 'ColorGradeMidtoneLum',
  ggH: 'ColorGradeGlobalHue',
  ggS: 'ColorGradeGlobalSat',
  ggL: 'ColorGradeGlobalLum',
  gBlend: 'ColorGradeBlending',
};
HUES.forEach((n, i) => {
  X['hue' + i] = 'HueAdjustment' + n;
  X['sat' + i] = 'SaturationAdjustment' + n;
  X['lum' + i] = 'LuminanceAdjustment' + n;
  X['bw' + i] = 'GrayMixer' + n;
});
export function parsePreset(text, file) {
  const v = {},
    seq = {};
  let name = file.replace(/\.\w+$/, '');
  if (/lrtemplate$/i.test(file)) {
    for (const m of text.matchAll(/(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|-?[\d.]+|true|false)/g)) v[m[1]] = m[2].replace(/^"|"$/g, '');
    if (v.title) name = v.title;
    for (const m of text.matchAll(/(ToneCurvePV2012\w*)\s*=\s*\{([^}]*)\}/g)) {
      const n = m[2].match(/-?\d+/g)?.map(Number) || [];
      seq[m[1]] = n.reduce((a, x, i) => (i % 2 ? a.at(-1).push(x) : a.push([x]), a), []);
    }
  } else {
    const d = new DOMParser().parseFromString(text, 'application/xml');
    if (d.querySelector('parsererror')) throw new Error(file + ' is not a readable preset.');
    for (const e of d.getElementsByTagName('*')) {
      for (const a of e.attributes) if (a.name.startsWith('crs:')) v[a.localName] = a.value;
      if (e.prefix === 'crs') {
        const li = [...e.getElementsByTagName('rdf:li')];
        if (li.length) {
          if (e.localName === 'Name') name = li[0].textContent || name;
          else if (/^ToneCurve/.test(e.localName)) seq[e.localName] = li.map((x) => x.textContent.split(',').map(Number));
        } else if (e.children.length === 0) v[e.localName] = e.textContent;
      }
    }
  }
  const p = {};
  for (const [k, x] of Object.entries(X))
    if (v[x] !== undefined && v[x] !== '' && isFinite(+v[x])) {
      const s = SLIDER[k];
      p[k] = clamp(+v[x], s.min, s.max);
    }
  const cv = { l: seq.ToneCurvePV2012, r: seq.ToneCurvePV2012Red, g: seq.ToneCurvePV2012Green, b: seq.ToneCurvePV2012Blue };
  if (Object.values(cv).some(Boolean)) {
    p.curves = { l: lin(), r: lin(), g: lin(), b: lin(), y: lin() };
    for (const k in cv) if (cv[k]?.length > 1) p.curves[k] = cv[k].map((q) => [q[0] / 255, q[1] / 255]);
  }
  if (/true/i.test(v.ConvertToGrayscale || '') || v.Treatment === 'Black & White') p.mono = true;
  if (!Object.keys(p).length) throw new Error(`${file} has no settings this editor can use.`);
  return { id: uid(), group: 'Imported', name, p: stampPreset(p, true) };
}
const escx = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
export function toXMP(p, name) {
  const d = defaults(),
    at = Object.entries(X)
      .filter(([k]) => p[k] !== undefined && p[k] !== d[k])
      .map(([k, x]) => `   crs:${x}="${p[k] > 0 && SLIDER[k].min < 0 ? '+' : ''}${p[k]}"`),
    cv = Object.entries({ l: '', r: 'Red', g: 'Green', b: 'Blue' })
      .filter(([k]) => p.curves?.[k])
      .map(
        ([k, n]) =>
          `   <crs:ToneCurvePV2012${n}><rdf:Seq>${p.curves[k].map((q) => `<rdf:li>${Math.round(q[0] * 255)}, ${Math.round(q[1] * 255)}</rdf:li>`).join('')}</rdf:Seq></crs:ToneCurvePV2012${n}>`,
      )
      .join('\n');
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/">\n <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"\n   crs:PresetType="Normal" crs:UUID="${uid()}" crs:ProcessVersion="11.0" crs:HasSettings="True"\n   crs:ConvertToGrayscale="${p.mono ? 'True' : 'False'}"\n${at.join('\n')}>\n   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${escx(name)}</rdf:li></rdf:Alt></crs:Name>\n${cv}\n  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n`;
}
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
