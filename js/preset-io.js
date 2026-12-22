// Lightroom preset files: .xmp, .lrtemplate, and presets shared as a .dng or .jpg. Reading and writing, masks included.
import { clamp, uid } from './util.js';
import { defaults, HUES, SLIDER, VIG_STYLES, lin } from './params.js';
import { stampPreset } from './light-tone.js';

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
// Other names for the same setting, used by newer or third-party files when the main name is missing.
const ALIAS = {
  gsH: 'ColorGradeShadowHue',
  gsS: 'ColorGradeShadowSat',
  ghH: 'ColorGradeHighlightHue',
  ghS: 'ColorGradeHighlightSat',
  gBal: 'ColorGradeBalance',
  grainRough: 'GrainRoughness',
  bloom: 'Glow',
  glowSize: 'GlowSpread',
};
// Settings of a Lightroom mask, and what one unit is worth here.
const LOCAL = {
  exposure: ['LocalExposure2012', 4],
  contrast: ['LocalContrast2012', 100],
  highlights: ['LocalHighlights2012', 100],
  shadows: ['LocalShadows2012', 100],
  whites: ['LocalWhites2012', 100],
  blacks: ['LocalBlacks2012', 100],
  clarity: ['LocalClarity2012', 100],
  dehaze: ['LocalDehaze', 100],
  texture: ['LocalTexture', 100],
  saturation: ['LocalSaturation', 100],
  temp: ['LocalTemperature', 100],
  tint: ['LocalTint', 100],
  sharp: ['LocalSharpness', 100],
};
const PEOPLE = { 2: 'face', 3: 'iris', 4: 'body', 5: 'hair', 6: 'lips', 8: 'eyes', 9: 'brows', 11: 'clothes', 12: 'teeth', 13: 'person' };
const SCENE = { 50001: 'building', 50002: 'mountain', 50003: 'ground', 50004: 'ground', 50005: 'plants', 50006: 'sky', 50007: 'water' };
const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/',
  RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  LAT = 'urn:latent:preset:1';
const num = (x) => (x === undefined || x === null || String(x).trim() === '' || !isFinite(+x) ? undefined : +x);
const yes = (x) => /^(true|1)$/i.test(x ?? '');
const kids = (e) => [...e.children];
const items = (e) => [...e.getElementsByTagNameNS(RDF, 'li')];

// One rdf:Description (or rdf:li with attributes) as {name: text}, plus the child elements that hold lists or structures.
function fields(e) {
  const v = {},
    el = {};
  for (const a of e.attributes) if (a.namespaceURI === CRS) v[a.localName] = a.value;
  for (const c of kids(e)) if (c.namespaceURI === CRS) c.children.length ? (el[c.localName] = c) : (v[c.localName] = c.textContent);
  return { v, el };
}
// List items may carry their fields themselves or in a nested rdf:Description.
const struct = (li) => {
  const d = kids(li).find((c) => c.namespaceURI === RDF && c.localName === 'Description');
  return fields(d || li);
};
const topItems = (e) => {
  const seq = e && kids(e)[0];
  return seq ? kids(seq).filter((c) => c.localName === 'li') : [];
};
const points = (e) => items(e).map((x) => x.textContent.split(',').map(Number));
const curve = (q) => q.filter((x) => x.length === 2 && x.every(isFinite)).map((x) => [clamp(x[0] / 255), clamp(x[1] / 255)]);

// A Lightroom mask component as one of ours, or null when there is no equivalent.
function component(li) {
  const { v, el } = struct(li),
    sub = num(v.MaskSubType),
    cat = num(v.MaskSubCategoryID),
    f = (k) => num(v[k]);
  let c = null;
  if (v.What === 'Mask/Image') {
    if (sub === 1) c = { type: 'subject' };
    else if (sub === 2) c = { type: 'sky' };
    else if (sub === 3 && PEOPLE[cat]) c = { type: PEOPLE[cat] };
    else if (SCENE[cat]) c = { type: SCENE[cat] };
    else if (cat === 22) c = { type: 'subject', inv: true };
  } else if (v.What === 'Mask/Gradient' && f('FullX') !== undefined && f('ZeroX') !== undefined)
    c = { type: 'linear', a: [f('FullX'), f('FullY'), f('ZeroX'), f('ZeroY')] };
  else if (v.What === 'Mask/CircularGradient' && f('Left') !== undefined) {
    // Sizes are fractions of the width and the height there, and of the long side here. 3:2 stands in for the photo's shape.
    const [l, t, r, b] = ['Left', 'Top', 'Right', 'Bottom'].map(f);
    c = {
      type: 'radial',
      a: [(l + r) / 2, (t + b) / 2, Math.abs(r - l) / 2, Math.abs(b - t) / 3],
      b: [((f('Angle') || 0) * Math.PI) / 180, clamp((f('Feather') ?? 50) / 100)],
    };
  } else if (v.What === 'Mask/RangeMask' && el.CorrectionRangeMask) {
    const inner = el.CorrectionRangeMask,
      r = kids(inner).find((x) => x.localName === 'Description') || inner,
      q = fields(r).v,
      n = (q.LumRange || q.DepthRange || '').trim().split(/\s+/).map(Number);
    if (n.length === 4 && n.every(isFinite)) c = { type: q.LumRange ? 'lum' : 'depth', a: [n[1], n[2]], b: [n[1] - n[0], n[3] - n[2]] };
    if (c && yes(q.Invert)) c.inv = !c.inv;
  }
  if (!c) return null;
  const inv = yes(v.MaskInverted);
  if (num(v.MaskBlendMode) === 1) c.op = inv ? 'int' : 'sub';
  else if (inv && v.What !== 'Mask/RangeMask') c.inv = !c.inv;
  return c;
}
function masksFrom(e) {
  const out = [];
  let lost = 0;
  for (const li of topItems(e)) {
    const { v, el } = struct(li),
      p = {},
      all = topItems(el.CorrectionMasks),
      comps = all.map(component);
    if (v.CorrectionActive && !yes(v.CorrectionActive)) continue;
    // Leaving out part of a mask would change where the edit lands, so an incomplete mask is dropped whole.
    if (!comps.length || comps.includes(null)) {
      lost++;
      continue;
    }
    const amount = num(v.CorrectionAmount) ?? 1;
    for (const [k, [n, s]] of Object.entries(LOCAL)) {
      const x = num(v[n]);
      if (x) p[k] = +clamp(x * s * amount, SLIDER[k].min, SLIDER[k].max).toFixed(2);
    }
    if (num(v.LocalToningSaturation)) {
      p.tintH = num(v.LocalToningHue) || 0;
      p.tintS = clamp(num(v.LocalToningSaturation) * 100, 0, 100);
    }
    const cv = { l: el.MainCurve, r: el.RedCurve, g: el.GreenCurve, b: el.BlueCurve };
    for (const k in cv) {
      const q = cv[k] ? curve(points(cv[k])) : [];
      if (q.length > 1) (p.curves ||= { l: lin(), r: lin(), g: lin(), b: lin(), y: lin() })[k] = q;
    }
    if (!Object.keys(p).length) lost++;
    else out.push({ name: v.CorrectionName || 'Mask', comps, p: stampPreset(p, true), opacity: 100, feather: 0, edge: 0, invert: false });
  }
  return { out, lost };
}

// text: the file's text. file: its name. photo: true when the settings were read out of a picture.
export function parsePreset(text, file, { photo = false } = {}) {
  let v = {},
    el = {},
    name = file.replace(/\.\w+$/, ''),
    group = '';
  const seq = {};
  if (/lrtemplate$/i.test(file)) {
    for (const m of text.matchAll(/(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|-?[\d.]+|true|false)/g)) v[m[1]] = m[2].replace(/^"|"$/g, '');
    if (v.title) name = v.title;
    for (const m of text.matchAll(/(ToneCurve\w*)\s*=\s*\{([^}]*)\}/g)) {
      const n = m[2].match(/-?\d+/g)?.map(Number) || [];
      seq[m[1]] = n.reduce((a, x, i) => (i % 2 ? a.at(-1).push(x) : a.push([x]), a), []);
    }
  } else {
    const d = new DOMParser().parseFromString(text, 'application/xml');
    if (d.querySelector('parsererror')) throw new Error(file + ' is not a readable preset.');
    // Only the outer descriptions. Nested ones belong to the camera profile or to a mask.
    const root = d.getElementsByTagNameNS(RDF, 'RDF')[0];
    for (const e of root ? kids(root) : []) {
      const own = e.getAttributeNS(LAT, 'preset');
      if (own)
        try {
          const o = JSON.parse(own);
          if (o.name && (o.p || o.masks)) return { id: uid(), group: o.group || 'Imported', name: o.name, ...pickOwn(o) };
        } catch {}
      const f = fields(e);
      v = { ...v, ...f.v };
      el = { ...el, ...f.el };
    }
    const text1 = (e) => e && items(e)[0]?.textContent.trim();
    name = (!photo && (text1(el.Name) || v.Name)) || name;
    group = (!photo && (text1(el.Group) || v.Group)) || '';
    for (const k in el) if (/^ToneCurve/.test(k)) seq[k] = points(el[k]);
  }
  const p = {};
  for (const [k, x] of Object.entries(X)) {
    const n = num(v[x]) ?? num(v[ALIAS[k]]);
    if (n !== undefined) p[k] = clamp(n, SLIDER[k].min, SLIDER[k].max);
  }
  if (p.vig && num(v.PostCropVignetteStyle)) p.vigStyle = VIG_STYLES[clamp(num(v.PostCropVignetteStyle), 1, 3) - 1];
  for (const k of ['bloom', 'glowSize']) if (num(v[ALIAS[k]]) !== undefined) p[k] = clamp(num(v[ALIAS[k]]), 0, 100);
  if (!p.bloom) delete p.glowSize;
  // Presets written before 2012 use other names and scales for the basic sliders.
  if (!Object.keys(v).some((k) => /2012$/.test(k))) {
    const old = (k, n, f) => {
      const x = num(v[n]);
      if (x !== undefined) p[k] = clamp((p[k] || 0) + f(x), SLIDER[k].min, SLIDER[k].max);
    };
    old('exposure', 'Exposure', (x) => x);
    old('exposure', 'Brightness', (x) => (x - 50) / 100);
    old('contrast', 'Contrast', (x) => x - 25);
    old('highlights', 'HighlightRecovery', (x) => -x);
    old('shadows', 'FillLight', (x) => x);
    old('blacks', 'Shadows', (x) => (5 - x) * 2);
    old('clarity', 'Clarity', (x) => x / 2);
    if (seq.ToneCurve && !/^(Medium|Strong) Contrast$/.test(v.ToneCurveName || '')) seq.ToneCurvePV2012 = seq.ToneCurve;
  }
  // A white balance in kelvin only means something for one camera. Read it as a shift from daylight.
  const K = num(v.Temperature);
  if (K > 1500 && p.temp === undefined && !photo && !/as shot|auto/i.test(v.WhiteBalance || '')) {
    const m = 1e6 / 5500 - 1e6 / K;
    p.temp = Math.round(clamp(m / (m > 0 ? 1.12 : 1.9), -100, 100));
    if (p.tint === undefined && num(v.Tint) !== undefined) p.tint = clamp(num(v.Tint), -100, 100);
  }
  const cv = { l: seq.ToneCurvePV2012, r: seq.ToneCurvePV2012Red, g: seq.ToneCurvePV2012Green, b: seq.ToneCurvePV2012Blue };
  if (Object.values(cv).some(Boolean)) {
    p.curves = { l: lin(), r: lin(), g: lin(), b: lin(), y: lin() };
    for (const k in cv) {
      const q = cv[k] ? curve(cv[k]) : [];
      if (q.length > 1) p.curves[k] = q;
    }
  }
  if (yes(v.ConvertToGrayscale) || /^(black & white|monochrome)$/i.test(v.Treatment || '')) p.mono = true;
  const { out: masks, lost } = masksFrom(el.MaskGroupBasedCorrections),
    notes = [];
  if (lost) notes.push(`${lost} mask${lost > 1 ? 's' : ''} left out`);
  if (yes(v.RequiresRGBTables) || (v.CameraProfile && !/^(Adobe|Embedded|ACR)/.test(v.CameraProfile)))
    notes.push('uses a camera profile that is not in the file');
  if (!Object.keys(p).length && !masks.length) throw new Error(`${file} has no settings this editor can use.`);
  const o = { id: uid(), group: group || 'Imported', name, p: stampPreset(p, true) };
  if (masks.length) Object.assign(o, { masks, adaptive: true });
  if (!group) o.loose = true;
  if (notes.length) o.notes = notes;
  return o;
}
const pickOwn = (o) => ({ p: o.p || {}, ...(o.masks?.length ? { masks: o.masks, adaptive: true } : {}) });

// Presets made on a phone are shared as a picture that carries its settings. Returns the XMP text inside it.
export function xmpInside(bytes) {
  const find = (s, from = 0) => {
    const c = [...s].map((x) => x.charCodeAt(0));
    for (let i = bytes.indexOf(c[0], from); i >= 0; i = bytes.indexOf(c[0], i + 1)) if (c.every((x, j) => bytes[i + j] === x)) return i;
    return -1;
  };
  for (let a = find('<x:xmpmeta'); a >= 0; a = find('<x:xmpmeta', a + 10)) {
    const b = find('</x:xmpmeta>', a);
    if (b < 0) return null;
    const t = new TextDecoder().decode(bytes.subarray(a, b + 12));
    if (/crs:HasSettings|camera-raw-settings/.test(t)) return t;
  }
  return null;
}

const esc = (s) => String(s).replace(/[<>&"'\n]/g, (c) => `&#${c.charCodeAt(0)};`);
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0').toUpperCase()).join('');
const key = (o, v) => Object.keys(o).find((k) => o[k] === v);
const seqOf = (n, q, pad) =>
  `${pad}<crs:${n}><rdf:Seq>${q.map((x) => `<rdf:li>${Math.round(x[0] * 255)}, ${Math.round(x[1] * 255)}</rdf:li>`).join('')}</rdf:Seq></crs:${n}>`;
// One of our mask components as Lightroom attributes, or null when Lightroom has no equivalent.
function componentXMP(c, whole) {
  const at = { MaskActive: 'true', MaskSyncID: hex() };
  let inv = !!c.inv !== whole,
    inner = '';
  const image = (sub, cat) =>
    Object.assign(at, {
      What: 'Mask/Image',
      MaskVersion: 1,
      MaskSubType: sub,
      ...(cat ? { MaskSubCategoryID: cat } : {}),
      ReferencePoint: '0.500000 0.500000',
      ErrorReason: 0,
    });
  if (c.type === 'subject') image(1);
  else if (c.type === 'sky') image(2);
  else if (key(PEOPLE, c.type)) image(3, key(PEOPLE, c.type));
  else if (c.type === 'ground') image(0, 50004);
  else if (key(SCENE, c.type)) image(0, key(SCENE, c.type));
  else if (c.type === 'linear') Object.assign(at, { What: 'Mask/Gradient', FullX: c.a[0], FullY: c.a[1], ZeroX: c.a[2], ZeroY: c.a[3] });
  else if (c.type === 'radial')
    Object.assign(at, {
      What: 'Mask/CircularGradient',
      Left: c.a[0] - c.a[2],
      Right: c.a[0] + c.a[2],
      Top: c.a[1] - c.a[3] * 1.5,
      Bottom: c.a[1] + c.a[3] * 1.5,
      Angle: (c.b[0] * 180) / Math.PI,
      Midpoint: 50,
      Roundness: 0,
      Feather: Math.round(c.b[1] * 100),
      Flipped: inv ? 'false' : 'true',
      Version: 2,
    });
  else if (c.type === 'lum') {
    const r = [c.a[0] - c.b[0], c.a[0], c.a[1], c.a[1] + c.b[1]].map((x) => clamp(x).toFixed(6)).join(' ');
    Object.assign(at, { What: 'Mask/RangeMask' });
    inner = `<crs:CorrectionRangeMask crs:Version="3" crs:Type="2" crs:Invert="${inv}" crs:SampleType="0" crs:LumRange="${r}"/>`;
  } else return null;
  const op = c.op || 'add';
  if (op === 'add') Object.assign(at, { MaskBlendMode: 0, MaskValue: 1, MaskInverted: inv });
  else if (inv) return null;
  else Object.assign(at, { MaskBlendMode: 1, MaskValue: 0, MaskInverted: op === 'int' });
  const s = Object.entries(at)
    .map(([k, x]) => `crs:${k}="${x}"`)
    .join(' ');
  return inner ? `<rdf:li><rdf:Description ${s}>${inner}</rdf:Description></rdf:li>` : `<rdf:li ${s}/>`;
}
function masksXMP(masks) {
  const out = [];
  for (const m of masks) {
    // Turning a whole mask inside out can only be written for a mask with one part.
    if (m.invert && m.comps.length > 1) continue;
    const comps = m.comps.map((c) => componentXMP(c, !!m.invert));
    if (comps.includes(null)) continue;
    const loc = Object.entries(LOCAL)
      .filter(([k]) => m.p[k])
      .map(([k, [n, s]]) => `crs:${n}="${(m.p[k] / s).toFixed(6)}"`);
    if (m.p.tintS) loc.push(`crs:LocalToningHue="${m.p.tintH}" crs:LocalToningSaturation="${(m.p.tintS / 100).toFixed(6)}"`);
    out.push(
      `     <rdf:li>\n      <rdf:Description crs:What="Correction" crs:CorrectionAmount="${((m.opacity ?? 100) / 100).toFixed(6)}" crs:CorrectionActive="true" crs:CorrectionName="${esc(m.name || 'Mask')}" crs:CorrectionSyncID="${hex()}" ${loc.join(' ')}>\n       <crs:CorrectionMasks><rdf:Seq>${comps.join('')}</rdf:Seq></crs:CorrectionMasks>\n      </rdf:Description>\n     </rdf:li>`,
    );
  }
  return out.length
    ? `   <crs:MaskGroupBasedCorrections>\n    <rdf:Seq>\n${out.join('\n')}\n    </rdf:Seq>\n   </crs:MaskGroupBasedCorrections>`
    : '';
}
// p: a full recipe. preset: also write what makes the file a preset: its collection, its masks, and a copy of the original
// settings, so nothing is lost when the file comes back to this app.
export function toXMP(p, name, preset) {
  const d = defaults(),
    at = Object.entries(X)
      .filter(([k]) => p[k] !== undefined && (p[k] !== d[k] || (preset && preset.p?.[k] !== undefined)))
      .map(([k, x]) => `   crs:${x}="${p[k] > 0 && SLIDER[k].min < 0 ? '+' : ''}${p[k]}"`),
    list = (n, t) => `   <crs:${n}><rdf:Alt><rdf:li xml:lang="x-default">${esc(t)}</rdf:li></rdf:Alt></crs:${n}>`,
    body = [
      list('Name', name),
      preset && list('Group', preset.group),
      ...Object.entries({ l: '', r: 'Red', g: 'Green', b: 'Blue' })
        .filter(([k]) => p.curves?.[k])
        .map(([k, n]) => seqOf('ToneCurvePV2012' + n, p.curves[k], '   ')),
      preset?.masks && masksXMP(preset.masks),
    ].filter(Boolean);
  if (p.vig) at.push(`   crs:PostCropVignetteStyle="${VIG_STYLES.indexOf(p.vigStyle ?? 'light') + 1}"`);
  if (preset)
    at.push(
      '   crs:SupportsAmount="True" crs:SupportsColor="True" crs:SupportsMonochrome="True" crs:SupportsHighDynamicRange="True" crs:SupportsNormalDynamicRange="True" crs:SupportsSceneReferred="True" crs:SupportsOutputReferred="True"',
      `   lat:preset="${esc(JSON.stringify({ name, group: preset.group, p: preset.p, masks: preset.masks }))}"`,
    );
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/">\n <rdf:RDF xmlns:rdf="${RDF}">\n  <rdf:Description rdf:about="" xmlns:crs="${CRS}"${preset ? ` xmlns:lat="${LAT}"` : ''}\n   crs:PresetType="Normal" crs:Cluster="" crs:UUID="${hex()}" crs:ProcessVersion="11.0" crs:HasSettings="True"\n   crs:ConvertToGrayscale="${p.mono ? 'True' : 'False'}"\n${at.join('\n')}>\n${body.join('\n')}\n  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n`;
}
