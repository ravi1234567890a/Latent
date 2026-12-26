// The document: layers, compositing, adjustments, filters, layer styles and history.
// A layer is a bitmap with a transform that never touches its pixels, so scaling down and back up loses nothing.
import { canvas, clamp, uid } from '../js/util.js';
import { blurMask } from '../js/blur.js';

export const FONTS = [
  ['Geist', 'geist'],
  ['Inter', 'inter'],
  ['Montserrat', 'montserrat'],
  ['Oswald', 'oswald'],
  ['Anton', 'anton'],
  ['Bebas Neue', 'bebas-neue'],
  ['Archivo Black', 'archivo-black'],
  ['Playfair Display', 'playfair-display'],
  ['Pacifico', 'pacifico'],
  ['Caveat', 'caveat'],
  ['Permanent Marker', 'permanent-marker'],
  ['Space Mono', 'space-mono'],
  ['Press Start 2P', 'press-start-2p'],
];
const faces = {};
export function loadFont(name) {
  const f = FONTS.find((x) => x[0] === name);
  if (!f) return Promise.resolve();
  const file = f[1] === 'geist' ? '../fonts/geist-latin-wght-normal.woff2' : `../video/fonts/${f[1]}.woff2`;
  return (faces[name] ||= new FontFace(name, `url(${new URL(file, import.meta.url).href})`, { weight: '100 900' })
    .load()
    .then((x) => document.fonts.add(x))
    .catch(() => delete faces[name]));
}

export const BLENDS = [
  ['source-over', 'Normal'],
  ['darken', 'Darken'],
  ['multiply', 'Multiply'],
  ['color-burn', 'Color burn'],
  ['lighten', 'Lighten'],
  ['screen', 'Screen'],
  ['color-dodge', 'Color dodge'],
  ['lighter', 'Add (linear dodge)'],
  ['overlay', 'Overlay'],
  ['soft-light', 'Soft light'],
  ['hard-light', 'Hard light'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['hue', 'Hue'],
  ['saturation', 'Saturation'],
  ['color', 'Color'],
  ['luminosity', 'Luminosity'],
];

export const ctx2d = (c, o) => c.getContext('2d', o);
export const copy = (src) => {
  const c = canvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
};
// Every canvas gets a number, so caches can tell when pixels changed. Pixels are never edited in place after this.
const ids = new WeakMap();
let serial = 0;
export const cid = (c) => (c ? ids.get(c) || (ids.set(c, ++serial), serial) : 0);

export const layer = (kind, name, props = {}) => ({
  id: uid(),
  kind,
  name,
  visible: true,
  opacity: 1,
  blend: 'source-over',
  clip: false,
  x: 0,
  y: 0,
  sx: 1,
  sy: 1,
  rot: 0,
  c: null,
  mask: null,
  mx: 0,
  my: 0,
  maskOff: false,
  filters: [],
  fx: {},
  ...props,
});
export const raster = (name, c, x = c.width / 2, y = c.height / 2) => layer('raster', name, { c, x, y });
export const matrix = (l) =>
  new DOMMatrix()
    .translate(l.x, l.y)
    .rotate(l.rot)
    .scale(l.sx || 1e-4, l.sy || 1e-4)
    .translate(-l.c.width / 2, -l.c.height / 2);
// Corners in document space.
export const corners = (l) => {
  const m = matrix(l);
  return [
    [0, 0],
    [l.c.width, 0],
    [l.c.width, l.c.height],
    [0, l.c.height],
  ].map(([x, y]) => m.transformPoint({ x, y }));
};

// ---------- text and shapes ----------
export function renderText(l) {
  const t = l.text,
    font = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${t.size}px "${t.font}", sans-serif`,
    lines = (t.value || ' ').split('\n');
  const m = ctx2d(canvas(1, 1));
  m.font = font;
  const lh = t.size * (t.leading || 1.2),
    w = Math.ceil(Math.max(...lines.map((s) => m.measureText(s).width)) + t.size * 0.6),
    h = Math.ceil(lh * lines.length + t.size * 0.3);
  const c = canvas(Math.min(w, 8192), Math.min(h, 8192)),
    x = ctx2d(c);
  x.font = font;
  x.fillStyle = t.color;
  x.textBaseline = 'middle';
  x.textAlign = t.align || 'center';
  const at = { left: t.size * 0.3, center: c.width / 2, right: c.width - t.size * 0.3 }[x.textAlign];
  lines.forEach((s, i) => x.fillText(s, at, t.size * 0.15 + lh * (i + 0.5)));
  return c;
}
export function renderShape(l) {
  const s = l.shape,
    pad = Math.ceil((s.stroke ? s.sw : 0) / 2) + 2,
    w = Math.max(1, s.w),
    h = Math.max(1, s.h);
  const c = canvas(w + pad * 2, h + pad * 2),
    x = ctx2d(c);
  x.translate(pad, pad);
  x.beginPath();
  if (s.type === 'ellipse') x.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 7);
  else if (s.type === 'line') {
    x.moveTo(0, s.flip ? h : 0);
    x.lineTo(w, s.flip ? 0 : h);
  } else if (x.roundRect) x.roundRect(0, 0, w, h, Math.min(s.radius || 0, w / 2, h / 2));
  else x.rect(0, 0, w, h);
  if (s.fill && s.type !== 'line') {
    x.fillStyle = s.fill;
    x.fill();
  }
  if (s.stroke && s.sw) {
    x.strokeStyle = s.stroke;
    x.lineWidth = s.sw;
    x.lineCap = 'round';
    x.stroke();
  }
  return c;
}

// ---------- pixel operations ----------
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const lut = (f) => Uint8ClampedArray.from({ length: 256 }, (_, i) => f(i / 255) * 255);
// Smooth curve through the points, without overshooting between them.
export function curveLut(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]),
    n = p.length,
    d = [],
    m = [];
  for (let i = 0; i < n - 1; i++) d[i] = (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1e-6);
  for (let i = 0; i < n; i++) m[i] = i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  return lut((v) => {
    if (v <= p[0][0]) return p[0][1];
    if (v >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (v > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0],
      t = (v - p[i][0]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  });
}

// Each adjustment: its sliders [key, label, min, max, default] and a function that changes RGBA data in place.
const perLut = (d, r, g = r, b = r) => {
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r[d[i]];
    d[i + 1] = g[d[i + 1]];
    d[i + 2] = b[d[i + 2]];
  }
};
export const ADJUST = {
  bright: {
    name: 'Brightness and contrast',
    sliders: [
      ['b', 'Brightness', -100, 100, 0],
      ['k', 'Contrast', -100, 100, 0],
    ],
    run: (d, p) =>
      perLut(
        d,
        lut((v) => (v + p.b / 250 - 0.5) * (p.k >= 0 ? 1 + p.k / 60 : 1 + p.k / 110) + 0.5),
      ),
  },
  levels: {
    name: 'Levels',
    sliders: [
      ['lo', 'Black point', 0, 253, 0],
      ['g', 'Midtones', -100, 100, 0],
      ['hi', 'White point', 2, 255, 255],
      ['olo', 'Output black', 0, 255, 0],
      ['ohi', 'Output white', 0, 255, 255],
    ],
    run: (d, p) =>
      perLut(
        d,
        lut((v) => {
          const t = clamp((v * 255 - p.lo) / Math.max(1, p.hi - p.lo)) ** (2 ** (-p.g / 50));
          return (p.olo + t * (p.ohi - p.olo)) / 255;
        }),
      ),
  },
  curves: {
    name: 'Curves',
    sliders: [],
    extra: {
      pts: [
        [0, 0],
        [1, 1],
      ],
    },
    run: (d, p) => perLut(d, curveLut(p.pts)),
  },
  exposure: {
    name: 'Exposure',
    sliders: [
      ['ev', 'Exposure', -300, 300, 0],
      ['g', 'Gamma', -100, 100, 0],
    ],
    run: (d, p) =>
      perLut(
        d,
        lut((v) => clamp((v ** 2.2 * 2 ** (p.ev / 100)) ** (1 / 2.2)) ** (2 ** (-p.g / 100))),
      ),
  },
  huesat: {
    name: 'Hue and saturation',
    sliders: [
      ['h', 'Hue', -180, 180, 0],
      ['s', 'Saturation', -100, 100, 0],
      ['l', 'Lightness', -100, 100, 0],
    ],
    run(d, p) {
      const a = (p.h * Math.PI) / 180,
        c = Math.cos(a),
        s = Math.sin(a),
        k = 1 + p.s / 100,
        l = p.l / 100;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i],
          g = d[i + 1],
          b = d[i + 2],
          Y = lum(r, g, b);
        let u = -0.1146 * r - 0.3854 * g + 0.5 * b,
          v = 0.5 * r - 0.4542 * g - 0.0458 * b;
        [u, v] = [(u * c - v * s) * k, (u * s + v * c) * k];
        let R = Y + 1.5748 * v,
          G = Y - 0.1873 * u - 0.4681 * v,
          B = Y + 1.8556 * u;
        if (l > 0) {
          R += (255 - R) * l;
          G += (255 - G) * l;
          B += (255 - B) * l;
        } else if (l < 0) {
          R *= 1 + l;
          G *= 1 + l;
          B *= 1 + l;
        }
        d[i] = R;
        d[i + 1] = G;
        d[i + 2] = B;
      }
    },
  },
  vibrance: {
    name: 'Vibrance',
    sliders: [
      ['v', 'Vibrance', -100, 100, 30],
      ['s', 'Saturation', -100, 100, 0],
    ],
    run(d, p) {
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i],
          g = d[i + 1],
          b = d[i + 2],
          mx = Math.max(r, g, b),
          sat = (mx - Math.min(r, g, b)) / (mx || 1),
          k = 1 + p.s / 100 + (p.v / 100) * (1 - sat),
          Y = lum(r, g, b);
        d[i] = Y + (r - Y) * k;
        d[i + 1] = Y + (g - Y) * k;
        d[i + 2] = Y + (b - Y) * k;
      }
    },
  },
  balance: {
    name: 'Color balance',
    sliders: [
      ['r', 'Cyan to red', -100, 100, 0],
      ['g', 'Magenta to green', -100, 100, 0],
      ['b', 'Yellow to blue', -100, 100, 0],
    ],
    run: (d, p) => perLut(d, ...['r', 'g', 'b'].map((k) => lut((v) => v + (p[k] / 250) * 4 * v * (1 - v)))),
  },
  bw: {
    name: 'Black and white',
    sliders: [
      ['r', 'Reds', -100, 200, 30],
      ['g', 'Greens', -100, 200, 59],
      ['b', 'Blues', -100, 200, 11],
    ],
    run(d, p) {
      for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = (d[i] * p.r + d[i + 1] * p.g + d[i + 2] * p.b) / 100;
    },
  },
  photo: {
    name: 'Photo filter',
    sliders: [['a', 'Density', 0, 100, 25]],
    extra: { color: '#ec8a00' },
    run(d, p) {
      const c = hex(p.color),
        a = p.a / 100;
      for (let i = 0; i < d.length; i += 4) {
        const Y = lum(d[i], d[i + 1], d[i + 2]),
          r = d[i] * (1 - a + (a * c[0]) / 255),
          g = d[i + 1] * (1 - a + (a * c[1]) / 255),
          b = d[i + 2] * (1 - a + (a * c[2]) / 255),
          k = Y / (lum(r, g, b) || 1); // keep the brightness
        d[i] = r * k;
        d[i + 1] = g * k;
        d[i + 2] = b * k;
      }
    },
  },
  gradmap: {
    name: 'Gradient map',
    sliders: [],
    extra: { from: '#1b1446', to: '#ffd9a0' },
    run(d, p) {
      const a = hex(p.from),
        b = hex(p.to);
      for (let i = 0; i < d.length; i += 4) {
        const t = lum(d[i], d[i + 1], d[i + 2]) / 255;
        for (let c = 0; c < 3; c++) d[i + c] = a[c] + (b[c] - a[c]) * t;
      }
    },
  },
  invert: {
    name: 'Invert',
    sliders: [],
    run: (d) =>
      perLut(
        d,
        lut((v) => 1 - v),
      ),
  },
  posterize: {
    name: 'Posterize',
    sliders: [['n', 'Levels', 2, 32, 4]],
    run: (d, p) =>
      perLut(
        d,
        lut((v) => Math.round(v * (p.n - 1)) / (p.n - 1)),
      ),
  },
  threshold: {
    name: 'Threshold',
    sliders: [['t', 'Threshold', 1, 255, 128]],
    run(d, p) {
      for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lum(d[i], d[i + 1], d[i + 2]) >= p.t ? 255 : 0;
    },
  },
};
export const defaultsFor = (def) => ({ ...Object.fromEntries(def.sliders.map((s) => [s[0], s[4]])), ...structuredClone(def.extra || {}) });

// Blur of all four channels, on colors weighted by alpha so clear pixels do not darken the edges.
// `clampEdges` keeps a picture that reaches the border solid there instead of fading out.
function blurRGBA(x, w, h, sigma, clampEdges) {
  const im = x.getImageData(0, 0, w, h),
    d = im.data,
    n = w * h,
    a = new Uint8Array(n),
    ch = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3];
  const A = blurMask(a, w, h, sigma);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) ch[i] = (d[i * 4 + c] * a[i]) / 255;
    const b = blurMask(ch, w, h, sigma);
    for (let i = 0; i < n; i++) d[i * 4 + c] = A[i] ? (b[i] * 255) / A[i] : 0;
  }
  const edge = clampEdges && blurMask(new Uint8Array(n).fill(255), w, h, sigma);
  for (let i = 0; i < n; i++) d[i * 4 + 3] = edge ? (A[i] * 255) / (edge[i] || 255) : A[i];
  x.putImageData(im, 0, 0);
}
// Smart filters: kept as settings on the layer and applied when drawing. `s` is the preview scale.
export const FILTERS = {
  blur: {
    name: 'Gaussian blur',
    sliders: [['r', 'Radius', 0, 100, 6]],
    run: (c, p, s) => blurRGBA(ctx2d(c), c.width, c.height, p.r * s, true),
  },
  motion: {
    name: 'Motion blur',
    sliders: [
      ['d', 'Distance', 1, 200, 30],
      ['a', 'Angle', -90, 90, 0],
    ],
    run(c, p, s) {
      const src = copy(c),
        x = ctx2d(c),
        len = p.d * s,
        n = Math.max(2, Math.min(64, Math.round(len))),
        a = (p.a * Math.PI) / 180;
      x.clearRect(0, 0, c.width, c.height);
      // A running average: each copy is weighed so that all end up equal.
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1) - 0.5) * len;
        x.globalAlpha = 1 / (i + 1);
        x.drawImage(src, Math.cos(a) * t, -Math.sin(a) * t);
      }
      x.globalAlpha = 1;
    },
  },
  sharpen: {
    name: 'Sharpen',
    sliders: [
      ['a', 'Amount', 0, 300, 80],
      ['r', 'Radius', 1, 20, 2],
    ],
    run(c, p, s) {
      const x = ctx2d(c),
        soft = copy(c);
      blurRGBA(ctx2d(soft), c.width, c.height, p.r * s, true);
      const o = x.getImageData(0, 0, c.width, c.height),
        b = ctx2d(soft).getImageData(0, 0, c.width, c.height).data,
        d = o.data;
      for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] += ((d[i + j] - b[i + j]) * p.a) / 100;
      x.putImageData(o, 0, 0);
    },
  },
  noise: {
    name: 'Add noise',
    sliders: [['a', 'Amount', 0, 100, 15]],
    run(c, p) {
      const x = ctx2d(c),
        o = x.getImageData(0, 0, c.width, c.height),
        d = o.data;
      let q = 12345; // the same grain every time the layer is drawn
      for (let i = 0; i < d.length; i += 4) {
        q = (q * 1103515245 + 12345) >>> 0;
        const n = (((q >>> 16) & 255) / 255 - 0.5) * p.a * 2.2;
        d[i] += n;
        d[i + 1] += n;
        d[i + 2] += n;
      }
      x.putImageData(o, 0, 0);
    },
  },
  pixelate: {
    name: 'Pixelate',
    sliders: [['n', 'Cell size', 2, 100, 12]],
    run(c, p, s) {
      const k = Math.max(1, p.n * s),
        t = canvas(c.width / k, c.height / k),
        x = ctx2d(c);
      ctx2d(t).drawImage(c, 0, 0, t.width, t.height);
      x.clearRect(0, 0, c.width, c.height);
      x.imageSmoothingEnabled = false;
      x.drawImage(t, 0, 0, c.width, c.height);
      x.imageSmoothingEnabled = true;
    },
  },
  edges: {
    name: 'Find edges',
    sliders: [],
    run(c) {
      const x = ctx2d(c),
        W = c.width,
        H = c.height,
        o = x.getImageData(0, 0, W, H),
        d = o.data,
        g = Float32Array.from({ length: W * H }, (_, i) => lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
      for (let y = 0; y < H; y++)
        for (let X = 0; X < W; X++) {
          const i = y * W + X,
            gx = g[i + (X < W - 1 ? 1 : 0)] - g[i - (X ? 1 : 0)],
            gy = g[i + (y < H - 1 ? W : 0)] - g[i - (y ? W : 0)];
          d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255 - Math.hypot(gx, gy) * 3;
        }
      x.putImageData(o, 0, 0);
    },
  },
};

export const STYLES = {
  shadow: {
    name: 'Drop shadow',
    def: { color: '#000000', a: 60, dx: 8, dy: 12, blur: 12 },
    sliders: [
      ['a', 'Opacity', 0, 100],
      ['dx', 'Offset across', -200, 200],
      ['dy', 'Offset down', -200, 200],
      ['blur', 'Softness', 0, 100],
    ],
  },
  glow: {
    name: 'Outer glow',
    def: { color: '#ffe08a', a: 80, blur: 20 },
    sliders: [
      ['a', 'Opacity', 0, 100],
      ['blur', 'Size', 1, 100],
    ],
  },
  stroke: { name: 'Stroke', def: { color: '#ffffff', size: 6 }, sliders: [['size', 'Width', 1, 60]] },
  fill: { name: 'Color overlay', def: { color: '#ff5a3c', a: 100 }, sliders: [['a', 'Opacity', 0, 100]] },
};
// The shape of a layer in one flat color.
function tint(src, color) {
  const c = copy(src),
    x = ctx2d(c);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}
function styled(img, fx, s) {
  if (!fx.shadow && !fx.glow && !fx.stroke && !fx.fill) return img;
  const out = canvas(img.width, img.height),
    x = ctx2d(out);
  const soft = (f, dx, dy, size) => {
    const t = canvas(img.width, img.height),
      tx = ctx2d(t);
    tx.drawImage(tint(img, f.color), dx, dy);
    blurRGBA(tx, t.width, t.height, size);
    x.globalAlpha = f.a / 100;
    x.drawImage(t, 0, 0);
    x.globalAlpha = 1;
  };
  if (fx.shadow) soft(fx.shadow, fx.shadow.dx * s, fx.shadow.dy * s, (fx.shadow.blur * s) / 2);
  if (fx.glow) soft(fx.glow, 0, 0, (fx.glow.blur * s) / 2);
  if (fx.stroke) {
    const t = tint(img, fx.stroke.color),
      r = fx.stroke.size * s,
      n = Math.max(12, Math.min(72, Math.round(r * 4)));
    for (let i = 0; i < n; i++) x.drawImage(t, Math.cos((i / n) * 2 * Math.PI) * r, Math.sin((i / n) * 2 * Math.PI) * r);
  }
  x.drawImage(img, 0, 0);
  if (fx.fill) {
    x.globalAlpha = fx.fill.a / 100;
    x.drawImage(tint(img, fx.fill.color), 0, 0);
    x.globalAlpha = 1;
  }
  return out;
}

// ---------- compositing ----------
// One layer on a canvas the size of the document times `s`, with its filters, mask and styles.
// `live` is a brush stroke still being drawn: {canvas (document sized), erase, alpha, onMask}.
const cache = new Map();
// Lets go of drawings kept for layers that are gone, including the full size ones made for export.
export const forget = (keep) => {
  for (const k of cache.keys()) if (!keep.includes(k)) cache.delete(k);
};
export function placed(doc, l, s, live) {
  const W = Math.max(1, Math.round(doc.w * s)),
    H = Math.max(1, Math.round(doc.h * s));
  const key =
    !live && JSON.stringify([cid(l.c), l.x, l.y, l.sx, l.sy, l.rot, l.filters, l.fx, l.maskOff ? 0 : cid(l.mask), l.mx, l.my, W, H]);
  const hit = key && cache.get(l.id);
  if (hit?.key === key) return hit.c;
  let c = canvas(W, H);
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  if (l.c) {
    x.setTransform(new DOMMatrix().scale(W / doc.w, H / doc.h).multiply(matrix(l)));
    x.drawImage(l.c, 0, 0);
    x.resetTransform();
  }
  const stroke = (cx, alphaOp) => {
    cx.globalAlpha = live.alpha;
    cx.globalCompositeOperation = alphaOp;
    cx.drawImage(live.canvas, 0, 0, W, H);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };
  if (live && !live.onMask) stroke(x, live.erase ? 'destination-out' : 'source-over');
  for (const f of l.filters) if (!f.off) FILTERS[f.type].run(c, f.p, W / doc.w);
  let mask = l.maskOff ? null : l.mask;
  if (mask) {
    const m = canvas(W, H),
      mx = ctx2d(m);
    mx.drawImage(mask, (l.mx * W) / doc.w, (l.my * H) / doc.h, W, H);
    if (live?.onMask) stroke(mx, live.erase ? 'destination-out' : 'source-over');
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(m, 0, 0);
    x.globalCompositeOperation = 'source-over';
  }
  c = styled(c, l.fx, W / doc.w);
  if (key) cache.set(l.id, { key, c });
  return c;
}

function adjust(out, doc, l, s, live) {
  const W = out.width,
    H = out.height,
    x = ctx2d(out),
    before = x.getImageData(0, 0, W, H),
    after = new ImageData(new Uint8ClampedArray(before.data), W, H);
  ADJUST[l.adj.type].run(after.data, l.adj);
  let weight = null;
  if ((l.mask && !l.maskOff) || live) {
    const m = canvas(W, H),
      mx = ctx2d(m);
    if (l.mask && !l.maskOff) mx.drawImage(l.mask, (l.mx * W) / doc.w, (l.my * H) / doc.h, W, H);
    else {
      mx.fillRect(0, 0, W, H);
    }
    if (live) {
      mx.globalAlpha = live.alpha;
      mx.globalCompositeOperation = live.erase ? 'destination-out' : 'source-over';
      mx.drawImage(live.canvas, 0, 0, W, H);
    }
    weight = mx.getImageData(0, 0, W, H).data;
  }
  const a = after.data,
    b = before.data;
  if (weight) for (let i = 3; i < a.length; i += 4) a[i] = (b[i] * weight[i]) / 255;
  const top = canvas(W, H);
  ctx2d(top).putImageData(after, 0, 0);
  if (l.blend === 'source-over') {
    // Mix old and new, so half transparent pixels do not get more solid.
    const k = l.opacity;
    for (let i = 0; i < b.length; i += 4) {
      const t = weight ? (k * weight[i + 3]) / 255 : k;
      for (let c = 0; c < 3; c++) b[i + c] += (after.data[i + c] - b[i + c]) * t;
    }
    x.putImageData(before, 0, 0);
  } else {
    x.globalAlpha = l.opacity;
    x.globalCompositeOperation = l.blend;
    x.drawImage(top, 0, 0);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
  }
}

// The whole picture at scale `s`. `upto` stops before that layer index.
export function composite(doc, s = 1, { live, upto = doc.layers.length, out } = {}) {
  const W = Math.max(1, Math.round(doc.w * s)),
    H = Math.max(1, Math.round(doc.h * s));
  out ||= canvas(W, H);
  if (out.width !== W || out.height !== H) {
    out.width = W;
    out.height = H;
  }
  const x = ctx2d(out, { willReadFrequently: true });
  x.clearRect(0, 0, W, H);
  const liveFor = (l) => (live?.id === l.id ? live : null);
  for (let i = 0; i < upto; i++) {
    const l = doc.layers[i];
    // Layers clipped to this one are drawn inside its shape.
    let j = i + 1;
    while (j < upto && doc.layers[j].clip) j++;
    const clipped = doc.layers.slice(i + 1, j);
    if (l.visible) {
      if (l.kind === 'adjust') adjust(out, doc, l, s, liveFor(l));
      else {
        let img = placed(doc, l, s, liveFor(l));
        if (clipped.length) {
          const g = copy(img),
            gx = ctx2d(g);
          for (const k of clipped) {
            if (!k.visible) continue;
            if (k.kind === 'adjust') {
              adjust(g, doc, k, s, liveFor(k));
              continue;
            }
            gx.globalAlpha = k.opacity;
            // Normal stays inside the base shape; other modes are cut to it afterwards.
            gx.globalCompositeOperation = k.blend === 'source-over' ? 'source-atop' : k.blend;
            gx.drawImage(placed(doc, k, s, liveFor(k)), 0, 0);
            gx.globalAlpha = 1;
            if (k.blend !== 'source-over') {
              gx.globalCompositeOperation = 'destination-in';
              gx.drawImage(img, 0, 0);
            }
          }
          img = g;
        }
        x.globalAlpha = l.opacity;
        x.globalCompositeOperation = l.blend;
        x.drawImage(img, 0, 0);
        x.globalAlpha = 1;
        x.globalCompositeOperation = 'source-over';
      }
    }
    i = j - 1;
  }
  return out;
}

// ---------- history ----------
// Layers are copied shallowly: canvases are shared until a tool replaces one.
const shot = (doc) => ({
  w: doc.w,
  h: doc.h,
  active: doc.active,
  sel: doc.sel,
  layers: doc.layers.map((l) => ({
    ...l,
    filters: structuredClone(l.filters),
    fx: structuredClone(l.fx),
    adj: l.adj && structuredClone(l.adj),
    text: l.text && { ...l.text },
    shape: l.shape && { ...l.shape },
  })),
});
export class History {
  constructor(limit) {
    this.limit = limit; // bytes of pixels
    this.list = [];
    this.i = -1;
  }
  push(doc, label) {
    this.list.length = this.i + 1;
    this.list.push({ label, s: shot(doc) });
    this.i++;
    while (this.list.length > 2 && (this.bytes() > this.limit || this.list.length > 60)) {
      this.list.shift();
      this.i--;
    }
  }
  bytes() {
    const seen = new Set();
    let n = 0;
    for (const e of this.list)
      for (const c of [e.s.sel, ...e.s.layers.flatMap((l) => [l.c, l.mask])])
        if (c && !seen.has(c)) {
          seen.add(c);
          n += c.width * c.height * 4;
        }
    return n;
  }
  go(doc, i) {
    if (i < 0 || i >= this.list.length) return false;
    this.i = i;
    Object.assign(doc, shot(this.list[i].s));
    return true;
  }
}
