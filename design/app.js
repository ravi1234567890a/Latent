// Latent Design: the layered editor. Interface, tools, and reading and writing files.
import {
  $,
  h,
  icon,
  btn,
  tbtn,
  toast,
  dialog,
  confirmDlg,
  promptDlg,
  menu,
  clamp,
  debounce,
  canvas,
  toBlob,
  uid,
  job,
  loadScript,
} from '../js/util.js';
import { ICONS } from '../js/icons.js';
import { blurMask } from '../js/blur.js';
import { erase } from '../js/erase.js';
import { shelfPut, shelfAll } from '../js/store.js';
import {
  FONTS,
  loadFont,
  BLENDS,
  ADJUST,
  FILTERS,
  STYLES,
  defaultsFor,
  ctx2d,
  copy,
  cid,
  layer,
  raster,
  matrix,
  corners,
  renderText,
  renderShape,
  composite,
  placed,
  forget,
  History,
} from './doc.js';

// Lucide icons (ISC licence) that the photo side does not already carry.
Object.assign(ICONS, EXTRA_ICONS());

const phone = () => innerWidth < 900;
const SMALL =
  /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 1100);
const MAXSIDE = SMALL ? 4096 : 8192,
  MAXAREA = SMALL ? 12e6 : 40e6;

let doc = null,
  hist = null;
const view = { z: 1, x: 0, y: 0 };
const opt = {
  tool: 'brush',
  fg: '#1b1b1c',
  bg: '#ffffff',
  size: 40,
  hard: 80,
  opacity: 100,
  flow: 100,
  tol: 32,
  feather: 0,
  contiguous: true,
  mode: 'new', // selection: new, add, sub, and
  onMask: false,
  shape: 'rect',
  fill: true,
  strokeW: 0,
  radius: 0,
  grad: 'fg-bg',
  aligned: true,
};
let live = null, // brush stroke in progress
  drag = null,
  cloneSrc = null,
  cropBox = null,
  cursor = null,
  pickingSource = false;

const active = () => doc.layers.find((l) => l.id === doc.active) || doc.layers.at(-1);
const index = () => doc.layers.indexOf(active());

// ---------- history ----------
function commit(label) {
  hist.push(doc, label);
  saveSoon();
  refresh();
}
function step(d) {
  if (!doc || !hist.go(doc, hist.i + d)) return;
  cropBox = null;
  saveSoon();
  refresh();
}

// ---------- drawing the screen ----------
const viewC = h('canvas#view'),
  overC = h('canvas#over', { 'aria-label': 'Picture', tabindex: 0 }),
  stage = h('main#stage', viewC, overC);
const comp = document.createElement('canvas');
let dirty = false,
  compKey = 0,
  frame = 0;
export function draw(pixels = true) {
  if (pixels) dirty = true;
  frame ||= requestAnimationFrame(paint);
}
// Preview scale: no sharper than the screen needs, and small enough to stay quick.
const previewScale = () => Math.min(1, view.z * devicePixelRatio, Math.sqrt((SMALL ? 2.2e6 : 4e6) / (doc.w * doc.h)));
function paint() {
  frame = 0;
  const dpr = devicePixelRatio,
    W = stage.clientWidth,
    H = stage.clientHeight;
  for (const c of [viewC, overC])
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
  const x = ctx2d(viewC);
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, W, H);
  if (!doc) return overlay();
  const s = previewScale();
  if (dirty || compKey !== s) {
    composite(doc, s, { live: live && { ...live, canvas: clipLive() }, out: comp });
    compKey = s;
    dirty = false;
  }
  const dw = doc.w * view.z,
    dh = doc.h * view.z;
  x.save();
  x.beginPath();
  x.rect(view.x, view.y, dw, dh);
  x.clip();
  x.fillStyle = checker(x);
  x.fillRect(view.x, view.y, dw, dh);
  x.imageSmoothingEnabled = view.z * dpr < 4;
  x.drawImage(comp, view.x, view.y, dw, dh);
  if (live?.remove) {
    // what is about to be removed
    x.globalAlpha = 0.55;
    x.drawImage(live.canvas, view.x, view.y, dw, dh);
    x.globalAlpha = 1;
  }
  x.restore();
  overlay();
}
let pat;
function checker(x) {
  if (!pat) {
    const c = canvas(16, 16),
      p = ctx2d(c);
    p.fillStyle = '#fff';
    p.fillRect(0, 0, 16, 16);
    p.fillStyle = '#d4d4d6';
    p.fillRect(0, 0, 8, 8);
    p.fillRect(8, 8, 8, 8);
    pat = x.createPattern(c, 'repeat');
  }
  return pat;
}
const toScreen = (p) => ({ x: view.x + p.x * view.z, y: view.y + p.y * view.z });
const toDoc = (p) => ({ x: (p.x - view.x) / view.z, y: (p.y - view.y) / view.z });

// Marching ants: the outline of the selection, found once and then animated.
let ants = { key: '', pts: [] };
function antPoints() {
  const k = Math.min(1, view.z * devicePixelRatio, 1400 / Math.max(doc.w, doc.h)),
    key = cid(doc.sel) + ':' + k.toFixed(3);
  if (ants.key === key) return ants;
  const W = Math.max(1, Math.round(doc.w * k)),
    H = Math.max(1, Math.round(doc.h * k)),
    c = canvas(W, H),
    x = ctx2d(c, { willReadFrequently: true });
  x.drawImage(doc.sel, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data,
    on = (X, Y) => X >= 0 && Y >= 0 && X < W && Y < H && d[(Y * W + X) * 4 + 3] > 127,
    pts = [];
  for (let Y = 0; Y < H; Y++)
    for (let X = 0; X < W; X++)
      if (on(X, Y) && !(on(X - 1, Y) && on(X + 1, Y) && on(X, Y - 1) && on(X, Y + 1))) pts.push((X + 0.5) / k, (Y + 0.5) / k, X + Y);
  return (ants = { key, pts });
}
let march = 0;
setInterval(() => {
  if (doc?.sel && !document.hidden) {
    march++;
    overlay();
  }
}, 160);

function overlay() {
  const dpr = devicePixelRatio,
    x = ctx2d(overC);
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, overC.width, overC.height);
  if (!doc) return;
  if (doc.sel) {
    const { pts } = antPoints();
    for (let i = 0; i < pts.length; i += 3) {
      const p = toScreen({ x: pts[i], y: pts[i + 1] });
      x.fillStyle = ((pts[i + 2] + march) >> 2) & 1 ? '#000' : '#fff';
      x.fillRect(p.x - 0.75, p.y - 0.75, 1.5, 1.5);
    }
  }
  const path = (pts, close) => {
    x.beginPath();
    pts.forEach((p, i) => {
      const q = toScreen(p);
      i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y);
    });
    if (close) x.closePath();
    x.lineWidth = 3;
    x.strokeStyle = 'rgba(0,0,0,.6)';
    x.stroke();
    x.lineWidth = 1;
    x.strokeStyle = '#fff';
    x.stroke();
  };
  if (drag?.outline) path(drag.outline, drag.closed);
  if (opt.tool === 'move' && active()?.c && active().visible) {
    const h4 = handles(active());
    path(h4.box, true);
    for (const p of h4.list) {
      const q = toScreen(p);
      x.fillStyle = '#fff';
      x.strokeStyle = '#ff5a3c';
      x.lineWidth = 2;
      x.beginPath();
      x.arc(q.x, q.y, phone() ? 8 : 5, 0, 7);
      x.fill();
      x.stroke();
    }
  }
  if (cropBox) {
    const a = toScreen(cropBox),
      w = cropBox.w * view.z,
      h2 = cropBox.h * view.z;
    x.fillStyle = 'rgba(0,0,0,.55)';
    x.beginPath();
    x.rect(0, 0, stage.clientWidth, stage.clientHeight);
    x.rect(a.x, a.y, w, h2);
    x.fill('evenodd');
    path(boxPts(cropBox), true);
  }
  if (cursor && ['brush', 'eraser', 'clone', 'remove'].includes(opt.tool)) {
    x.beginPath();
    x.arc(cursor.x, cursor.y, Math.max(1.5, (opt.size / 2) * view.z), 0, 7);
    x.lineWidth = 2;
    x.strokeStyle = 'rgba(0,0,0,.6)';
    x.stroke();
    x.lineWidth = 1;
    x.strokeStyle = '#fff';
    x.stroke();
  }
  if (opt.tool === 'clone' && cloneSrc) {
    const q = toScreen(drag?.from || cloneSrc);
    path([toDoc({ x: q.x - 8, y: q.y }), toDoc({ x: q.x + 8, y: q.y })]);
    path([toDoc({ x: q.x, y: q.y - 8 }), toDoc({ x: q.x, y: q.y + 8 })]);
  }
}
const boxPts = (b) => [
  { x: b.x, y: b.y },
  { x: b.x + b.w, y: b.y },
  { x: b.x + b.w, y: b.y + b.h },
  { x: b.x, y: b.y + b.h },
];

function fit() {
  if (!doc) return;
  const W = stage.clientWidth,
    H = stage.clientHeight,
    pad = phone() ? 12 : 40;
  view.z = Math.max(0.01, Math.min((W - pad * 2) / doc.w, (H - pad * 2) / doc.h));
  view.x = (W - doc.w * view.z) / 2;
  view.y = (H - doc.h * view.z) / 2;
  draw();
  zoomText();
}
function zoomAt(k, p = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
  const z = clamp(view.z * k, 0.02, 32),
    d = toDoc(p);
  view.z = z;
  view.x = p.x - d.x * z;
  view.y = p.y - d.y * z;
  draw();
  zoomText();
}
const zoomText = () => {
  const b = $('#zoom');
  if (b) b.textContent = Math.round(view.z * 100) + '%';
};

// ---------- selection ----------
const blank = () => canvas(doc.w, doc.h);
function setSel(shape, mode = opt.mode) {
  // shape: a document sized canvas whose alpha marks the pixels
  if (opt.feather) shape = feathered(shape, opt.feather);
  let s = shape;
  if (doc.sel && mode !== 'new') {
    s = copy(doc.sel);
    const x = ctx2d(s);
    x.globalCompositeOperation = { add: 'source-over', sub: 'destination-out', and: 'destination-in' }[mode];
    x.drawImage(shape, 0, 0);
  }
  doc.sel = isEmpty(s) ? null : s;
  commit('Select');
}
function isEmpty(c) {
  const t = canvas(Math.min(512, c.width), Math.min(512, c.height)),
    x = ctx2d(t, { willReadFrequently: true });
  x.drawImage(c, 0, 0, t.width, t.height);
  return !x.getImageData(0, 0, t.width, t.height).data.some((v, i) => i % 4 === 3 && v > 0);
}
// Alpha as bytes and back, for the operations canvas cannot do.
function alphaOf(c) {
  const d = ctx2d(c, { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data,
    a = new Uint8Array(c.width * c.height);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return a;
}
function fromAlpha(a, w, h2) {
  const c = canvas(w, h2),
    im = new ImageData(w, h2);
  for (let i = 0; i < a.length; i++) {
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 255;
    im.data[i * 4 + 3] = a[i];
  }
  ctx2d(c, { willReadFrequently: true }).putImageData(im, 0, 0);
  return c;
}
const feathered = (c, r) => fromAlpha(blurMask(alphaOf(c), c.width, c.height, r), c.width, c.height);
function grow(px) {
  // Blur and cut again: a high cut shrinks the edge, a low cut grows it.
  const a = blurMask(alphaOf(doc.sel), doc.w, doc.h, Math.abs(px)),
    cut = px > 0 ? 6 : 249;
  for (let i = 0; i < a.length; i++) a[i] = clamp((a[i] - cut) * 40 + 128, 0, 255);
  const s = fromAlpha(a, doc.w, doc.h);
  doc.sel = isEmpty(s) ? null : s;
  commit(px > 0 ? 'Grow selection' : 'Shrink selection');
}
function selectAll() {
  const s = blank();
  ctx2d(s).fillRect(0, 0, doc.w, doc.h);
  doc.sel = s;
  commit('Select all');
}
function deselect() {
  if (doc.sel) {
    doc.sel = null;
    commit('Deselect');
  }
}
function invertSel() {
  if (!doc.sel) return;
  const s = blank(),
    x = ctx2d(s);
  x.fillRect(0, 0, doc.w, doc.h);
  x.globalCompositeOperation = 'destination-out';
  x.drawImage(doc.sel, 0, 0);
  doc.sel = isEmpty(s) ? null : s;
  commit('Invert selection');
}
function selectLayer() {
  const l = active();
  if (!l?.c) return;
  const c = placed(doc, { ...l, id: 'sel', filters: [], fx: {}, mask: null }, 1);
  setSel(copy(c), 'new');
}
function wand(p) {
  const W = doc.w,
    H = doc.h,
    X = Math.floor(p.x),
    Y = Math.floor(p.y);
  if (X < 0 || Y < 0 || X >= W || Y >= H) return null;
  const d = ctx2d(composite(doc, 1), { willReadFrequently: true }).getImageData(0, 0, W, H).data,
    at = (Y * W + X) * 4,
    ref = [d[at], d[at + 1], d[at + 2], d[at + 3]],
    t = opt.tol,
    near = (i) =>
      Math.abs(d[i * 4] - ref[0]) <= t &&
      Math.abs(d[i * 4 + 1] - ref[1]) <= t &&
      Math.abs(d[i * 4 + 2] - ref[2]) <= t &&
      Math.abs(d[i * 4 + 3] - ref[3]) <= t,
    out = new Uint8Array(W * H);
  if (!opt.contiguous) {
    for (let i = 0; i < out.length; i++) if (near(i)) out[i] = 255;
  } else {
    const stack = [Y * W + X];
    while (stack.length) {
      let i = stack.pop();
      if (out[i] || !near(i)) continue;
      const row = (i / W) | 0;
      let a = i,
        b = i;
      while (a > row * W && !out[a - 1] && near(a - 1)) a--;
      while (b < row * W + W - 1 && !out[b + 1] && near(b + 1)) b++;
      for (i = a; i <= b; i++) {
        out[i] = 255;
        if (row > 0 && !out[i - W]) stack.push(i - W);
        if (row < H - 1 && !out[i + W]) stack.push(i + W);
      }
    }
  }
  return fromAlpha(out, W, H);
}

// The same small model the photo side uses to find the subject.
let ai;
async function selectSubject() {
  const j = job('Finding the subject');
  try {
    const N = 320,
      t = canvas(N, N),
      x = ctx2d(t, { willReadFrequently: true });
    x.fillStyle = '#fff';
    x.fillRect(0, 0, N, N);
    x.drawImage(composite(doc, Math.min(1, 1024 / Math.max(doc.w, doc.h))), 0, 0, N, N);
    const d = x.getImageData(0, 0, N, N).data,
      data = new Float32Array(N * N * 3),
      m = [0.485, 0.456, 0.406],
      sd = [0.229, 0.224, 0.225];
    for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) data[i + c * N * N] = (d[i * 4 + c] / 255 - m[c]) / sd[c];
    ai ||= new Worker(new URL('../js/ai-worker.js', import.meta.url));
    const out = await new Promise((ok, no) => {
      ai.onmessage = ({ data: r }) => (r.error ? no(new Error(r.error)) : ok(r.out[0].data));
      ai.onerror = (e) => {
        ai = null;
        no(new Error(e.message || 'out of memory'));
      };
      ai.postMessage({ id: 1, model: 'subject', inputs: [{ data, dims: [1, 3, N, N] }] });
    });
    let lo = Infinity,
      hi = -Infinity;
    for (const v of out) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const a = Uint8Array.from(out, (v) => clamp(((v - lo) / (hi - lo || 1) - 0.5) * 3 + 0.5) * 255),
      s = blank(),
      sx = ctx2d(s);
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(fromAlpha(a, N, N), 0, 0, doc.w, doc.h);
    setSel(s, 'new');
    if (!doc.sel) toast('No clear subject was found.');
  } catch (e) {
    toast('Could not find the subject: ' + e.message, 6000);
  } finally {
    j.done();
  }
}

// ---------- content-aware fill ----------
let healer,
  hn = 0;
const waits = new Map();
const work = (op, a) =>
  new Promise((ok, no) => {
    if (!healer) {
      healer = new Worker(new URL('../js/heal-worker.js', import.meta.url));
      healer.onmessage = ({ data: d }) => {
        const p = waits.get(d.id);
        waits.delete(d.id);
        d.error ? p[1](new Error(d.error)) : p[0](d.r);
      };
    }
    waits.set(++hn, [ok, no]);
    healer.postMessage({ id: hn, op, a });
  });
// Fills the marked area with what surrounds it, on a new layer so nothing underneath changes.
async function fillAway(maskC, label = 'Remove') {
  const a = alphaOf(maskC),
    W = doc.w,
    H = doc.h;
  let x0 = W,
    y0 = H,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (a[y * W + x] > 20) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return;
  const pad = Math.max(256, Math.max(x1 - x0, y1 - y0));
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W, x1 + pad + 1);
  y1 = Math.min(H, y1 + pad + 1);
  const w = x1 - x0,
    h2 = y1 - y0,
    j = job('Filling from the surroundings');
  try {
    const all = composite(doc, 1),
      data = ctx2d(all, { willReadFrequently: true }).getImageData(x0, y0, w, h2).data,
      hole = new Uint8Array(w * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w; x++) hole[y * w + x] = a[(y + y0) * W + x + x0] > 20 ? 1 : 0;
    const out = await erase(work, { data, w, h: h2, hole, key: 'design:' + uid() });
    const patch = canvas(w, h2),
      px = ctx2d(patch);
    px.putImageData(new ImageData(new Uint8ClampedArray(out), w, h2), 0, 0);
    // Keep only the filled area, with a soft edge.
    const soft = feathered(maskGrown(maskC, 2), 1.5);
    px.globalCompositeOperation = 'destination-in';
    px.drawImage(soft, -x0, -y0);
    addLayer(raster(label, patch, x0 + w / 2, y0 + h2 / 2), label, doc.layers.length - 1);
  } catch (e) {
    toast('Could not fill the area: ' + e.message, 6000);
  } finally {
    j.done();
  }
}
function maskGrown(c, r) {
  const o = canvas(c.width, c.height),
    x = ctx2d(o);
  for (let i = 0; i < 8; i++) x.drawImage(c, Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
  x.drawImage(c, 0, 0);
  return o;
}

// ---------- painting ----------
let tip = { key: '', c: null };
function brushTip(color) {
  const d = Math.max(1, Math.round(opt.size)),
    key = d + ':' + opt.hard + ':' + color;
  if (tip.key === key) return tip.c;
  const c = canvas(d + 2, d + 2),
    x = ctx2d(c),
    r = d / 2,
    hard = Math.min(0.99, opt.hard / 100) * Math.max(0, 1 - 1 / r),
    g = x.createRadialGradient(r + 1, r + 1, r * hard, r + 1, r + 1, r);
  const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  g.addColorStop(0, `rgba(${cr},${cg},${cb},1)`);
  g.addColorStop(0.5, `rgba(${cr},${cg},${cb},${opt.hard > 95 ? 1 : 0.5})`);
  g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  tip = { key, c };
  return c;
}
function dab(p, pressure) {
  const x = ctx2d(live.canvas),
    k = pressure,
    d = Math.max(1, opt.size * k),
    a = opt.flow / 100;
  x.globalAlpha = a;
  if (live.clone) {
    const t = canvas(d + 2, d + 2),
      tx = ctx2d(t);
    tx.drawImage(brushTip('#000000'), 0, 0, d + 2, d + 2);
    tx.globalCompositeOperation = 'source-in';
    tx.drawImage(live.clone, -(p.x + live.off.x - d / 2 - 1), -(p.y + live.off.y - d / 2 - 1));
    x.drawImage(t, p.x - d / 2 - 1, p.y - d / 2 - 1);
  } else x.drawImage(brushTip(live.color), p.x - d / 2 - 1, p.y - d / 2 - 1, d + 2, d + 2);
  x.globalAlpha = 1;
}
let clipC = null;
function clipLive() {
  if (!doc.sel) return live.canvas;
  if (!clipC || clipC.width !== doc.w || clipC.height !== doc.h) clipC = blank();
  const x = ctx2d(clipC);
  x.globalCompositeOperation = 'copy';
  x.drawImage(live.canvas, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(doc.sel, 0, 0);
  x.globalCompositeOperation = 'source-over';
  return clipC;
}
// The layer a brush should paint on. Text and shapes stay editable, so paint goes on a new layer above them.
function paintTarget(erasing) {
  let l = active();
  if (l.kind === 'adjust' || (opt.onMask && l.mask)) return { l, onMask: true };
  if (l.kind !== 'raster') {
    if (erasing) {
      toast('Rasterize this layer to erase parts of it, or add a mask.');
      return null;
    }
    const n = raster('Paint', blank());
    doc.layers.splice(index() + 1, 0, n);
    doc.active = n.id;
    l = n;
  }
  return { l, onMask: false };
}
function startStroke(p, pressure) {
  const erasing = opt.tool === 'eraser';
  if (opt.tool === 'remove') {
    live = { id: 'none', canvas: blank(), alpha: 1, color: '#ff3b30', remove: true };
  } else {
    const t = paintTarget(erasing);
    if (!t) return false;
    let onMask = t.onMask,
      erase2 = erasing,
      color = opt.fg;
    if (onMask) {
      // On a mask, dark paint hides and light paint shows.
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(opt.fg.slice(i, i + 2), 16));
      erase2 = erasing ? false : r * 0.3 + g * 0.6 + b * 0.1 < 128;
      color = '#ffffff';
      if (!t.l.mask) t.l.mask = fullMask();
    }
    live = { id: t.l.id, canvas: blank(), erase: erase2, onMask, alpha: opt.opacity / 100, color };
    if (opt.tool === 'clone') {
      live.clone = composite(doc, 1);
      drag.off = opt.aligned && cloneSrc.off ? cloneSrc.off : { x: cloneSrc.x - p.x, y: cloneSrc.y - p.y };
      cloneSrc.off = drag.off;
      live.off = drag.off;
    }
  }
  drag.last = drag.smooth = p;
  drag.rest = 0;
  dab(p, pressure);
  return true;
}
function moveStroke(p, pressure) {
  const s = drag.smooth;
  drag.smooth = p = { x: s.x + (p.x - s.x) * 0.65, y: s.y + (p.y - s.y) * 0.65 };
  const a = drag.last,
    len = Math.hypot(p.x - a.x, p.y - a.y),
    gap = Math.max(1, opt.size * pressure * 0.08);
  let at = gap - drag.rest;
  for (; at <= len; at += gap) {
    const q = { x: a.x + ((p.x - a.x) * at) / len, y: a.y + ((p.y - a.y) * at) / len };
    dab(q, pressure);
    if (live.off) drag.from = { x: q.x + live.off.x, y: q.y + live.off.y };
  }
  drag.rest = len - (at - gap);
  drag.last = p;
}
const fullMask = () => {
  const m = blank(),
    x = ctx2d(m);
  x.fillStyle = '#fff';
  x.fillRect(0, 0, doc.w, doc.h);
  return m;
};
// Makes a layer's bitmap large enough to take paint anywhere on the document. Returns a new canvas.
function roomy(l) {
  const inv = matrix(l).inverse(),
    pts = [
      [0, 0],
      [doc.w, 0],
      [doc.w, doc.h],
      [0, doc.h],
    ].map(([x, y]) => inv.transformPoint({ x, y }));
  const x0 = Math.floor(Math.min(0, ...pts.map((p) => p.x))),
    y0 = Math.floor(Math.min(0, ...pts.map((p) => p.y))),
    x1 = Math.ceil(Math.max(l.c.width, ...pts.map((p) => p.x))),
    y1 = Math.ceil(Math.max(l.c.height, ...pts.map((p) => p.y)));
  const W = x1 - x0,
    H = y1 - y0;
  if (W > MAXSIDE * 2 || H > MAXSIDE * 2 || (x0 === 0 && y0 === 0 && W === l.c.width && H === l.c.height)) return copy(l.c);
  const c = canvas(W, H);
  ctx2d(c).drawImage(l.c, -x0, -y0);
  const centre = matrix(l).transformPoint({ x: x0 + W / 2, y: y0 + H / 2 });
  l.x = centre.x;
  l.y = centre.y;
  return c;
}
// Puts a document sized picture into a layer or its mask, through the selection.
function apply(l, src, { erase: erasing, alpha = 1, onMask }) {
  if (onMask) {
    const m = blank(),
      x = ctx2d(m);
    x.drawImage(l.mask || fullMask(), l.mx, l.my);
    x.globalAlpha = alpha;
    x.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
    x.drawImage(src, 0, 0);
    l.mask = m;
    l.mx = l.my = 0;
    return;
  }
  const c = erasing ? copy(l.c) : roomy(l);
  l.c = c;
  const x = ctx2d(c);
  x.setTransform(matrix(l).inverse());
  x.globalAlpha = alpha;
  x.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
  x.drawImage(src, 0, 0);
  x.resetTransform();
}
function endStroke() {
  const src = clipLive(),
    s = live;
  live = null;
  if (s.remove) {
    const m = copy(src);
    draw();
    fillAway(m);
    return;
  }
  const l = doc.layers.find((q) => q.id === s.id);
  apply(l, src, s);
  commit(s.clone ? 'Clone stamp' : s.erase ? 'Erase' : 'Brush');
}
function bucket(p) {
  const area = wand(p);
  if (!area) return;
  const t = paintTarget(false);
  if (!t) return;
  const x = ctx2d(area);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = opt.fg;
  x.fillRect(0, 0, doc.w, doc.h);
  if (doc.sel) {
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(doc.sel, 0, 0);
  }
  apply(t.l, area, { alpha: opt.opacity / 100, onMask: t.onMask });
  commit('Fill');
}
function fillSel(color) {
  const t = paintTarget(false);
  if (!t) return;
  const c = blank(),
    x = ctx2d(c);
  x.fillStyle = color;
  x.fillRect(0, 0, doc.w, doc.h);
  if (doc.sel) {
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(doc.sel, 0, 0);
  }
  apply(t.l, c, { onMask: t.onMask });
  commit('Fill');
}
function clearSel() {
  if (!doc.sel) return;
  const l = active();
  if (l.kind !== 'raster' && !opt.onMask) return toast('Rasterize this layer first.');
  apply(l, doc.sel, { erase: true, onMask: opt.onMask && l.mask });
  commit('Clear');
}
function gradient(a, b) {
  const t = paintTarget(false);
  if (!t) return;
  const c = blank(),
    x = ctx2d(c),
    g = x.createLinearGradient(a.x, a.y, b.x, b.y);
  g.addColorStop(0, opt.fg);
  g.addColorStop(1, opt.grad === 'fg-bg' ? opt.bg : opt.fg + '00');
  x.fillStyle = g;
  x.fillRect(0, 0, doc.w, doc.h);
  if (doc.sel) {
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(doc.sel, 0, 0);
  }
  if (t.onMask) {
    // Light shows and dark hides, so turn brightness into coverage.
    const im = x.getImageData(0, 0, doc.w, doc.h),
      d = im.data;
    for (let i = 0; i < d.length; i += 4) d[i + 3] = ((d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1) * d[i + 3]) / 255;
    x.putImageData(im, 0, 0);
    t.l.mask = c;
    t.l.mx = t.l.my = 0;
  } else apply(t.l, c, { alpha: opt.opacity / 100 });
  commit('Gradient');
}

// A layer's mask follows when the layer is resized, turned or flipped. `before` is the layer's transform as it was.
function follow(l, before) {
  if (!l.mask || !l.c) return;
  const m = blank(),
    x = ctx2d(m);
  x.imageSmoothingQuality = 'high';
  x.setTransform(matrix(l).multiply(matrix({ ...l, ...before }).inverse()));
  x.drawImage(l.mask, before.mx, before.my);
  l.mask = m;
  l.mx = l.my = 0;
}
const stance = (l) => ({ x: l.x, y: l.y, sx: l.sx, sy: l.sy, rot: l.rot, mx: l.mx, my: l.my });

// ---------- layers ----------
function addLayer(l, label, at = index()) {
  doc.layers.splice(at + 1, 0, l);
  doc.active = l.id;
  opt.onMask = false;
  commit(label);
}
function duplicate() {
  const l = active();
  addLayer(
    {
      ...l,
      id: uid(),
      name: l.name + ' copy',
      filters: structuredClone(l.filters),
      fx: structuredClone(l.fx),
      adj: l.adj && structuredClone(l.adj),
      text: l.text && { ...l.text },
      shape: l.shape && { ...l.shape },
    },
    'Duplicate layer',
  );
}
function removeLayer() {
  if (doc.layers.length < 2) return toast('A picture needs at least one layer.');
  const i = index();
  doc.layers.splice(i, 1);
  doc.active = doc.layers[Math.max(0, i - 1)].id;
  commit('Delete layer');
}
function moveLayer(d) {
  const i = index(),
    j = i + d;
  if (j < 0 || j >= doc.layers.length) return;
  [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
  commit('Reorder layers');
}
// A raster layer holding what the given layers look like together.
const flat = (layers, name) => raster(name, composite({ w: doc.w, h: doc.h, layers }, 1));
function mergeDown() {
  const i = index();
  if (i < 1) return;
  const [below, top] = [doc.layers[i - 1], doc.layers[i]];
  if (below.kind === 'adjust') return toast('Merge onto a picture, text or shape layer.');
  const m = flat([{ ...below, visible: true, opacity: 1, blend: 'source-over', clip: false }, top], below.name);
  Object.assign(m, { opacity: below.opacity, blend: below.blend, clip: below.clip });
  doc.layers.splice(i - 1, 2, m);
  doc.active = m.id;
  commit('Merge down');
}
function flatten() {
  const m = flat(doc.layers, 'Background');
  doc.layers = [m];
  doc.active = m.id;
  commit('Flatten');
}
function mergeVisible() {
  const m = flat(doc.layers, 'Merged');
  addLayer(m, 'Stamp visible', doc.layers.length - 1);
}
function rasterize() {
  const l = active();
  if (l.kind === 'adjust') return;
  Object.assign(l, { kind: 'raster', text: undefined, shape: undefined });
  commit('Rasterize');
}
function applyAll() {
  // Bakes filters, styles and transform into the pixels.
  const l = active();
  if (l.kind === 'adjust') return;
  const c = copy(placed(doc, { ...l, id: 'bake', mask: null }, 1));
  Object.assign(l, {
    kind: 'raster',
    c,
    x: doc.w / 2,
    y: doc.h / 2,
    sx: 1,
    sy: 1,
    rot: 0,
    filters: [],
    fx: {},
    text: undefined,
    shape: undefined,
  });
  commit('Apply filters and styles');
}
function addMask(hide) {
  const l = active();
  l.mask = doc.sel ? copy(doc.sel) : hide ? blank() : fullMask();
  if (doc.sel && hide) {
    const m = fullMask(),
      x = ctx2d(m);
    x.globalCompositeOperation = 'destination-out';
    x.drawImage(doc.sel, 0, 0);
    l.mask = m;
  }
  l.mx = l.my = 0;
  l.maskOff = false;
  opt.onMask = true;
  doc.sel = null;
  commit('Add mask');
}
function addAdjust(type) {
  const l = layer('adjust', ADJUST[type].name, { adj: { type, ...defaultsFor(ADJUST[type]) } });
  if (doc.sel) {
    l.mask = copy(doc.sel);
    doc.sel = null;
  }
  addLayer(l, 'New ' + l.name.toLowerCase());
  if (phone()) sheet(true);
}
function addFilter(type) {
  const l = active();
  if (l.kind === 'adjust') return toast('Choose a picture, text or shape layer for a filter.');
  l.filters = [...l.filters, { type, p: defaultsFor(FILTERS[type]) }];
  commit(FILTERS[type].name);
  if (phone()) sheet(true);
}
function addStyle(k) {
  const l = active();
  if (l.kind === 'adjust') return toast('Choose a picture, text or shape layer for a style.');
  l.fx = { ...l.fx, [k]: { ...STYLES[k].def } };
  commit(STYLES[k].name);
  if (phone()) sheet(true);
}
function flip(axis) {
  const l = active();
  if (!l.c) return;
  const before = stance(l);
  l[axis === 'x' ? 'sx' : 'sy'] *= -1;
  if (l.rot) l.rot = -l.rot;
  follow(l, before);
  commit('Flip');
}
function rotateLayer(deg) {
  const l = active();
  if (!l.c) return;
  const before = stance(l);
  l.rot = (l.rot + deg) % 360;
  follow(l, before);
  commit('Rotate layer');
}

// ---------- whole picture ----------
// Moves every layer, mask and the selection by the same amount, in a document of a new size.
function reframe(w, h2, dx, dy, k = 1, label = 'Canvas size') {
  const moved = (c, mx = 0, my = 0) => {
    const o = canvas(w, h2),
      x = ctx2d(o);
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, dx + mx * k, dy + my * k, c.width * k, c.height * k);
    return o;
  };
  for (const l of doc.layers) {
    l.x = l.x * k + dx;
    l.y = l.y * k + dy;
    l.sx *= k;
    l.sy *= k;
    if (l.mask) {
      l.mask = moved(l.mask, l.mx, l.my);
      l.mx = l.my = 0;
    }
  }
  if (doc.sel) doc.sel = moved(doc.sel);
  doc.w = w;
  doc.h = h2;
  cropBox = null;
  commit(label);
  fit();
}
function rotateImage() {
  const { w, h: h2 } = doc,
    turn = (c, mx = 0, my = 0) => {
      const o = canvas(h2, w),
        x = ctx2d(o);
      x.translate(h2, 0);
      x.rotate(Math.PI / 2);
      x.drawImage(c, mx, my);
      return o;
    };
  for (const l of doc.layers) {
    [l.x, l.y] = [h2 - l.y, l.x];
    l.rot = (l.rot + 90) % 360;
    if (l.mask) {
      l.mask = turn(l.mask, l.mx, l.my);
      l.mx = l.my = 0;
    }
  }
  if (doc.sel) doc.sel = turn(doc.sel);
  doc.w = h2;
  doc.h = w;
  commit('Rotate image');
  fit();
}
function sizeDlg(kind) {
  const w = h('input', { type: 'number', value: doc.w, min: 1, max: MAXSIDE, inputMode: 'numeric' }),
    h2 = h('input', { type: 'number', value: doc.h, min: 1, max: MAXSIDE, inputMode: 'numeric' });
  if (kind === 'image') {
    w.oninput = () => (h2.value = Math.round((w.value * doc.h) / doc.w));
    h2.oninput = () => (w.value = Math.round((h2.value * doc.w) / doc.h));
  }
  dialog(
    kind === 'image' ? 'Image size' : 'Canvas size',
    [field('Width', w), field('Height', h2)],
    [
      { label: 'Cancel' },
      {
        label: 'Resize',
        primary: true,
        fn: () => {
          const [W, H] = limit(+w.value || doc.w, +h2.value || doc.h);
          if (kind === 'image') reframe(W, H, 0, 0, W / doc.w, 'Image size');
          else reframe(W, H, Math.round((W - doc.w) / 2), Math.round((H - doc.h) / 2));
        },
      },
    ],
  );
}
const limit = (w, h2) => {
  const k = Math.min(1, MAXSIDE / Math.max(w, h2), Math.sqrt(MAXAREA / (w * h2)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h2 * k))];
};

// ---------- pointer ----------
const pointers = new Map();
let pinch = null,
  space = false;
const local = (e) => {
  const r = overC.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const press = (e) => (e.pointerType === 'pen' && e.pressure ? 0.25 + e.pressure * 0.95 : 1);
function handles(l) {
  const box = corners(l),
    mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
    top = mid(box[0], box[1]),
    c = mid(box[0], box[2]),
    d = Math.hypot(top.x - c.x, top.y - c.y) || 1,
    turn = { x: top.x + ((top.x - c.x) / d) * (28 / view.z), y: top.y + ((top.y - c.y) / d) * (28 / view.z) };
  return { box, c, list: [...box, mid(box[1], box[2]), mid(box[2], box[3]), turn] };
}
function hit(p) {
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const l = doc.layers[i];
    if (!l.visible || !l.c) continue;
    const q = matrix(l).inverse().transformPoint(p);
    if (q.x < 0 || q.y < 0 || q.x >= l.c.width || q.y >= l.c.height) continue;
    const t = canvas(1, 1),
      x = ctx2d(t, { willReadFrequently: true });
    x.drawImage(l.c, -Math.floor(q.x), -Math.floor(q.y));
    if (x.getImageData(0, 0, 1, 1).data[3] > 10) return l;
  }
  return null;
}
function down(e) {
  if (!doc) return;
  overC.focus({ preventScroll: true });
  overC.setPointerCapture(e.pointerId);
  const s = local(e);
  pointers.set(e.pointerId, s);
  if (pointers.size === 2) {
    // A second finger means zoom: drop whatever the first one started.
    if (drag?.restore) drag.restore();
    live = null;
    drag = null;
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    return draw();
  }
  if (pointers.size > 2) return;
  const p = toDoc(s);
  cursor = s;
  if (space || e.button === 1 || opt.tool === 'hand') return void (drag = { kind: 'pan', s });
  if (e.button === 2) return;
  const mode = e.shiftKey && e.altKey ? 'and' : e.shiftKey ? 'add' : e.altKey ? 'sub' : opt.mode;
  const t = opt.tool;
  if (t === 'clone' && (e.altKey || pickingSource || !cloneSrc)) {
    cloneSrc = { x: p.x, y: p.y };
    pickingSource = false;
    toast('Source set. Now paint.');
    renderOpts();
    return overlay();
  }
  if (['brush', 'eraser', 'clone', 'remove'].includes(t)) {
    const layers = [...doc.layers],
      was = doc.active;
    // A second finger turns this into a zoom, so anything the stroke added is taken away again.
    drag = { kind: 'paint', restore: () => Object.assign(doc, { layers, active: was }) };
    if (!startStroke(p, press(e))) drag = null;
  } else if (t === 'move') {
    let l = active();
    const near = phone() ? 22 : 10;
    let k = -1;
    if (l?.c && l.visible) k = handles(l).list.findIndex((q) => Math.hypot(toScreen(q).x - s.x, toScreen(q).y - s.y) < near);
    if (k < 0) {
      const top = hit(p);
      if (top && top !== l) {
        doc.active = top.id;
        opt.onMask = false;
        l = top;
        renderSide();
      }
    }
    if (!l) return;
    const was = stance(l);
    drag = { kind: 'move', l, k, p, was, moved: false, restore: () => Object.assign(l, was) };
  } else if (t === 'rect' || t === 'ellipse' || t === 'crop' || t === 'shape' || t === 'gradient') {
    if (t === 'crop') cropBox = null;
    drag = { kind: t, p, q: p, mode };
  } else if (t === 'lasso') drag = { kind: 'lasso', outline: [p], closed: false, mode };
  else if (t === 'wand') {
    const a = wand(p);
    if (a) setSel(a, mode);
  } else if (t === 'fill') bucket(p);
  else if (t === 'picker') {
    drag = { kind: 'picker' };
    pick(p);
  } else if (t === 'text') {
    const l = hit(p);
    if (l?.kind === 'text') {
      doc.active = l.id;
      refresh();
      textDlg(l);
    } else textDlg(null, p);
  } else if (t === 'zoom') zoomAt(e.altKey ? 0.5 : 2, s);
  draw();
}
function move(e) {
  if (!doc) return;
  const s = local(e);
  if (e.pointerType !== 'touch') cursor = s;
  if (!pointers.has(e.pointerId)) return overlay();
  pointers.set(e.pointerId, s);
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()],
      d = Math.hypot(a.x - b.x, a.y - b.y),
      m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    view.x += m.x - pinch.m.x;
    view.y += m.y - pinch.m.y;
    zoomAt(d / (pinch.d || d), m);
    pinch = { d, m };
    return;
  }
  if (!drag) return;
  cursor = s;
  const p = toDoc(s);
  if (drag.kind === 'pan') {
    view.x += s.x - drag.s.x;
    view.y += s.y - drag.s.y;
    drag.s = s;
    return draw(false);
  }
  if (drag.kind === 'paint') {
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) moveStroke(toDoc(local(c)), press(c));
    return draw();
  }
  if (drag.kind === 'picker') return pick(p);
  if (drag.kind === 'lasso') drag.outline.push(p);
  else if (drag.kind === 'move') {
    const { l, was, k } = drag;
    const dx = p.x - drag.p.x,
      dy = p.y - drag.p.y;
    drag.moved ||= Math.hypot(dx, dy) * view.z > 3;
    if (!drag.moved) return;
    if (k < 0) {
      l.x = was.x + dx;
      l.y = was.y + dy;
      if (l.mask) {
        l.mx = was.mx + dx;
        l.my = was.my + dy;
      }
    } else if (k === 6) {
      const a = Math.atan2(p.y - was.y, p.x - was.x) - Math.atan2(drag.p.y - was.y, drag.p.x - was.x);
      let deg = was.rot + (a * 180) / Math.PI;
      if (Math.abs(deg - Math.round(deg / 45) * 45) < 3) deg = Math.round(deg / 45) * 45;
      l.rot = deg;
    } else {
      // Distances from the centre, measured along the layer's own axes.
      const r = (-was.rot * Math.PI) / 180,
        local2 = (q) => ({
          x: (q.x - was.x) * Math.cos(r) - (q.y - was.y) * Math.sin(r),
          y: (q.x - was.x) * Math.sin(r) + (q.y - was.y) * Math.cos(r),
        }),
        a = local2(drag.p),
        b = local2(p);
      if (k === 4) l.sx = was.sx * (b.x / (a.x || 1));
      else if (k === 5) l.sy = was.sy * (b.y / (a.y || 1));
      else {
        const f = Math.hypot(b.x, b.y) / (Math.hypot(a.x, a.y) || 1);
        l.sx = was.sx * f;
        l.sy = was.sy * f;
      }
    }
  } else {
    let q = p;
    if (e.shiftKey && drag.kind !== 'gradient') {
      const d = Math.max(Math.abs(p.x - drag.p.x), Math.abs(p.y - drag.p.y));
      q = { x: drag.p.x + Math.sign(p.x - drag.p.x) * d, y: drag.p.y + Math.sign(p.y - drag.p.y) * d };
    }
    drag.q = q;
    const b = boxOf(drag.p, q);
    drag.closed = drag.kind !== 'gradient';
    if (drag.kind === 'gradient') drag.outline = [drag.p, q];
    else if (drag.kind === 'ellipse' || (drag.kind === 'shape' && opt.shape === 'ellipse'))
      drag.outline = Array.from({ length: 48 }, (_, i) => ({
        x: b.x + b.w / 2 + (Math.cos((i / 48) * 2 * Math.PI) * b.w) / 2,
        y: b.y + b.h / 2 + (Math.sin((i / 48) * 2 * Math.PI) * b.h) / 2,
      }));
    else if (drag.kind === 'shape' && opt.shape === 'line') drag.outline = [drag.p, q];
    else drag.outline = boxPts(b);
  }
  draw(drag.kind === 'move');
}
const boxOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
function up(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (pinch) {
    if (!pointers.size) pinch = null;
    return;
  }
  const d = drag;
  drag = null;
  if (e.pointerType === 'touch') cursor = null;
  if (!d || !doc) return overlay();
  if (d.kind === 'paint') return endStroke();
  if (d.kind === 'move') {
    if (d.moved && d.k >= 0) follow(d.l, d.was);
    if (d.moved) commit(d.k < 0 ? 'Move' : 'Transform');
    return;
  }
  const big = d.p && Math.hypot(d.q.x - d.p.x, d.q.y - d.p.y) * view.z > 4;
  if (d.kind === 'lasso' || d.kind === 'rect' || d.kind === 'ellipse') {
    if (d.kind === 'lasso' ? d.outline.length < 3 : !big) {
      if (d.mode === 'new') deselect();
      return overlay();
    }
    const c = blank(),
      x = ctx2d(c);
    x.beginPath();
    d.outline.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
    x.closePath();
    x.fill();
    return setSel(c, d.mode);
  }
  if (d.kind === 'gradient' && big) return gradient(d.p, d.q);
  if (d.kind === 'crop' && big) {
    const b = boxOf(d.p, d.q),
      x0 = clamp(Math.round(b.x), 0, doc.w - 1),
      y0 = clamp(Math.round(b.y), 0, doc.h - 1);
    cropBox = { x: x0, y: y0, w: clamp(Math.round(b.x + b.w), x0 + 1, doc.w) - x0, h: clamp(Math.round(b.y + b.h), y0 + 1, doc.h) - y0 };
    renderOpts();
  }
  if (d.kind === 'shape' && big) {
    const b = boxOf(d.p, d.q);
    const shape = {
      type: opt.shape,
      w: Math.round(b.w),
      h: Math.round(b.h),
      fill: opt.fill ? opt.fg : null,
      stroke: opt.shape === 'line' ? opt.fg : opt.strokeW ? opt.bg : null,
      sw: opt.shape === 'line' ? Math.max(2, opt.strokeW || 8) : opt.strokeW,
      radius: opt.radius,
      flip: (d.q.x - d.p.x) * (d.q.y - d.p.y) < 0,
    };
    const l = layer('shape', { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line' }[opt.shape], {
      shape,
      x: b.x + b.w / 2,
      y: b.y + b.h / 2,
    });
    l.c = renderShape(l);
    return addLayer(l, 'Add shape');
  }
  overlay();
}
function pick(p) {
  if (p.x < 0 || p.y < 0 || p.x >= doc.w || p.y >= doc.h) return;
  const s = compKey,
    d = ctx2d(comp).getImageData(Math.floor(p.x * s), Math.floor(p.y * s), 1, 1).data;
  if (!d[3]) return;
  opt.fg = '#' + [0, 1, 2].map((i) => d[i].toString(16).padStart(2, '0')).join('');
  renderTools();
}

// ---------- interface ----------
const TOOLS = [
  ['move', 'move', 'Move and transform', 'v'],
  ['rect', 'square-dashed', 'Rectangle select', 'm'],
  ['ellipse', 'circle-dashed', 'Ellipse select'],
  ['lasso', 'lasso', 'Lasso', 'l'],
  ['wand', 'wand-sparkles', 'Magic wand', 'w'],
  ['crop', 'crop', 'Crop', 'c'],
  ['brush', 'brush', 'Brush', 'b'],
  ['eraser', 'eraser', 'Eraser', 'e'],
  ['remove', 'sparkles', 'Remove objects', 'j'],
  ['clone', 'stamp', 'Clone stamp', 's'],
  ['fill', 'paint-bucket', 'Paint bucket', 'g'],
  ['gradient', 'blend', 'Gradient'],
  ['text', 'type', 'Text', 't'],
  ['shape', 'shapes', 'Shape', 'u'],
  ['picker', 'pipette', 'Eyedropper', 'i'],
  ['hand', 'hand', 'Hand', 'h'],
  ['zoom', 'zoom-in', 'Zoom', 'z'],
];
const toolBar = h('nav#tools', { 'aria-label': 'Tools' }),
  opts = h('div#opts'),
  side = h('aside#side', { 'aria-label': 'Layers and properties' }),
  top = h('header#top'),
  fileIn = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,.psd' });

function setTool(t) {
  opt.tool = t;
  cropBox = null;
  renderTools();
  renderOpts();
  overlay();
}
function renderTools() {
  const color = (k, label) =>
    h('input.sw', { type: 'color', value: opt[k], title: label, 'aria-label': label, oninput: (e) => (opt[k] = e.target.value) });
  const at = toolBar.scrollLeft;
  toolBar.replaceChildren(
    h('div.colors', color('fg', 'Paint color'), color('bg', 'Second color'), btn('arrow-up-down', 'Swap colors (X)', swap)),
    ...TOOLS.map(([k, i, l, key]) =>
      h(
        'button.ib' + (opt.tool === k ? '.on' : ''),
        {
          type: 'button',
          title: l + (key ? ` (${key.toUpperCase()})` : ''),
          'aria-label': l,
          'aria-pressed': opt.tool === k,
          onclick: () => setTool(k),
        },
        icon(i, 20),
      ),
    ),
  );
  toolBar.scrollLeft = at;
}
const swap = () => {
  [opt.fg, opt.bg] = [opt.bg, opt.fg];
  renderTools();
};
const field = (label, input) => h('label.f', h('span', label), input);
function slider(label, value, min, max, oninput, onchange) {
  const out = h('output', Math.round(value));
  return h(
    'label.rng',
    h('span', label),
    h('input', {
      type: 'range',
      min,
      max,
      value,
      'aria-label': label,
      oninput: (e) => {
        out.textContent = e.target.value;
        oninput(+e.target.value);
      },
      onchange,
    }),
    out,
  );
}
const select = (label, value, items, on) =>
  h(
    'select',
    { 'aria-label': label, onchange: (e) => on(e.target.value) },
    items.map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
  );
const check = (label, value, on) =>
  h('label.ck', h('input', { type: 'checkbox', checked: value, onchange: (e) => on(e.target.checked) }), h('span', label));
const chips = (label, value, items, on) =>
  h(
    'div.chips',
    { role: 'group', 'aria-label': label },
    items.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': v === value, onclick: () => on(v) }, l)),
  );
function renderOpts() {
  const t = opt.tool,
    o = [];
  const num = (k, label, min, max) => slider(label, opt[k], min, max, (v) => ((opt[k] = v), overlay()));
  const set = (k) => (v) => {
    opt[k] = v;
    renderOpts();
  };
  if (['brush', 'eraser', 'clone', 'remove'].includes(t)) {
    o.push(num('size', 'Size', 1, 600));
    if (t !== 'remove') o.push(num('hard', 'Hardness', 0, 100), num('opacity', 'Opacity', 1, 100), num('flow', 'Flow', 1, 100));
    if (t === 'remove') o.push(h('p.hint', 'Paint over what should go. It is filled from its surroundings on a new layer.'));
    if (t === 'clone')
      o.push(
        tbtn(pickingSource ? 'Tap the source' : 'Set source', () => ((pickingSource = true), renderOpts())),
        check('Aligned', opt.aligned, set('aligned')),
      );
  }
  if (['rect', 'ellipse', 'lasso', 'wand'].includes(t)) {
    o.push(
      chips(
        'Selection mode',
        opt.mode,
        [
          ['new', 'New'],
          ['add', 'Add'],
          ['sub', 'Take away'],
          ['and', 'Overlap'],
        ],
        set('mode'),
      ),
    );
    if (t === 'wand') o.push(num('tol', 'Tolerance', 0, 255), check('Connected only', opt.contiguous, set('contiguous')));
    else o.push(num('feather', 'Feather', 0, 100));
    o.push(tbtn('Subject', selectSubject, '', 'sparkles'));
    if (doc?.sel) o.push(tbtn('Select menu', (e) => selectMenu(e.currentTarget), '', 'ellipsis'));
  }
  if (t === 'fill')
    o.push(num('tol', 'Tolerance', 0, 255), num('opacity', 'Opacity', 1, 100), check('Connected only', opt.contiguous, set('contiguous')));
  if (t === 'gradient')
    o.push(
      chips(
        'Gradient',
        opt.grad,
        [
          ['fg-bg', 'Color to color'],
          ['fg-clear', 'Color to clear'],
        ],
        set('grad'),
      ),
      num('opacity', 'Opacity', 1, 100),
    );
  if (t === 'shape') {
    o.push(
      chips(
        'Shape',
        opt.shape,
        [
          ['rect', 'Rectangle'],
          ['ellipse', 'Ellipse'],
          ['line', 'Line'],
        ],
        set('shape'),
      ),
    );
    if (opt.shape !== 'line') o.push(check('Fill', opt.fill, set('fill')));
    o.push(num('strokeW', 'Outline', 0, 80));
    if (opt.shape === 'rect') o.push(num('radius', 'Corners', 0, 400));
  }
  if (t === 'text') o.push(h('p.hint', 'Tap the picture to add text, or tap text to edit it.'));
  if (t === 'move')
    o.push(
      tbtn('Flip', () => flip('x'), '', 'flip-horizontal-2'),
      tbtn('Flip up', () => flip('y'), '', 'flip-vertical-2'),
      tbtn('Turn 90°', () => rotateLayer(90), '', 'rotate-cw'),
      h('p.hint', 'Drag to move. Corners resize, the top dot turns.'),
    );
  if (t === 'crop')
    o.push(
      cropBox ? h('b', `${cropBox.w} × ${cropBox.h}`) : h('p.hint', 'Drag over the part to keep.'),
      cropBox && tbtn('Crop', () => reframe(cropBox.w, cropBox.h, -cropBox.x, -cropBox.y, 1, 'Crop'), '.pri', 'check'),
      cropBox && tbtn('Cancel', () => ((cropBox = null), renderOpts(), overlay())),
    );
  if (t === 'picker') o.push(h('p.hint', 'Tap the picture to pick a color.'));
  if (opt.onMask && active()?.mask && ['brush', 'eraser', 'fill', 'gradient'].includes(t)) o.unshift(h('b.mk', 'Painting the mask'));
  opts.replaceChildren(...o.filter(Boolean));
}

function selectMenu(a) {
  menu(a, [
    { label: 'Select all', fn: selectAll, key: 'Ctrl A' },
    { label: 'Deselect', disabled: !doc.sel, fn: deselect, key: 'Ctrl D' },
    { label: 'Invert selection', disabled: !doc.sel, fn: invertSel },
    { label: 'Select subject', icon: 'sparkles', fn: selectSubject },
    { label: "Select layer's pixels", fn: selectLayer },
    '-',
    { label: 'Grow by 4 px', disabled: !doc.sel, fn: () => grow(4) },
    { label: 'Shrink by 4 px', disabled: !doc.sel, fn: () => grow(-4) },
    { label: 'Feather by 8 px', disabled: !doc.sel, fn: () => ((doc.sel = feathered(doc.sel, 8)), commit('Feather')) },
    '-',
    { label: 'Fill with paint color', fn: () => fillSel(opt.fg) },
    { label: 'Fill from surroundings', icon: 'sparkles', disabled: !doc.sel, fn: () => fillAway(copy(doc.sel), 'Content fill') },
    { label: 'Clear pixels', disabled: !doc.sel, fn: clearSel, key: 'Del' },
    { label: 'Copy to new layer', disabled: !doc.sel, fn: layerFromSel },
  ]);
}
function layerFromSel() {
  const c = copy(
      composite(
        {
          w: doc.w,
          h: doc.h,
          layers: active().kind === 'adjust' ? doc.layers : [{ ...active(), opacity: 1, blend: 'source-over', clip: false, visible: true }],
        },
        1,
      ),
    ),
    x = ctx2d(c);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(doc.sel, 0, 0);
  doc.sel = null;
  addLayer(raster('Selection', c), 'Copy to new layer');
}
function mainMenu(a) {
  menu(a, [
    { label: 'New', icon: 'file-plus-2', fn: home },
    { label: 'Open', icon: 'folder-open', fn: () => fileIn.click() },
    { label: 'My designs', icon: 'images', fn: home },
    doc && { label: 'Rename', icon: 'pencil', fn: rename },
    doc && '-',
    doc && { label: 'Image', icon: 'image', fn: () => imageMenu(a) },
    doc && { label: 'Select', icon: 'square-dashed', fn: () => selectMenu(a) },
    doc && { label: 'Layer', icon: 'layers', fn: () => layerMenu(a) },
    doc && { label: 'Adjustments', icon: 'sliders-horizontal', fn: () => adjustMenu(a) },
    doc && { label: 'Filters', icon: 'wand-sparkles', fn: () => filterMenu(a) },
    doc && { label: 'History', icon: 'undo-2', fn: historyDlg },
    doc && '-',
    doc && { label: 'Export', icon: 'share', fn: exportDlg },
    doc && { label: 'Send to photo library', icon: 'images', fn: toPhotos },
  ]);
}
const imageMenu = (a) =>
  menu(a, [
    { label: 'Image size', fn: () => sizeDlg('image') },
    { label: 'Canvas size', fn: () => sizeDlg('canvas') },
    { label: 'Turn 90°', icon: 'rotate-cw', fn: rotateImage },
    { label: 'Crop to selection', disabled: !doc.sel, fn: cropSel },
    { label: 'Flatten', fn: flatten },
  ]);
function cropSel() {
  const a = alphaOf(doc.sel);
  let x0 = doc.w,
    y0 = doc.h,
    x1 = 0,
    y1 = 0;
  for (let y = 0; y < doc.h; y++)
    for (let x = 0; x < doc.w; x++)
      if (a[y * doc.w + x] > 127) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
  if (x1 > x0) reframe(x1 - x0, y1 - y0, -x0, -y0, 1, 'Crop');
}
const adjustMenu = (a) =>
  menu(
    a,
    Object.entries(ADJUST).map(([k, d]) => ({ label: d.name, fn: () => addAdjust(k) })),
  );
const filterMenu = (a) =>
  menu(a, [{ head: 'Filters stay editable' }, ...Object.entries(FILTERS).map(([k, d]) => ({ label: d.name, fn: () => addFilter(k) }))]);
const styleMenu = (a) =>
  menu(
    a,
    Object.entries(STYLES).map(([k, d]) => ({ label: d.name, on: !!active().fx[k], fn: () => addStyle(k) })),
  );
function layerMenu(a) {
  const l = active();
  menu(a, [
    { label: 'Duplicate', icon: 'copy', fn: duplicate, key: 'Ctrl J' },
    { label: 'Delete', icon: 'trash-2', fn: removeLayer },
    { label: 'Rename', icon: 'pencil', fn: () => renameLayer(l) },
    { label: 'Clip to layer below', on: l.clip, disabled: index() === 0, fn: () => ((l.clip = !l.clip), commit('Clipping mask')) },
    '-',
    !l.mask && { label: doc.sel ? 'Mask from selection' : 'Add mask', fn: () => addMask(false) },
    !l.mask && { label: doc.sel ? 'Mask that hides the selection' : 'Add mask that hides all', fn: () => addMask(true) },
    l.mask && { label: 'Turn mask off', on: l.maskOff, fn: () => ((l.maskOff = !l.maskOff), commit('Mask on or off')) },
    l.mask && { label: 'Invert mask', fn: invertMask },
    l.mask && { label: 'Delete mask', fn: () => ((l.mask = null), (opt.onMask = false), commit('Delete mask')) },
    '-',
    l.kind !== 'adjust' && { label: 'Layer style', fn: () => styleMenu(a) },
    (l.kind === 'text' || l.kind === 'shape') && { label: 'Rasterize', fn: rasterize },
    l.kind !== 'adjust' && { label: 'Apply filters and styles to pixels', fn: applyAll },
    { label: 'Merge down', disabled: index() === 0, fn: mergeDown },
    { label: 'Copy all visible to a new layer', fn: mergeVisible },
    { label: 'Flatten picture', fn: flatten },
  ]);
}
function invertMask() {
  const l = active(),
    m = fullMask(),
    x = ctx2d(m);
  x.globalCompositeOperation = 'destination-out';
  x.drawImage(l.mask, l.mx, l.my);
  l.mask = m;
  l.mx = l.my = 0;
  commit('Invert mask');
}
async function renameLayer(l) {
  const n = await promptDlg('Layer name', l.name);
  if (n) {
    l.name = n;
    commit('Rename layer');
  }
}
async function rename() {
  const n = await promptDlg('Design name', doc.name);
  if (n) {
    doc.name = n;
    saveSoon();
    renderTop();
  }
}
function addMenu(a) {
  menu(a, [
    { label: 'Empty layer', icon: 'plus', fn: () => addLayer(raster('Layer ' + (doc.layers.length + 1), blank()), 'New layer') },
    { label: 'Picture from a file', icon: 'image-plus', fn: () => ((placing = true), fileIn.click()) },
    { label: 'Text', icon: 'type', fn: () => textDlg(null, { x: doc.w / 2, y: doc.h / 2 }) },
    { label: 'Adjustment layer', icon: 'sliders-horizontal', fn: () => adjustMenu(a) },
    {
      label: 'Color fill',
      icon: 'paint-bucket',
      fn: () => {
        const c = blank(),
          x = ctx2d(c);
        x.fillStyle = opt.fg;
        x.fillRect(0, 0, doc.w, doc.h);
        addLayer(raster('Color fill', c), 'Color fill');
      },
    },
  ]);
}
function historyDlg() {
  const d = dialog(
    'History',
    h(
      'div.hist',
      hist.list.map((e, i) =>
        h('button', { type: 'button', 'aria-pressed': i === hist.i, onclick: () => (step(i - hist.i), d.close()) }, e.label),
      ),
    ),
  );
}
function textDlg(l, p) {
  const t = l
    ? { ...l.text }
    : {
        value: '',
        font: 'Montserrat',
        size: Math.max(12, Math.round(doc.w / 14)),
        color: opt.fg,
        bold: true,
        italic: false,
        align: 'center',
      };
  const area = h('textarea', { rows: 3, value: t.value, 'aria-label': 'Text', placeholder: 'Type your text' });
  const size = h('input', { type: 'number', min: 4, max: 2000, value: t.size, inputMode: 'numeric' });
  dialog(
    l ? 'Edit text' : 'Add text',
    [
      area,
      field(
        'Font',
        select(
          'Font',
          t.font,
          FONTS.map((f) => [f[0], f[0]]),
          (v) => (t.font = v),
        ),
      ),
      field('Size', size),
      field('Color', h('input.sw', { type: 'color', value: t.color, oninput: (e) => (t.color = e.target.value) })),
      chips2('Align', t, 'align', [
        ['left', 'Left'],
        ['center', 'Center'],
        ['right', 'Right'],
      ]),
      check('Bold', t.bold, (v) => (t.bold = v)),
      check('Italic', t.italic, (v) => (t.italic = v)),
    ],
    [
      { label: 'Cancel' },
      {
        label: l ? 'Save' : 'Add',
        primary: true,
        fn: async () => {
          t.value = area.value;
          t.size = clamp(+size.value || t.size, 4, 2000);
          if (!t.value.trim()) return;
          await loadFont(t.font);
          const target = l || layer('text', '', { text: t, x: p.x, y: p.y });
          target.text = t;
          target.name = t.value.split('\n')[0].slice(0, 30);
          target.c = renderText(target);
          if (l) commit('Edit text');
          else addLayer(target, 'Add text');
        },
      },
    ],
  );
  area.focus();
}
function chips2(label, obj, key, items) {
  const el = chips(label, obj[key], items, (v) => {
    obj[key] = v;
    [...el.children].forEach((b, i) => b.setAttribute('aria-pressed', items[i][0] === v));
  });
  return el;
}

// ---------- side panel ----------
let sheetOpen = false;
function sheet(on = !sheetOpen) {
  sheetOpen = on;
  side.classList.toggle('open', on);
  renderTop();
}
const thumbs = new Map();
function thumb(c, key) {
  const k = key + ':' + cid(c);
  if (thumbs.has(k)) return copy(thumbs.get(k));
  const t = canvas(40, 40),
    s = Math.min(40 / c.width, 40 / c.height);
  ctx2d(t).drawImage(c, (40 - c.width * s) / 2, (40 - c.height * s) / 2, c.width * s, c.height * s);
  thumbs.set(k, t);
  if (thumbs.size > 300) thumbs.delete(thumbs.keys().next().value);
  return copy(t);
}
function row(l) {
  const on = l.id === doc.active;
  const choose = (mask) => {
    doc.active = l.id;
    opt.onMask = mask;
    refresh();
  };
  return h(
    'li' + (on ? '.on' : '') + (l.clip ? '.clip' : ''),
    btn(l.visible ? 'eye' : 'eye-off', l.visible ? 'Hide layer' : 'Show layer', () => ((l.visible = !l.visible), commit('Show or hide'))),
    h(
      'button.th' + (on && !opt.onMask ? '.sel' : ''),
      { type: 'button', 'aria-label': 'Edit ' + l.name, onclick: () => choose(false) },
      l.kind === 'adjust' ? icon('sliders-horizontal', 18) : l.kind === 'text' ? icon('type', 18) : thumb(l.c, l.id),
    ),
    l.mask &&
      h(
        'button.th.m' + (on && opt.onMask ? '.sel' : '') + (l.maskOff ? '.off' : ''),
        { type: 'button', 'aria-label': 'Edit mask', onclick: () => choose(true) },
        thumb(l.mask, l.id + 'm'),
      ),
    h(
      'button.nm',
      { type: 'button', onclick: () => choose(opt.onMask && on), ondblclick: () => renameLayer(l) },
      h('span', l.name),
      (l.filters.length > 0 || Object.keys(l.fx).length > 0) && h('small', 'fx'),
    ),
  );
}
// Settings change the picture while you drag and become one history step when you let go.
const tune = (label, value, min, max, set, name) =>
  slider(
    label,
    value,
    min,
    max,
    (v) => (set(v), draw()),
    () => commit(name),
  );
function curveEditor(a) {
  const c = canvas(240, 240),
    x = ctx2d(c);
  c.className = 'curve';
  const show = () => {
    x.clearRect(0, 0, 240, 240);
    x.strokeStyle = '#3b3b3e';
    for (let i = 1; i < 4; i++) {
      x.strokeRect(i * 60, 0, 0.1, 240);
      x.strokeRect(0, i * 60, 240, 0.1);
    }
    const d = new Uint8ClampedArray(256 * 4).map((_, i) => i >> 2);
    ADJUST.curves.run(d, a);
    x.beginPath();
    x.strokeStyle = '#ededee';
    x.lineWidth = 2;
    for (let i = 0; i < 256; i++) x.lineTo((i / 255) * 240, 240 - (d[i * 4] / 255) * 240);
    x.stroke();
    x.fillStyle = '#ff5a3c';
    for (const [u, v] of a.pts) {
      x.beginPath();
      x.arc(u * 240, 240 - v * 240, 7, 0, 7);
      x.fill();
    }
  };
  let k = -1;
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)];
  };
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId);
    const p = at(e);
    k = a.pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.09);
    if (k < 0) {
      a.pts = [...a.pts, p].sort((m, n) => m[0] - n[0]);
      k = a.pts.indexOf(p);
    }
    move2(e);
  };
  const move2 = (e) => {
    if (k < 0) return;
    const [u, v] = at(e),
      pts = a.pts.map((q) => [...q]);
    const lo = k ? pts[k - 1][0] + 0.02 : 0,
      hi = k < pts.length - 1 ? pts[k + 1][0] - 0.02 : 1;
    pts[k] = [clamp(u, lo, hi), v];
    a.pts = pts;
    show();
    draw();
  };
  c.onpointermove = move2;
  c.onpointerup = () => {
    if (k >= 0) commit('Curves');
    k = -1;
  };
  show();
  return h(
    'div.curvebox',
    c,
    tbtn(
      'Reset curve',
      () => (
        (a.pts = [
          [0, 0],
          [1, 1],
        ]),
        commit('Curves')
      ),
    ),
  );
}
function props(l) {
  const out = [
    h(
      'div.blend',
      select('Blend mode', l.blend, BLENDS, (v) => ((l.blend = v), commit('Blend mode'))),
      tune('Opacity', Math.round(l.opacity * 100), 0, 100, (v) => (l.opacity = v / 100), 'Opacity'),
    ),
  ];
  const section = (title, remove, ...kids) =>
    h('section', h('header', h('h3', title), remove && btn('x', 'Remove ' + title.toLowerCase(), remove)), ...kids);
  const colorIn = (value, set, name) =>
    h('input.sw', {
      type: 'color',
      value,
      'aria-label': name,
      oninput: (e) => (set(e.target.value), draw()),
      onchange: () => commit(name),
    });
  if (l.kind === 'adjust') {
    const d = ADJUST[l.adj.type],
      a = l.adj;
    out.push(
      section(
        d.name,
        null,
        ...d.sliders.map(([k, label, min, max]) => tune(label, a[k], min, max, (v) => (a[k] = v), d.name)),
        a.pts && curveEditor(a),
        a.color &&
          field(
            'Color',
            colorIn(a.color, (v) => (a.color = v), d.name),
          ),
        a.from &&
          field(
            'Dark color',
            colorIn(a.from, (v) => (a.from = v), d.name),
          ),
        a.to &&
          field(
            'Light color',
            colorIn(a.to, (v) => (a.to = v), d.name),
          ),
      ),
    );
  }
  if (l.kind === 'text')
    out.push(
      section(
        'Text',
        null,
        tbtn('Edit text', () => textDlg(l), '', 'pencil'),
      ),
    );
  if (l.kind === 'shape') {
    const s = l.shape,
      redo = () => (l.c = renderShape(l));
    out.push(
      section(
        'Shape',
        null,
        s.fill &&
          field(
            'Fill',
            colorIn(s.fill, (v) => ((s.fill = v), redo()), 'Fill color'),
          ),
        s.stroke &&
          field(
            'Outline',
            colorIn(s.stroke, (v) => ((s.stroke = v), redo()), 'Outline color'),
          ),
        s.stroke && tune('Outline width', s.sw, 1, 80, (v) => ((s.sw = v), redo()), 'Outline width'),
        s.type === 'rect' && tune('Corners', s.radius || 0, 0, 400, (v) => ((s.radius = v), redo()), 'Corners'),
      ),
    );
  }
  l.filters.forEach((f, i) => {
    const d = FILTERS[f.type];
    out.push(
      section(
        d.name,
        () => ((l.filters = l.filters.filter((_, j) => j !== i)), commit('Remove filter')),
        check('On', !f.off, (v) => ((f.off = !v), commit(d.name))),
        ...d.sliders.map(([k, label, min, max]) => tune(label, f.p[k], min, max, (v) => (f.p = { ...f.p, [k]: v }), d.name)),
      ),
    );
  });
  for (const [k, v] of Object.entries(l.fx)) {
    const d = STYLES[k];
    out.push(
      section(
        d.name,
        () => {
          delete l.fx[k];
          commit('Remove style');
        },
        field(
          'Color',
          colorIn(v.color, (c) => (v.color = c), d.name),
        ),
        ...d.sliders.map(([key, label, min, max]) => tune(label, v[key], min, max, (n) => (v[key] = n), d.name)),
      ),
    );
  }
  if (l.kind !== 'adjust')
    out.push(
      h(
        'div.addfx',
        tbtn('Filter', (e) => filterMenu(e.currentTarget), '', 'plus'),
        tbtn('Style', (e) => styleMenu(e.currentTarget), '', 'plus'),
      ),
    );
  return out;
}
function renderSide() {
  if (!doc) return side.replaceChildren();
  const l = active(),
    keep = $('.props', side)?.scrollTop || 0;
  side.replaceChildren(
    h(
      'div.sidehead',
      h('h2', 'Layers'),
      btn('plus', 'Add layer', (e) => addMenu(e.currentTarget)),
      btn('sliders-horizontal', 'Add adjustment layer', (e) => adjustMenu(e.currentTarget)),
      btn('circle-dashed', 'Add mask', () => (active().mask ? toast('This layer already has a mask.') : addMask(false))),
      btn('arrow-up', 'Move layer up', () => moveLayer(1)),
      btn('arrow-down', 'Move layer down', () => moveLayer(-1)),
      btn('copy', 'Duplicate layer', duplicate),
      btn('trash-2', 'Delete layer', removeLayer),
      btn('ellipsis', 'Layer menu', (e) => layerMenu(e.currentTarget)),
    ),
    h('ul.layers', [...doc.layers].reverse().map(row)),
    h('div.props', props(l)),
  );
  $('.props', side).scrollTop = keep;
}
function renderTop() {
  top.replaceChildren(
    btn('menu', 'Menu', (e) => mainMenu(e.currentTarget)),
    h('button.title', { type: 'button', onclick: () => (doc ? rename() : home()) }, doc ? doc.name : 'Design'),
    ...(doc
      ? [
          btn('undo-2', 'Undo', () => step(-1)),
          btn('redo-2', 'Redo', () => step(1)),
          h('button.zl', { id: 'zoom', title: 'Fit to screen', onclick: fit }, Math.round(view.z * 100) + '%'),
          h(
            'button.ib.ly' + (sheetOpen ? '.on' : ''),
            { type: 'button', 'aria-label': 'Layers', 'aria-pressed': sheetOpen, onclick: () => sheet() },
            icon('layers', 20),
          ),
          tbtn('Export', exportDlg, '.pri', 'share'),
        ]
      : []),
  );
}
function refresh() {
  if (!doc) return;
  if (!doc.layers.some((l) => l.id === doc.active)) doc.active = doc.layers.at(-1).id;
  if (opt.onMask && !active().mask) opt.onMask = false;
  forget(doc.layers.map((l) => l.id));
  renderSide();
  renderOpts();
  draw();
}

// ---------- files ----------
function start(d, label = 'Open') {
  doc = d;
  hist = new History(SMALL ? 256e6 : 900e6);
  opt.onMask = false;
  cropBox = null;
  cloneSrc = null;
  doc.active ||= doc.layers.at(-1).id;
  hist.push(doc, label);
  document.body.classList.add('has');
  renderTop();
  renderTools();
  renderSide();
  renderOpts();
  fit();
}
function newDoc(w, h2, bg, name = 'Untitled') {
  const [W, H] = limit(w, h2),
    c = canvas(W, H);
  if (bg) {
    const x = ctx2d(c);
    x.fillStyle = bg;
    x.fillRect(0, 0, W, H);
  }
  start({ id: uid(), name, w: W, h: H, layers: [raster('Background', c)], sel: null }, 'New');
  saveSoon();
}
async function decodeImage(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    // SVG and a few others only load through an image element.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
let placing = false;
async function openBlob(blob, name, place = placing && doc) {
  const j = job('Opening ' + name);
  try {
    if (/\.psd$/i.test(name)) return await openPSD(blob, name);
    const img = await decodeImage(blob),
      [w, h2] = limit(img.width || 1024, img.height || 1024),
      c = canvas(w, h2),
      x = ctx2d(c);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, w, h2);
    const title = name.replace(/\.\w+$/, '');
    if (w < img.width) toast(`Scaled down to ${w} × ${h2}, the most this device can edit.`, 5000);
    if (place && doc) {
      const l = raster(title, c, doc.w / 2, doc.h / 2);
      // Placed pictures are only shown smaller; their pixels stay as they were.
      l.sx = l.sy = Math.min(1, doc.w / w, doc.h / h2);
      addLayer(l, 'Place picture');
      setTool('move');
    } else {
      start({ id: uid(), name: title, w, h: h2, layers: [raster('Background', c)], sel: null });
      saveSoon();
    }
  } catch (e) {
    toast(
      `Could not open ${name}. ${/\.(heic|dng|cr\d|nef|arw|raf)$/i.test(name) ? 'Open camera files in Photo first, then send them here.' : e.message}`,
      7000,
    );
  } finally {
    j.done();
  }
}
const psdLib = async () => {
  await loadScript(new URL('../vendor/ag-psd.js', import.meta.url).href);
  return window.agPsd;
};
const PSD_BLEND = {
  'source-over': 'normal',
  darken: 'darken',
  multiply: 'multiply',
  'color-burn': 'color burn',
  lighten: 'lighten',
  screen: 'screen',
  'color-dodge': 'color dodge',
  lighter: 'linear dodge',
  overlay: 'overlay',
  'soft-light': 'soft light',
  'hard-light': 'hard light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};
const FROM_PSD = Object.fromEntries(Object.entries(PSD_BLEND).map(([a, b]) => [b, a]));
async function openPSD(blob, name) {
  const { readPsd } = await psdLib(),
    psd = readPsd(await blob.arrayBuffer(), { skipThumbnail: true });
  if (psd.width > MAXSIDE || psd.height > MAXSIDE || psd.width * psd.height > MAXAREA)
    throw new Error(`It is ${psd.width} × ${psd.height}, more than this device can edit.`);
  const layers = [];
  let odd = 0;
  const walk = (list, visible, opacity) => {
    for (const p of list || []) {
      if (p.children) {
        walk(p.children, visible && !p.hidden, opacity * (p.opacity ?? 1));
        continue;
      }
      if (p.adjustment || !p.canvas || !p.canvas.width) {
        odd++;
        continue;
      }
      const l = raster(p.name || 'Layer', p.canvas, (p.left || 0) + p.canvas.width / 2, (p.top || 0) + p.canvas.height / 2);
      l.visible = visible && !p.hidden;
      l.opacity = opacity * (p.opacity ?? 1);
      l.blend = FROM_PSD[p.blendMode] || 'source-over';
      if (p.blendMode && !FROM_PSD[p.blendMode] && p.blendMode !== 'pass through') odd++;
      l.clip = !!p.clipping;
      const m = p.mask;
      if (m?.canvas?.width) {
        // PSD masks are grayscale; ours use coverage.
        const full = canvas(psd.width, psd.height),
          x = ctx2d(full, { willReadFrequently: true });
        x.fillStyle = m.defaultColor ? '#fff' : '#000';
        x.fillRect(0, 0, psd.width, psd.height);
        x.drawImage(m.canvas, m.left || 0, m.top || 0);
        const im = x.getImageData(0, 0, psd.width, psd.height);
        for (let i = 0; i < im.data.length; i += 4) im.data[i + 3] = im.data[i];
        x.putImageData(im, 0, 0);
        l.mask = full;
        l.maskOff = !!m.disabled;
      }
      layers.push(l);
    }
  };
  walk(psd.children, true, 1);
  if (!layers.length) {
    if (!psd.canvas) throw new Error('It has no pictures that can be read.');
    layers.push(raster('Background', psd.canvas));
  }
  start({ id: uid(), name: name.replace(/\.psd$/i, ''), w: psd.width, h: psd.height, layers, sel: null });
  saveSoon();
  if (odd) toast('Some Photoshop features in this file, such as adjustments or unusual blend modes, are not carried over.', 8000);
}
async function makePSD() {
  const { writePsd } = await psdLib();
  const children = doc.layers.map((l, i) => {
    let c, mask;
    if (l.kind === 'adjust') {
      // Written as the picture it produces, so it looks the same everywhere.
      c = composite({ w: doc.w, h: doc.h, layers: doc.layers.slice(0, i + 1).map((q, j) => (j === i ? { ...q, visible: true } : q)) }, 1);
    } else {
      c = placed(doc, { ...l, id: 'psd' + l.id, mask: null }, 1);
      if (l.mask) {
        const g = canvas(doc.w, doc.h),
          x = ctx2d(g);
        x.fillStyle = '#000';
        x.fillRect(0, 0, doc.w, doc.h);
        x.drawImage(l.mask, l.mx, l.my);
        mask = { canvas: g, left: 0, top: 0, defaultColor: 0, disabled: l.maskOff };
      }
    }
    return {
      name: l.kind === 'adjust' ? l.name + ' (applied)' : l.name,
      left: 0,
      top: 0,
      canvas: c,
      mask,
      hidden: !l.visible,
      opacity: l.kind === 'adjust' ? 1 : l.opacity,
      blendMode: l.kind === 'adjust' ? 'normal' : PSD_BLEND[l.blend],
      clipping: l.clip,
    };
  });
  return new Blob([writePsd({ width: doc.w, height: doc.h, children, canvas: composite(doc, 1) })], { type: 'image/vnd.adobe.photoshop' });
}
const studio = () => (window.parent !== window ? window.parent.studio : null);
async function saveFile(name, blob) {
  // The hosted page only saves common file types, so a PSD goes out inside a zip there.
  if (/\.psd$/i.test(name) && window.parent.claude?.use) {
    await loadScript(new URL('../vendor/fflate.js', import.meta.url).href);
    blob = new Blob([window.fflate.zipSync({ [name]: new Uint8Array(await blob.arrayBuffer()) })], { type: 'application/zip' });
    name = name.replace(/psd$/i, 'zip');
  }
  if (studio()) return studio().save(name, blob);
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
function exportDlg() {
  const o = { type: 'png', scale: 100, q: 92 };
  dialog(
    'Export',
    [
      field(
        'Format',
        select(
          'Format',
          o.type,
          [
            ['png', 'PNG, keeps transparency'],
            ['jpeg', 'JPEG'],
            ['webp', 'WebP'],
            ['psd', 'PSD, keeps layers'],
          ],
          (v) => (o.type = v),
        ),
      ),
      slider('Size %', o.scale, 10, 100, (v) => (o.scale = v)),
      slider('Quality', o.q, 40, 100, (v) => (o.q = v)),
      h('p.hint', `${doc.w} × ${doc.h} pixels at full size. Size and quality do not apply to PSD.`),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Export',
        primary: true,
        fn: async () => {
          const j = job('Exporting');
          try {
            let blob;
            if (o.type === 'psd') blob = await makePSD();
            else {
              let c = composite(doc, o.scale / 100);
              if (o.type === 'jpeg') {
                const w = canvas(c.width, c.height),
                  x = ctx2d(w);
                x.fillStyle = '#fff';
                x.fillRect(0, 0, w.width, w.height);
                x.drawImage(c, 0, 0);
                c = w;
              }
              blob = await toBlob(c, 'image/' + o.type, o.q / 100);
            }
            const ext = blob.type === 'image/png' ? 'png' : { jpeg: 'jpg', webp: 'webp', psd: 'psd', png: 'png' }[o.type];
            if (await saveFile(`${doc.name}.${ext}`, blob)) toast('Exported.');
          } catch (e) {
            toast('Could not export: ' + e.message, 7000);
          } finally {
            j.done();
          }
        },
      },
    ],
  );
}
async function toPhotos() {
  try {
    const c = composite(doc, 1),
      t = canvas(320, (320 * c.height) / c.width);
    ctx2d(t).drawImage(c, 0, 0, t.width, t.height);
    await shelfPut({
      id: 'design-' + uid(),
      kind: 'image',
      name: doc.name + '.png',
      blob: await toBlob(c, 'image/png'),
      thumb: await toBlob(t, 'image/jpeg', 0.8),
      width: c.width,
      height: c.height,
      duration: null,
      source: 'design',
      createdAt: Date.now(),
    });
    if (studio()) studio().goto('photo');
    else toast('Sent to the photo library.');
  } catch (e) {
    toast('Could not send it: ' + e.message, 6000);
  }
}
// A photo handed over by the Photo workspace.
async function takePhoto() {
  try {
    const l = (await shelfAll()).filter((x) => x.source === 'for-design').sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!l || localStorage.getItem('latent-design-took') === l.id + l.createdAt) return false;
    localStorage.setItem('latent-design-took', l.id + l.createdAt);
    await ready;
    await saveNow();
    await openBlob(l.blob, l.name, false);
    return true;
  } catch {
    return false;
  }
}

// ---------- saving designs on this device ----------
let dbp;
const db = () =>
  (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('latent-design', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
const tx = async (mode, f) => {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction('docs', mode),
      r = f(t.objectStore('docs'));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
const blobs = new WeakMap();
const pack = (c) => c && (blobs.get(c) || (blobs.set(c, toBlob(c, 'image/png')), blobs.get(c)));
let saving = Promise.resolve(),
  pending = false,
  warned = false;
const saveSoon = () => {
  pending = true;
  later();
};
const later = debounce(() => saveNow(), 900);
function saveNow() {
  if (!pending || !doc) return saving;
  pending = false;
  // Take what is there now; layers may change while the pictures are being encoded.
  const d = { ...doc, layers: doc.layers.map((l) => ({ ...l })) };
  return (saving = saving.then(async () => {
    try {
      const layers = [];
      for (const l of d.layers) layers.push({ ...l, c: l.kind === 'raster' ? await pack(l.c) : null, mask: await pack(l.mask) });
      // The preview already on screen makes the thumbnail, so nothing is drawn again.
      const k = 240 / Math.max(comp.width, comp.height),
        small = canvas(comp.width * k, comp.height * k);
      ctx2d(small).drawImage(comp, 0, 0, small.width, small.height);
      await tx('readwrite', (s) =>
        s.put({
          id: d.id,
          name: d.name,
          w: d.w,
          h: d.h,
          active: d.active,
          updated: Date.now(),
          layers,
          thumb: small.toDataURL('image/webp', 0.7),
        }),
      );
    } catch (e) {
      if (!warned) toast('This browser could not save your design. Export it as PSD to keep it.', 8000);
      warned = true;
      console.warn(e);
    }
  }));
}
addEventListener('visibilitychange', () => document.hidden && saveNow());
async function load(rec) {
  const unpack = async (b) => {
    if (!b) return null;
    const i = await createImageBitmap(b),
      c = canvas(i.width, i.height);
    ctx2d(c).drawImage(i, 0, 0);
    blobs.set(c, Promise.resolve(b));
    return c;
  };
  const layers = [];
  for (const l of rec.layers) {
    const o = { ...l, c: await unpack(l.c), mask: await unpack(l.mask) };
    if (o.kind === 'text') {
      await loadFont(o.text.font);
      o.c = renderText(o);
    }
    if (o.kind === 'shape') o.c = renderShape(o);
    layers.push(o);
  }
  start({ id: rec.id, name: rec.name, w: rec.w, h: rec.h, active: rec.active, layers, sel: null });
}
const SIZES = [
  ['Square post', 1080, 1080],
  ['Story', 1080, 1920],
  ['Video thumbnail', 1280, 720],
  ['Full HD', 1920, 1080],
  ['A4 print', 2480, 3508],
  ['Logo', 1000, 1000, true],
];
async function home() {
  await saveNow();
  let docs = [];
  try {
    docs = (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.updated - a.updated);
  } catch {}
  const d = dialog(
    'Designs',
    [
      h(
        'div.go',
        tbtn('Open a picture or PSD', () => (d.close(), fileIn.click()), '.pri', 'folder-open'),
      ),
      h('h3', 'New'),
      h(
        'div.sizes',
        SIZES.map(([n, w, h2, clear]) =>
          h(
            'button',
            { type: 'button', onclick: () => (d.close(), newDoc(w, h2, clear ? null : '#ffffff', n)) },
            h('b', n),
            h('small', `${w} × ${h2}`),
          ),
        ),
      ),
      docs.length > 0 && h('h3', 'Saved on this device'),
      h(
        'div.saved',
        docs.map((r) => {
          const item = h(
            'div',
            h(
              'button.pic',
              { type: 'button', onclick: async () => (d.close(), await load(r)) },
              h('img', { src: r.thumb, alt: '' }),
              h('span', r.name),
            ),
            btn('trash-2', 'Delete ' + r.name, async () => {
              if (!(await confirmDlg('Delete design?', `"${r.name}" will be removed from this device.`))) return;
              await tx('readwrite', (s) => s.delete(r.id));
              item.remove();
              if (doc?.id === r.id) {
                doc = null;
                document.body.classList.remove('has');
                renderTop();
                renderSide();
                renderOpts();
                draw();
              }
            }),
          );
          return item;
        }),
      ),
    ],
    [],
    { wide: true },
  );
}

// ---------- keys, drop, paste ----------
function keys(e) {
  if (e.target.closest?.('input,textarea,select') || $('dialog[open]')) return;
  if (e.code === 'Space') {
    space = true;
    return e.preventDefault();
  }
  const mod = e.ctrlKey || e.metaKey,
    k = e.key.toLowerCase();
  if (mod) {
    const run = {
      z: () => step(e.shiftKey ? 1 : -1),
      y: () => step(1),
      a: selectAll,
      d: deselect,
      j: () => (doc.sel ? layerFromSel() : duplicate()),
      s: () => (saveSoon(), saveNow(), toast('Saved on this device.')),
      e: mergeDown,
      o: () => fileIn.click(),
      0: fit,
      '=': () => zoomAt(1.5),
      '-': () => zoomAt(1 / 1.5),
    }[k];
    if (run && (doc || k === 'o')) {
      e.preventDefault();
      run();
    }
    return;
  }
  if (!doc) return;
  if (k === '[' || k === ']') {
    opt.size = clamp(Math.round(opt.size * (k === ']' ? 1.2 : 1 / 1.2)) + (k === ']' ? 1 : -1), 1, 600);
    renderOpts();
    return overlay();
  }
  if (k === 'x') return swap();
  if (k === 'escape') return cropBox ? ((cropBox = null), renderOpts(), overlay()) : deselect();
  if (k === 'enter' && cropBox) return reframe(cropBox.w, cropBox.h, -cropBox.x, -cropBox.y, 1, 'Crop');
  if (k === 'delete' || k === 'backspace') return doc.sel ? clearSel() : removeLayer();
  if (k.startsWith('arrow') && opt.tool === 'move') {
    const l = active(),
      n = e.shiftKey ? 10 : 1,
      dx = k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0,
      dy = k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0;
    l.x += dx;
    l.y += dy;
    l.mx += dx;
    l.my += dy;
    e.preventDefault();
    return commit('Move');
  }
  const t = TOOLS.find((q) => q[3] === k);
  if (t) setTool(t[0]);
}

// ---------- start ----------
const root = $('#app');
root.replaceChildren(
  top,
  toolBar,
  opts,
  stage,
  side,
  h('div#empty', h('h2', 'Design'), h('p', 'Layers, masks, brushes, text and PSD files.'), tbtn('New or open', home, '.pri', 'plus')),
  fileIn,
);
fileIn.onchange = async () => {
  for (const f of fileIn.files) await openBlob(f, f.name);
  fileIn.value = '';
  placing = false;
};
fileIn.oncancel = () => (placing = false);
overC.addEventListener('pointerdown', down);
overC.addEventListener('pointermove', move);
overC.addEventListener('pointerup', up);
overC.addEventListener('pointercancel', up);
overC.addEventListener('pointerleave', () => {
  if (!drag) {
    cursor = null;
    overlay();
  }
});
overC.addEventListener('contextmenu', (e) => e.preventDefault());
overC.addEventListener(
  'wheel',
  (e) => {
    if (!doc) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), local(e));
    else {
      view.x -= e.shiftKey ? e.deltaY : e.deltaX;
      view.y -= e.shiftKey ? 0 : e.deltaY;
      draw(false);
    }
  },
  { passive: false },
);
addEventListener('keydown', keys);
addEventListener('keyup', (e) => e.code === 'Space' && (space = false));
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  for (const f of e.dataTransfer.files) await openBlob(f, f.name, !!doc && !/\.psd$/i.test(f.name));
});
addEventListener('paste', (e) => {
  const f = [...e.clipboardData.files].find((q) => q.type.startsWith('image/'));
  if (f && !e.target.closest('input,textarea')) openBlob(f, 'Pasted.png', !!doc);
});
let lastW = 0;
new ResizeObserver(() => {
  if (!stage.clientWidth) return;
  if (doc && Math.abs(stage.clientWidth - lastW) > 40) fit();
  else draw(false);
  lastW = stage.clientWidth;
}).observe(stage);
renderTop();
renderTools();
const ready = (async () => {
  try {
    const last = (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.updated - a.updated)[0];
    if (last) await load(last);
  } catch (e) {
    console.warn(e);
  }
})();
// The app shell calls this each time the workspace is shown.
window.studioShown = () => takePhoto();
ready.then(takePhoto);
window.designReady = true;

function EXTRA_ICONS() {
  return {
    lasso: '<path d="M3.704 14.467a10 8 0 1 1 3.115 2.375" /><path d="M7 22a5 5 0 0 1-2-3.994" /><circle cx="5" cy="16" r="2" />',
    circle: '<circle cx="12" cy="12" r="10" />',
    'paint-bucket':
      '<path d="M11 7 6 2" /><path d="M18.992 12H2.041" /><path d="M21.145 18.38A3.34 3.34 0 0 1 20 16.5a3.3 3.3 0 0 1-1.145 1.88c-.575.46-.855 1.02-.855 1.595A2 2 0 0 0 20 22a2 2 0 0 0 2-2.025c0-.58-.285-1.13-.855-1.595" /><path d="m8.5 4.5 2.148-2.148a1.205 1.205 0 0 1 1.704 0l7.296 7.296a1.205 1.205 0 0 1 0 1.704l-7.592 7.592a3.615 3.615 0 0 1-5.112 0l-3.888-3.888a3.615 3.615 0 0 1 0-5.112L5.67 7.33" />',
    hand: '<path d="M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />',
    'lasso-select':
      '<path d="M7 22a5 5 0 0 1-2-4" /><path d="M7 16.93c.96.43 1.96.74 2.99.91" /><path d="M3.34 14A6.8 6.8 0 0 1 2 10c0-4.42 4.48-8 10-8s10 3.58 10 8a7.2 7.2 0 0 1-.33 2" /><circle cx="5" cy="16" r="2" /><path d="M14.33 22h-.09a.35.35 0 0 1-.24-.32v-10a.34.34 0 0 1 .33-.34c.08 0 .15.03.21.08l7.34 6a.33.33 0 0 1-.21.59h-4.49l-2.57 3.85a.35.35 0 0 1-.28.14" />',
    'arrow-up': '<path d="m5 12 7-7 7 7" /><path d="M12 19V5" />',
    'arrow-down': '<path d="M12 5v14" /><path d="m19 12-7 7-7-7" />',
    'file-plus-2':
      '<path d="M11.35 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v5.35" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M14 19h6" /><path d="M17 16v6" />',
    maximize:
      '<path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" />',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />',
    'rotate-cw': '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />',
    merge: '<path d="m8 6 4-4 4 4" /><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22" /><path d="m20 22-5-5" />',
    'scissors-line-dashed':
      '<path d="M5.42 9.42 8 12" /><circle cx="4" cy="8" r="2" /><path d="m14 6-8.58 8.58" /><circle cx="4" cy="16" r="2" /><path d="M10.8 14.8 14 18" /><path d="M16 12h-2" /><path d="M22 12h-2" />',
    'circle-slash-2': '<circle cx="12" cy="12" r="10" /><path d="M22 2 2 22" />',
    'pen-line':
      '<path d="M13 21h8" /><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />',
    shapes:
      '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z" /><rect x="3" y="14" width="7" height="7" rx="1" /><circle cx="17.5" cy="17.5" r="3.5" />',
    'chevron-up': '<path d="m18 15-6-6-6 6" />',
    'link-2': '<path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><line x1="8" x2="16" y1="12" y2="12" />',
    heart:
      '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />',
  };
}
