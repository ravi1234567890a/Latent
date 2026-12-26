// Describe an edit without any outside service: plain words become slider moves, on this device.
// It knows common photo words (warmer, brighter, moody, golden hour, a darker sky, fix the exposure...)
// and gives the same answer shape as the AI path: { say, set: {key: final value}, areas: [{ area, set }] }.
import { SLIDER } from './params.js';
import { clamp } from './util.js';
import { autoLight } from './light-auto.js';
import { autoWB } from './color-wb.js';

// Whole looks. They have no opposite, so "less golden hour" is left alone.
// Values are changes from where each slider is now, at normal strength. Grading hues (g?H) are set, not added.
const LOOKS = [
  {
    say: 'golden hour light',
    on: /golden hour|sunset (light|look)|magic hour/,
    set: { temp: 25, tint: 6, vibrance: 12, highlights: -15, ghH: 40, ghS: 18 },
  },
  {
    say: 'early morning light',
    on: /early morning|morning light|\bdawn\b|sunrise/,
    set: { exposure: 0.15, temp: -8, contrast: -10, dehaze: -8, ghH: 38, ghS: 10, gsH: 215, gsS: 8 },
  },
  { say: 'a night look', on: /\bnight\b|nighttime|moonlight/, set: { exposure: -0.6, temp: -22, saturation: -15, contrast: 10 } },
  {
    say: 'a cinematic grade',
    on: /cinematic|film look|movie|teal and orange|orange and teal/,
    set: { contrast: 15, highlights: -20, saturation: -8, gsH: 195, gsS: 22, ghH: 38, ghS: 16, vig: -15 },
  },
  {
    say: 'a moodier feel',
    on: /mood(y|ier)|dramatic|brooding|gloomy/,
    set: { exposure: -0.3, contrast: 18, highlights: -25, shadows: -10, saturation: -12, clarity: 10, vig: -20 },
  },
  {
    say: 'a bright, clean look',
    on: /\bairy\b|\bclean\b|magazine|light and bright|bright and clean/,
    set: { exposure: 0.35, shadows: 22, highlights: -10, vibrance: 10, clarity: 5 },
  },
  {
    say: 'a vintage feel',
    on: /vintage|retro|old photo|faded|nostalgic/,
    set: { pSh: 18, saturation: -18, temp: 10, grain: 22, contrast: -8 },
  },
  { say: 'a matte finish', on: /\bmatte\b/, set: { pSh: 20, contrast: -10 } },
  { say: 'a soft, dreamy look', on: /dreamy|ethereal/, set: { clarity: -22, texture: -10, highlights: -5, exposure: 0.1 } },
  { say: 'black and white', on: /black and white|black & white|\bb&w\b|monochrome|gr[ae]yscale/, set: { saturation: -100 } },
];

// Single qualities, with words for more and for less.
const MOVES = [
  {
    more: 'brighter',
    less: 'darker',
    up: /bright(er|en)|lighter|lighten|\blift (it|the photo|the image)\b|more light|underexposed/,
    down: /dark(er|en)|too bright|overexposed|less bright|dimmer/,
    set: { exposure: 0.5 },
  },
  {
    more: 'more contrast',
    less: 'less contrast',
    up: /(more|add|boost|increase) contrast|punch(y|ier)?|\bpop\b|contrasty/,
    down: /(less|lower|reduce) contrast|too contrasty|\bflat(ter)?\b/,
    set: { contrast: 25 },
  },
  {
    more: 'warmer color',
    less: 'cooler color',
    up: /warm(er|th)?|cozy/,
    down: /cool(er)?\b|cold(er)?\b|less warm|too warm|too yellow|too orange/,
    set: { temp: 22 },
  },
  {
    more: 'richer color',
    less: 'more muted color',
    up: /vivid|vibrant|colou?rful|more saturat|saturate|more colou?r|richer colou?rs?/,
    down: /muted|desaturat|washed out|less colou?r|too saturated|subtle colou?rs?/,
    set: { vibrance: 25, saturation: 10 },
  },
  {
    more: 'recovered highlights',
    up: /recover (the )?highlights|blown|tame (the )?highlights|bring (down|back) (the )?highlights|highlights (are )?too bright/,
    set: { highlights: -40, whites: -15 },
  },
  {
    more: 'lifted shadows',
    less: 'deeper shadows',
    up: /lift (the )?shadows|open (up )?(the )?shadows|shadows (are )?too dark|brighter shadows|shadow detail/,
    down: /deeper shadows|darker shadows|crush/,
    set: { shadows: 35 },
  },
  {
    more: 'more detail',
    less: 'a softer look',
    up: /sharp(er|en)?|more detail|clearer|crisp(er)?/,
    down: /\bsoft(er|en)?\b|smooth(er)?|less sharp/,
    set: { texture: 20, clarity: 12 },
  },
  {
    more: 'a hazier look',
    less: 'less haze',
    up: /add haze|hazy|foggy look|misty/,
    down: /remove (the )?haze|dehaze|less haze|clear (the )?haze|cut through/,
    set: { dehaze: -20 },
  },
  {
    more: 'a vignette',
    less: 'lighter edges',
    up: /vignette|darker edges|dark corners/,
    down: /no vignette|remove (the )?vignette|lighter edges/,
    set: { vig: -25 },
  },
  {
    more: 'film grain',
    less: 'less grain',
    up: /\bgrain|grainy|filmic/,
    down: /no grain|remove (the )?grain|less grain/,
    set: { grain: 25 },
  },
];

// Parts of the photo a clause can be about, and the area name the masks use.
const AREA_WORDS = [
  ['sky', /\bsky|skies|\bclouds?\b/],
  ['face', /\bfaces?\b|\bskin\b/],
  ['eyes', /\beyes?\b/],
  ['teeth', /\bteeth\b|\bsmile\b/],
  ['lips', /\blips\b/],
  ['hair', /\bhair\b/],
  ['background', /background|behind (her|him|them)/],
  ['subject', /\bsubject\b/],
  ['person', /\b(person|people|man|woman|model)\b/],
  ['water', /\b(water|sea|ocean|lake|river)\b/],
  ['plants', /\b(plants|grass|trees|leaves|foliage|greenery)\b/],
  ['mountain', /\bmountains?\b/],
  ['building', /\b(buildings?|architecture)\b/],
  ['ground', /\b(ground|floor|road|sand)\b/],
  ['clothes', /\b(clothes|shirt|dress|jacket)\b/],
];

// Things said about one area that are not plain slider words.
const AREA_LOOKS = [
  { say: 'whiter teeth', area: 'teeth', on: /whit(en|er)/, set: { saturation: -35, exposure: 0.2 } },
  { say: 'smoother skin', area: 'face', on: /smooth/, set: { texture: -30, clarity: -12 } },
  { say: 'a bluer sky', area: 'sky', on: /\bblu(e|er)\b/, set: { temp: -18, saturation: 12 } },
  {
    say: 'a more dramatic sky',
    area: 'sky',
    on: /dramatic|stormy|moody/,
    set: { exposure: -0.4, highlights: -30, dehaze: 18, clarity: 12, saturation: 8 },
  },
  { say: 'brighter eyes', area: 'eyes', on: /bright|\bpop\b/, set: { exposure: 0.3, clarity: 12 } },
];

const strength = (t) =>
  /\b(a (little|bit|touch|tad)|slightly|subtle|subtly|gently|a hint|barely)\b/.test(t)
    ? 0.5
    : /\b(a lot|much|very|really|way|strongly|heavily|extremely|super)\b/.test(t)
      ? 1.6
      : 1;
const HUE = /^g[smhg]H$/;
const add = (to, set, k) => {
  for (const [key, v] of Object.entries(set)) to[key] = HUE.test(key) ? v : (to[key] || 0) + v * k;
};

// One clause: the slider changes it asks for, and what to call them.
function read(t, area) {
  const ch = {},
    said = [],
    k = strength(t);
  if (area)
    for (const L of AREA_LOOKS)
      if (L.area === area && L.on.test(t)) {
        add(ch, L.set, k);
        said.push(L.say);
      }
  if (!said.length)
    for (const L of LOOKS)
      if (L.on.test(t) && !/\b(less|not so|not as|no)\b/.test(t) && !(area && /dramatic|mood/.test(L.on.source))) {
        add(ch, L.set, k);
        said.push(L.say);
      }
  for (const M of MOVES) {
    const down = M.down?.test(t) || new RegExp(`\\b(less|too|not so|not as|reduce|lower)\\s+(the\\s+)?(${M.up.source})`).test(t),
      up = !down && M.up.test(t);
    if (!up && !down) continue;
    if (down && !M.less) continue;
    // A whole look already covers these; do not pile the same slider on twice.
    if (said.length && Object.keys(M.set).every((key) => key in ch)) continue;
    add(ch, M.set, down ? -k : k);
    said.push(down ? M.less : M.more);
  }
  return { ch, said };
}

// Plain words to final slider values for this recipe. s: the open photo, for the automatic fixes.
export function describeLocal(q, p, s) {
  const text = String(q).toLowerCase().replace(/[’']/g, "'");
  const clauses = text
    .split(/[,.;!?]|\band\b|\bbut\b|\bthen\b|\bwhile\b|\bplus\b|\bwith\b/)
    .map((x) => x.trim())
    .filter(Boolean);
  const global = {},
    fixed = {},
    areas = new Map(),
    said = [];
  for (const c of clauses) {
    // The automatic fixes already in the app, run on this photo.
    if (
      s &&
      /(fix|correct|auto|balance|sort out) (the )?(exposure|light(ing)?|brightness|tone)|auto ?(tone|light)|properly exposed/.test(c)
    ) {
      Object.assign(fixed, autoLight(s, p));
      said.push('automatic light');
      continue;
    }
    if (s && /(fix|correct|auto|remove) (the )?(white balance|colou?r cast|colou?r)|neutral colou?rs?|auto ?white balance/.test(c)) {
      Object.assign(fixed, autoWB(s));
      said.push('automatic white balance');
      continue;
    }
    const area = AREA_WORDS.find(([, re]) => re.test(c))?.[0],
      r = read(c, area);
    if (!r.said.length) continue;
    if (area) {
      const a = areas.get(area) || {};
      add(a, r.ch, 1);
      areas.set(area, a);
      said.push(...r.said.map((x) => (AREA_LOOKS.some((L) => L.say === x) ? x : `${x} in the ${area}`)));
    } else {
      add(global, r.ch, 1);
      said.push(...r.said);
    }
  }
  const fin = (base, ch) => {
    const o = {};
    for (const [key, v] of Object.entries(ch)) {
      const S = SLIDER[key];
      if (!S || !isFinite(v) || !v) continue;
      const now = HUE.test(key) ? 0 : (base?.[key] ?? S.def);
      o[key] = clamp(Math.round((now + v) * 100) / 100, S.min, S.max);
    }
    return o;
  };
  const set = { ...fixed, ...fin({ ...p, ...fixed }, global) },
    out = [...areas].map(([area, ch]) => ({ area, set: fin(null, ch) })).filter((a) => Object.keys(a.set).length);
  if (!Object.keys(set).length && !out.length)
    return {
      say: 'I could not match that to the sliders on this device. Try words like warmer, brighter, more contrast, softer, moody, golden hour, fix the exposure or a darker sky.',
      set: {},
      areas: [],
    };
  const list = [...new Set(said)],
    say = list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list.at(-1) : list[0];
  return {
    say: say[0].toUpperCase() + say.slice(1) + '. Worked out on this device; every change is on the normal sliders.',
    set,
    areas: out,
    raw: fixed, // the automatic fixes also set their tone version, which is not a slider
  };
}
