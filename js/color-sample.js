// Reads a color from the photo at the exact step of the edit where a color tool uses it.
// Reading the original file, or the finished picture, gives the wrong color as soon as anything else has been edited.
import { defaults, SECTIONS } from './params.js';

const zero = (p, keys) => {
  const d = defaults();
  return { ...p, ...Object.fromEntries(keys.map((k) => [k, d[k]])) };
};
const keysOf = (s) => SECTIONS[s].sliders.map((x) => x.key);
const FINISH = [...keysOf('glow'), 'lbAmount', 'vig', 'grain', 'look', 'lookAmt'];
const AFTER_POINTS = ['vibrance', 'saturation', 'moire', 'points', 'mono', ...keysOf('grade')];
const HSL = keysOf('mixer');

// at: 'input' = before white balance, 'mixer' = what the color mixer sees, 'point' = what point color sees.
// p is the effective recipe on screen. mask is set when the tool belongs to a mask.
export function recipeAt(p, at, mask) {
  const cut = (q) => ({ ...zero(q, [...AFTER_POINTS, ...(at === 'mixer' ? HSL : [])]), tintS: 0 });
  const q = zero(p, FINISH);
  if (!mask) {
    q.masks = [];
    if (at !== 'input') return cut(q);
    const tone = ['light', 'color', 'curve', 'mixer', 'grade', 'effects', 'detail', 'calib'].flatMap(keysOf);
    return { ...zero(q, tone), curves: defaults().curves, points: [], mono: false, deepNR: false };
  }
  const list = p.masks || [],
    i = list.findIndex((m) => m.id === mask.id);
  q.masks = list.slice(0, Math.max(0, i));
  // The mask itself runs over the whole frame, so a soft edge does not dilute the color being read.
  if (at !== 'input')
    q.masks.push({ id: 'sample', comps: [{ type: 'all' }], feather: 0, edge: 0, invert: false, opacity: 100, p: cut(mask.p) });
  return q;
}
// Average linear color of a small square around (u, v), in 0..1 of the cropped picture. size is its width in the same units.
export function sampleColor(E, s, p, [u, v], size, at, mask) {
  const [w, h] = size,
    n = 5,
    view = [Math.min(1 - w, Math.max(0, u - w / 2)), Math.min(1 - h, Math.max(0, v - h / 2)), w, h],
    d = E.floats(s, recipeAt(p, at, mask), n, n, { view, out: 5 }),
    o = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0.5) for (let c = (k++, 0); c < 3; c++) o[c] += d[i + c];
  return o.map((x) => x / Math.max(1, k));
}
