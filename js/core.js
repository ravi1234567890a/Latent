// The open photo, its history, and the work that keeps masks, retouching and looks ready before each render.
import { Engine } from './engine.js';
import { lib, emit, savePhoto, setThumb, fileBlob, dbGet, saveLater, addPhoto } from './store.js';
import { decode, MAXDIM } from './decode.js';
import * as AI from './ai.js';
import { denoise, denoiseSoon } from './detail-denoise.js';
import { applyHeals } from './heal.js';
import { complete, defaults, effective, SECTIONS } from './params.js';
import { lensModel, constrainCrop, refit } from './geometry.js';
import { canvas, clone, clamp, toBlob, loadJSON, uid, job, toast } from './util.js';

export const app = { E: null, cur: null, s: null, sel: new Set(), view: 'library', autoSync: false };
export const engine = () => (app.E ||= new Engine());
// When the browser takes the graphics chip away, start again with a fresh engine. Phones do this to pages in the background.
let reviving = null,
  losses = [];
export const revive = () =>
  (reviving ||= (async () => {
    const now = Date.now();
    losses = [...losses.filter((t) => now - t < 6e4), now];
    if (losses.length > 3)
      throw new Error('This device keeps running out of graphics memory. Close other tabs, then reload. Your edits are saved.');
    if (losses.length > 1) keep = 1; // probably short of memory, so hold on to less
    order.length = 0;
    loading.clear();
    for (let i = 0; ; i++) {
      while (document.hidden) await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
      await new Promise((r) => setTimeout(r, 250 * 2 ** i));
      try {
        const E = new Engine();
        E.alive();
        app.E = E;
        emit('engine', E);
        return E;
      } catch (e) {
        if (i > 4) throw new Error('The browser has not given the graphics chip back. Reload to go on. Your edits are saved.');
      }
    }
  })().finally(() => (reviving = null)));
const small = matchMedia('(pointer:coarse)').matches;
let keep = small ? 1 : 3;
const order = [];
const pinned = new Map();
const loading = new Map();

// ---------- sources ----------
export async function lensFor(rec, w, h) {
  if (!rec.p.lens && !rec.exif?.lens) return null;
  const { lenses, cameras } = await loadJSON('data/lenses.json');
  let e = null;
  if (rec.p.lens) e = lenses.find((l) => l[0] === rec.p.lens);
  else {
    const words = (t) =>
        t
          .toLowerCase()
          .replace(/[^a-z0-9.]+/g, ' ')
          .split(' ')
          .filter(Boolean),
      q = new Set(words(rec.exif.lens));
    let best = 0;
    for (const l of lenses) {
      const ws = words(l[0]),
        hit = ws.filter((x) => q.has(x));
      const sc = hit.length / ws.length + (hit.some((x) => /mm$|^\d+$|-\d/.test(x)) ? 0.2 : -1);
      if (sc > best && sc > 0.85) {
        best = sc;
        e = l;
      }
    }
  }
  const crop = cameras[`${rec.exif?.make || ''} ${rec.exif?.model || ''}`.toLowerCase()] || cameras[(rec.exif?.model || '').toLowerCase()];
  return lensModel(e, rec.exif, crop, w, h);
}
export async function load(rec, pin) {
  await hist(rec); // history starts from the state before the first edit
  if (pin) pinned.set(rec.id, (pinned.get(rec.id) || 0) + 1);
  return source(rec);
}
async function source(rec) {
  if (engine().lost) await revive();
  const E = engine();
  if (E.sources.has(rec.id)) {
    order.splice(order.indexOf(rec.id), 1);
    order.push(rec.id);
    return E.sources.get(rec.id);
  }
  if (loading.has(rec.id)) return loading.get(rec.id);
  const pr = (async () => {
    // Photos edited before wide color (rv 3), or before the new RAW decoder (rv 2), keep the colors they were edited with.
    const old = rec.touched ? (rec.kind === 'raw' ? (rec.rv ? (rec.rv < 3 ? 2 : 0) : rec.matched ? 1 : 0) : rec.rv ? 0 : 1) : 0,
      d = await decode(await fileBlob(rec), rec.name, Math.min(MAXDIM, E.max), old);
    if (E.lost) return source(rec); // reset while the file was opening
    const s = E.addSource(rec.id, d.img, d.w, d.h, { headroom: d.headroom, wide: d.wide });
    s.file = rec.file;
    s.rec = rec;
    s.note = d.note;
    if (d.rv && !d.curve && !rec.rv) {
      rec.rv = d.rv;
      savePhoto(rec, true);
    }
    if (rec.w !== d.w || rec.h !== d.h) {
      rec.w = d.w;
      rec.h = d.h;
      savePhoto(rec, true);
    }
    if (d.curve && (!rec.matched || rec.rv !== d.rv)) {
      rec.rv = d.rv;
      rec.matched = d.curve;
      if (!rec.touched) {
        rec.p.curves = { ...rec.p.curves, l: d.curve };
        if (rec.kind === 'raw' && !rec.p.sharp && !rec.p.cnr) Object.assign(rec.p, { sharp: 40, cnr: 25 }); // cameras do this to their own JPEGs
      }
      savePhoto(rec, true);
    }
    s.lens = await lensFor(rec, d.w, d.h).catch(() => null);
    s.lensKey = rec.p.lens;
    if (E.lost) return source(rec);
    order.push(rec.id);
    for (const id of [...order]) {
      if (order.length <= keep) break;
      if (id === rec.id || id === app.cur?.id || pinned.get(id)) continue;
      E.dropSource(id);
      order.splice(order.indexOf(id), 1);
    }
    E.trim();
    return s;
  })().finally(() => loading.get(rec.id) === pr && loading.delete(rec.id));
  loading.set(rec.id, pr);
  return pr;
}
export const unpin = (rec) => {
  const n = (pinned.get(rec.id) || 1) - 1;
  n > 0 ? pinned.set(rec.id, n) : pinned.delete(rec.id);
};
export async function withPhoto(rec, fn) {
  let s;
  try {
    s = await load(rec, true);
    return await fn(s);
  } catch (e) {
    if (!s || (engine().sources.get(rec.id) === s && !engine().lost)) throw e;
    return await fn(await source(rec)); // the graphics chip was reset halfway, so do it once more
  } finally {
    unpin(rec);
  }
}

// ---------- masks ----------
export const bmpKey = (c) =>
  c.type === 'subject'
    ? 'subject'
    : c.type === 'object' || c.type === 'brush'
      ? c.bmp
      : AI.PEOPLE_PARTS[c.type]
        ? 'person-' + c.type + (c.who == null ? '' : '@' + c.who)
        : AI.SCENE[c.type]
          ? 'scene-' + c.type
          : null;
export const isAI = (c) => !!bmpKey(c) && c.type !== 'brush';
export async function ensureComp(E, s, c) {
  const k = c.bmp || bmpKey(c);
  if (c.type === 'depth') return void (await AI.depth(E, s));
  if (!k) return;
  if (c.type === 'brush') {
    if (c.strokes?.some((st) => st.auto)) AI.plain(E, s); // the engine paints strokes when it draws the mask
    return;
  }
  if (s.bitmaps[k]) return;
  c.bmp = k;
  if (c.type === 'subject') await AI.subject(E, s);
  else if (c.type === 'object') await AI.object(E, s, c.pts, k);
  else if (AI.PEOPLE_PARTS[c.type]) await AI.personPart(E, s, c.type, c.who);
  else await AI.scenePart(E, s, c.type);
}
async function lookPng(id) {
  const l = (await loadJSON('data/luts.json')).find((x) => x.id === id);
  if (!l) throw new Error('This look is not part of the app.');
  return new Blob([Uint8Array.from(atob((await loadJSON(`looks/pack${l.pack}.json`))[id]), (c) => c.charCodeAt(0))], { type: 'image/png' });
}
export async function ensureLook(p) {
  const E = engine(),
    id = p.look;
  if (!id || E.luts[id]) return;
  if (id.startsWith('u-')) {
    const l = lib.luts.find((x) => x.id === id);
    if (l) E.lutTex(id, () => new Uint8Array(l.data));
    return;
  }
  const im = await createImageBitmap(await lookPng(id), { colorSpaceConversion: 'none' }),
    c = canvas(32, 1024),
    x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, 32, 1024).data,
    o = new Uint8Array(32 ** 3 * 3);
  for (let i = 0; i < 32 ** 3; i++) {
    o[i * 3] = d[i * 4];
    o[i * 3 + 1] = d[i * 4 + 1];
    o[i * 3 + 2] = d[i * 4 + 2];
  }
  E.lutTex(id, () => o);
}
// Everything a recipe needs before it can be drawn. Returns true when something new was computed.
// full: also wait for AI denoise. The editor shows the photo first and denoises in the background.
export async function prepare(s, p, onstep, full) {
  const E = engine();
  if (s.lensKey !== p.lens) {
    s.lensKey = p.lens;
    s.lens = await lensFor({ ...s.rec, p }, s.w, s.h).catch(() => null);
  }
  await ensureLook(p);
  for (const m of p.masks || []) if (m.p.look) await ensureLook(m.p);
  if (await applyHeals(E, s, p.off?.heals ? [] : p.heals)) onstep?.('heal');
  if (p.lbAmount > 0 && !s.bmpTex.depth) {
    onstep?.('Measuring depth');
    await AI.depth(E, s);
  }
  for (const m of p.masks || [])
    for (const c of m.comps) {
      const need = c.type === 'depth' ? !s.bmpTex.depth : bmpKey(c) && c.type !== 'brush' && !s.bitmaps[c.bmp || bmpKey(c)];
      if (need) onstep?.(`Finding ${(m.name || 'mask').toLowerCase()}`);
      await ensureComp(E, s, c);
    }
  if (p.dn > 0 && !p.off?.detail) {
    if (full) await denoise(E, s, { name: s.rec.name });
    else if (onstep) denoiseSoon(E, s, p, s.rec.name);
  }
}
// ---------- output helpers ----------
export async function renderCanvas(rec, long, { p = rec.p, out = 0 } = {}) {
  return withPhoto(rec, async (s) => {
    const E = engine();
    await prepare(s, p, null, long > 1200); // noise is not visible in a small preview
    const e = effective(p),
      [w, h] = E.size(s, e),
      k = Math.min(1, long / Math.max(w, h)),
      W = Math.max(1, Math.round(w * k)),
      H = Math.max(1, Math.round(h * k));
    const c = canvas(W, H);
    c.getContext('2d', { willReadFrequently: true }).putImageData(E.pixels(s, e, W, H, { out }), 0, 0);
    return c;
  });
}
const tq = new Map();
let tbusy = false;
export function refreshThumb(rec) {
  tq.set(rec.id, rec);
  if (!tbusy) pump();
}
async function pump() {
  tbusy = true;
  while (tq.size) {
    const [id, rec] = tq.entries().next().value;
    tq.delete(id);
    if (!lib.photos.has(id)) continue;
    try {
      const c = await renderCanvas(rec, 560);
      await setThumb(rec, await toBlob(c, 'image/jpeg', 0.82));
    } catch (e) {
      console.warn('thumb', rec.name, e.message);
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  tbusy = false;
  emit('thumbs-done');
}

// ---------- history ----------
const hists = new Map();
const histLoads = new Map(); // two callers at once must share one history, or the later one loses the other's steps
export function hist(rec) {
  if (hists.has(rec.id)) return Promise.resolve(hists.get(rec.id));
  if (!histLoads.has(rec.id)) {
    const first = { steps: [{ label: 'Import', t: Date.now(), p: clone(rec.p) }], i: 0, snaps: [] };
    histLoads.set(
      rec.id,
      dbGet('hist', rec.id)
        .catch(() => null)
        .then((h) => {
          hists.set(rec.id, h || first);
          histLoads.delete(rec.id);
          return hists.get(rec.id);
        }),
    );
  }
  return histLoads.get(rec.id);
}
// Saved together with the photo itself, so the edit and its history always match.
const saveHist = (rec) => saveLater('hist', rec.id, () => (lib.photos.has(rec.id) ? hists.get(rec.id) : undefined));
export async function commit(rec, label, { thumb = true, quiet } = {}) {
  const h = await hist(rec);
  rec.touched = true;
  h.steps.length = h.i + 1;
  const last = h.steps.at(-1);
  if (last.label === label && Date.now() - last.t < 1500 && h.steps.length > 1) {
    last.p = clone(rec.p);
    last.t = Date.now();
  } else h.steps.push({ label, t: Date.now(), p: clone(rec.p) });
  if (h.steps.length > 120) h.steps.splice(1, h.steps.length - 120);
  h.i = h.steps.length - 1;
  saveHist(rec);
  savePhoto(rec);
  if (thumb) {
    clearTimeout(rec.id === app.cur?.id ? app.tt : 0);
    if (rec.id === app.cur?.id) app.tt = setTimeout(() => refreshThumb(rec), 1200);
    else refreshThumb(rec);
  }
  if (!quiet) emit('recipe', rec);
}
export async function goStep(rec, i) {
  const h = await hist(rec);
  h.i = clamp(i, 0, h.steps.length - 1);
  rec.p = complete(clone(h.steps[h.i].p));
  saveHist(rec);
  savePhoto(rec);
  refreshThumb(rec);
  emit('recipe', rec);
}
export const undo = async (rec) => {
  const h = await hist(rec);
  if (h.i > 0) {
    const l = h.steps[h.i].label;
    await goStep(rec, h.i - 1);
    toast('Undid ' + l.toLowerCase(), 1400);
  }
};
export const redo = async (rec) => {
  const h = await hist(rec);
  if (h.i < h.steps.length - 1) {
    await goStep(rec, h.i + 1);
    toast('Redid ' + h.steps[h.i].label.toLowerCase(), 1400);
  }
};
export async function snapshot(rec, name) {
  const h = await hist(rec);
  h.snaps.unshift({ name, t: Date.now(), p: clone(rec.p) });
  saveHist(rec);
  emit('hist', rec);
}
export async function dropSnap(rec, i) {
  const h = await hist(rec);
  h.snaps.splice(i, 1);
  saveHist(rec);
  emit('hist', rec);
}

// Edits copied from another photo may not fit this one: refit the crop, and forget the other photo's remembered crop.
const SHAPE = ['gVert', 'gHorz', 'gRot', 'gSkew', 'gAsp', 'gScale', 'gX', 'gY', 'gProj', 'dist', 'lpDist'];
async function settleCrop(r, was) {
  const crop = JSON.stringify(was.crop) !== JSON.stringify(r.p.crop);
  if (!r.w || (!crop && SHAPE.every((k) => (was[k] ?? defaults()[k]) === r.p[k]))) return;
  if (crop) delete r.p.crop.o;
  r.p.crop = refit(effective(r.p), r.w, r.h, await lensFor(r, r.w, r.h).catch(() => null));
}
// Set a recipe on several photos at once.
export async function applyTo(recs, fn, label) {
  for (const r of recs) {
    await hist(r);
    const was = r.p;
    r.p = complete(fn(clone(r.p), r));
    await settleCrop(r, was);
    await commit(r, label, { quiet: r.id !== app.cur?.id });
  }
}
export function virtualCopy(rec) {
  const n = [...lib.photos.values()].filter((x) => x.file === rec.file).length;
  const c = { ...clone(rec), id: uid(), copy: n, stack: undefined, added: Date.now() };
  addPhoto(c);
  refreshThumb(c);
  return c;
}
// Batch jobs run one photo at a time with progress, cancel and resume.
// `after` runs when a run ends, also a resumed one: { done, bad, stopped }. Put saving and other finishing work there.
export async function batch(label, recs, fn, after) {
  const j = job(`${label} 0 of ${recs.length}`);
  let n = 0,
    bad = [];
  const left = [...recs];
  while (left.length) {
    if (j.signal.aborted) {
      toast(`${label} stopped after ${n} of ${recs.length}.`, 6000, { label: 'Resume', fn: () => batch(label, left, fn, after) });
      const res = { done: n - bad.length, bad, stopped: true };
      await after?.(res);
      return res;
    }
    const r = left[0];
    try {
      await fn(r, j);
    } catch (e) {
      if (e.name === 'AbortError') continue;
      bad.push([r, e.message]);
    }
    left.shift();
    n++;
    j.set(n / recs.length, `${label} ${n} of ${recs.length}`);
    await new Promise((q) => setTimeout(q, 0));
  }
  j.done();
  if (bad.length) toast(`${bad.length} of ${recs.length} could not be finished: ${bad[0][1]}`, 7000);
  const res = { done: n - bad.length, bad, stopped: false };
  await after?.(res);
  return res;
}
export { AI, constrainCrop };
