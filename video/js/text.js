// Titles, shapes and captions, drawn with canvas text and handed to the compositor as textures.
import { val, clamp } from './model.js';
export const FONTS = [
  ['Geist', 'geist', '100 900'],
  ['Inter', 'inter', '100 900'],
  ['Montserrat', 'montserrat', '100 900'],
  ['Oswald', 'oswald', '200 700'],
  ['Anton', 'anton', '400'],
  ['Bebas Neue', 'bebas-neue', '400'],
  ['Archivo Black', 'archivo-black', '400'],
  ['Playfair Display', 'playfair-display', '400 900'],
  ['Caveat', 'caveat', '400 700'],
  ['Pacifico', 'pacifico', '400'],
  ['Permanent Marker', 'permanent-marker', '400'],
  ['Space Mono', 'space-mono', '700'],
  ['Press Start 2P', 'press-start-2p', '400'],
];
export const fontSet = new Set(FONTS.map(f => f[0]));
export const loadFonts = () =>
  Promise.all(
    FONTS.map(async ([n, f, w]) => {
      try {
        const x = new FontFace(n, `url(fonts/${f}.woff2)`, { weight: w });
        await x.load();
        document.fonts.add(x);
      } catch (e) {
        fontSet.delete(n);
        console.warn('font', n, e);
      }
    }),
  );
export async function addFont(file) {
  const n = file.name.replace(/\.\w+$/, '').replace(/['"]/g, '');
  const x = new FontFace(n, await file.arrayBuffer());
  await x.load();
  document.fonts.add(x);
  fontSet.add(n);
  return n;
}
export const TITLE = {
  text: 'Title',
  font: 'Geist',
  size: 120,
  weight: 700,
  color: '#ffffff',
  align: 'center',
  ls: 0,
  lh: 1.15,
  w: 0,
  strokeW: 0,
  stroke: '#000000',
  shadow: 40,
  bg: '',
  bgPad: 24,
  bgRound: 12,
  upper: false,
  anim: 'fade',
  animOut: 'fade',
  animD: 0.5,
};
export const TITLES = [
  // starting points, all editable
  ['Main title', { text: 'Main title', size: 150, weight: 800, ls: -2, anim: 'rise' }, 0, 0],
  [
    'Lower third',
    {
      text: 'First Last\nWhat they do',
      size: 56,
      weight: 700,
      align: 'left',
      bg: '#1b1b1ce6',
      bgPad: 26,
      bgRound: 6,
      sub: 0.62,
      anim: 'wipe',
      animOut: 'wipe',
    },
    -520,
    340,
  ],
  ['Condensed poster', { text: 'BIG STATEMENT', font: 'Anton', size: 230, weight: 400, ls: 2, anim: 'words' }, 0, 0],
  ['Serif opener', { text: 'A quiet morning', font: 'Playfair Display', size: 130, weight: 500, anim: 'track' }, 0, 0],
  ['Handwritten note', { text: 'remember this', font: 'Caveat', size: 150, weight: 600, anim: 'type' }, 0, 0],
  [
    'Chapter card',
    { text: 'CHAPTER ONE\nThe beginning', font: 'Oswald', size: 70, weight: 500, ls: 10, sub: 1.5, anim: 'fade' },
    0,
    0,
  ],
  [
    'Social hook',
    {
      text: 'WAIT FOR IT',
      font: 'Archivo Black',
      size: 130,
      weight: 400,
      bg: '#ff5a3c',
      bgPad: 30,
      bgRound: 0,
      shadow: 0,
      anim: 'pop',
    },
    0,
    -260,
  ],
  [
    'Typewriter',
    { text: '06:42, platform nine', font: 'Space Mono', size: 64, weight: 700, align: 'left', anim: 'type' },
    -300,
    380,
  ],
  ['Arcade', { text: 'LEVEL UP', font: 'Press Start 2P', size: 90, weight: 400, strokeW: 10, anim: 'pop' }, 0, 0],
  [
    'End credits',
    {
      text: 'Directed by\nYour name\n\nEdited by\nYour name\n\nMusic\nTrack and artist',
      size: 60,
      weight: 500,
      lh: 1.5,
      anim: 'none',
      animOut: 'none',
      roll: true,
    },
    0,
    0,
  ],
  ['Rectangle', { shape: 'rect', w: 800, h: 160, color: '#ff5a3c', round: 0, anim: 'wipe', animOut: 'wipe' }, 0, 0],
  ['Ellipse', { shape: 'ellipse', w: 400, h: 400, color: '#ffffff', anim: 'pop' }, 0, 0],
  ['Line', { shape: 'rect', w: 900, h: 6, color: '#ffffff', anim: 'wipe', animOut: 'wipe' }, 0, 0],
];
export const ANIMS = [
  ['none', 'None'],
  ['fade', 'Fade'],
  ['rise', 'Rise'],
  ['words', 'Word by word'],
  ['type', 'Typewriter'],
  ['pop', 'Pop'],
  ['wipe', 'Wipe'],
  ['track', 'Letters settle'],
];
export const CAPS = {
  font: 'Montserrat',
  size: 64,
  weight: 800,
  color: '#ffffff',
  hi: '#ffd23c',
  mode: 'word',
  y: 80,
  single: false,
  upper: false,
  strokeW: 8,
  stroke: '#000000',
  bg: '',
  max: 28,
};
export const CAPSTYLES = [
  [
    'Word highlight',
    { mode: 'word', hi: '#ffd23c', bg: '', font: 'Montserrat', weight: 800, strokeW: 8, upper: false, size: 64 },
  ],
  [
    'Box on word',
    { mode: 'box', hi: '#ff5a3c', font: 'Montserrat', weight: 800, strokeW: 0, upper: false, bg: '', size: 64 },
  ],
  [
    'Karaoke fill',
    { mode: 'fill', hi: '#5ad1ff', font: 'Oswald', weight: 700, strokeW: 8, bg: '', upper: true, size: 70 },
  ],
  [
    'One word pop',
    { mode: 'one', hi: '#ffffff', font: 'Anton', weight: 400, strokeW: 12, bg: '', upper: true, size: 120 },
  ],
  [
    'Build up',
    { mode: 'build', hi: '#ffffff', font: 'Inter', weight: 700, strokeW: 0, bg: '#000000b0', upper: false, size: 52 },
  ],
  [
    'Classic subtitle',
    { mode: 'plain', font: 'Inter', weight: 500, strokeW: 0, bg: '#000000a8', upper: false, size: 46 },
  ],
];

const rr = (x, X, Y, W, H, r) => {
  x.beginPath();
  x.roundRect(X, Y, W, H, Math.max(0, Math.min(r, W / 2, H / 2)));
};
const ez = t => 1 - (1 - clamp(t, 0, 1)) ** 3,
  back = t => {
    t = clamp(t, 0, 1);
    const c = 1.7;
    return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
  };
function wrap(x, text, w) {
  const out = [];
  for (const l of text.split('\n')) {
    if (!w) {
      out.push(l);
      continue;
    }
    let cur = '';
    for (const wd of l.split(' ')) {
      const n = cur ? cur + ' ' + wd : wd;
      if (cur && x.measureText(n).width > w) {
        out.push(cur);
        cur = wd;
      } else cur = n;
    }
    out.push(cur);
  }
  return out;
}
export function titleLayout(x, T) {
  // lines with sizes and widths, in sequence pixels
  const f = s => `${T.weight || 400} ${s}px "${T.font}", sans-serif`;
  const txt = T.upper ? T.text.toUpperCase() : T.text;
  let first = true;
  const L = [];
  for (const para of txt.split('\n')) {
    const s = first || !T.sub ? T.size : T.size * T.sub;
    x.font = f(s);
    x.letterSpacing = (T.ls || 0) + 'px';
    for (const l of wrap(x, para, T.w)) L.push({ t: l, s, w: x.measureText(l).width, f: f(s), h: s * (T.lh || 1.15) });
    first = false;
  }
  const W = Math.max(1, ...L.map(l => l.w)),
    H = L.reduce((a, l) => a + l.h, 0);
  return { L, W, H };
}
export function drawTitle(x, c, lt, q, k) {
  const T = { ...TITLE, ...c.text },
    D = c.d / q.fps,
    d = Math.min(T.animD || 0.5, D / 2),
    a = lt / d,
    b = (D - lt) / d;
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, q.w, q.h);
  x.translate(q.w / 2, q.h / 2);
  let al = 1,
    dy = 0,
    sc = 1,
    ls = 0,
    wipe = null;
  const cu = lt < D / 2,
    an = cu ? T.anim : T.animOut,
    p = cu ? a : b;
  if (p < 1) {
    const e = ez(p);
    if (an === 'fade') al = clamp(p, 0, 1);
    if (an === 'rise') {
      al = e;
      dy = (1 - e) * T.size * 0.6 * (cu ? 1 : -1);
    }
    if (an === 'pop') {
      sc = Math.max(0.001, back(p));
      al = clamp(p * 3, 0, 1);
    }
    if (an === 'track') {
      ls = (1 - e) * T.size * 0.25;
      al = e;
    }
    if (an === 'wipe') wipe = e;
    if ((an === 'type' || an === 'words') && !cu) al = clamp(p, 0, 1);
  }
  x.globalAlpha = al;
  x.translate(0, dy);
  x.scale(sc, sc);
  if (T.shape) {
    const w = T.w,
      h = T.h,
      W = wipe == null ? w : w * wipe;
    x.fillStyle = T.color;
    if (T.shape === 'ellipse') {
      x.beginPath();
      x.ellipse(0, 0, W / 2, h / 2, 0, 0, 7);
    } else rr(x, -w / 2, -h / 2, W, h, T.round || 0);
    x.fill();
    if (T.strokeW) {
      x.lineWidth = T.strokeW;
      x.strokeStyle = T.stroke;
      x.stroke();
    }
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    return;
  }
  if (ls) T.ls = (T.ls || 0) + ls;
  const { L, W, H } = titleLayout(x, T);
  const left = T.align === 'left' ? 0 : T.align === 'right' ? -W : -W / 2;
  let y = -H / 2;
  if (T.roll) y = q.h / 2 - (q.h + H) * clamp(lt / D, 0, 1);
  if (wipe != null) {
    x.beginPath();
    const P = T.bg ? T.bgPad : 10;
    x.rect(left - P - 2, -H / 2 - P - 2, (W + 2 * P + 4) * wipe, H + 2 * P + 4);
    x.clip();
  }
  if (T.bg) {
    x.fillStyle = T.bg;
    rr(x, left - T.bgPad, y - T.bgPad * 0.7, W + 2 * T.bgPad, H + T.bgPad * 1.4, T.bgRound);
    x.fill();
  }
  let chars = Infinity,
    words = Infinity;
  const typed = T.anim === 'type',
    tot = L.reduce((n, l) => n + l.t.length, 0),
    nw = L.reduce((n, l) => n + l.t.split(' ').length, 0);
  if (typed) chars = Math.floor(lt / Math.min(0.06, (D * 0.6) / tot));
  const wd = Math.min(0.18, (D * 0.5) / nw);
  let wi = 0;
  x.textBaseline = 'middle';
  x.textAlign = 'left';
  x.lineJoin = 'round';
  for (const l of L) {
    x.font = l.f;
    x.letterSpacing = (T.ls || 0) + 'px';
    const X = T.align === 'left' ? left : T.align === 'right' ? left + W - l.w : -l.w / 2,
      Y = y + l.h / 2;
    const put = (t, X, Y) => {
      if (T.shadow) {
        x.shadowColor = `rgba(0,0,0,${T.shadow / 100})`;
        x.shadowBlur = T.size * 0.12 * k;
        x.shadowOffsetY = T.size * 0.03 * k;
      }
      if (T.strokeW) {
        x.lineWidth = T.strokeW;
        x.strokeStyle = T.stroke;
        x.strokeText(t, X, Y);
        x.shadowColor = 'transparent';
      }
      x.fillStyle = T.color;
      if (T.color2) {
        const g = x.createLinearGradient(0, Y - l.s / 2, 0, Y + l.s / 2);
        g.addColorStop(0, T.color);
        g.addColorStop(1, T.color2);
        x.fillStyle = g;
      }
      x.fillText(t, X, Y);
      x.shadowColor = 'transparent';
    };
    if (typed) {
      if (chars > 0) put(l.t.slice(0, chars), X, Y);
      chars -= l.t.length;
    } else if (T.anim === 'words' && cu) {
      let wx = X;
      for (const w of l.t.split(' ')) {
        const u = (lt - wi++ * wd) / 0.35;
        if (u > 0) {
          x.save();
          x.globalAlpha = al * clamp(u * 2, 0, 1);
          put(w, wx, Y + (1 - ez(u)) * l.s * 0.4);
          x.restore();
        }
        wx += x.measureText(w + ' ').width;
      }
    } else put(l.t, X, Y);
    y += l.h;
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
}
export const capAt = (q, t) => q.caps.items.find(i => t >= i.s && t < i.e);
export function drawCaption(x, q, i, t, w, h) {
  const S = { ...CAPS, ...q.caps.style, ...i.style },
    k = w / q.w,
    u = Math.min(q.w, (q.h * 16) / 9) / 1920,
    vert = q.h > q.w,
    fs = S.size * (vert ? (q.w / 1080) * 1.15 : u);
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, q.w, q.h);
  x.lineJoin = 'round';
  x.textBaseline = 'middle';
  x.textAlign = 'left';
  const up = s => (S.upper ? s.toUpperCase() : s),
    ws = (
      i.words?.length
        ? i.words
        : i.text
            .split(/\s+/)
            .map((w, n, a) => ({
              w,
              s: i.s + ((i.e - i.s) * n) / a.length,
              e: i.s + ((i.e - i.s) * (n + 1)) / a.length,
            }))
    ).map(o => ({ ...o, w: up(o.w) }));
  let act = -1;
  ws.forEach((o, n) => {
    if (t >= o.s - 0.02) act = n;
  });
  let size = fs;
  const setF = () => {
    x.font = `${S.weight} ${size}px "${S.font}", sans-serif`;
    x.letterSpacing = '0px';
  };
  setF();
  const maxW = q.w * 0.86;
  let list = ws;
  if (S.mode === 'one') {
    list = [ws[Math.max(0, act)]];
    act = 0;
  }
  const sp = () => x.measureText(' ').width * 1.15;
  const lay = () => {
    const s = sp(),
      lines = [[]];
    let X = 0;
    for (const o of list) {
      const m = x.measureText(o.w).width,
        l = lines[lines.length - 1];
      if (l.length && X + m > maxW && !S.single) {
        lines.push([]);
        X = 0;
      }
      lines[lines.length - 1].push({ o, X, m });
      X += m + s;
    }
    return lines;
  };
  let lines = lay();
  if (S.single || S.mode === 'one') {
    const l = lines[0],
      W = l[l.length - 1].X + l[l.length - 1].m;
    if (W > maxW) {
      size *= maxW / W;
      setF();
      lines = lay();
    }
  }
  const lh = size * 1.28,
    H = lines.length * lh,
    y0 = clamp((q.h * S.y) / 100 - H / 2, 0, q.h - H);
  let n = 0;
  if (S.bg) {
    const W = Math.max(...lines.map(l => l[l.length - 1].X + l[l.length - 1].m));
    x.fillStyle = S.bg;
    rr(x, q.w / 2 - W / 2 - size * 0.4, y0 - size * 0.15, W + size * 0.8, H + size * 0.3, size * 0.16);
    x.fill();
  }
  lines.forEach((l, li) => {
    const W = l[l.length - 1].X + l[l.length - 1].m,
      X0 = q.w / 2 - W / 2,
      Y = y0 + lh * (li + 0.5);
    for (const { o, X, m } of l) {
      const on = n === act,
        past = n <= act;
      let col = S.color,
        sc = 1;
      if (S.mode === 'build' && !past) {
        n++;
        continue;
      }
      if (S.mode === 'word' && on) col = S.hi;
      if (S.mode === 'one') {
        col = S.hi;
        sc = 0.82 + 0.18 * back((t - o.s) / 0.14);
      }
      if (S.mode === 'word' && on) sc = 1 + 0.07 * Math.sin(clamp((t - o.s) / 0.16, 0, 1) * Math.PI);
      x.save();
      x.translate(X0 + X + m / 2, Y);
      x.scale(sc, sc);
      if (S.mode === 'box' && on) {
        x.fillStyle = S.hi;
        rr(x, -m / 2 - size * 0.14, -size * 0.58, m + size * 0.28, size * 1.14, size * 0.16);
        x.fill();
      }
      if (S.strokeW) {
        x.lineWidth = ((S.strokeW * size) / 64) * 1.4;
        x.strokeStyle = S.stroke;
        x.strokeText(o.w, -m / 2, 0);
      }
      x.fillStyle = col;
      x.fillText(o.w, -m / 2, 0);
      if (S.mode === 'fill' && past) {
        const f = on ? clamp((t - o.s) / Math.max(0.05, o.e - o.s), 0, 1) : 1;
        x.beginPath();
        x.rect(-m / 2, -size, m * f, size * 2);
        x.clip();
        x.fillStyle = S.hi;
        x.fillText(o.w, -m / 2, 0);
      }
      x.restore();
      n++;
    }
  });
  x.setTransform(1, 0, 0, 1, 0, 0);
}
export class TextLayer {
  // keeps one texture per title and redraws only when its picture changes
  constructor(comp) {
    this.comp = comp;
    this.map = new Map();
  }
  canvas(w, h) {
    const c = (this.cv ??= document.createElement('canvas'));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c.getContext('2d', { willReadFrequently: false });
  }
  slot(id, key, w, h, draw) {
    let e = this.map.get(id);
    if (e && e.key === key && e.tex.gen === this.comp.gen) return e;
    const x = this.canvas(w, h);
    draw(x);
    const tex = this.comp.upload(e?.tex, this.cv);
    e = { key, tex };
    this.map.delete(id);
    this.map.set(id, e);
    if (this.map.size > 24) {
      const [k, o] = this.map.entries().next().value;
      this.comp.free(o.tex);
      this.map.delete(k);
    }
    return e;
  }
  title(c, lt, q, k) {
    k = Math.min(1.5, k * Math.max(1, Math.min(2, val(c, 'scale', lt) / 100)));
    const T = { ...TITLE, ...c.text },
      D = c.d / q.fps,
      d = Math.min(T.animD || 0.5, D / 2),
      n = T.text?.length || 1;
    const still =
      !T.roll &&
      lt >
        Math.max(
          d,
          T.anim === 'type' ? Math.min(0.06 * n, D * 0.6) : 0,
          T.anim === 'words' ? Math.min(0.18 * n, D * 0.5) + 0.4 : 0,
        ) &&
      lt < D - d;
    return this.slot(
      c.id,
      JSON.stringify([c.text, c.d, q.w, q.h, k, still ? 0 : lt.toFixed(3)]),
      Math.round(q.w * k),
      Math.round(q.h * k),
      x => drawTitle(x, c, lt, q, k),
    );
  }
  caption(q, t, w, h) {
    const i = capAt(q, t);
    if (!i) return null;
    const m = { ...CAPS, ...q.caps.style, ...i.style }.mode;
    return this.slot('cap', JSON.stringify([i, q.caps.style, q.w, q.h, w, m === 'plain' ? 0 : t.toFixed(3)]), w, h, x =>
      drawCaption(x, q, i, t, w, h),
    );
  }
}
