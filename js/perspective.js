// Upright, guided lines and auto level: reads lines from the open photo, solves, and applies the result.
import { engine, AI } from './core.js';
import { D, draw, setBusy, startPick, endPick, setAngle, overlay } from './stage.js';
import { effective } from './params.js';
import { mapping, refit, constrainCrop, warpMatrix, vec3 } from './geometry.js';
import { toSegment, solveAuto, solveGuided, focalOf } from './upright.js';
import { changed, build, sync } from './panels.js';
import { on } from './store.js';
import { loadJSON, toast } from './util.js';

const FLAT = { gVert: 0, gHorz: 0, gRot: 0, gSkew: 0, gAsp: 0, gScale: 100, gX: 0, gY: 0 };
export const NAMES = { auto: 'Auto', level: 'Level', vertical: 'Vertical', full: 'Full', guided: 'Guided' };

// Keep empty corners out of the crop, unless the person turned that off.
export function fitCrop(quick) {
  if (D.keepCrop === false) return;
  const p = D.rec.p;
  p.crop = refit(effective(p), D.s.w, D.s.h, D.s.lens, quick);
}
const mapOf = (p) => mapping(effective(p), D.s.w, D.s.h, D.s.lens);
async function focal() {
  const e = D.rec.exif,
    { cameras } = await loadJSON('data/lenses.json');
  return focalOf(e, cameras[`${e?.make || ''} ${e?.model || ''}`.toLowerCase()] || cameras[(e?.model || '').toLowerCase()]);
}
const findLines = (image) =>
  new Promise((ok, fail) => {
    const w = new Worker(new URL('./lines-worker.js', import.meta.url));
    w.onmessage = ({ data: d }) => {
      w.terminate();
      d.error ? fail(new Error(d.error)) : ok(d.r);
    };
    w.onerror = () => fail(new Error('The line finder could not start.'));
    w.postMessage(image);
  });
// Straight lines in the photo, in the undistorted picture plane.
export async function readLines() {
  const s = D.s;
  if (s.lines) return s.lines;
  const { W, H, id } = AI.plain(engine(), s, 1400);
  s.plain = null; // other tools expect the smaller copy
  return (s.lines = (await findLines(id)).map((l) => [l[0] / W, l[1] / H, l[2] / W, l[3] / H]));
}
const segments = (lines, p) => {
  const m = mapOf(p);
  return lines.map((l) => toSegment([...m.srcToPlane(l[0], l[1]), ...m.srcToPlane(l[2], l[3])], l[4]));
};

export async function upright(mode) {
  const p = D.rec.p,
    s = D.s;
  if (mode === 'off') {
    endPick();
    Object.assign(p, FLAT, { guides: [] });
    fitCrop();
    draw();
    changed('Upright off', ['geometry', 'crop']);
    return build();
  }
  if (mode === 'guided') {
    if (D.pick?.guides) return endPick();
    if (!p.guides?.length) {
      Object.assign(p, FLAT);
      turnBack(p);
      fitCrop();
      draw();
    }
    D.sec = 'geometry';
    startPick({ type: 'guides', guides: true, force: true });
    return overlay();
  }
  endPick();
  setBusy('Reading lines');
  try {
    const lines = await readLines(),
      f = await focal();
    if (D.s !== s) return;
    const r = solveAuto(segments(lines, p), mode, f);
    if (!r) toast('No clear straight lines found. Try Guided and draw them yourself.', 4000);
    else {
      delete r.lines;
      const still = !r.gRot && !r.gVert && !r.gHorz;
      Object.assign(p, FLAT, r, { guides: [] });
      turnBack(p);
      scaleToFit(p);
      fitCrop();
      draw();
      if (still) toast('It already looks straight.');
      changed('Upright ' + mode, ['geometry', 'crop']);
    }
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy('');
  }
  build();
}
// A strong correction spreads the photo out. Scale it back until the crop can hold as much of it as possible.
function scaleToFit(p) {
  if (D.keepCrop === false) return;
  const o = p.crop.o || [p.crop.x, p.crop.y, p.crop.w, p.crop.h],
    want = { x: o[0], y: o[1], w: o[2], h: o[3], a: 0 },
    got = constrainCrop(effective({ ...p, crop: want }), D.s.w, D.s.h, D.s.lens, 2);
  const k = got.w / want.w;
  if (k > 1.02) p.gScale = Math.round(100 / k);
}
// Upright works out the full turn itself, so an earlier straighten must not be added on top.
const turnBack = (p) => {
  p.crop = { ...p.crop, a: 0 };
};

export async function solveGuides() {
  const p = D.rec.p,
    s = D.s,
    g = p.guides || [];
  if (!g.length) {
    Object.assign(p, FLAT);
  } else {
    const f = await focal();
    if (D.s !== s) return;
    const r = solveGuided(segments(g, p), f);
    if (r) Object.assign(p, FLAT, r);
    turnBack(p);
    scaleToFit(p);
  }
  fitCrop();
  draw();
  changed('Guided upright', ['geometry', 'crop']);
  sync();
}
on((t) => {
  if (t === 'guides' && D.rec && D.s) solveGuides();
});

export async function autoLevel() {
  const p = D.rec.p,
    s = D.s;
  setBusy('Finding the horizon');
  try {
    const lines = await readLines(),
      f = await focal();
    if (D.s !== s) return;
    const M = warpMatrix(effective(p)),
      at = (x, y) => vec3(M, x, y);
    const segs = segments(lines, p).map((q) => {
      const a = at(q.x - (q.dx * q.len) / 2, q.y - (q.dy * q.len) / 2),
        b = at(q.x + (q.dx * q.len) / 2, q.y + (q.dy * q.len) / 2);
      return toSegment([a[0], a[1], b[0], b[1]]);
    });
    const r = solveAuto(segs, 'level', f);
    if (!r) toast('No clear horizon found. Use Draw a line instead.', 4000);
    else if (Math.abs(r.gRot + p.crop.a) < 0.1) toast('It already looks level.');
    else {
      setAngle(-r.gRot);
      draw();
      changed('Auto level', ['crop']);
      sync();
    }
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy('');
  }
}
