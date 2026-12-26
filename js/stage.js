// The photo on screen: zoom, pan, compare, overlays and every tool that works directly on the picture.
import { app, engine, load, prepare, commit, AI, bmpKey, ensureComp, revive } from './core.js';
import { effective, defaults, HUE_DEG, setVigCenter } from './params.js';
import { mapping, cropInside, refit } from './geometry.js';
import { h, $, clamp, canvas, toast, uid, icon, debounce } from './util.js';
import { rgb2lab, spline } from './engine.js';
import { wbFrom } from './recipes.js';
import { hdrCanvas, showHdr, hdrHistogram } from './light-hdr.js';
import { sampleColor } from './color-sample.js';
import { curveInput } from './light-curve.js';
import { beforeCurve } from './light-tone.js';
import { emit, lib, on } from './store.js';
import { changesPhoto } from './mask-build.js';
import { dustView, retouchOverlay, retouchPointer } from './retouch-stage.js';

export const D = {
  rec: null,
  s: null,
  tool: 'edit',
  mask: null,
  comp: null,
  heal: null,
  pick: null,
  zoom: 0,
  cx: 0.5,
  cy: 0.5,
  split: 0,
  before: false,
  clip: false,
  proof: false,
  showMask: 4,
  ov: [1, 0.2, 0.15],
  brush: { size: 6, soft: 60, flow: 100, erase: false, auto: false },
  retouch: { mode: 'remove', pick: 'paint', edit: 'new', size: 3, feather: 40, opacity: 100, dustAt: 50 },
  ref: null,
  grid: 'thirds',
  lights: 0,
  faces: false,
  focus: false,
  af: false, // show the camera's own focus point
  lbMap: false, // show what a lens blur leaves sharp
  lbBrush: null, // 'sharp' or 'blur' while touching up a lens blur
};
const phone = () => innerWidth < 900;
const dprOf = () => Math.min(devicePixelRatio || 1, phone() ? 2 : 2);
let root,
  wrap,
  bcv,
  svg,
  busy,
  refBox,
  info,
  splitBar,
  cur,
  G = null,
  raf = 0,
  wantFast = true,
  settle = 0;
const NS = 'http://www.w3.org/2000/svg';
const sv = (t, a, ...k) => {
  const e = document.createElementNS(NS, t);
  for (const x in a) if (a[x] != null) e.setAttribute(x, a[x]);
  e.append(...k);
  return e;
};

export function mountStage(el) {
  root = el;
  bcv = h('canvas.before');
  svg = sv('svg', { class: 'ov' });
  busy = h('div.busy', { hidden: true });
  info = h('div.sinfo', { hidden: true });
  cur = h('div.bcur', { hidden: true });
  splitBar = h('div.split', { hidden: true, role: 'slider', 'aria-label': 'Before and after divider' }, h('i'));
  wrap = h('div.wrap');
  refBox = h('div.refbox', { hidden: true });
  root.append(refBox, wrap);
  wrap.append(hdrCanvas, bcv, svg, splitBar, cur, busy, info);
  useEngine(engine());
  on((t, d) => t === 'engine' && useEngine(d));
  new ResizeObserver(() => draw()).observe(wrap);
  on((t, d) => t === 'denoised' && d === D.s && draw());
  gestures();
}
function useEngine(E) {
  wrap.querySelector('canvas.main')?.remove();
  E.cv.classList.add('main');
  wrap.prepend(E.cv);
  E.onlost = recover;
}
// Carry on where the user was after the browser resets the graphics chip.
async function recover() {
  D.s = app.s = null;
  setBusy('Restarting graphics');
  try {
    await revive();
    const rec = D.rec;
    if (!rec || app.view !== 'develop') return;
    const s = await load(rec);
    if (D.rec !== rec) return;
    D.s = app.s = s;
    D.lastSig = null;
    await refresh();
  } catch (e) {
    toast(e.message, 12000);
  } finally {
    setBusy('');
  }
}
export const setBusy = (t) => {
  busy.hidden = !t;
  busy.textContent = t || '';
};
export async function openPhoto(rec) {
  const id = rec.id;
  D.rec = app.cur = rec;
  D.mask = D.comp = D.heal = D.found = null;
  D.pick = null;
  D.viz = null;
  D.lbMap = false;
  D.lbBrush = null;
  D.zoom = 0;
  D.cx = D.cy = 0.5;
  svg.replaceChildren();
  emit('open', rec);
  D.s = app.s = null;
  D.lastSig = null;
  const t = setTimeout(() => app.cur?.id === id && setBusy('Opening ' + rec.name), 180);
  try {
    const s = await load(rec);
    if (app.cur?.id !== id || engine().sources.get(id) !== s) return; // moved on, or the graphics restarted and reopened it
    D.s = app.s = s;
    if (s.note) toast(s.note, 7000);
    emit('recipe', rec);
    await refresh();
  } catch (e) {
    if (app.cur?.id === id) {
      toast(e.message, 7000);
      emit('openfail', rec);
    }
  } finally {
    clearTimeout(t);
    if (app.cur?.id === id) setBusy('');
  }
}
let refreshing = null,
  again = false;
export async function refresh() {
  // compute what the recipe needs, then draw
  if (!D.s) return;
  if (refreshing) {
    again = true;
    return refreshing;
  }
  const s = D.s;
  draw();
  refreshing = (async () => {
    try {
      do {
        again = false;
        await prepare(s, D.rec.p, (t) => t !== 'heal' && setBusy(t));
      } while (again && D.s === s);
    } catch (e) {
      if (D.s === s) toast(e.message, 6000);
    } finally {
      if (D.s) setBusy('');
      refreshing = null;
    }
    if (D.s && D.s !== s) return refresh(); // another photo opened meanwhile
    if (D.s === s) {
      D.lastSig = null;
      draw();
      emit('ready');
    }
  })();
  return refreshing;
}
export const cropView = (p) => {
  const s = D.s,
    m = mapping({ ...p, crop: { x: 0.5, y: 0.5, w: 1, h: 1, a: 0 } }, s.w, s.h, s.lens),
    a = (p.crop.a * Math.PI) / 180,
    c = Math.abs(Math.cos(a)),
    n = Math.abs(Math.sin(a));
  return { x: 0.5, y: 0.5, w: (m.ow * c + m.oh * n) / m.ow, h: (m.ow * n + m.oh * c) / m.oh, a: p.crop.a };
};
const shown = () => {
  const e = effective(D.preview || D.rec.p); // D.preview: a preset being tried, not applied
  if (D.tool === 'crop') {
    e.crop = cropView(e);
    e.vig = 0;
  }
  return e;
};
export const beforeP = (p) => ({
  ...defaults(),
  curves: { ...defaults().curves, l: D.rec.matched || defaults().curves.l },
  ...Object.fromEntries(
    [
      'crop',
      'orient',
      'flipH',
      'flipV',
      'dist',
      'gVert',
      'gHorz',
      'gRot',
      'gSkew',
      'gAsp',
      'gScale',
      'gX',
      'gY',
      'gProj',
      'lensOn',
      'lens',
    ].map((k) => [k, p[k]]),
  ),
});
export function draw(fast) {
  if (fast) {
    wantFast = true;
    clearTimeout(settle);
    settle = setTimeout(() => {
      wantFast = false;
      go();
    }, 140);
  } else wantFast = false;
  go();
}
// Range previews leave out looks, glow, grain and vignette, which would tint the dark areas.
const plain = (p) => ({ ...p, look: null, vig: 0, grain: 0, bloom: 0, halation: 0, diffusion: 0, lbAmount: 0 });
const go = () => {
  if (!raf) raf = requestAnimationFrame(paint);
};
function place() {
  const R = wrap.getBoundingClientRect(),
    p = shown(),
    E = engine(),
    [ow, oh] = E.size(D.s, p),
    pad = D.tool === 'crop' ? 26 : phone() ? 0 : 16,
    fit = Math.min((R.width - pad * 2) / ow, (R.height - pad * 2) / oh),
    dpr = dprOf(),
    sc = D.zoom ? Math.max(fit * 0.5, D.zoom / dpr) : fit,
    dw = ow * sc,
    dh = oh * sc;
  const ax = (c, d, S) => (d <= S ? (S - d) / 2 : clamp(S / 2 - c * d, S - d, 0));
  const x = ax(D.cx, dw, R.width),
    y = ax(D.cy, dh, R.height);
  return (G = { p, ow, oh, x, y, dw, dh, sc, fit, SW: R.width, SH: R.height, dpr, m: mapping(p, D.s.w, D.s.h, D.s.lens), px: sc * dpr });
}
const p3Screen = matchMedia('(color-gamut: p3)');
function paint() {
  raf = 0;
  if (!D.s || !D.rec || app.view !== 'develop' || !wrap.clientWidth) return;
  const E = engine(),
    g = place();
  const x0 = Math.max(0, g.x),
    y0 = Math.max(0, g.y),
    x1 = Math.min(g.SW, g.x + g.dw),
    y1 = Math.min(g.SH, g.y + g.dh);
  const w = x1 - x0,
    hh = y1 - y0;
  if (w < 2 || hh < 2) return;
  const k = g.dpr * (wantFast ? (phone() ? 0.55 : 0.7) : 1),
    W = Math.max(2, Math.round(w * k)),
    H = Math.max(2, Math.round(hh * k)),
    view = [(x0 - g.x) / g.dw, (y0 - g.y) / g.dh, w / g.dw, hh / g.dh];
  for (const c of [E.cv, bcv]) Object.assign(c.style, { left: x0 + 'px', top: y0 + 'px', width: w + 'px', height: hh + 'px' });
  // Photos with colors beyond sRGB show them on screens that can.
  const wide = D.s.wide && !D.proof && p3Screen.matches && 'drawingBufferColorSpace' in E.gl,
    out = wide ? 1 : 0,
    space = wide ? 'display-p3' : 'srgb';
  if ('drawingBufferColorSpace' in E.gl && E.gl.drawingBufferColorSpace !== space) E.gl.drawingBufferColorSpace = space;
  try {
    const bp = D.split || D.before ? beforeP(g.p) : null;
    bcv.hidden = !D.split;
    splitBar.hidden = !D.split;
    if (D.split) {
      if (D.tool === 'crop') bp.crop = g.p.crop;
      E.render(D.s, bp, { view, W, H, fast: wantFast, out });
      if (bcv.width !== W || bcv.height !== H) {
        bcv.width = W;
        bcv.height = H;
      }
      bcv.getContext('2d', { colorSpace: p3Screen.matches ? 'display-p3' : 'srgb' }).drawImage(E.cv, 0, 0);
      const sx = g.x + g.dw * D.split;
      bcv.style.clipPath = `inset(0 ${clamp(100 - ((sx - x0) / w) * 100, 0, 100)}% 0 0)`;
      splitBar.style.left = clamp(sx, 0, g.SW) + 'px';
    }
    const vz = !D.before && D.viz,
      tint = D.showMask === 4 ? (D.mask && !changesPhoto(D.mask.p) ? 1 : 0) : D.showMask, // 4 = until the mask changes something
      mk = D.tool === 'masks' && D.mask && tint && !D.hideOv && !D.before && !vz;
    E.render(D.s, D.before ? { ...bp, crop: g.p.crop } : vz ? plain(g.p) : D.lbMap ? { ...plain(g.p), masks: [] } : g.p, {
      viz: vz || null,
      lbMap: D.lbMap && !D.before && !vz,
      out,
      view,
      W,
      H,
      fast: wantFast,
      show: D.before ? 0 : D.peek ? D.peek : D.hdrMap ? 8 : D.clip ? 3 : D.proof ? 4 : mk ? [0, 1, 2, 5][tint] : 0,
      maskId: D.mask?.id,
      ov: D.ov,
      edges: !!D.edges,
    });
    if (D.tool === 'retouch' && D.retouch.dust && !D.split && !D.before && !wantFast) {
      dustView(E.cv, bcv, g.dpr);
      bcv.style.clipPath = '';
      bcv.hidden = false;
    }
    showHdr(D, g.p, { view, W, H, fast: wantFast }, E.cv);
    emit('drawn', g);
  } catch (e) {
    console.error(e);
    toast(e.message, 6000);
  }
  E.cv.style.filter = D.proof ? 'brightness(.94) sepia(.05)' : '';
  overlay();
  if (!wantFast) scope();
}
export const zoomLabel = () => (!G ? '' : D.zoom ? Math.round(G.px * 100) + '%' : 'Fit');
export function setZoom(z, u = 0.5, v = 0.5) {
  D.zoom = z;
  D.cx = u;
  D.cy = v;
  draw(true);
  emit('zoom');
}
export const toggleZoom = (u, v) => (D.zoom ? setZoom(0) : setZoom(1, u, v));

// ---------- histogram, waveform, vectorscope ----------
let scopeEl;
export const scopeTo = (el) => {
  scopeEl = el;
};
export const scope = debounce(() => {
  if (!D.s || !scopeEl?.isConnected || !scopeEl.clientWidth) return;
  const E = engine(),
    p = effective(D.rec.p),
    [w, hh] = E.size(D.s, p),
    k = 256 / Math.max(w, hh),
    W = Math.max(8, Math.round(w * k)),
    H = Math.max(8, Math.round(hh * k));
  let d;
  try {
    d = E.pixels(D.s, p, W, H, { fast: true }).data;
  } catch {
    return;
  }
  D.stats = d;
  const cw = (scopeEl.width = scopeEl.clientWidth * 2),
    ch = (scopeEl.height = scopeEl.clientHeight * 2),
    x = scopeEl.getContext('2d');
  x.clearRect(0, 0, cw, ch);
  const mode = lib.settings.scope || 'hist';
  if (mode === 'hist' && p.hdr) hdrHistogram(x, cw, ch, E.floats(D.s, p, W, H, { out: 3, fast: true }), p.hdrMax);
  else if (mode === 'hist') {
    const b = [0, 1, 2, 3].map(() => new Float32Array(256));
    let lo = 0,
      hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      b[0][d[i]]++;
      b[1][d[i + 1]]++;
      b[2][d[i + 2]]++;
      b[3][(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) | 0]++;
      if (Math.max(d[i], d[i + 1], d[i + 2]) > 253) hi++;
      if (Math.min(d[i], d[i + 1], d[i + 2]) < 2) lo++;
    }
    const sm = b.map((a) => a.map((_, i) => (a[Math.max(0, i - 1)] + a[i] * 2 + a[Math.min(255, i + 1)]) / 4)),
      mx = Math.max(...sm.flatMap((a) => [...a.slice(4, 252)])) || 1;
    x.globalCompositeOperation = 'lighter';
    ['rgba(230,80,70,.55)', 'rgba(70,190,90,.55)', 'rgba(70,130,245,.55)', 'rgba(150,150,150,.35)'].forEach((c, k2) => {
      x.fillStyle = c;
      x.beginPath();
      x.moveTo(0, ch);
      for (let i = 0; i < 256; i++) x.lineTo((i / 255) * cw, ch - Math.min(1, (sm[k2][i] / mx) ** 0.6) * ch * 0.94);
      x.lineTo(cw, ch);
      x.fill();
    });
    x.globalCompositeOperation = 'source-over';
    const n = d.length / 4;
    for (const [f, X] of [
      [lo / n, 4],
      [hi / n, cw - 16],
    ]) {
      x.fillStyle = f > 0.003 ? '#fff' : 'rgba(255,255,255,.18)';
      x.beginPath();
      x.moveTo(X, 14);
      x.lineTo(X + 6, 4);
      x.lineTo(X + 12, 14);
      x.fill();
    }
  } else if (mode === 'vector') {
    const cx = cw / 2,
      cy = ch / 2,
      R = Math.min(cx, cy) * 0.95,
      im = new Float32Array(200 * 200);
    for (let i = 0; i < d.length; i += 4) {
      const l = [d[i], d[i + 1], d[i + 2]],
        u = -0.169 * l[0] - 0.331 * l[1] + 0.5 * l[2],
        v = 0.5 * l[0] - 0.419 * l[1] - 0.081 * l[2];
      const a = clamp((100 + (u / 128) * 98) | 0, 0, 199),
        b = clamp((100 - (v / 128) * 98) | 0, 0, 199);
      im[b * 200 + a]++;
    }
    const t = canvas(200, 200),
      y = t.getContext('2d'),
      o = y.createImageData(200, 200);
    for (let i = 0; i < 4e4; i++)
      if (im[i]) {
        const u = (((i % 200) - 100) / 98) * 128,
          v = ((100 - ((i / 200) | 0)) / 98) * 128;
        o.data[i * 4] = 128 + 1.402 * v;
        o.data[i * 4 + 1] = 128 - 0.344 * u - 0.714 * v;
        o.data[i * 4 + 2] = 128 + 1.772 * u;
        o.data[i * 4 + 3] = 90 + Math.min(165, im[i] * 22);
      }
    y.putImageData(o, 0, 0);
    x.strokeStyle = 'rgba(255,255,255,.2)';
    for (const r of [1, 0.5]) {
      x.beginPath();
      x.arc(cx, cy, R * r, 0, 7);
      x.stroke();
    }
    x.drawImage(t, cx - R, cy - R, R * 2, R * 2);
    const an = (123 * Math.PI) / 180;
    x.strokeStyle = '#ffd2a8';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(cx, cy);
    x.lineTo(cx + Math.cos(an) * R, cy - Math.sin(an) * R);
    x.stroke();
    x.fillStyle = '#ffd2a8';
    x.font = '18px Geist';
    x.fillText('skin', cx + Math.cos(an) * R * 0.8 - 46, cy - Math.sin(an) * R * 0.8);
  } else {
    const par = mode === 'parade',
      ww = par ? cw / 3 : cw,
      im = x.createImageData(cw, ch);
    for (let c = 0; c < 3; c++)
      for (let y = 0; y < H; y++)
        for (let i = 0; i < W; i++) {
          const v = d[(y * W + i) * 4 + c],
            X0 = ((par ? c * ww : 0) + (i / W) * ww) | 0,
            Y = ((1 - v / 255) * (ch - 3)) | 0;
          for (let a = 0; a < Math.ceil(ww / W) + 1; a++) {
            const q = (Y * cw + Math.min(cw - 1, X0 + a)) * 4,
              C = [
                [255, 80, 70],
                [60, 210, 95],
                [75, 140, 255],
              ][c];
            for (let z = 0; z < 3; z++) im.data[q + z] = Math.min(255, im.data[q + z] + C[z] * 0.3);
            im.data[q + 3] = 255;
          }
        }
    for (let i = 3; i < im.data.length; i += 4) if (!im.data[i]) im.data[i] = 0;
    x.putImageData(im, 0, 0);
  }
}, 60);

// ---------- overlays ----------
const toScr = (s, t) => {
  const [u, v] = G.m.toOut(s, t);
  return [G.x + u * G.dw, G.y + v * G.dh];
};
const fromScr = (x, y) => [(x - G.x) / G.dw, (y - G.y) / G.dh];
export const srcAt = (x, y) => G.m.toSrc(...fromScr(x, y));
export const cropFrame = () => {
  const p = D.rec.p,
    c = p.crop,
    V = G.p.crop,
    a = (-c.a * Math.PI) / 180,
    X = (c.x - 0.5) * G.m.ow,
    Y = (c.y - 0.5) * G.m.oh,
    x = Math.cos(a) * X - Math.sin(a) * Y,
    y = Math.sin(a) * X + Math.cos(a) * Y,
    vw = V.w * G.m.ow,
    vh = V.h * G.m.oh,
    w = (c.w * G.m.ow) / vw,
    hh = (c.h * G.m.oh) / vh;
  return { x: x / vw + 0.5 - w / 2, y: y / vh + 0.5 - hh / 2, w, h: hh };
};
function setFrame(f) {
  const p = D.rec.p,
    V = G.p.crop,
    vw = V.w * G.m.ow,
    vh = V.h * G.m.oh,
    a = (p.crop.a * Math.PI) / 180,
    X = (f.x + f.w / 2 - 0.5) * vw,
    Y = (f.y + f.h / 2 - 0.5) * vh;
  return {
    a: p.crop.a,
    x: (Math.cos(a) * X - Math.sin(a) * Y) / G.m.ow + 0.5,
    y: (Math.sin(a) * X + Math.cos(a) * Y) / G.m.oh + 0.5,
    w: (f.w * vw) / G.m.ow,
    h: (f.h * vh) / G.m.oh,
  };
}
export function overlay() {
  if (!G) return;
  svg.setAttribute('viewBox', `0 0 ${G.SW} ${G.SH}`);
  const o = [],
    c = 'var(--accent)';
  const hnd = (x, y, id, r = 8) =>
    sv(
      'g',
      { class: 'hd', 'data-h': id },
      sv('circle', { cx: x, cy: y, r: 22, fill: 'transparent' }),
      sv('circle', { cx: x, cy: y, r, fill: '#fff', stroke: '#0008', 'stroke-width': 1 }),
    );
  if (D.tool === 'crop') {
    const f = cropFrame(),
      x = G.x + f.x * G.dw,
      y = G.y + f.y * G.dh,
      w = f.w * G.dw,
      hh = f.h * G.dh;
    o.push(
      sv('path', { d: `M0 0H${G.SW}V${G.SH}H0ZM${x} ${y}V${y + hh}H${x + w}V${y}Z`, fill: '#000a', 'fill-rule': 'evenodd' }),
      sv('rect', { x, y, width: w, height: hh, fill: 'none', stroke: '#fff', 'stroke-width': 1.5, class: 'cf', 'data-h': 'move' }),
    );
    const L = (a, b, c2, d) => sv('line', { x1: x + a * w, y1: y + b * hh, x2: x + c2 * w, y2: y + d * hh, stroke: '#fff7' });
    const gd = D.grid;
    if (gd === 'thirds') for (const t of [1 / 3, 2 / 3]) o.push(L(t, 0, t, 1), L(0, t, 1, t));
    else if (gd === 'golden') for (const t of [0.382, 0.618]) o.push(L(t, 0, t, 1), L(0, t, 1, t));
    else if (gd === 'grid') for (let i = 1; i < 10; i++) o.push(L(i / 10, 0, i / 10, 1), L(0, i / 10, 1, i / 10));
    else if (gd === 'diagonal') o.push(L(0, 0, 1, 1), L(1, 0, 0, 1));
    else if (gd === 'triangle') {
      const q = (hh * hh) / (w * w + hh * hh);
      o.push(L(0, 0, 1, 1), L(1, 0, 1 - (1 - q), 1 - q), L(0, 1, 1 - q, q));
    } else if (gd === 'spiral') {
      let X = x,
        Y = y,
        W = w,
        H = hh,
        d = `M${x} ${y + hh}`;
      for (let i = 0; i < 8; i++) {
        const k = i % 4;
        if (k === 0) {
          const s = W * 0.618;
          d += `A${s} ${H} 0 0 1 ${X + s} ${Y}`;
          X += s;
          W -= s;
        } else if (k === 1) {
          const s = H * 0.618;
          d += `A${W} ${s} 0 0 1 ${X + W} ${Y + s}`;
          Y += s;
          H -= s;
        } else if (k === 2) {
          const s = W * 0.618;
          d += `A${s} ${H} 0 0 1 ${X + W - s} ${Y + H}`;
          W -= s;
        } else {
          const s = H * 0.618;
          d += `A${W} ${s} 0 0 1 ${X} ${Y + H - s}`;
          H -= s;
        }
      }
      o.push(sv('path', { d, fill: 'none', stroke: '#fffa' }));
    }
    for (const [a, b, id] of [
      [0, 0, 'nw'],
      [1, 0, 'ne'],
      [0, 1, 'sw'],
      [1, 1, 'se'],
      [0.5, 0, 'n'],
      [0.5, 1, 's'],
      [0, 0.5, 'w'],
      [1, 0.5, 'e'],
    ])
      o.push(hnd(x + a * w, y + b * hh, id, id.length === 2 ? 8 : 5));
  }
  // One pin per mask, to pick a mask by touching the photo.
  if (D.tool === 'masks' && !D.mask && !D.before)
    D.rec.p.masks.forEach((m, i) => {
      const at = m.on !== false && maskPin(m);
      if (!at) return;
      const [x, y] = toScr(...at);
      o.push(
        sv(
          'g',
          { class: 'hd', 'data-h': 'mp' + i },
          sv('title', {}, m.name),
          sv('circle', { cx: x, cy: y, r: 22, fill: 'transparent' }),
          sv('circle', { cx: x, cy: y, r: 9, fill: '#fff', stroke: '#0009' }),
          sv('circle', { cx: x, cy: y, r: 5, fill: c }),
        ),
      );
    });
  if (D.tool === 'masks' && D.mask && !D.before)
    for (const q of D.mask.comps) {
      const on = q === D.comp;
      if (q.type === 'linear' && (on || !D.comp)) {
        const [a, b] = toScr(q.a[0], q.a[1]),
          [e, f] = toScr(q.a[2], q.a[3]),
          dx = e - a,
          dy = f - b,
          l = Math.hypot(dx, dy) || 1,
          nx = (-dy / l) * 3000,
          ny = (dx / l) * 3000;
        for (const [X, Y, da] of [
          [a, b, ''],
          [(a + e) / 2, (b + f) / 2, '4 5'],
          [e, f, ''],
        ])
          o.push(
            sv('line', { x1: X - nx, y1: Y - ny, x2: X + nx, y2: Y + ny, stroke: '#fff', 'stroke-opacity': 0.8, 'stroke-dasharray': da }),
          );
        o.push(hnd(a, b, 'l0'), hnd(e, f, 'l1'), hnd((a + e) / 2, (b + f) / 2, 'lm', 6));
      }
      if (q.type === 'radial' && (on || !D.comp)) {
        const L = Math.max(D.s.w, D.s.h),
          pt = (t, k = 1) => {
            const X = Math.cos(t) * q.a[2] * k,
              Y = Math.sin(t) * q.a[3] * k,
              c2 = Math.cos(q.b[0]),
              n = Math.sin(q.b[0]);
            return toScr(q.a[0] + ((c2 * X - n * Y) * L) / D.s.w, q.a[1] + ((n * X + c2 * Y) * L) / D.s.h);
          };
        for (const k of [1, 1 - q.b[1]])
          if (k > 0.02)
            o.push(
              sv('polygon', {
                points: Array.from({ length: 48 }, (_, i) => pt((i / 48) * Math.PI * 2, k).join()).join(' '),
                fill: 'none',
                stroke: '#fff',
                'stroke-opacity': k === 1 ? 0.9 : 0.5,
                'stroke-dasharray': k === 1 ? null : '4 5',
              }),
            );
        const [cx, cy] = toScr(q.a[0], q.a[1]),
          e = pt(0),
          n = pt(-Math.PI / 2),
          rr = pt(0, 1.3);
        o.push(hnd(cx, cy, 'rm', 6), hnd(...e, 'rx'), hnd(...n, 'ry'), hnd(...pt(Math.PI), 'rx'), hnd(...pt(Math.PI / 2), 'ry'));
        o.push(sv('line', { x1: e[0], y1: e[1], x2: rr[0], y2: rr[1], stroke: '#fff8' }), hnd(...rr, 'rr', 6));
      }
    }
  if (D.tool === 'retouch') retouchOverlay(o, { sv, hnd, toScr });
  if (D.pick?.guides || D.pick?.type === 'level' || (D.sec === 'geometry' && D.tool === 'edit')) {
    const line = (l, i) => {
      const a = toScr(l[0], l[1]),
        b = toScr(l[2], l[3]),
        at = { x1: a[0], y1: a[1], x2: b[0], y2: b[1] };
      o.push(
        sv('line', { ...at, stroke: '#0008', 'stroke-width': 4 }),
        sv('line', { ...at, stroke: l[4] === 'v' ? '#6cf' : '#fc6', 'stroke-width': 2 }),
      );
      if (i != null) o.push(hnd(...a, `g${i}a`, 6), hnd(...b, `g${i}b`, 6));
    };
    if (D.tool === 'edit') (D.rec.p.guides || []).forEach(line);
    if (D.gline) line(D.gline);
  }
  if (D.sec === 'geometry' && D.tool === 'edit')
    for (let i = 1; i < 12; i++)
      o.push(
        sv('line', { x1: G.x + (G.dw * i) / 12, y1: G.y, x2: G.x + (G.dw * i) / 12, y2: G.y + G.dh, stroke: '#fff2' }),
        sv('line', { x1: G.x, y1: G.y + (G.dh * i) / 12, x2: G.x + G.dw, y2: G.y + (G.dh * i) / 12, stroke: '#fff2' }),
      );
  if ((D.faces || D.focus) && D.s.bitmaps.faces)
    for (const f of D.s.bitmaps.faces.list) {
      const [x, y] = toScr(f.box[0], f.box[1]),
        [a, b] = toScr(f.box[0] + f.box[2], f.box[1] + f.box[3]);
      const n = lib.people.find((q) => q.id === (D.rec.faces || []).find((z) => Math.abs(z.box[0] - f.box[0]) < 0.01)?.person)?.name;
      o.push(
        sv('rect', {
          x: Math.min(x, a),
          y: Math.min(y, b),
          width: Math.abs(a - x),
          height: Math.abs(b - y),
          rx: 6,
          fill: 'none',
          stroke: D.focus ? (f.focus > 0.45 ? '#5fd17a' : f.focus > 0.2 ? '#e8c13a' : '#ff5a52') : '#fff',
          'stroke-width': 2,
        }),
        sv(
          'text',
          {
            x: Math.min(x, a),
            y: Math.max(y, b) + 16,
            fill: '#fff',
            'font-size': 12,
            style: 'paint-order:stroke;stroke:#000a;stroke-width:3px',
          },
          D.focus
            ? `Eyes ${f.focus > 0.45 ? 'sharp' : f.focus > 0.2 ? 'soft' : 'blurred'}, ${Math.min(...f.open) > 0.45 ? 'open' : 'closed'}`
            : n || 'Unnamed',
        ),
      );
    }
  if (D.focus && D.focusMap) {
    const { w, h: hh, d } = D.focusMap;
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < w; x++)
        if (d[y * w + x] > 0.55) {
          const [a, b] = toScr((x + 0.5) / w, (y + 0.5) / hh);
          o.push(sv('rect', { x: a - 3, y: b - 3, width: 6, height: 6, fill: '#ff3b30', 'fill-opacity': 0.75 }));
        }
  }
  if (D.af) afOverlay(o);
  if (D.live) {
    const L = Math.max(D.s.w, D.s.h);
    o.push(
      sv('polyline', {
        points: D.live.pts.map((p) => toScr(...p).join()).join(' ') + (D.live.pts.length === 1 ? ' ' + toScr(...D.live.pts[0]).join() : ''),
        fill: 'none',
        stroke: D.live.color || c,
        'stroke-opacity': 0.5,
        'stroke-width': Math.max(3, (D.live.r || 0.003) * L * G.sc * 2),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
  }
  svg.replaceChildren(...o);
}

// The focus point the camera wrote into the file. Loaded once per photo, then drawn like the face boxes.
function afOverlay(o) {
  const id = D.rec.id;
  if (D.afPt?.id !== id) {
    D.afPt = { id };
    import('./focus-point.js')
      .then((m) => m.cameraFocus(D.rec))
      .then((box) => {
        if (D.afPt?.id !== id) return;
        D.afPt.box = box;
        if (!box) toast('This photo does not say where the camera focused.');
        overlay();
      });
    return;
  }
  const b = D.afPt.box;
  if (!b) return;
  const [x0, y0] = toScr(b.x, b.y),
    [x1, y1] = toScr(b.x + b.w, b.y + b.h),
    x = Math.min(x0, x1),
    y = Math.min(y0, y1),
    w = Math.max(Math.abs(x1 - x0), 14),
    hh = Math.max(Math.abs(y1 - y0), 14),
    k = Math.min(w, hh) * 0.3,
    corners = [
      [x, y + k, x, y, x + k, y],
      [x + w - k, y, x + w, y, x + w, y + k],
      [x + w, y + hh - k, x + w, y + hh, x + w - k, y + hh],
      [x + k, y + hh, x, y + hh, x, y + hh - k],
    ]
      .map((q) => `M${q[0]},${q[1]} L${q[2]},${q[3]} L${q[4]},${q[5]}`)
      .join(' ');
  o.push(
    sv('path', { d: corners, fill: 'none', stroke: '#0009', 'stroke-width': 5, 'stroke-linecap': 'round' }),
    sv('path', { d: corners, fill: 'none', stroke: '#5fd17a', 'stroke-width': 2.5, 'stroke-linecap': 'round', class: 'afpt' }),
    sv(
      'text',
      { x, y: y + hh + 16, fill: '#fff', 'font-size': 12, style: 'paint-order:stroke;stroke:#000a;stroke-width:3px' },
      'Camera focus point',
    ),
  );
}

// ---------- pointer ----------
const colourAt = (u, v) => {
  const { w, h: hh, px } = D.s.small,
    x = clamp((u * w) | 0, 1, w - 2),
    y = clamp((v * hh) | 0, 1, hh - 2);
  const o = [0, 0, 0];
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (let c = 0; c < 3; c++) o[c] += px[((y + j) * w + x + i) * 4 + c] / 9;
  return o;
};
export const shownAt = (X, Y, p = G.p) => {
  const [u, v] = fromScr(X, Y),
    E = engine(),
    d = E.pixels(D.s, p, 3, 3, { view: [clamp(u, 0, 0.99), clamp(v, 0, 0.99), 0.004, 0.004], fast: true }).data;
  let r = 0,
    g = 0,
    b = 0;
  for (let i = 0; i < 36; i += 4) {
    r += d[i] / 9;
    g += d[i + 1] / 9;
    b += d[i + 2] / 9;
  }
  return [r, g, b];
};
// The color under the pointer as a color tool sees it. See color-sample.js.
const colourFor = (X, Y, at) =>
  sampleColor(engine(), D.s, G.p, fromScr(X, Y), [6 / G.dw, 6 / G.dh], at, D.tool === 'masks' ? D.mask : null);
const label = (t) => {
  info.hidden = !t;
  info.textContent = t || '';
};
function gestures() {
  const pts = new Map();
  let act = null,
    pin = null,
    last = 0,
    lx = 0,
    ly = 0,
    moved = false,
    hold = 0;
  const at = (e) => {
    const r = wrap.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  wrap.addEventListener('pointerdown', (e) => {
    if (!D.s || !G || e.target.closest('.split') || e.button > 1) return;
    const [x, y] = at(e);
    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {}
    pts.set(e.pointerId, [x, y]);
    moved = false;
    if (pts.size === 2) {
      if (act?.cancel) act.cancel();
      act = null;
      D.live = null;
      const [a, b] = [...pts.values()];
      pin = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: G.px, u: fromScr((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) };
      return;
    }
    if (pts.size > 2) return;
    lx = x;
    ly = y;
    const hd = e.target.closest?.('[data-h]')?.dataset.h;
    act = e.button === 1 || spaceDown ? pan(x, y) : tool(x, y, hd, e) || pan(x, y);
    if (act.view && !D.zoom && phone() && D.tool !== 'crop')
      hold = setTimeout(() => {
        if (!moved && !pin) {
          D.before = true;
          label('Before');
          draw();
        }
      }, 380);
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!D.s || !G) return;
    const [x, y] = at(e);
    if (!pts.has(e.pointerId)) {
      hover(x, y, e);
      return;
    }
    pts.set(e.pointerId, [x, y]);
    if (Math.hypot(x - lx, y - ly) > 5) {
      moved = true;
      clearTimeout(hold);
    }
    if (pin && pts.size >= 2) {
      const [a, b] = [...pts.values()],
        d = Math.hypot(a[0] - b[0], a[1] - b[1]),
        z = clamp((pin.z * d) / pin.d, G.fit * G.dpr * 0.9, 8),
        mx = (a[0] + b[0]) / 2,
        my = (a[1] + b[1]) / 2;
      if (z <= G.fit * G.dpr * 1.02) D.zoom = 0;
      else {
        D.zoom = z;
        const sc = z / G.dpr;
        D.cx = (G.SW / 2 - (mx - pin.u[0] * G.ow * sc)) / (G.ow * sc);
        D.cy = (G.SH / 2 - (my - pin.u[1] * G.oh * sc)) / (G.oh * sc);
      }
      draw(true);
      emit('zoom');
      return;
    }
    hover(x, y, e);
    act?.move?.(x, y, e);
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const [x, y] = at(e);
    pts.delete(e.pointerId);
    clearTimeout(hold);
    if (pin) {
      if (!pts.size) pin = null;
      act = null;
      return;
    }
    if (D.before && act?.view) {
      D.before = false;
      label('');
      draw();
      act = null;
      return;
    }
    const a = act;
    act = null;
    if (e.type === 'pointercancel') {
      D.live = null;
      a?.cancel?.();
      draw();
      return;
    }
    a?.up?.(x, y, moved, e);
    if (!moved && (!a || a.view)) {
      const t = performance.now();
      if (t - last < 320) {
        toggleZoom(...fromScr(x, y).map((v) => clamp(v)));
        last = 0;
      } else last = t;
    }
  };
  wrap.addEventListener('pointerup', up);
  wrap.addEventListener('pointercancel', up);
  wrap.addEventListener('pointerleave', () => {
    cur.hidden = true;
  });
  wrap.addEventListener(
    'wheel',
    (e) => {
      if (!D.s || !G) return;
      e.preventDefault();
      if (e.altKey || (e.shiftKey && !e.ctrlKey)) {
        const k = e.deltaY + e.deltaX > 0 ? 0.9 : 1.11;
        bumpBrush(k);
        hover(...at(e), e);
        return;
      }
      const [x, y] = at(e),
        [u, v] = fromScr(x, y),
        z = clamp(G.px * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), 0.02, 8);
      if (z <= G.fit * G.dpr * 1.01) {
        D.zoom = 0;
      } else {
        D.zoom = z;
        const sc = z / G.dpr;
        D.cx = (G.SW / 2 - (x - u * G.ow * sc)) / (G.ow * sc);
        D.cy = (G.SH / 2 - (y - v * G.oh * sc)) / (G.oh * sc);
      }
      draw(true);
      emit('zoom');
    },
    { passive: false },
  );
  splitBar.addEventListener('pointerdown', (e) => {
    splitBar.setPointerCapture(e.pointerId);
    const mv = (q) => {
      D.split = clamp((at(q)[0] - G.x) / G.dw, 0.02, 0.98);
      draw(true);
    };
    splitBar.onpointermove = mv;
    splitBar.onpointerup = () => (splitBar.onpointermove = null);
  });
}
let spaceDown = false;
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) spaceDown = true;
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space') spaceDown = false;
});
export function bumpBrush(k) {
  const b = D.tool === 'retouch' ? D.retouch : D.brush;
  b.size = clamp(b.size * k, 0.2, 40);
  emit('brush');
}
// The mask brush keeps its size on screen, so zooming in gives a finer brush.
const brushR = () => (D.tool === 'retouch' ? (D.retouch.size / 100) * 0.5 : ((D.brush.size / 100) * 0.5 * G.fit) / G.sc);
function maskPin(m) {
  const c = m.comps.find((c) => !c.hide && (c.op || 'add') === 'add');
  if (!m.invert && !c?.inv) {
    if (c?.type === 'linear') return [(c.a[0] + c.a[2]) / 2, (c.a[1] + c.a[3]) / 2];
    if (c?.type === 'radial') return [c.a[0], c.a[1]];
    if (c?.type === 'brush') return c.strokes[0]?.pts[0].slice(0, 2);
  }
  return engine().maskCentre(D.s, m, D.rec.p.masks.length);
}
const brushing = () =>
  !D.pick &&
  ((D.tool === 'retouch' && D.retouch.mode !== 'portrait') || (D.tool === 'masks' && D.comp && (D.comp.type === 'brush' || D.refine)) ||
    !!D.lbBrush);
function hover(x, y, e) {
  const on = brushing() && e.pointerType !== 'touch' && !e.target.closest?.('[data-h]');
  cur.hidden = !on;
  if (on) {
    const r = brushR() * Math.max(D.s.w, D.s.h) * G.sc;
    Object.assign(cur.style, { left: x - r + 'px', top: y - r + 'px', width: r * 2 + 'px', height: r * 2 + 'px' });
  }
  wrap.style.cursor = on ? 'none' : D.pick ? 'crosshair' : D.zoom ? 'grab' : '';
  if (e.pointerType === 'mouse' && D.pick && !D.pick.guides) {
    const [u, v] = fromScr(x, y);
    if (u > 0 && v > 0 && u < 1 && v < 1) {
      const s = G.m.toSrc(u, v),
        q = colourAt(...s);
      label(
        'R ' +
          q
            .map((c) => Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 100))
            .join('  ')
            .replace(/ {2}/, '  G ')
            .replace(/ {2}(\d+)$/, '  B $1'),
      );
    }
  }
}
const pan = (x, y) => {
  const { cx, cy } = D;
  const sx = x,
    t0 = performance.now();
  return {
    view: true,
    move(a, b) {
      if (D.zoom) {
        D.cx = clamp(cx - (a - x) / G.dw);
        D.cy = clamp(cy - (b - y) / G.dh);
        draw(true);
      }
    },
    up(a, b, moved) {
      if (
        !D.zoom &&
        moved &&
        phone() &&
        ['edit', 'presets', 'info'].includes(D.tool) &&
        Math.abs(a - sx) > 70 &&
        Math.abs(b - y) < 60 &&
        performance.now() - t0 < 500
      )
        emit('step', a < sx ? 1 : -1);
    },
  };
};
const done = (t, o) => commit(D.rec, t, o);
// Paints a stroke into a list. The photo itself updates under the brush. Pen pressure sets the width.
function paintStroke(list, live, S, e, erase, name) {
  const b = D.brush,
    E = engine(),
    pt = (v, e) => (e?.pointerType === 'pen' && e.pressure ? [...v, Math.min(1, 0.25 + e.pressure)] : v).map((x) => +x.toFixed(4)),
    st = { r: brushR(), soft: b.soft, flow: b.flow, erase: erase !== !!e?.altKey, auto: b.auto ? 2 : false, pts: [pt(S, e)] },
    gap = Math.max(0.0006, Math.min(0.004, st.r * 0.08));
  list.push(st);
  E.liveBrush = live;
  draw(true);
  return {
    cancel() {
      list.pop();
      E.liveBrush = null;
    },
    move(a, b2, e) {
      const t = srcAt(a, b2),
        l = st.pts.at(-1);
      if (Math.hypot(t[0] - l[0], t[1] - l[1]) > gap) {
        st.pts.push(pt(t, e));
        draw(true);
      }
    },
    up() {
      E.liveBrush = null;
      draw();
      done(name);
    },
  };
}

function tool(x, y, hd, e) {
  const rec = D.rec,
    p = rec.p,
    S = srcAt(x, y);
  if (/^g\d[ab]$/.test(hd || '')) return moveGuide(+hd[1], hd[2] === 'a' ? 0 : 2);
  if (D.pick) return pickAct(x, y, S);
  if (hd?.startsWith('mp')) {
    D.mask = p.masks[+hd.slice(2)] || null;
    D.comp = null;
    draw();
    emit('masks');
    return {};
  }
  if (D.tool === 'crop') {
    const f0 = cropFrame(),
      c0 = p.crop,
      V = G;
    if (!hd) {
      const cx = G.x + (f0.x + f0.w / 2) * G.dw,
        cy = G.y + (f0.y + f0.h / 2) * G.dh,
        a0 = Math.atan2(y - cy, x - cx);
      return {
        move(a, b) {
          let d = ((Math.atan2(b - cy, a - cx) - a0) * 180) / Math.PI;
          d = ((d + 540) % 360) - 180;
          setAngle(clamp(c0.a - d, -45, 45), c0, true);
        },
        up(_, __, m) {
          if (!m) return;
          setAngle(p.crop.a, { ...c0 });
          done('Straighten');
        },
      };
    }
    const ar = ratioOf(p);
    return {
      move(a, b) {
        const dx = (a - x) / V.dw,
          dy = (b - y) / V.dh;
        let { x: X, y: Y, w, h: hh } = f0;
        if (hd === 'move') {
          X += dx;
          Y += dy;
        } else {
          let l = X,
            t = Y,
            r = X + w,
            q = Y + hh;
          if (hd.includes('w')) l = Math.min(l + dx, r - 0.04);
          if (hd.includes('e')) r = Math.max(r + dx, l + 0.04);
          if (hd.includes('n')) t = Math.min(t + dy, q - 0.04);
          if (hd.includes('s')) q = Math.max(q + dy, t + 0.04);
          if (ar) {
            const k = (ar * V.dh) / V.dw;
            let nw = r - l,
              nh = q - t;
            if (hd === 'n' || hd === 's') nw = nh * k;
            else if (hd === 'e' || hd === 'w') nh = nw / k;
            else if (nw / nh > k) nh = nw / k;
            else nw = nh * k;
            if (hd.includes('w')) l = r - nw;
            else if (hd.includes('e')) r = l + nw;
            else {
              const m = (l + r) / 2;
              l = m - nw / 2;
              r = m + nw / 2;
            }
            if (hd.includes('n')) t = q - nh;
            else if (hd.includes('s')) q = t + nh;
            else {
              const m = (t + q) / 2;
              t = m - nh / 2;
              q = m + nh / 2;
            }
          }
          X = l;
          Y = t;
          w = r - l;
          hh = q - t;
        }
        tryCrop(f0, { x: X, y: Y, w, h: hh });
      },
      up: (_, __, m) => m && done('Crop'),
    };
  }
  if (D.lbBrush && !D.pick) {
    D.rec.p.lbPaint = [...(D.rec.p.lbPaint || [])];
    return paintStroke(D.rec.p.lbPaint, D.rec.p.lbPaint, S, e, D.lbBrush === 'sharp', 'Lens blur brush');
  }
  if (D.tool === 'masks' && D.mask) {
    const q = D.comp;
    if (hd && q) {
      const a0 = [...q.a],
        b0 = [...(q.b || [0, 0, 0, 0])],
        L = Math.max(D.s.w, D.s.h);
      return {
        move(a, b) {
          const [u, v] = srcAt(a, b),
            du = u - S[0],
            dv = v - S[1];
          if (hd === 'l0') {
            q.a[0] = a0[0] + du;
            q.a[1] = a0[1] + dv;
          } else if (hd === 'l1') {
            q.a[2] = a0[2] + du;
            q.a[3] = a0[3] + dv;
          } else if (hd === 'lm') q.a = [a0[0] + du, a0[1] + dv, a0[2] + du, a0[3] + dv];
          else if (hd === 'rm') {
            q.a[0] = a0[0] + du;
            q.a[1] = a0[1] + dv;
          } else {
            const X = ((u - a0[0]) * D.s.w) / L,
              Y = ((v - a0[1]) * D.s.h) / L;
            if (hd === 'rr') q.b[0] = Math.atan2(Y, X);
            else {
              const c = Math.cos(b0[0]),
                n = Math.sin(b0[0]);
              if (hd === 'rx') q.a[2] = Math.max(0.01, Math.abs(c * X + n * Y));
              else q.a[3] = Math.max(0.01, Math.abs(-n * X + c * Y));
            }
          }
          draw(true);
        },
        up: () => done('Adjust mask'),
      };
    }
    if (q && q.type === 'brush') {
      return paintStroke(q.strokes, q, S, e, D.brush.erase, 'Brush');
    }
    if (q?.fresh && (q.type === 'linear' || q.type === 'radial')) {
      return {
        move(a, b) {
          const T = srcAt(a, b);
          if (q.type === 'linear') q.a = [...S, ...T];
          else {
            const L = Math.max(D.s.w, D.s.h);
            q.a = [S[0], S[1], Math.max(0.01, (Math.abs(T[0] - S[0]) * D.s.w) / L), Math.max(0.01, (Math.abs(T[1] - S[1]) * D.s.h) / L)];
          }
          draw(true);
        },
        up(a, b, m2) {
          if (!m2) return;
          delete q.fresh;
          done('Add mask');
          emit('masks');
        },
      };
    }
    if (q?.type === 'object' && !q.pts) {
      const l = [S];
      D.live = { pts: l, r: 0.004 };
      overlay();
      return {
        move(a, b) {
          l.push(srcAt(a, b));
          overlay();
        },
        async up() {
          D.live = null;
          q.pts = l.map((v) => v.map((z) => +z.toFixed(4)));
          setBusy('Selecting');
          try {
            await ensureComp(engine(), D.s, q);
          } catch (err) {
            toast(err.message);
          }
          setBusy('');
          draw();
          done('Select object');
          emit('masks');
        },
        cancel() {
          D.live = null;
        },
      };
    }
  }
  if (D.tool === 'retouch') return retouchPointer({ x, y, hd, S, r: brushR() });
  return null;
}
export const ratioOf = (p) => {
  if (p.ratio === 'free') return 0;
  if (p.ratio === 'orig' || !p.ratio) {
    const o = p.orient % 2;
    return o ? D.s.h / D.s.w : D.s.w / D.s.h;
  }
  const [a, b] = String(p.ratio).split(':').map(Number);
  return a / b;
};
// Move the frame from a towards b. At the edge of the picture it slides along instead of stopping.
function tryCrop(a, b) {
  const p = D.rec.p,
    e = effective(p),
    ok = (f) => cropInside({ ...e, crop: setFrame(f) }, D.s.w, D.s.h, D.s.lens);
  const reach = (from, to) => {
    const mix = (t) => Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, from[k] + (to[k] - from[k]) * t]));
    if (ok(to)) return to;
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 9; i++) {
      const m = (lo + hi) / 2;
      ok(mix(m)) ? (lo = m) : (hi = m);
    }
    return mix(lo);
  };
  let f = b;
  if (!ok(b)) {
    if (!ok(a) && D.keepCrop !== false) {
      // Already over the edge, for example after the edge option was off.
      p.crop = refit({ ...e, crop: setFrame(b) }, D.s.w, D.s.h, D.s.lens);
      delete p.crop.o;
      draw(true);
      return emit('crop');
    }
    f = reach(a, b);
    // The sides can each go on alone, as long as no fixed shape ties them together.
    const move = Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1e-9;
    if (move || !ratioOf(p))
      for (let i = 0; i < 3; i++) {
        f = reach(f, { ...f, x: b.x, w: b.w });
        f = reach(f, { ...f, y: b.y, h: b.h });
      }
  }
  p.crop = setFrame(f);
  draw(true);
  emit('crop');
}
export function setAngle(a, c0 = D.rec.p.crop, quick) {
  const p = D.rec.p;
  p.crop = { ...c0, a: +a.toFixed(2) };
  p.crop = refit(effective(p), D.s.w, D.s.h, D.s.lens, quick);
  draw(true);
  emit('crop');
}
export function setRatio(r) {
  const p = D.rec.p;
  p.ratio = r;
  const ar = ratioOf(p);
  if (ar) {
    const ow = p.orient % 2 ? D.s.h : D.s.w,
      oh = p.orient % 2 ? D.s.w : D.s.h;
    let w = 1,
      hh = ow / ar / oh;
    if (hh > 1) {
      hh = 1;
      w = (oh * ar) / ow;
    }
    p.crop = { x: 0.5, y: 0.5, w, h: hh, a: p.crop.a };
    p.crop = refit(effective(p), D.s.w, D.s.h, D.s.lens);
  }
  draw();
  done('Crop');
  emit('crop');
}
export function rotate90(d) {
  const p = D.rec.p;
  p.orient = (p.orient + d + 4) % 4;
  const c = p.crop;
  const turn = (x, y, w, h) => [d > 0 ? 1 - y : y, d > 0 ? x : 1 - x, h, w],
    [x, y, cw, ch] = turn(c.x, c.y, c.w, c.h);
  p.crop = { a: c.a, x, y, w: cw, h: ch };
  if (c.o) p.crop.o = turn(...c.o);
  if (/^\d/.test(p.ratio)) p.ratio = p.ratio.split(':').reverse().join(':');
  p.crop = refit(effective(p), D.s.w, D.s.h, D.s.lens);
  draw();
  done('Rotate');
  emit('crop');
}
export function flip(k) {
  const p = D.rec.p;
  p[k] = !p[k];
  const { o, ...c } = p.crop,
    i = k === 'flipH' ? 0 : 1;
  c[i ? 'y' : 'x'] = 1 - c[i ? 'y' : 'x'];
  c.a = -c.a;
  if (o) c.o = o.map((v, j) => (j === i ? 1 - v : v));
  p.crop = c;
  draw();
  done('Flip');
  emit('crop');
}

// Eyedroppers and drag-on-photo adjustments
function pickAct(x, y, S) {
  const k = D.pick,
    target = D.mask && D.tool === 'masks' ? D.mask.p : D.rec.p;
  if (k.type === 'wb') {
    const q = colourFor(x, y, 'input'),
      m = Math.max(...q);
    if (m < 0.004 || m > 0.98) {
      toast(m > 0.5 ? 'That spot is too bright to judge. Tap a darker gray.' : 'That spot is too dark to judge. Tap a lighter gray.');
      return {};
    }
    Object.assign(target, wbFrom(...q));
    endPick();
    draw();
    done('White balance');
    emit('values');
    return {};
  }
  if (k.type === 'point') {
    const lab = rgb2lab(...colourFor(x, y, 'point'));
    if (target.points.length >= 8) {
      toast('A photo can hold 8 point colors.');
      endPick();
      return {};
    }
    target.points.push({ lab: lab.map((v) => +v.toFixed(4)), r: 35, h: 0, s: 0, l: 0, v: 0 });
    endPick();
    draw();
    done('Point color');
    emit('sections', 'point');
    return {};
  }
  if (k.type === 'color') {
    const lab = rgb2lab(...colourAt(...S));
    if (k.add) D.comp.more = [...(D.comp.more || []), lab.map((v) => +v.toFixed(4))].slice(-4);
    else {
      D.comp.a = [...lab, D.comp.a?.[3] ?? 0.3];
      delete D.comp.more;
    }
    endPick();
    draw();
    done('Color range');
    emit('masks');
    return {};
  }
  if (k.type === 'lum') {
    const c = colourAt(...S),
      l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2],
      v = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
    D.comp.a = [clamp(v - 0.12), clamp(v + 0.12), 0, 0];
    endPick();
    draw();
    done('Luminance range');
    emit('masks');
    return {};
  }
  if (k.type === 'vigCenter') {
    const set = (a, b) => {
      setVigCenter(D.rec.p, ...fromScr(a, b));
      draw(true);
      emit('values');
    };
    set(x, y);
    return {
      move: set,
      up() {
        endPick();
        draw();
        done('Vignette center');
      },
    };
  }
  if (k.type === 'focus') {
    const b = D.s.bitmaps.depth;
    if (b) {
      D.rec.p.lbFocus = Math.round(b.data[clamp((S[1] * b.h) | 0, 0, b.h - 1) * b.w + clamp((S[0] * b.w) | 0, 0, b.w - 1)] / 2.55);
      draw();
      done('Set focus');
      emit('values');
    }
    endPick();
    return {};
  }
  if (k.type === 'mixer') {
    const l = rgb2lab(...colourFor(x, y, 'mixer'));
    if (Math.hypot(l[1], l[2]) < 0.012) {
      toast('That spot has almost no color.');
      return {};
    }
    const deg = ((Math.atan2(l[2], l[1]) * 180) / Math.PI + 360) % 360,
      d = HUE_DEG.map((v) => Math.abs(((v - deg + 540) % 360) - 180)),
      o = d.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]),
      [i, j] = [o[0][1], o[1][1]],
      wt = o[1][0] / (o[0][0] + o[1][0]);
    const pre = k.pre,
      s0 = [target[pre + i], target[pre + j]];
    return {
      move(a, b) {
        const v = clamp((y - b) * 0.7 + (a - x) * 0.3, -200, 200);
        target[pre + i] = clamp(Math.round(s0[0] + v * wt), -100, 100);
        target[pre + j] = clamp(Math.round(s0[1] + v * (1 - wt)), -100, 100);
        draw(true);
        emit('values');
      },
      up: () => done('Color mixer'),
    };
  }
  if (k.type === 'curve') {
    const plain = effective(D.tool === 'masks' && D.mask ? { ...D.rec.p, masks: [] } : beforeCurve(D.rec.p)),
      c = shownAt(x, y, plain).map((v) => v / 255),
      ch = k.chan || 'l',
      v = +clamp(curveInput(target, ch, c), 0.02, 0.98).toFixed(4),
      cv = target.curves[ch];
    let i = cv.findIndex((q) => Math.abs(q[0] - v) < 0.05);
    if (i < 0) {
      cv.push([v, +spline(cv)(v).toFixed(4)]);
      cv.sort((a, b) => a[0] - b[0]);
      i = cv.findIndex((q) => q[0] === v);
    }
    const y0 = cv[i][1];
    return {
      move(a, b) {
        cv[i][1] = clamp(y0 + (y - b) / 260);
        draw(true);
        emit('values');
      },
      up: () => done('Curve'),
    };
  }
  if (k.guides || k.type === 'level') {
    D.gline = [...S, ...S];
    const end = () => {
      D.gline = null;
      loupe();
      overlay();
    };
    loupe(x, y);
    return {
      move(a, b) {
        D.gline = [...S, ...srcAt(a, b), Math.abs(a - x) > Math.abs(b - y) ? 'h' : 'v'];
        overlay();
        loupe(a, b);
      },
      up(a, b, m) {
        const g = D.gline;
        end();
        if (!m || Math.hypot(a - x, b - y) < 20) return;
        if (k.guides) {
          D.rec.p.guides = [...(D.rec.p.guides || []), g.map((v) => (typeof v === 'number' ? +v.toFixed(5) : v))].slice(-4);
          return emit('guides');
        }
        // The drawn line becomes level or upright, whichever is nearer.
        const t = (Math.atan2(b - y, a - x) * 180) / Math.PI;
        endPick();
        setAngle(clamp(D.rec.p.crop.a + t - 90 * Math.round(t / 90), -45, 45));
        draw();
        done('Straighten');
      },
      cancel: end,
    };
  }
  return null;
}
function moveGuide(i, end) {
  const g = D.rec.p.guides[i],
    was = [...g];
  return {
    move(a, b) {
      const t = srcAt(a, b);
      g[end] = +t[0].toFixed(5);
      g[end + 1] = +t[1].toFixed(5);
      overlay();
      loupe(a, b);
    },
    up(_, __, m) {
      loupe();
      if (m) emit('guides');
    },
    cancel() {
      loupe();
      D.rec.p.guides[i] = was;
      overlay();
    },
  };
}
// A magnified view next to the finger, for placing the end of a line exactly.
let glass;
function loupe(x, y) {
  if (x == null) {
    if (glass) glass.hidden = true;
    return;
  }
  if (!glass) wrap.append((glass = h('div.loupe', h('canvas', { width: 220, height: 220 }))));
  const R = 24,
    [u, v] = fromScr(x, y),
    view = [u - R / G.dw, v - R / G.dh, (2 * R) / G.dw, (2 * R) / G.dh],
    up = y > 150;
  glass.hidden = false;
  Object.assign(glass.style, { left: clamp(x, 58, G.SW - 58) + 'px', top: (up ? y - 92 : y + 92) + 'px' });
  try {
    glass.firstChild.getContext('2d').putImageData(engine().pixels(D.s, G.p, 220, 220, { view, fast: true }), 0, 0);
  } catch {}
}
export function startPick(k, msg) {
  D.pick = D.pick && D.pick.type === k.type && !k.force ? null : k;
  label('');
  if (D.pick && msg) toast(msg, 2600);
  wrap.classList.toggle('picking', !!D.pick);
  emit('pick');
}
export function endPick() {
  D.pick = null;
  label('');
  wrap.classList.remove('picking');
  emit('pick');
}

// ---------- reference photo ----------
export async function setReference(rec) {
  D.ref = rec;
  refBox.hidden = !rec;
  root.classList.toggle('hasref', !!rec);
  refBox.replaceChildren();
  if (!rec) return draw();
  const { thumbURL } = await import('./store.js');
  refBox.append(
    h('img', { src: await thumbURL(rec), alt: rec.name }),
    h('span', 'Reference'),
    h('button.ib', { onclick: () => setReference(null), 'aria-label': 'Close reference' }, icon('x')),
  );
  const { renderCanvas } = await import('./core.js');
  renderCanvas(rec, 1600)
    .then((c) => {
      if (D.ref === rec) {
        D.refCanvas = c;
        refBox.querySelector('img')?.replaceWith(c);
        draw();
      }
    })
    .catch(() => {});
  draw();
}
export async function focusPeaking(on) {
  D.focus = on;
  if (on) {
    const pl = AI.plain(engine(), D.s),
      { W, H, id } = pl,
      st = 8,
      w = (W / st) | 0,
      hh = (H / st) | 0,
      d = new Float32Array(w * hh);
    let mx = 0;
    for (let y = 1; y < hh - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        let e = 0;
        for (let j = 0; j < st; j += 2)
          for (let i = 0; i < st; i += 2) {
            const q = ((y * st + j) * W + x * st + i) * 4,
              g = id.data;
            e += Math.abs(4 * g[q + 1] - g[q - 3] - g[q + 5] - g[q + 1 - W * 4] - g[q + 1 + W * 4]);
          }
        d[y * w + x] = e;
        if (e > mx) mx = e;
      }
    const s = [...d].sort((a, b) => a - b),
      t = s[(s.length * 0.985) | 0] || 1;
    for (let i = 0; i < d.length; i++) d[i] = Math.min(1, (d[i] / t) * 0.56);
    D.focusMap = { w, h: hh, d };
    try {
      await AI.faces(engine(), D.s);
    } catch {}
  }
  overlay();
}
export { G, $, bmpKey };
