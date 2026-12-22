// The Color mixer, Point color and Color grading panels.
import { engine } from './core.js';
import { D, G, draw, startPick, endPick } from './stage.js';
import { SLIDER, HUES, HUE_CSS } from './params.js';
import { autoMono } from './color-auto.js';
import { wheelHue } from './recipes.js';
import { hueDir } from './engine.js';
import { lib, saveKV, on } from './store.js';
import { h, btn, tbtn, toast, clamp } from './util.js';

// Set by panels.js, which owns the shared controls: slider, chips, row, sub, P (the recipe being edited), inMask, changed, build, bind, sync.
let ui;
export const connectColor = (o) => (ui = o);

// ---------- range preview ----------
// While it is on, everything the control does not touch is dark gray. n is explained at the viz uniform in shaders.js.
const viz = (n) => {
  D.viz = n ? { n, mask: ui.inMask() ? D.mask.id : null } : null;
};
export const clearViz = () => {
  D.viz = null;
};
const vizOn = (...n) => !!D.viz && n.includes(D.viz.n);
const vizButton = (n) =>
  tbtn(
    'Show range',
    () => {
      viz(vizOn(n) ? 0 : n);
      draw();
      ui.build();
    },
    vizOn(n) ? '.pri' : '',
    'eye',
  );
// Options for a slider that changes a range: the preview shows while it moves, then goes back to how it was.
const peek = (n, done) => {
  let held = null;
  return {
    input: () => {
      if (!held) held = { was: D.viz };
      viz(n);
    },
    done: () => {
      D.viz = held?.was || null;
      held = null;
      draw();
      done();
    },
  };
};

// ---------- mixer ----------
let tab = 'hue',
  band = 0,
  point = 0;
const pressed = (type) => (D.pick?.type === type ? '.pri' : '');

export function mixerUI() {
  const p = ui.P(),
    byColor = lib.settings.mixBy === 'color' && !p.mono;
  if (p.mono) tab = 'bw';
  else if (tab === 'bw') tab = 'hue';
  const kinds = { hue: 'Hue', sat: 'Saturation', lum: 'Luminance' };
  const setTab = (v) => {
    if (v === 'color') lib.settings.mixBy = 'color';
    else {
      if (v !== 'type') tab = v;
      lib.settings.mixBy = 'type';
    }
    saveKV('settings');
    clearViz();
    endPick();
    draw();
    ui.build();
  };
  const swatches = () =>
    h(
      'div.csw',
      HUES.map((n, i) => {
        const b = h('button', {
          type: 'button',
          style: { '--c': HUE_CSS[i] },
          title: n,
          'aria-label': n,
          'aria-pressed': i === band,
          onclick: () => {
            band = i;
            if (D.viz) viz(21 + i);
            draw();
            ui.build();
          },
        });
        ui.bind(() =>
          b.classList.toggle(
            'ed',
            ['hue', 'sat', 'lum'].some((k) => p[k + i]),
          ),
        );
        return b;
      }),
    );
  return [
    !p.mono &&
      ui.chips(
        byColor
          ? [
              ['color', 'By color'],
              ['type', 'By type'],
            ]
          : [...Object.entries(kinds), ['color', 'By color']],
        () => (byColor ? 'color' : tab),
        setTab,
      ),
    byColor
      ? [swatches(), Object.entries(kinds).map(([k, label]) => ui.slider({ ...SLIDER[k + band], label }, ui.P))]
      : HUES.map((n, i) => ui.slider({ ...SLIDER[tab + i], label: n }, ui.P)),
    ui.row(
      tbtn(
        'Drag on photo',
        () => {
          clearViz();
          draw();
          startPick({ type: 'mixer', pre: byColor ? 'sat' : tab }, 'Drag up or down on a color to change it');
        },
        pressed('mixer'),
        'move-vertical',
      ),
      p.mono && !ui.inMask() && tbtn('Auto mix', autoMix, '', 'wand'),
      byColor && vizButton(21 + band),
    ),
    !p.mono && pointUI(p),
  ];
}
function autoMix() {
  const mix = autoMono(engine(), D.s, G.p);
  if (!mix) return toast('This photo has no color to mix.');
  Object.assign(ui.P(), mix);
  draw();
  ui.sync();
  ui.changed('Auto black and white mix', ['mixer']);
}

// ---------- point color ----------
const css = (L, C, H) => `oklch(${clamp(L).toFixed(3)} ${Math.max(0, C).toFixed(3)} ${H.toFixed(1)})`;
const ramp = (f) => `linear-gradient(90deg,${[-1, -0.5, 0, 0.5, 1].map((t) => css(...f(t))).join()})`;
on((t, d) => {
  if (t === 'sections' && d === 'point') point = ui.P().points.length - 1; // just picked: select it
});

function pointUI(p) {
  const list = p.points || [];
  point = clamp(point, 0, Math.max(0, list.length - 1));
  const q = list[point],
    add = tbtn('Pick a color', () => startPick({ type: 'point' }, 'Tap the color you want to change'), pressed('point'), 'pipette');
  if (!q) return [ui.sub('Point color'), ui.row(add)];
  const [L, a, b] = q.lab,
    C = Math.hypot(a, b),
    H = (Math.atan2(b, a) * 180) / Math.PI,
    done = () => ui.changed('Point color', ['mixer']),
    get = () => ui.P().points[point] || q,
    flipped = {
      get v() {
        return -(get().v || 0) || 0;
      },
      set v(x) {
        get().v = -x || 0;
      },
    },
    s = (key, label, min, def, o = {}, obj = get) =>
      ui.slider({ key, label, min, max: 100, step: 1, def, grad: o.grad }, obj, { done, ...o });
  // Only show the fine controls to people who want them.
  const fine = h(
    'details.cfine',
    { open: !!lib.settings.pointFine, ontoggle: (e) => (lib.settings.pointFine = e.target.open) },
    h('summary', 'Fine-tune the range'),
    [
      ['rh', 'Hue range'],
      ['rs', 'Saturation range'],
      ['rl', 'Luminance range'],
    ].map(([k, l]) => s(k, l, 0, 50, peek(point + 1, done))),
  );
  return [
    ui.sub('Point color'),
    h(
      'div.csw',
      list.map((x, i) =>
        h('button', {
          type: 'button',
          style: { '--c': `oklab(${x.lab.join(' ')})` },
          'aria-label': `Point ${i + 1}`,
          'aria-pressed': i === point,
          onclick: () => {
            point = i;
            if (D.viz) viz(i + 1);
            draw();
            ui.build();
          },
        }),
      ),
    ),
    s('h', 'Hue shift', -100, 0, { grad: ramp((t) => [L, Math.max(C, 0.06), H + t * 50]) }),
    s('s', 'Saturation shift', -100, 0, { grad: ramp((t) => [L, C * (1 + t), H]) }),
    s('l', 'Luminance shift', -100, 0, { grad: ramp((t) => [L + t * 0.28, C, H]) }),
    // Stored the other way round: left evens colors out toward the picked one, right spreads them apart.
    s('v', 'Variance', -100, 0, {}, () => flipped),
    s('r', 'Range', 0, 35, peek(point + 1, done)),
    fine,
    ui.row(
      vizButton(point + 1),
      list.length < 8 && add,
      btn('trash-2', 'Delete this point color', () => {
        ui.P().points.splice(point, 1);
        clearViz();
        draw();
        ui.changed('Delete point color', ['mixer']);
        ui.build();
      }),
    ),
  ];
}

// ---------- grading ----------
const ZONES = { gs: 'Shadows', gm: 'Midtones', gh: 'Highlights', gg: 'Global' };
const ZONE_VIZ = { gs: 11, gm: 12, gh: 13 };
const RAIN = 'linear-gradient(90deg,red,#ff0,lime,cyan,blue,#f0f,red)';
let zone = null;

// Pictures of the color disc and hue ring, drawn once per size.
const discs = {};
function disc(R, ring) {
  const key = R + ':' + ring;
  if (discs[key]) return discs[key];
  const S = 440,
    c = h('canvas', { width: S, height: S }),
    x = c.getContext('2d'),
    im = x.createImageData(S, S),
    enc = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const u = i - S / 2,
        v = S / 2 - j,
        r = Math.hypot(u, v),
        inRing = ring && r > ring - 12 && r < ring + 12;
      if (r > R + 1 && !inRing) continue;
      const k = inRing ? 0.13 / r : 0.13 / R,
        L = inRing ? 0.7 : 0.62,
        a = u * k,
        b = v * k,
        l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
        m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
        s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3,
        z = (j * S + i) * 4;
      im.data[z] = enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
      im.data[z + 1] = enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
      im.data[z + 2] = enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
      im.data[z + 3] = 255 * clamp(inRing ? 12 - Math.abs(r - ring) : R + 1 - r);
    }
  x.putImageData(im, 0, 0);
  return (discs[key] = c);
}

// The big wheel has an outer ring that turns only the hue. Dragging the handle never makes it jump.
function wheel(k, label, big) {
  const S = 440,
    R = big ? 168 : 206,
    ring = big ? 202 : 0,
    c = h('canvas.wheel', {
      width: S,
      height: S,
      tabIndex: 0,
      role: 'group',
      'aria-label': label + ' color wheel. Arrow keys change hue and saturation.',
    }),
    x = c.getContext('2d'),
    val = (n) => ui.P()[k + n];
  let grab = null;
  const dot = (px, py, r) => {
    x.beginPath();
    x.arc(px, py, r, 0, 7);
    x.fill();
    x.stroke();
  };
  const handle = () => {
    const [a, b] = hueDir(val('H')),
      s = (val('S') / 100) * R;
    return [a * s, b * s, a, b];
  };
  const paint = () => {
    x.clearRect(0, 0, S, S);
    x.drawImage(disc(R, ring), 0, 0);
    const [u, v, a, b] = handle();
    x.strokeStyle = '#fff';
    x.fillStyle = '#0006';
    x.lineWidth = 5;
    if (val('S')) {
      x.globalAlpha = 0.5;
      x.beginPath();
      x.moveTo(S / 2, S / 2);
      x.lineTo(S / 2 + u, S / 2 - v);
      x.stroke();
      x.globalAlpha = 1;
    }
    dot(S / 2 + u, S / 2 - v, 17);
    if (ring) dot(S / 2 + a * ring, S / 2 - b * ring, 13);
  };
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * S - S / 2, S / 2 - ((e.clientY - r.top) / r.height) * S];
  };
  const put = (H, s) => {
    ui.P()[k + 'H'] = H;
    ui.P()[k + 'S'] = Math.round(clamp(s, 0, 100));
    ui.sync();
    draw(true);
  };
  const move = (e) => {
    let [u, v] = at(e);
    if (grab.ring) return put(wheelHue(u, v), val('S') || 25);
    u += grab.du;
    v += grab.dv;
    const s = (Math.hypot(u, v) / R) * 100;
    if (e.shiftKey) return put(grab.H, s); // Shift keeps the hue
    put(s < 1 ? val('H') : wheelHue(u, v), s < 3 ? 0 : s);
  };
  const finish = (label2) => {
    draw();
    ui.changed(label2, ['grade']);
  };
  c.onpointerdown = (e) => {
    e.preventDefault();
    c.focus({ preventScroll: true });
    c.setPointerCapture(e.pointerId);
    const [u, v] = at(e),
      [a, b] = handle(),
      near = Math.hypot(u - a, v - b) < 52;
    grab = { ring: ring && Math.hypot(u, v) > R + 8, du: near ? a - u : 0, dv: near ? b - v : 0, H: val('H'), near, moved: false };
    if (!near || grab.ring) move(e);
  };
  c.onpointermove = (e) => grab && move(e);
  c.onpointerup = c.onpointercancel = () => {
    if (!grab) return;
    grab = null;
    finish(label + ' color');
  };
  c.ondblclick = () => {
    for (const n of ['S', 'L']) ui.P()[k + n] = 0;
    ui.sync();
    finish('Reset ' + label.toLowerCase());
  };
  c.onkeydown = (e) => {
    const n = e.shiftKey ? 10 : 1,
      d = { ArrowUp: [0, n], ArrowDown: [0, -n], ArrowLeft: [-n, 0], ArrowRight: [n, 0] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    put((val('H') + d[0] + 360) % 360, val('S') + d[1]);
    finish(label + ' color');
  };
  ui.bind(paint);
  paint();
  return h('div.wh', big ? null : h('b', label), c);
}
export function gradeUI() {
  zone ||= D.phone ? 'gs' : 'all'; // one wheel at a time leaves room to scroll on a phone
  const range = ZONE_VIZ[zone];
  return [
    ui.chips(
      [['all', 'All'], ...Object.entries(ZONES)],
      () => zone,
      (v) => {
        zone = v;
        if (D.viz) viz(ZONE_VIZ[v] || 0);
        draw();
        ui.build();
      },
      D.phone ? '.scroll' : '',
    ),
    zone === 'all'
      ? h(
          'div.whs',
          Object.entries(ZONES).map(([k, l]) => h('div', wheel(k, l), ui.slider({ ...SLIDER[k + 'L'], label: 'Lum' }, ui.P))),
        )
      : [
          h('div.wh1', wheel(zone, ZONES[zone], true)),
          Object.entries({ H: 'Hue', S: 'Saturation', L: 'Luminance' }).map(([x, label]) =>
            ui.slider({ ...SLIDER[zone + x], label, grad: x === 'H' ? RAIN : null }, ui.P),
          ),
          range && ui.row(vizButton(range)),
        ],
    ['gBlend', 'gBal'].map((k) =>
      ui.slider(SLIDER[k], ui.P, range ? peek(range, () => ui.changed(SLIDER[k].label, ['grade'])) : undefined),
    ),
  ];
}
