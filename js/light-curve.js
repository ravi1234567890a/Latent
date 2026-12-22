// The tone curve editor: points you can select, type and nudge, region split handles, and saved curves.
import { D, draw, startPick } from './stage.js';
import { spline, paramCurve } from './engine.js';
import { isLin, lin } from './params.js';
import { h, tbtn, menu, promptDlg, toast, clamp, clone } from './util.js';
import { lib, saveKV } from './store.js';

const COLORS = { l: '#eee', r: '#ff6a60', g: '#5ad47a', b: '#5c97ff', y: '#d6d6a0' };
const CHANNELS = [
  ['l', 'All'],
  ['r', 'Red'],
  ['g', 'Green'],
  ['b', 'Blue'],
  ['y', 'Luma'],
];
const SHAPES = {
  Linear: lin(),
  'Soft contrast': [
    [0, 0],
    [0.25, 0.22],
    [0.75, 0.79],
    [1, 1],
  ],
  'Strong contrast': [
    [0, 0],
    [0.25, 0.17],
    [0.75, 0.84],
    [1, 1],
  ],
  'Lifted blacks': [
    [0, 0.08],
    [0.3, 0.28],
    [1, 1],
  ],
  Fade: [
    [0, 0.1],
    [0.25, 0.25],
    [0.75, 0.76],
    [1, 0.94],
  ],
  Invert: [
    [0, 1],
    [1, 0],
  ],
};
const GAP = 5; // smallest region, in percent
let chan = 'l',
  sel = -1;

// ui: helpers from the panel that owns this section (P, changed, chips, row, bind)
export function curveEditor({ P, changed, chips, row, bind }) {
  const S = 560,
    cv = h('canvas.curve', { width: S, height: S, tabIndex: 0, 'aria-label': 'Tone curve. Arrow keys move the selected point.' });
  let drag = -1;
  const pts = () => P().curves[chan];
  // The region sliders act before the points on the All curve, so points are drawn where they land on the final line.
  const regions = () => (chan === 'l' ? paramCurve(P()) : (v) => v);
  const unregion = (y) => {
    const f = regions();
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      f(m) < y ? (lo = m) : (hi = m);
    }
    return y <= 0 ? 0 : y >= 1 ? 1 : (lo + hi) / 2;
  };
  const inp = (label) => h('input.v', { type: 'text', inputMode: 'numeric', 'aria-label': label });
  const vin = inp('Input'),
    vout = inp('Output'),
    del = tbtn('Delete', () => remove(sel), '', 'trash-2'),
    tip = h('span', 'Tap the line to add a point'),
    io = h('div.cio', h('label', 'Input', vin), h('label', 'Output', vout), del, tip);

  del.setAttribute('aria-label', 'Delete point');

  const paint = () => {
    const x = cv.getContext('2d'),
      c = pts();
    if (sel >= c.length) sel = -1;
    x.clearRect(0, 0, S, S);
    x.strokeStyle = '#ffffff1c';
    x.lineWidth = 2;
    const line = (a, b, c2, d) => {
      x.beginPath();
      x.moveTo(a, b);
      x.lineTo(c2, d);
      x.stroke();
    };
    const cols = chan === 'l' ? [P().pS1 / 100, P().pS2 / 100, P().pS3 / 100] : [0.25, 0.5, 0.75];
    for (const v of cols) line(v * S, 0, v * S, S);
    for (const v of [0.25, 0.5, 0.75]) line(0, v * S, S, v * S);
    if (D.stats) {
      const b = new Float32Array(64),
        o = { r: 0, g: 1, b: 2 }[chan];
      for (let i = 0; i < D.stats.length; i += 4)
        b[(o != null ? D.stats[i + o] : D.stats[i] * 0.3 + D.stats[i + 1] * 0.59 + D.stats[i + 2] * 0.11) >> 2]++;
      const m = Math.max(...b.slice(1, 63)) || 1;
      x.fillStyle = '#ffffff16';
      b.forEach((v, i) => x.fillRect((i * S) / 64, S - Math.min(1, v / m) * S * 0.7, S / 64 + 1, S));
    }
    x.strokeStyle = '#ffffff30';
    line(0, S, S, 0);
    for (const k of chan === 'l' ? ['r', 'g', 'b', 'l'] : [chan]) {
      if (k !== chan && isLin(P().curves[k])) continue;
      const f = spline(P().curves[k]),
        q = k === 'l' ? regions() : (v) => v;
      x.strokeStyle = COLORS[k] + (k === chan ? '' : '88');
      x.lineWidth = k === chan ? 4 : 2;
      x.beginPath();
      for (let i = 0; i <= 256; i++) x.lineTo((i / 256) * S, S - clamp(f(q(i / 256))) * S);
      x.stroke();
    }
    c.forEach((p, i) => {
      const X = unregion(p[0]) * S,
        Y = S - p[1] * S;
      x.fillStyle = i === sel ? '#ff5a3c' : '#fff';
      x.beginPath();
      x.arc(X, Y, i === sel ? 13 : 10, 0, 7);
      x.fill();
      x.strokeStyle = '#0009';
      x.lineWidth = 2;
      x.stroke();
    });
    const p = c[sel];
    for (const el of [vin.parentNode, vout.parentNode]) el.hidden = !p;
    tip.hidden = !!p;
    del.hidden = !(sel > 0 && sel < c.length - 1);
    if (p) {
      if (document.activeElement !== vin) vin.value = Math.round(p[0] * 255);
      if (document.activeElement !== vout) vout.value = Math.round(p[1] * 255);
    }
  };
  const done = (t = 'Curve') => {
    paint();
    draw();
    changed(t, ['curve']);
  };
  const place = (i, x, y) => {
    const c = pts();
    c[i] = [+clamp(x, i ? c[i - 1][0] + 0.01 : 0, i < c.length - 1 ? c[i + 1][0] - 0.01 : 1).toFixed(4), +clamp(y).toFixed(4)];
  };
  const remove = (i) => {
    const c = pts();
    if (i <= 0 || i >= c.length - 1) return;
    c.splice(i, 1);
    sel = -1;
    done('Delete curve point');
  };
  const near = (e) => {
    const r = cv.getBoundingClientRect(),
      R = e.pointerType === 'mouse' ? 14 : 24;
    let best = -1,
      bd = R;
    pts().forEach((p, i) => {
      const d = Math.hypot(r.left + unregion(p[0]) * r.width - e.clientX, r.bottom - p[1] * r.height - e.clientY);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const at = (e) => {
    const r = cv.getBoundingClientRect();
    return [regions()(clamp((e.clientX - r.left) / r.width)), clamp(1 - (e.clientY - r.top) / r.height)];
  };
  let off = [0, 0],
    moved = false,
    fresh = false;
  cv.onpointerdown = (e) => {
    e.preventDefault();
    cv.focus({ preventScroll: true });
    cv.setPointerCapture(e.pointerId);
    const c = pts(),
      [x, y] = at(e);
    moved = false;
    fresh = false;
    sel = near(e);
    if (sel < 0) {
      // Start on the line when the tap is close to it, so adding a point changes nothing until it is dragged.
      const on = spline(c)(x),
        n = [+x.toFixed(4), Math.abs(on - y) * cv.clientHeight < 30 ? on : y];
      c.push(n);
      c.sort((a, b) => a[0] - b[0]);
      sel = c.indexOf(n);
      fresh = true;
    }
    off = [c[sel][0] - x, c[sel][1] - y];
    drag = sel;
    paint();
    if (fresh) draw(true);
  };
  cv.onpointermove = (e) => {
    if (drag < 0) return;
    const c = pts(),
      r = cv.getBoundingClientRect(),
      [x, y] = at(e);
    moved = true;
    if (drag > 0 && drag < c.length - 1 && (e.clientY < r.top - 40 || e.clientY > r.bottom + 40)) {
      c.splice(drag, 1);
      drag = sel = -1;
      fresh = true;
    } else place(drag, x + off[0], y + off[1]);
    paint();
    draw(true);
  };
  cv.onpointerup = cv.onpointercancel = () => {
    if (drag < 0 && !fresh) return;
    drag = -1;
    if (moved || fresh) done();
    fresh = false;
  };
  cv.ondblclick = (e) => {
    const i = near(e);
    if (i > 0) remove(i);
  };
  cv.onkeydown = (e) => {
    const p = pts()[sel],
      k = e.shiftKey ? 10 : 1,
      d = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (e.key === 'Tab' || !p) return;
    if (d) {
      place(sel, p[0] + (d[0] * k) / 255, p[1] + (d[1] * k) / 255);
      done();
    } else if (e.key === 'Delete' || e.key === 'Backspace') remove(sel);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const typed = (el, j) => {
    el.onfocus = () => el.select();
    el.onkeydown = (e) => e.key === 'Enter' && el.blur();
    el.onchange = () => {
      const v = parseFloat(el.value),
        p = pts()[sel];
      if (!p) return;
      if (isFinite(v)) place(sel, j ? p[0] : v / 255, j ? v / 255 : p[1]);
      done();
      el.value = Math.round(pts()[sel][j] * 255);
    };
  };
  typed(vin, 0);
  typed(vout, 1);

  // Region split handles
  const rail = h('div.csplit', { role: 'group', 'aria-label': 'Region splits' });
  const KEYS = ['pS1', 'pS2', 'pS3'];
  const NAMES = ['Shadows to darks', 'Darks to lights', 'Lights to highlights'];
  const setSplit = (i, v) => {
    const p = P();
    p[KEYS[i]] = Math.round(clamp(v, i ? p[KEYS[i - 1]] + GAP : GAP, i < 2 ? p[KEYS[i + 1]] - GAP : 100 - GAP));
  };
  const dots = KEYS.map((k, i) => {
    const b = h('button', { type: 'button', role: 'slider', 'aria-label': NAMES[i], 'aria-valuemin': GAP, 'aria-valuemax': 100 - GAP });
    b.onpointerdown = (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      b.onpointermove = (m) => {
        const r = rail.getBoundingClientRect();
        setSplit(i, ((m.clientX - r.left) / r.width) * 100);
        paintAll();
        draw(true);
      };
    };
    b.onpointerup = b.onpointercancel = () => {
      if (!b.onpointermove) return;
      b.onpointermove = null;
      done('Curve regions');
    };
    b.ondblclick = () => {
      setSplit(i, (i + 1) * 25);
      paintAll();
      done('Curve regions');
    };
    b.onkeydown = (e) => {
      const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      setSplit(i, P()[k] + d * (e.shiftKey ? 5 : 1));
      paintAll();
      done('Curve regions');
    };
    return b;
  });
  rail.append(...dots);
  const paintAll = () => {
    rail.hidden = chan !== 'l';
    dots.forEach((b, i) => {
      b.style.left = P()[KEYS[i]] + '%';
      b.setAttribute('aria-valuenow', P()[KEYS[i]]);
    });
    paint();
  };

  const saved = () => (lib.settings.curves ||= []);
  const use = (c) => {
    P().curves[chan] = clone(c);
    sel = -1;
    done();
  };
  const shapes = (e) => {
    const a = e.currentTarget;
    menu(a, [
      ...Object.entries(SHAPES).map(([label, c]) => ({ label, fn: () => use(c) })),
      saved().length && '-',
      ...saved().map((s) => ({ label: s.name, icon: 'bookmark', fn: () => use(s.c) })),
      '-',
      {
        label: 'Save this curve',
        fn: async () => {
          const name = await promptDlg('Curve name', 'My curve');
          if (!name) return;
          lib.settings.curves = [...saved().filter((s) => s.name !== name), { name, c: clone(pts()) }];
          saveKV('settings');
          toast('Curve saved. Find it under Shape.');
        },
      },
      saved().length && {
        label: 'Remove a saved curve',
        fn: () =>
          menu(
            a,
            saved().map((s) => ({
              label: s.name,
              icon: 'trash-2',
              fn: () => {
                lib.settings.curves = saved().filter((q) => q !== s);
                saveKV('settings');
                toast(`Removed ${s.name}.`);
              },
            })),
          ),
      },
    ]);
  };

  bind(paintAll);
  paintAll();
  return [
    chips(
      CHANNELS,
      () => chan,
      (v) => {
        chan = v;
        sel = -1;
        paintAll();
      },
      '.ch',
    ),
    cv,
    rail,
    io,
    row(
      tbtn('Shape', shapes, '', 'chart-spline'),
      tbtn(
        'Drag on photo',
        () => startPick({ type: 'curve', chan }, 'Drag up or down on the photo'),
        D.pick?.type === 'curve' ? '.pri' : '',
        'move-vertical',
      ),
    ),
  ];
}
// Where a color sits on the input side of a channel's curve. rgb is the color just before the curve, 0 to 1.
export function curveInput(p, k, rgb) {
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2],
    q = paramCurve(p);
  if (k === 'l') return clamp(q(luma(rgb)));
  const l = spline(p.curves.l),
    c = rgb.map((v) => clamp(l(q(v))));
  if (k !== 'y') return c['rgb'.indexOf(k)];
  return clamp(luma(c.map((v, i) => clamp(spline(p.curves['rgb'[i]])(v)))));
}
