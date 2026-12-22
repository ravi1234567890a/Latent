// The edit recipe. Every scalar lives flat on the recipe, so copy, sync, presets, section amounts and masks share one path.
import { clone, lerp } from './util.js';
import { versionsOf } from './light-tone.js';
export const HUES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
export const HUE_DEG = [27, 58, 103, 145, 195, 258, 303, 348]; // OKLCh hue centres
export const HUE_CSS = ['#e0453f', '#e08a34', '#d9c53a', '#4fae4a', '#38b3ad', '#3f7be0', '#8a55d8', '#d44fae'];
const S = (key, label, min, max, def = 0, o = {}) => ({ key, label, min, max, def, step: o.step || 1, ...o });
const each = (p, lab, f) => HUES.map((n, i) => f(p + i, `${n} ${lab}`, i));

export const SECTIONS = {
  light: {
    label: 'Light',
    icon: 'sun',
    sliders: [
      S('exposure', 'Exposure', -5, 5, 0, { step: 0.01 }),
      S('contrast', 'Contrast', -100, 100),
      S('highlights', 'Highlights', -100, 100),
      S('shadows', 'Shadows', -100, 100),
      S('whites', 'Whites', -100, 100),
      S('blacks', 'Blacks', -100, 100),
    ],
  },
  color: {
    label: 'Color',
    icon: 'thermometer',
    sliders: [
      S('temp', 'Temp', -100, 100, 0, { grad: 'linear-gradient(90deg,#3d7bdb,#8a8a8a,#e2a33a)' }),
      S('tint', 'Tint', -100, 100, 0, { grad: 'linear-gradient(90deg,#4aa64a,#8a8a8a,#c24cb4)' }),
      S('vibrance', 'Vibrance', -100, 100),
      S('saturation', 'Saturation', -100, 100),
    ],
  },
  curve: {
    label: 'Curve',
    icon: 'spline',
    sliders: [
      S('pHi', 'Highlights', -100, 100),
      S('pLi', 'Lights', -100, 100),
      S('pDa', 'Darks', -100, 100),
      S('pSh', 'Shadows', -100, 100),
      S('pS1', 'Shadows end at', 5, 85, 25),
      S('pS2', 'Darks end at', 10, 90, 50),
      S('pS3', 'Lights end at', 15, 95, 75),
      S('cSat', 'Curve saturation', 0, 100, 100),
    ],
  },
  hdr: {
    label: 'HDR',
    icon: 'sun-medium',
    sliders: [
      S('hdrMax', 'HDR limit', 0.5, 4, 2, { step: 0.1 }),
      S('sdrEv', 'Brightness', -100, 100),
      S('sdrHi', 'Highlights', -100, 100),
      S('sdrCon', 'Contrast', -100, 100),
    ],
  },
  mixer: {
    label: 'Color mixer',
    icon: 'palette',
    sliders: [
      ...each('hue', 'hue', (k, l, i) =>
        S(k, l, -100, 100, 0, { band: i, grad: `linear-gradient(90deg,${HUE_CSS[(i + 7) % 8]},${HUE_CSS[i]},${HUE_CSS[(i + 1) % 8]})` }),
      ),
      ...each('sat', 'saturation', (k, l, i) => S(k, l, -100, 100, 0, { band: i, grad: `linear-gradient(90deg,#808080,${HUE_CSS[i]})` })),
      ...each('lum', 'luminance', (k, l, i) => S(k, l, -100, 100, 0, { band: i, grad: `linear-gradient(90deg,#111,${HUE_CSS[i]},#fff)` })),
      ...each('bw', 'gray', (k, l, i) => S(k, l, -100, 100, 0, { band: i, grad: `linear-gradient(90deg,#111,${HUE_CSS[i]},#fff)` })),
    ],
  },
  grade: {
    label: 'Color grading',
    icon: 'circle-dot',
    sliders: [
      ...[
        ['gs', 'Shadows'],
        ['gm', 'Midtones'],
        ['gh', 'Highlights'],
        ['gg', 'Global'],
      ].flatMap(([k, l]) => [
        S(k + 'H', l + ' hue', 0, 360),
        S(k + 'S', l + ' saturation', 0, 100),
        S(k + 'L', l + ' luminance', -100, 100),
      ]),
      S('gBlend', 'Blending', 0, 100, 50),
      S('gBal', 'Balance', -100, 100),
    ],
  },
  effects: {
    label: 'Effects',
    icon: 'sparkles',
    sliders: [
      S('texture', 'Texture', -100, 100),
      S('clarity', 'Clarity', -100, 100),
      S('dehaze', 'Dehaze', -100, 100),
      S('vig', 'Vignette', -100, 100),
      S('vigMid', 'Midpoint', 0, 100, 50),
      S('vigRound', 'Roundness', -100, 100),
      S('vigFeather', 'Feather', 0, 100, 50),
      S('vigHi', 'Keep highlights', 0, 100),
      S('vigX', 'Center left or right', -100, 100),
      S('vigY', 'Center up or down', -100, 100),
      S('grain', 'Grain', 0, 100),
      S('grainSize', 'Grain size', 0, 100, 25),
      S('grainRough', 'Roughness', 0, 100, 50),
      S('grainColor', 'Color grain', 0, 100),
    ],
  },
  glow: {
    label: 'Glow',
    icon: 'sun-dim',
    sliders: [
      S('bloom', 'Bloom', 0, 100),
      S('halation', 'Halation', 0, 100),
      S('diffusion', 'Diffusion', 0, 100),
      S('glowSize', 'Size', 0, 100, 40),
      S('glowThr', 'Threshold', 0, 100, 60),
    ],
  },
  blur: {
    label: 'Lens blur',
    icon: 'aperture',
    sliders: [
      S('lbAmount', 'Amount', 0, 100),
      S('lbFocus', 'Focus distance', 0, 100, 85),
      S('lbRange', 'Focus range', 0, 100, 25),
      S('lbBoost', 'Bokeh highlights', 0, 100, 30),
      S('lbCat', "Cat's eye", 0, 100),
    ],
  },
  detail: {
    label: 'Detail',
    icon: 'triangle',
    sliders: [
      S('sharp', 'Sharpening', 0, 150),
      S('sharpR', 'Radius', 0.5, 3, 1, { step: 0.1 }),
      S('sharpD', 'Detail', 0, 100, 25),
      S('sharpM', 'Masking', 0, 100),
      S('dn', 'AI denoise', 0, 100),
      S('nr', 'Luminance noise', 0, 100),
      S('nrD', 'Keep detail', 0, 100, 50),
      S('cnr', 'Color noise', 0, 100),
      S('moire', 'Moiré', 0, 100),
    ],
  },
  optics: {
    label: 'Optics',
    icon: 'focus',
    sliders: [
      S('lpDist', 'Profile distortion', 0, 200, 100),
      S('lpVig', 'Profile vignetting', 0, 200, 100),
      S('dist', 'Distortion', -100, 100),
      S('lvig', 'Lens vignetting', -100, 100),
      S('lvigMid', 'Midpoint', 0, 100, 50),
      S('caR', 'Red / cyan fringe', -100, 100),
      S('caB', 'Blue / yellow fringe', -100, 100),
      S('dfP', 'Defringe purple', 0, 100),
      S('dfG', 'Defringe green', 0, 100),
      S('dfC', 'Defringe picked color', 0, 100),
      S('dfH', 'Picked color hue', 0, 360, 300),
    ],
  },
  geometry: {
    label: 'Geometry',
    icon: 'box',
    sliders: [
      S('gVert', 'Vertical', -100, 100),
      S('gHorz', 'Horizontal', -100, 100),
      S('gRot', 'Rotate', -15, 15, 0, { step: 0.1 }),
      S('gSkew', 'Skew', -30, 30, 0, { step: 0.1 }),
      S('gAsp', 'Aspect', -100, 100),
      S('gScale', 'Scale', 50, 200, 100),
      S('gX', 'X offset', -100, 100, 0, { step: 0.1 }),
      S('gY', 'Y offset', -100, 100, 0, { step: 0.1 }),
      S('gProj', 'Wide-angle projection', 0, 100),
    ],
  },
  calib: {
    label: 'Calibration',
    icon: 'sliders-horizontal',
    sliders: [
      S('cSh', 'Shadow tint', -100, 100),
      S('cRh', 'Red hue', -100, 100),
      S('cRs', 'Red saturation', -100, 100),
      S('cGh', 'Green hue', -100, 100),
      S('cGs', 'Green saturation', -100, 100),
      S('cBh', 'Blue hue', -100, 100),
      S('cBs', 'Blue saturation', -100, 100),
    ],
  },
};
export const SLIDER = {},
  KEY_SECTION = {};
for (const [s, d] of Object.entries(SECTIONS))
  for (const x of d.sliders) {
    SLIDER[x.key] = x;
    KEY_SECTION[x.key] = s;
  }
// Sections a mask can adjust. Masks run the same colour stage as the whole photo, so they get curves, mixer, grading and looks too.
export const MASK_SECTIONS = ['light', 'color', 'curve', 'mixer', 'grade', 'effects', 'detail'];
export const MASK_KEYS_SKIP = new Set([
  'vig',
  'vigMid',
  'vigRound',
  'vigFeather',
  'vigHi',
  'vigX',
  'vigY',
  'grain',
  'grainSize',
  'grainRough',
  'grainColor',
  'dn',
  'nr',
  'nrD',
  'cnr',
  'moire',
  'sharpR',
  'sharpD',
  'sharpM',
]);
export const lin = () => [
  [0, 0],
  [1, 1],
];
export const DEF = Object.fromEntries(Object.values(SLIDER).map((s) => [s.key, s.def]));
// How the vignette changes the photo: its light, its light with the color kept strong, or plain black and white paint.
export const VIG_STYLES = ['light', 'color', 'paint'];
// How far the center can move, as a part of the way to the edge.
export const VIG_REACH = 0.9;
// Put the vignette center at a point in the cropped photo, from 0 to 1 in each direction.
export function setVigCenter(p, u, v) {
  const to = (t) => Math.round(Math.max(-1, Math.min(1, ((t - 0.5) * 2) / VIG_REACH)) * 100);
  p.vigX = to(u);
  p.vigY = to(v);
}
export const defaults = () => ({
  ...DEF,
  curves: { l: lin(), r: lin(), g: lin(), b: lin(), y: lin() },
  points: [],
  mono: false,
  look: null,
  lookAmt: 100,
  lens: null,
  lensOn: true,
  deepNR: false,
  dv: 2, // version of the detail tools; photos edited before it was added keep 1 so they look the same
  orient: 0,
  flipH: false,
  flipV: false,
  crop: { x: 0.5, y: 0.5, w: 1, h: 1, a: 0 },
  ratio: 'orig',
  off: {},
  amt: {},
  masks: [],
  heals: [],
  bokeh: 'round',
  guides: [],
  lightV: 2,
  curveV: 2,
  hdr: false,
  mixV: 2,
  grainV: 2,
  lbV: 2,
  lbPaint: [], // strokes that keep a part sharp or blur it, whatever its depth
  vigStyle: 'light',
});
export const maskDefaults = () => ({
  ...DEF,
  curves: { l: lin(), r: lin(), g: lin(), b: lin(), y: lin() },
  points: [],
  mono: false,
  look: null,
  lookAmt: 100,
  tintH: 0,
  tintS: 0,
  off: {},
  amt: {},
  lightV: 2,
  curveV: 2,
  mixV: 2,
});
export const isLin = (c) => c.length === 2 && !c[0][0] && !c[0][1] && c[1][0] === 1 && c[1][1] === 1;
// Bring an older or partial recipe up to date.
export const complete = (p) => {
  const d = defaults();
  return {
    ...d,
    ...(p || {}),
    dv:
      p?.dv ??
      (p && 'orient' in p && [p, ...(p.masks || []).map((m) => m.p)].some((q) => q.sharp || q.texture || q.moire || q.dehaze > 0) ? 1 : 2),
    ...versionsOf(p),
    curves: { ...d.curves, ...(p?.curves || {}) },
    crop: { ...d.crop, ...(p?.crop || {}) },
    off: { ...(p?.off || {}) },
    amt: { ...(p?.amt || {}) },
  };
};

const mixCurve = (c, t) => (t === 1 ? c : c.map(([x, y]) => [x, lerp(x, y, t)]));
// Resolve section switches and section amounts into the numbers the engine uses.
const scaled = (p, t) => {
  if (t === 1) return p; // strength of a whole mask, 0 to 2
  const all = Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, t * 100])),
    e = effective({ ...p, off: {}, amt: all });
  for (const k in SLIDER)
    if (t > 1 && typeof e[k] === 'number' && !/^(pS\d|g[smhg]H)$/.test(k)) e[k] = Math.min(SLIDER[k].max, Math.max(SLIDER[k].min, e[k]));
  e.lookAmt = (p.lookAmt ?? 100) * t;
  e.tintS = Math.min(100, (p.tintS || 0) * t);
  return e;
};
export function effective(p) {
  const e = { ...p };
  const a = {};
  for (const s in SECTIONS) a[s] = p.off?.[s] ? 0 : (p.amt?.[s] ?? 100) / 100;
  for (const k in SLIDER) {
    const t = a[KEY_SECTION[k]],
      d = SLIDER[k].def;
    if (t !== 1 && !/^pS\d$/.test(k)) e[k] = k.length === 3 && k[0] === 'g' && k[2] === 'H' ? p[k] : d + (p[k] - d) * t;
  }
  if (a.curve !== 1) e.curves = Object.fromEntries(Object.entries(p.curves).map(([k, c]) => [k, mixCurve(c, a.curve)]));
  if (a.mixer !== 1)
    e.points = (p.points || []).map((q) => ({ ...q, h: q.h * a.mixer, s: q.s * a.mixer, l: q.l * a.mixer, v: (q.v || 0) * a.mixer }));
  if (!a.hdr) e.hdr = false;
  if (!a.optics) e.lensOn = false;
  // Masks have section switches and amounts of their own.
  if (p.masks?.length) e.masks = p.masks.map((m) => ({ ...m, p: scaled(effective(m.p), (m.amount ?? 100) / 100) }));
  if (p.off?.masks) e.masks = [];
  if (p.off?.heals) e.heals = [];
  return e;
}
// What copy and sync can carry.
export const GROUPS = {
  ...Object.fromEntries(Object.entries(SECTIONS).map(([k, d]) => [k, { label: d.label, keys: d.sliders.map((s) => s.key) }])),
  look: { label: 'Look and black & white', keys: ['look', 'lookAmt', 'mono'] },
  crop: { label: 'Crop and rotation', keys: ['crop', 'ratio', 'orient', 'flipH', 'flipV'] },
  masks: { label: 'Masks', keys: ['masks'] },
  heals: { label: 'Retouching', keys: ['heals'] },
};
GROUPS.light.keys.push('lightV');
GROUPS.curve.keys.push('curves', 'curveV');
GROUPS.hdr.keys.push('hdr');
GROUPS.mixer.keys.push('mixV');
GROUPS.effects.keys.push('grainV', 'vigStyle');
GROUPS.mixer.keys.push('points');
GROUPS.blur.keys.push('bokeh', 'lbV', 'lbPaint');
GROUPS.optics.keys.push('lens', 'lensOn');
GROUPS.geometry.keys.push('guides');
GROUPS.detail.keys.push('deepNR');
export function pick(p, groups) {
  const o = {};
  for (const g of groups) {
    for (const k of GROUPS[g].keys) o[k] = clone(p[k]);
    if (SECTIONS[g]) {
      (o.amt ||= {})[g] = p.amt?.[g] ?? 100;
      (o.off ||= {})[g] = !!p.off?.[g];
    }
  }
  return o;
}
export function merge(p, part) {
  const { amt, off, ...rest } = clone(part);
  return { ...p, ...rest, amt: { ...p.amt, ...amt }, off: { ...p.off, ...off } };
}
export function changedGroups(p) {
  const d = defaults();
  return Object.keys(GROUPS).filter((g) => GROUPS[g].keys.some((k) => JSON.stringify(p[k]) !== JSON.stringify(d[k])));
}
export const isEdited = (p) => !!p && changedGroups(p).length > 0;
// Preset strength: move every number part of the way from the current recipe to the preset.
export function mixRecipe(a, b, t) {
  const o = clone(a);
  for (const k in b) {
    if (k === 'lightV' || k === 'curveV' || k === 'mixV' || k === 'grainV' || k === 'lbV' || k === 'dv') o[k] = b[k];
    else if (typeof b[k] === 'number' && typeof a[k] === 'number' && k !== 'orient') {
      let v = lerp(a[k], b[k], t);
      if (/^g[smhg]H$/.test(k)) v = b[k];
      o[k] = SLIDER[k] ? Math.min(SLIDER[k].max, Math.max(SLIDER[k].min, v)) : v;
    } else if (k === 'curves')
      o.curves = Object.fromEntries(Object.entries({ ...a.curves, ...b.curves }).map(([n, c]) => [n, mixCurve(c, t)]));
    else o[k] = clone(b[k]);
  }
  if (b.look) o.lookAmt = (b.lookAmt ?? 100) * t;
  return o;
}
