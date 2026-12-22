// The editing panels. The same code serves the desktop sidebar and the phone sheet; CSS decides how much is visible at once.
import { app, engine, commit, hist, goStep, undo, redo, snapshot, dropSnap, applyTo, ensureLook, AI, bmpKey, virtualCopy } from './core.js';
import {
  D,
  draw,
  refresh,
  overlay,
  setAngle,
  setRatio,
  rotate90,
  flip,
  startPick,
  endPick,
  setBusy,
  scopeTo,
  scope,
  beforeP,
} from './stage.js';
import {
  SECTIONS,
  SLIDER,
  KEY_SECTION,
  MASK_SECTIONS,
  MASK_KEYS_SKIP,
  HUES,
  HUE_CSS,
  GROUPS,
  defaults,
  maskDefaults,
  complete,
  effective,
  pick,
  merge,
  changedGroups,
  isLin,
  lin,
  mixRecipe,
} from './params.js';
import { autoTone, autoWB, matchLook, BUILTIN, ADAPTIVE, parsePreset, parseCube, toXMP, wheelHue } from './recipes.js';
import { spline, paramCurve, hueDir } from './engine.js';
import { stampPreset, isOldLight, updateLight } from './light-tone.js';
import { h, icon, btn, tbtn, toast, dialog, promptDlg, confirmDlg, menu, clamp, clone, uid, loadJSON, canvas, sleep, $ } from './util.js';
import { lib, saveKV, emit, on } from './store.js';
import { cvRun, solveUpright } from './merge.js';
import { findSpots } from './heal.js';

let host,
  body,
  binds = [];
const P = () => (D.tool === 'masks' && D.mask ? D.mask.p : D.rec.p);
const inMask = () => D.tool === 'masks' && !!D.mask;
export const TOOLS = [
  ['edit', 'Edit', 'sliders-horizontal'],
  ['presets', 'Presets', 'swatch-book'],
  ['crop', 'Crop', 'crop'],
  ['retouch', 'Retouch', 'bandage'],
  ['masks', 'Masks', 'circle-dashed'],
  ['quick', 'Quick', 'wand-sparkles'],
  ['history', 'History', 'history'],
  ['info', 'Info', 'info'],
];
export function mountPanels(el) {
  host = el;
  on((t, d) => {
    if (app.view !== 'develop') return;
    if (t === 'recipe' && d === D.rec) {
      if (D.mask) {
        D.mask = d.p.masks.find((m) => m.id === D.mask.id) || null;
        D.comp = null;
      }
      build();
      refresh();
    } else if (t === 'values') sync();
    else if (['masks', 'heals', 'sections', 'guides', 'pick', 'brush'].includes(t)) build();
    else if (t === 'crop') sync();
    else if (t === 'hist' && D.tool === 'history') build();
    else if (t === 'ready' && D.tool === 'presets') previews();
  });
}
const sync = () => binds.forEach((f) => f());
export const changed = async (label, groups) => {
  await commit(D.rec, label, { quiet: true });
  emit('edited', D.rec);
  if (app.autoSync && app.sel.size > 1) {
    const g = groups || changedGroups(D.rec.p).filter((x) => !['crop', 'heals', 'masks'].includes(x));
    const part = pick(D.rec.p, g);
    await applyTo(
      [...app.sel]
        .filter((i) => i !== D.rec.id)
        .map((i) => lib.photos.get(i))
        .filter(Boolean),
      (p) => merge(p, part),
      'Auto sync',
    );
  }
};

// ---------- slider ----------
export function slider(def, obj, opt = {}) {
  const { key, label, min, max, step, grad } = def,
    d = opt.def ?? def.def;
  const val = h('input.v', { type: 'text', inputMode: 'decimal', 'aria-label': label + ' value' }),
    r = h('input', { type: 'range', min, max, step, 'aria-label': label }),
    row = h(
      'label.sl' + (grad ? '.g' : '') + (min < 0 ? '.bi' : ''),
      { data: { k: key }, style: grad ? { '--gr': grad } : null },
      h('span', label),
      val,
      r,
    );
  const fmt = (v) => (step < 0.1 ? (+v).toFixed(2) : step < 1 ? (+v).toFixed(1) : Math.round(v));
  const show = () => {
    const v = obj()[key] ?? d;
    if (document.activeElement !== val) val.value = (min < 0 && v > 0 ? '+' : '') + fmt(v);
    r.value = v;
    const a = ((v - min) / (max - min)) * 100,
      z = min < 0 ? (-min / (max - min)) * 100 : 0;
    r.style.setProperty('--a', Math.min(a, z) + '%');
    r.style.setProperty('--b', Math.max(a, z) + '%');
    row.classList.toggle('on', v !== d);
  };
  const set = (v, fin) => {
    obj()[key] = v;
    show();
    opt.input?.(v);
    if (opt.live !== false) draw(!fin);
    if (fin) (opt.done || (() => changed(label, [KEY_SECTION[key]].filter(Boolean))))();
  };
  r.oninput = () => set(+r.value);
  r.onchange = () => set(+r.value, true);
  r.ondblclick = () => set(d, true);
  row.firstChild.ondblclick = (e) => {
    e.preventDefault();
    set(d, true);
  };
  val.onfocus = () => val.select();
  val.onkeydown = (e) => {
    if (e.key === 'Enter') val.blur();
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      set(clamp((obj()[key] ?? d) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1), min, max), true);
      val.value = fmt(obj()[key]);
    }
  };
  val.onchange = () => {
    const v = parseFloat(val.value.replace(',', '.'));
    if (isFinite(v)) set(clamp(v, min, max), true);
    show();
  };
  binds.push(show);
  show();
  return row;
}
const sl = (k, o) => slider(SLIDER[k], P, o);
const chips = (items, get, set, cls = '') => {
  const el = h(
    'div.chips' + cls,
    items.map(([v, l, ic]) =>
      h(
        'button',
        {
          type: 'button',
          data: { v },
          onclick: () => {
            set(v);
            up();
          },
        },
        ic && icon(ic, 16),
        l,
      ),
    ),
  );
  const up = () => [...el.children].forEach((b) => b.setAttribute('aria-pressed', String(get()) === b.dataset.v));
  binds.push(up);
  up();
  return el;
};
const toggle = (label, get, set) => {
  const i = h('input', { type: 'checkbox', role: 'switch', onchange: () => set(i.checked) });
  const f = () => {
    i.checked = !!get();
  };
  binds.push(f);
  f();
  return h('label.tg', h('span', label), i);
};
const hint = (t) => h('p.hint', t);
const row = (...k) => h('div.row', k);
const sub = (t) => h('h4', t);

// ---------- section bodies ----------
const openSecs = new Set(['light', 'color']);
const reset = (s) => {
  const d = defaults(),
    p = P();
  for (const k of GROUPS[s].keys) p[k] = clone(d[k]);
  delete p.amt[s];
  delete p.off[s];
  draw();
  changed('Reset ' + SECTIONS[s].label.toLowerCase(), [s]);
  build();
};
const BODY = {
  light: () => [
    !inMask() && oldLightNote(),
    row(
      tbtn('Auto', auto, '', 'wand'),
      !inMask() &&
        tbtn(
          'Clipping',
          () => {
            D.clip = !D.clip;
            draw();
          },
          '',
          'triangle-alert',
        ),
    ),
    SECTIONS.light.sliders.map((s) => sl(s.key)),
    !inMask() &&
      (D.s?.headroom > 1.05
        ? hint('This photo holds highlight detail beyond normal white. Export it as an HDR JPEG to show it on HDR screens.')
        : null),
  ],
  color: () => [
    row(
      tbtn(
        'Auto',
        () => {
          Object.assign(P(), autoWB(D.s));
          draw();
          changed('Auto white balance', ['color']);
          sync();
        },
        '',
        'wand',
      ),
      tbtn(
        'Pick gray',
        () => startPick({ type: 'wb' }, 'Tap something that should be neutral gray'),
        D.pick?.type === 'wb' ? '.pri' : '',
        'pipette',
      ),
      !inMask() &&
        tbtn(
          P().mono ? 'B&W on' : 'B&W',
          () => {
            P().mono = !P().mono;
            draw();
            changed('Black and white', ['look']);
            build();
          },
          P().mono ? '.pri' : '',
          'contrast',
        ),
    ),
    !inMask() && wbPresets(),
    SECTIONS.color.sliders.map((s) => sl(s.key)),
    inMask() && [
      slider({ key: 'tintH', label: 'Tint color hue', min: 0, max: 360, step: 1, def: 0, grad: RAIN }, P),
      slider({ key: 'tintS', label: 'Tint strength', min: 0, max: 100, step: 1, def: 0 }, P),
    ],
    lookRow(),
  ],
  curve: () => [curveUI(), sub('Regions'), SECTIONS.curve.sliders.map((s) => sl(s.key))],
  mixer: mixerUI,
  grade: gradeUI,
  effects: () => {
    const k = SECTIONS.effects.sliders.filter((s) => !inMask() || !MASK_KEYS_SKIP.has(s.key)).map((s) => s.key);
    return inMask()
      ? k.map((x) => sl(x))
      : [
          k.slice(0, 3).map((x) => sl(x)),
          sub('Vignette'),
          k.slice(3, 8).map((x) => sl(x)),
          sub('Film grain'),
          k.slice(8).map((x) => sl(x)),
        ];
  },
  glow: () => [SECTIONS.glow.sliders.map((s) => sl(s.key))],
  blur: () => [
    sl('lbAmount', {
      done: async () => {
        await refresh();
        changed('Lens blur', ['blur']);
      },
    }),
    chips(
      [
        ['round', 'Round'],
        ['blades', 'Blades'],
        ['ring', 'Ring'],
        ['anamorphic', 'Oval'],
      ],
      () => P().bokeh,
      (v) => {
        P().bokeh = v;
        draw();
        changed('Bokeh', ['blur']);
      },
    ),
    row(
      tbtn(
        'Tap to focus',
        async () => {
          if (!P().lbAmount) P().lbAmount = 50;
          await refresh();
          startPick({ type: 'focus' }, 'Tap what should be sharp');
        },
        D.pick?.type === 'focus' ? '.pri' : '',
        'focus',
      ),
      tbtn('Focus on subject', focusSubject, '', 'user'),
    ),
    ['lbFocus', 'lbRange', 'lbBoost', 'lbCat'].map((k) => sl(k)),
  ],
  detail: () =>
    inMask()
      ? [sl('sharp')]
      : [
          ['sharp', 'sharpR', 'sharpD', 'sharpM'].map((k) => sl(k)),
          sub('Noise reduction'),
          toggle(
            'Deep denoise',
            () => P().deepNR,
            (v) => {
              P().deepNR = v;
              if (v && !P().nr) {
                P().nr = 45;
                P().cnr = Math.max(P().cnr, 40);
              }
              sync();
              draw();
              changed('Deep denoise', ['detail']);
            },
          ),
          hint('Deep denoise compares patches across the photo. It is slower and keeps more detail.'),
          ['nr', 'nrD', 'cnr', 'moire'].map((k) => sl(k)),
          row(tbtn('Enlarge with AI', () => emit('upscale'), '', 'maximize-2')),
        ],
  optics: () => {
    const nm = D.s?.lens?.name;
    return [
      toggle(
        'Lens profile correction',
        () => P().lensOn,
        (v) => {
          P().lensOn = v;
          draw();
          changed('Lens profile', ['optics']);
        },
      ),
      h('div.kv', h('span', 'Profile'), h('b', nm || 'None matched')),
      row(
        tbtn('Choose lens', pickLens, '', 'search'),
        P().lens &&
          tbtn('Automatic', () => {
            P().lens = null;
            refresh().then(build);
            changed('Lens profile', ['optics']);
          }),
      ),
      SECTIONS.optics.sliders.map((s) => sl(s.key)),
    ];
  },
  geometry: () => [
    h(
      'div.chips',
      [
        ['auto', 'Auto'],
        ['level', 'Level'],
        ['vertical', 'Vertical'],
        ['full', 'Full'],
        ['guided', 'Guided'],
        ['off', 'Off'],
      ].map(([k, l]) => h('button', { onclick: () => upright(k), 'aria-pressed': k === 'guided' && !!D.pick?.guides }, l)),
    ),
    D.pick?.guides && hint('Draw two to four lines along edges that should be straight up or level.'),
    SECTIONS.geometry.sliders.map((s) => sl(s.key)),
    toggle(
      'Crop away empty edges',
      () => D.keepCrop !== false,
      (v) => {
        D.keepCrop = v;
        if (v) fitCrop();
      },
    ),
  ],
  calib: () => [SECTIONS.calib.sliders.map((s) => sl(s.key))],
};
const RAIN = 'linear-gradient(90deg,red,#ff0,lime,cyan,blue,#f0f,red)';
const WB = {
  'As shot': [0, 0],
  Daylight: [6, 2],
  Cloudy: [16, 3],
  Shade: [26, 4],
  Tungsten: [-58, -4],
  Fluorescent: [-30, 12],
  Flash: [10, 0],
};
const wbPresets = () => {
  const s = h(
    'select',
    {
      'aria-label': 'White balance',
      onchange: () => {
        if (WB[s.value]) {
          [P().temp, P().tint] = WB[s.value];
          draw();
          sync();
          changed('White balance', ['color']);
        }
      },
    },
    h('option', 'Custom'),
    Object.keys(WB).map((k) => h('option', k)),
  );
  const f = () => {
    s.value = Object.keys(WB).find((k) => WB[k][0] === P().temp && WB[k][1] === P().tint) || 'Custom';
  };
  binds.push(f);
  f();
  return h('label.sel', h('span', 'White balance'), s);
};
const oldLightNote = () =>
  isOldLight(D.rec.p) && [
    hint(
      'This photo was edited with the earlier light controls and still looks the same. Updating gives smoother tones and may shift the look a little.',
    ),
    row(
      tbtn('Update light controls', () => {
        updateLight(D.rec.p);
        draw();
        changed('Update light controls', ['light', 'curve']);
        build();
      }),
    ),
  ];
async function auto() {
  const p = P();
  if (inMask()) {
    toast('Auto works on the whole photo.');
    return;
  }
  Object.assign(p, autoTone(D.s));
  draw();
  sync();
  changed('Auto light', ['light', 'color']);
}
const lookName = (id) => lib.looks?.find((l) => l.id === id)?.name || lib.luts.find((l) => l.id === id)?.name;
const lookRow = () => [
  h(
    'button.lookb',
    {
      onclick: () => {
        if (inMask()) return lookMenu();
        D.pcat = 'Looks';
        setTool('presets');
      },
    },
    h('span', 'Look'),
    h('b', P().look ? lookName(P().look) : 'None'),
    icon('chevron-right', 16),
  ),
  P().look &&
    slider({ key: 'lookAmt', label: 'Look strength', min: 0, max: 200, step: 1, def: 100 }, P, {
      done: () => changed('Look strength', ['look']),
    }),
];
async function lookMenu() {
  await looks();
  const b = h(
    'div.list',
    [{ id: null, name: 'None' }, ...lib.looks].map((l) =>
      h(
        'button',
        {
          onclick: async () => {
            P().look = l.id;
            await ensureLook(P());
            draw();
            changed('Look');
            $('dialog').close();
            build();
          },
        },
        l.name,
      ),
    ),
  );
  dialog('Look for this mask', b);
}
export const looks = async () => (lib.looks ||= await loadJSON('data/luts.json'));

// --- curve
let chan = 'l';
function curveUI() {
  const N = 256,
    cv = h('canvas.curve', { width: 560, height: 560, tabIndex: 0, 'aria-label': 'Tone curve' });
  const COL = { l: '#eee', r: '#ff6a60', g: '#5ad47a', b: '#5c97ff', y: '#d6d6a0' };
  let drag = -1;
  const pts = () => P().curves[chan];
  const paint = () => {
    const x = cv.getContext('2d'),
      S = 560;
    x.clearRect(0, 0, S, S);
    x.strokeStyle = '#ffffff1c';
    x.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      x.beginPath();
      x.moveTo((S * i) / 4, 0);
      x.lineTo((S * i) / 4, S);
      x.moveTo(0, (S * i) / 4);
      x.lineTo(S, (S * i) / 4);
      x.stroke();
    }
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
    x.beginPath();
    x.moveTo(0, S);
    x.lineTo(S, 0);
    x.stroke();
    for (const c of chan === 'l' ? ['r', 'g', 'b', 'l'] : [chan]) {
      if (c !== chan && isLin(P().curves[c])) continue;
      const f = spline(P().curves[c]),
        q = c === 'l' ? paramCurve(P()) : (v) => v;
      x.strokeStyle = COL[c] + (c === chan ? '' : '88');
      x.lineWidth = c === chan ? 4 : 2;
      x.beginPath();
      for (let i = 0; i <= N; i++) {
        const v = clamp(f(q(i / N)));
        i ? x.lineTo((i / N) * S, S - v * S) : x.moveTo(0, S - v * S);
      }
      x.stroke();
    }
    pts().forEach((p, i) => {
      x.fillStyle = i === drag ? '#ff5a3c' : '#fff';
      x.beginPath();
      x.arc(p[0] * S, S - p[1] * S, 9, 0, 7);
      x.fill();
    });
  };
  const at = (e) => {
    const r = cv.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)];
  };
  cv.onpointerdown = (e) => {
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    const [x, y] = at(e),
      c = pts();
    let i = c.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 0.07);
    if (i < 0) {
      const n = [x, spline(c)(x)];
      if (Math.abs(n[1] - y) > 0.16) n[1] = y;
      c.push(n);
      c.sort((a, b) => a[0] - b[0]);
      i = c.indexOf(n);
    }
    drag = i;
    paint();
  };
  cv.onpointermove = (e) => {
    if (drag < 0) return;
    const [x, y] = at(e),
      c = pts(),
      n = c.length;
    const r = cv.getBoundingClientRect(),
      out = e.clientY < r.top - 40 || e.clientY > r.bottom + 40;
    if (out && drag > 0 && drag < n - 1) {
      c.splice(drag, 1);
      drag = -1;
    } else {
      c[drag][1] = +y.toFixed(3);
      c[drag][0] = +clamp(x, drag ? c[drag - 1][0] + 0.01 : 0, drag < n - 1 ? c[drag + 1][0] - 0.01 : 1).toFixed(3);
    }
    paint();
    draw(true);
  };
  cv.onpointerup = () => {
    if (drag < 0 && !pts()) return;
    drag = -1;
    paint();
    draw();
    changed('Curve', ['curve']);
  };
  cv.ondblclick = (e) => {
    const [x, y] = at(e),
      c = pts(),
      i = c.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 0.07);
    if (i > 0 && i < c.length - 1) {
      c.splice(i, 1);
      paint();
      draw();
      changed('Curve', ['curve']);
    }
  };
  binds.push(paint);
  paint();
  const SH = {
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
  return [
    chips(
      [
        ['l', 'All'],
        ['r', 'Red'],
        ['g', 'Green'],
        ['b', 'Blue'],
        ['y', 'Luma'],
      ],
      () => chan,
      (v) => {
        chan = v;
        paint();
      },
      '.ch',
    ),
    cv,
    row(
      tbtn(
        'Shape',
        (e) =>
          menu(
            e.currentTarget,
            Object.entries(SH).map(([k, v]) => ({
              label: k,
              fn: () => {
                P().curves[chan] = clone(v);
                paint();
                draw();
                changed('Curve', ['curve']);
              },
            })),
          ),
        '',
        'chart-spline',
      ),
      !inMask() &&
        tbtn(
          'Drag on photo',
          () => {
            chan = 'l';
            startPick({ type: 'curve' }, 'Drag up or down on the photo');
          },
          D.pick?.type === 'curve' ? '.pri' : '',
          'move-vertical',
        ),
    ),
  ];
}
// --- mixer + point colour
let mxTab = 'hue',
  mxBand = 0;
function mixerUI() {
  const p = P();
  if (p.mono) mxTab = 'bw';
  else if (mxTab === 'bw') mxTab = 'hue';
  const byColor = lib.settings.mixBy === 'color';
  const list =
    byColor && !p.mono
      ? [
          h(
            'div.sw',
            HUES.map((n, i) =>
              h('button', {
                style: { background: HUE_CSS[i] },
                title: n,
                'aria-label': n,
                'aria-pressed': i === mxBand,
                onclick: () => {
                  mxBand = i;
                  build();
                },
              }),
            ),
          ),
          ['hue', 'sat', 'lum'].map((k) =>
            slider({ ...SLIDER[k + mxBand], label: { hue: 'Hue', sat: 'Saturation', lum: 'Luminance' }[k] }, P),
          ),
        ]
      : HUES.map((n, i) => slider({ ...SLIDER[mxTab + i], label: n }, P));
  const pts = p.points.map((q, i) =>
    h(
      'details.pt',
      { open: i === p.points.length - 1 },
      h(
        'summary',
        h('i', { style: { background: labCss(q.lab) } }),
        `Point ${i + 1}`,
        btn('trash-2', 'Delete point', (e) => {
          e.preventDefault();
          p.points.splice(i, 1);
          draw();
          changed('Delete point color', ['mixer']);
          build();
        }),
      ),
      [
        ['h', 'Hue shift', -100],
        ['s', 'Saturation shift', -100],
        ['l', 'Luminance shift', -100],
        ['v', 'Variance', -100],
        ['r', 'Range', 0],
      ].map(([k, l, mn]) =>
        slider({ key: k, label: l, min: mn, max: 100, step: 1, def: k === 'r' ? 35 : 0 }, () => p.points[i] || q, {
          done: () => changed('Point color', ['mixer']),
        }),
      ),
    ),
  );
  return [
    !p.mono &&
      chips(
        byColor
          ? [
              ['color', 'By color'],
              ['type', 'By type'],
            ]
          : [
              ['hue', 'Hue'],
              ['sat', 'Saturation'],
              ['lum', 'Luminance'],
              ['color', 'By color'],
            ],
        () => (byColor ? 'color' : mxTab),
        (v) => {
          if (v === 'color') lib.settings.mixBy = 'color';
          else {
            if (v !== 'type') mxTab = v;
            lib.settings.mixBy = 'type';
          }
          saveKV('settings');
          endPick();
          build();
        },
      ),
    list,
    row(
      tbtn(
        'Drag on photo',
        () => startPick({ type: 'mixer', pre: byColor && !p.mono ? 'sat' : mxTab }, 'Drag on a color to change it'),
        D.pick?.type === 'mixer' ? '.pri' : '',
        'move-vertical',
      ),
    ),
    sub('Point color'),
    pts,
    row(
      tbtn(
        'Pick a color',
        () => startPick({ type: 'point' }, 'Tap the color you want to change'),
        D.pick?.type === 'point' ? '.pri' : '',
        'pipette',
      ),
    ),
  ];
}
const labCss = ([L, a, b]) => `oklab(${L} ${a} ${b})`;
// --- grading
let gTab = 'all';
function wheel(k, label) {
  const c = h('canvas.wheel', { width: 220, height: 220, tabIndex: 0, 'aria-label': label + ' color' }),
    p = P,
    R = 104;
  const paint = () => {
    const x = c.getContext('2d');
    x.clearRect(0, 0, 220, 220);
    if (!wheel.im) {
      const t = canvas(220, 220),
        y = t.getContext('2d'),
        o = y.createImageData(220, 220);
      for (let j = 0; j < 220; j++)
        for (let i = 0; i < 220; i++) {
          const u = i - 110,
            v = 110 - j,
            r = Math.hypot(u, v);
          if (r > R + 1) continue;
          const a = (u / R) * 0.13,
            b = (v / R) * 0.13,
            q = [0.62, a, b],
            l = (q[0] + 0.3963377774 * a + 0.2158037573 * b) ** 3,
            m = (q[0] - 0.1055613458 * a - 0.0638541728 * b) ** 3,
            s = (q[0] - 0.0894841775 * a - 1.291485548 * b) ** 3,
            e = (v2) => 255 * (v2 <= 0.0031308 ? 12.92 * v2 : 1.055 * v2 ** (1 / 2.4) - 0.055),
            z = (j * 220 + i) * 4;
          o.data[z] = e(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
          o.data[z + 1] = e(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
          o.data[z + 2] = e(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
          o.data[z + 3] = 255 * clamp(R + 1 - r);
        }
      y.putImageData(o, 0, 0);
      wheel.im = t;
    }
    x.drawImage(wheel.im, 0, 0);
    const [a, b] = hueDir(p()[k + 'H']),
      s = (p()[k + 'S'] / 100) * R;
    x.strokeStyle = '#fff';
    x.fillStyle = '#0006';
    x.lineWidth = 3;
    x.beginPath();
    x.arc(110 + a * s, 110 - b * s, 9, 0, 7);
    x.fill();
    x.stroke();
  };
  const set = (e) => {
    const r = c.getBoundingClientRect(),
      u = ((e.clientX - r.left) / r.width) * 220 - 110,
      v = 110 - ((e.clientY - r.top) / r.height) * 220;
    p()[k + 'H'] = wheelHue(u, v);
    p()[k + 'S'] = Math.round(clamp(Math.hypot(u, v) / R) * 100);
    paint();
    sync();
    draw(true);
  };
  c.onpointerdown = (e) => {
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    c.onpointermove = set;
    set(e);
  };
  c.onpointerup = () => {
    c.onpointermove = null;
    draw();
    changed(label + ' tint', ['grade']);
  };
  c.ondblclick = () => {
    p()[k + 'S'] = p()[k + 'L'] = 0;
    paint();
    sync();
    draw();
    changed('Reset ' + label, ['grade']);
  };
  binds.push(paint);
  paint();
  return h('div.wh', h('b', label), c);
}
function gradeUI() {
  const W = { gs: 'Shadows', gm: 'Midtones', gh: 'Highlights', gg: 'Global' };
  return [
    chips(
      [['all', 'All'], ...Object.entries(W)],
      () => gTab,
      (v) => {
        gTab = v;
        build();
      },
    ),
    gTab === 'all'
      ? h(
          'div.whs',
          Object.entries(W).map(([k, l]) => h('div', wheel(k, l), slider({ ...SLIDER[k + 'L'], label: 'Lum' }, P))),
        )
      : [
          h('div.wh1', wheel(gTab, W[gTab])),
          ['H', 'S', 'L'].map((x) =>
            slider({ ...SLIDER[gTab + x], label: { H: 'Hue', S: 'Saturation', L: 'Luminance' }[x], grad: x === 'H' ? RAIN : null }, P),
          ),
        ],
    sl('gBlend'),
    sl('gBal'),
  ];
}

// ---------- geometry, optics, blur ----------
async function fitCrop() {
  const { constrainCrop } = await import('./geometry.js');
  const p = D.rec.p;
  p.crop = constrainCrop(effective(p), D.s.w, D.s.h, D.s.lens);
  draw();
}
async function upright(mode) {
  const p = D.rec.p,
    z = { gVert: 0, gHorz: 0, gRot: 0 };
  endPick();
  if (mode === 'off') {
    Object.assign(p, z, { guides: [], gScale: 100 });
    p.crop = { ...p.crop, x: 0.5, y: 0.5, w: 1, h: 1 };
    draw();
    changed('Upright off', ['geometry']);
    return build();
  }
  if (mode === 'guided') {
    p.guides = [];
    Object.assign(p, z);
    draw();
    D.pick = { type: 'guides', guides: true, force: true };
    return build();
  }
  setBusy('Reading lines');
  try {
    const pl = AI.plain(engine(), D.s);
    const lines = await cvRun('lines', { image: pl.id });
    const r = solveUpright(orient(lines, p, pl.W, pl.H), ...(p.orient % 2 ? [pl.H, pl.W] : [pl.W, pl.H]), mode);
    if (!r) toast('No clear straight lines found. Try Guided.');
    else {
      Object.assign(p, z, r);
      if (D.keepCrop !== false) await fitCrop();
      draw();
      changed('Upright ' + mode, ['geometry', 'crop']);
    }
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
  build();
}
const orient = (L, p, W, H) => {
  const f = (x, y) => {
    let u = x / W,
      v = y / H;
    if (p.flipH) u = 1 - u;
    if (p.flipV) v = 1 - v;
    for (let i = 0; i < p.orient; i++) [u, v] = [1 - v, u];
    const [w, hh] = p.orient % 2 ? [H, W] : [W, H];
    return [u * w, v * hh];
  };
  return L.map((l) => [...f(l[0], l[1]), ...f(l[2], l[3]), l[4]]);
};
on(async (t) => {
  if (t !== 'guides' || !D.rec) return;
  const p = D.rec.p;
  if ((p.guides || []).length < 2) return;
  const pl = { W: (1000 * D.s.w) / Math.max(D.s.w, D.s.h), H: (1000 * D.s.h) / Math.max(D.s.w, D.s.h) };
  const r = solveUpright(
    orient(
      p.guides.map((g) => [g[0] * pl.W, g[1] * pl.H, g[2] * pl.W, g[3] * pl.H, p.orient % 2 ? (g[4] === 'v' ? 'h' : 'v') : g[4]]),
      p,
      pl.W,
      pl.H,
    ).map((l, i) => [l[0], l[1], l[2], l[3], p.guides[i][4]]),
    ...(p.orient % 2 ? [pl.H, pl.W] : [pl.W, pl.H]),
    'guided',
  );
  if (r) {
    Object.assign(p, r);
    if (D.keepCrop !== false) await fitCrop();
    draw();
    changed('Guided upright', ['geometry', 'crop']);
  }
});
async function pickLens() {
  const { lenses } = await loadJSON('data/lenses.json');
  const q = h('input', { type: 'search', placeholder: 'Search 1,580 lenses', 'aria-label': 'Search lenses' }),
    l = h('div.list');
  const f = () => {
    const w = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    l.replaceChildren(
      ...lenses
        .filter((x) => w.every((t) => x[0].toLowerCase().includes(t)))
        .slice(0, 80)
        .map((x) =>
          h(
            'button',
            {
              onclick: () => {
                P().lens = x[0];
                P().lensOn = true;
                d.close();
                refresh().then(build);
                changed('Lens profile', ['optics']);
              },
            },
            x[0],
          ),
        ),
    );
  };
  q.oninput = f;
  f();
  const d = dialog('Choose a lens profile', [q, l]);
  q.focus();
}
async function focusSubject() {
  setBusy('Finding the subject');
  try {
    const E = engine(),
      m = await AI.subject(E, D.s),
      z = await AI.depth(E, D.s),
      v = [];
    for (let y = 0; y < z.h; y += 4)
      for (let x = 0; x < z.w; x += 4)
        if (m.data[(((y * m.h) / z.h) | 0) * m.w + (((x * m.w) / z.w) | 0)] > 180) v.push(z.data[y * z.w + x]);
    v.sort((a, b) => a - b);
    const p = D.rec.p;
    if (v.length) {
      p.lbFocus = Math.round(v[v.length >> 1] / 2.55);
      p.lbRange = Math.round(clamp((v[(v.length * 0.9) | 0] - v[(v.length * 0.1) | 0]) / 2.55 + 12, 12, 60));
    }
    if (!p.lbAmount) p.lbAmount = 55;
    await refresh();
    changed('Focus on subject', ['blur']);
    sync();
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
}

// ---------- section shell with switch and amount ----------
function section(k) {
  const p = P(),
    S = SECTIONS[k],
    on1 = () => !p.off?.[k],
    open = D.phone ? D.sec === k : openSecs.has(k);
  const d0 = defaults(),
    ed = GROUPS[k].keys.some((q) => JSON.stringify(p[q]) !== JSON.stringify(d0[q]) && p[q] !== undefined);
  const el = h(
    'section.sec' + (open ? '.open' : '') + (on1() ? '' : '.off') + (ed ? '.ed' : ''),
    { data: { s: k } },
    h(
      'header',
      h(
        'button.t',
        {
          onclick: () => {
            openSecs.has(k) ? openSecs.delete(k) : openSecs.add(k);
            D.sec = openSecs.has(k) ? k : D.sec === k ? null : D.sec;
            build();
            overlay();
          },
          'aria-expanded': open,
        },
        icon('chevron-right', 14),
        S.label,
      ),
      open && ed && btn('rotate-ccw', 'Reset ' + S.label, () => reset(k)),
      (ed || !on1()) &&
        btn(on1() ? 'eye' : 'eye-off', on1() ? 'Turn off ' + S.label : 'Turn on ' + S.label, () => {
          (p.off ||= {})[k] = on1();
          draw();
          if (k === 'optics' || k === 'blur') refresh();
          changed((on1() ? 'Show ' : 'Hide ') + S.label.toLowerCase(), [k]);
          build();
        }),
    ),
  );
  if (open)
    el.append(
      h(
        'div.sb',
        ed &&
          slider({ key: k, label: 'Amount', min: 0, max: 200, step: 1, def: 100 }, () => (p.amt ||= {}), {
            done: () => changed(S.label + ' amount', [k]),
          }),
        BODY[k](),
      ),
    );
  return el;
}
// ---------- tools ----------
export function setTool(t) {
  if (D.tool === t && D.phone && host.classList.contains('min')) {
    host.classList.remove('min');
    return;
  }
  D.tool = t;
  endPick();
  if (t !== 'masks') D.comp = null;
  if (t === 'crop') D.zoom = 0;
  host.classList.remove('min');
  if (D.phone && t === 'edit' && !D.sec) D.sec = 'light';
  build();
  if (body) body.scrollTop = 0;
  draw();
  emit('tool');
}
export function build() {
  if (!host || !D.rec) return;
  const st = body?.scrollTop || 0,
    sx = body?.querySelector('.secnav')?.scrollLeft || 0;
  binds = [];
  const ready = !!D.s;
  body = h('div.pb', { data: { tool: D.tool } });
  const v = !ready
    ? h('p.hint', 'Opening the photo')
    : {
        edit: editTool,
        presets: presetTool,
        crop: cropTool,
        retouch: retouchTool,
        masks: maskTool,
        quick: quickTool,
        history: histTool,
        info: infoTool,
      }[D.tool]();
  body.append(...[v].flat(9).filter(Boolean));
  host.replaceChildren(!D.phone && ready ? scopeBox() : '', body);
  body.scrollTop = st;
  const nv = body.querySelector('.secnav');
  if (nv) nv.scrollLeft = sx;
  if (!D.phone) scope();
  if (D.tool === 'presets') previews();
}
export function scopeBox() {
  const c = h('canvas.scope'),
    M = { hist: 'Histogram', wave: 'Waveform', parade: 'RGB parade', vector: 'Vectorscope' };
  scopeTo(c);
  return h(
    'div.scopeb',
    c,
    h(
      'button.sm',
      {
        onclick: (e) =>
          menu(
            e.currentTarget,
            Object.entries(M).map(([k, l]) => ({
              label: l,
              on: (lib.settings.scope || 'hist') === k,
              fn: () => {
                lib.settings.scope = k;
                saveKV('settings');
                e.target.closest('.sm').firstChild.textContent = l;
                scope();
              },
            })),
          ),
      },
      h('span', M[lib.settings.scope || 'hist']),
      icon('chevron-down', 12),
    ),
  );
}
const editTool = () => {
  const all = Object.keys(SECTIONS);
  return [
    D.phone &&
      h(
        'nav.secnav',
        all.map((k) =>
          h(
            'button',
            {
              'aria-pressed': D.sec === k,
              onclick: () => {
                D.sec = k;
                body.scrollTop = 0;
                build();
                overlay();
              },
            },
            icon(SECTIONS[k].icon, 16),
            SECTIONS[k].label,
          ),
        ),
      ),
    (D.phone ? [D.sec || 'light'] : all).map(section),
  ];
};

// --- crop
const RATIOS = [
  ['orig', 'Original'],
  ['free', 'Free'],
  ['1:1', '1:1'],
  ['4:5', '4:5'],
  ['5:7', '5:7'],
  ['2:3', '2:3'],
  ['3:4', '3:4'],
  ['9:16', '9:16'],
  ['16:9', '16:9'],
  ['3:2', '3:2'],
  ['4:3', '4:3'],
  ['2.39:1', '2.39:1'],
];
function cropTool() {
  const p = D.rec.p,
    ang = {
      get a() {
        return p.crop.a;
      },
      set a(v) {
        setAngle(v);
      },
    };
  const px = h('span.dim');
  const f = () => {
    const [w, hh] = engine().size(D.s, effective(p));
    px.textContent = `${w} × ${hh} px`;
  };
  binds.push(f);
  f();
  const custom = RATIOS.some((r) => r[0] === p.ratio) ? [] : [[p.ratio, p.ratio]];
  return [
    h('div.hd', h('h3', 'Crop'), px),
    chips([...RATIOS, ...custom], () => p.ratio || 'orig', setRatio, '.scroll'),
    row(
      tbtn('Custom', async () => {
        const v = await promptDlg('Ratio, for example 7:5', '', 'Use');
        const m = v?.match(/^\s*([\d.]+)\s*[:x\/×]\s*([\d.]+)\s*$/);
        if (m && +m[1] && +m[2]) {
          setRatio(m[1] + ':' + m[2]);
          build();
        } else if (v) toast('Write a ratio like 7:5.');
      }),
      tbtn(
        'Swap',
        () => {
          if (/^\d/.test(p.ratio)) setRatio(p.ratio.split(':').reverse().join(':'));
          else {
            setRatio(D.s.w > D.s.h ? '3:4' : '4:3');
          }
          build();
        },
        '',
        'arrow-left-right',
      ),
    ),
    slider({ key: 'a', label: 'Straighten', min: -45, max: 45, step: 0.1, def: 0 }, () => ang, {
      live: false,
      done: () => {
        draw();
        changed('Straighten', ['crop']);
      },
    }),
    row(
      tbtn(
        'Auto level',
        async () => {
          setBusy('Finding the horizon');
          try {
            const pl = AI.plain(engine(), D.s),
              r = solveUpright(
                orient(await cvRun('lines', { image: pl.id }), p, pl.W, pl.H),
                ...(p.orient % 2 ? [pl.H, pl.W] : [pl.W, pl.H]),
                'level',
              );
            if (!r || Math.abs(r.gRot) < 0.05) toast('It already looks level.');
            else {
              setAngle(-r.gRot);
              draw();
              changed('Auto level', ['crop']);
              sync();
            }
          } catch (e) {
            toast(e.message);
          }
          setBusy('');
        },
        '',
        'wand',
      ),
      btn('rotate-ccw-square', 'Rotate left', () => rotate90(-1)),
      btn('rotate-cw-square', 'Rotate right', () => rotate90(1)),
      btn('flip-horizontal-2', 'Flip left to right', () => flip('flipH')),
      btn('flip-vertical-2', 'Flip top to bottom', () => flip('flipV')),
    ),
    sub('Guides'),
    chips(
      [
        ['thirds', 'Thirds'],
        ['golden', 'Golden'],
        ['spiral', 'Spiral'],
        ['diagonal', 'Diagonal'],
        ['triangle', 'Triangle'],
        ['grid', 'Grid'],
        ['none', 'None'],
      ],
      () => D.grid,
      (v) => {
        D.grid = v;
        overlay();
      },
      '.scroll',
    ),
    row(
      tbtn(
        'Reset crop',
        () => {
          Object.assign(p, { crop: defaults().crop, ratio: 'orig', orient: 0, flipH: false, flipV: false });
          draw();
          changed('Reset crop', ['crop']);
          build();
        },
        '',
        'rotate-ccw',
      ),
    ),
  ];
}
// --- retouch
const RM = [
  ['remove', 'Remove', 'eraser'],
  ['heal', 'Heal', 'bandage'],
  ['clone', 'Clone', 'stamp'],
  ['redeye', 'Red eye', 'eye'],
  ['gen', 'Generative', 'sparkles'],
];
const RT = {
  remove: 'Paint over anything you want gone. It is rebuilt from the rest of the photo, on your device.',
  heal: 'Copies texture from nearby and matches color and light.',
  clone: 'Copies pixels exactly from another spot. Drag the dashed circle to choose where.',
  redeye: 'Tap the red pupil.',
  gen: 'Paint an area and describe what should be there. Needs your own API key in Settings.',
};
function retouchTool() {
  const p = D.rec.p,
    R = () => D.retouch,
    q = D.heal != null ? p.heals[D.heal] : null;
  return [
    h('div.hd', h('h3', 'Retouch'), p.heals.length ? h('span.dim', p.heals.length + (p.heals.length > 1 ? ' spots' : ' spot')) : null),
    chips(
      RM,
      () => D.retouch.mode,
      (v) => {
        D.retouch.mode = v;
        D.heal = null;
        build();
        overlay();
      },
      '.scroll',
    ),
    hint(RT[D.retouch.mode]),
    slider({ key: 'size', label: 'Brush size', min: 0.3, max: 30, step: 0.1, def: 3 }, R, { live: false, done() {} }),
    ['heal', 'clone'].includes(D.retouch.mode) && [
      slider({ key: 'feather', label: 'Feather', min: 0, max: 100, step: 1, def: 40 }, R, { live: false, done() {} }),
      slider({ key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, R, { live: false, done() {} }),
    ],
    q &&
      h(
        'div.card',
        h('b', (q.label || RM.find((r) => r[0] === q.mode)?.[1] || 'Spot') + ' ' + (D.heal + 1)),
        q.mode !== 'remove' &&
          slider({ key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, () => q, {
            live: false,
            done: () => {
              refresh();
              changed('Spot opacity', ['heals']);
            },
          }),
        row(
          q.dx != null &&
            tbtn(
              'New source',
              () => {
                q.dx = q.dx > 0 ? -q.dx * 0.8 : -q.dx * 1.2;
                q.dy = -q.dy * 0.9 + 0.01;
                refresh();
                changed('Move source', ['heals']);
              },
              '',
              'refresh-cw',
            ),
          tbtn(
            'Delete',
            () => {
              p.heals.splice(D.heal, 1);
              D.heal = null;
              refresh();
              changed('Delete spot', ['heals']);
              build();
            },
            '',
            'trash-2',
          ),
        ),
      ),
    sub('Automatic'),
    row(
      tbtn('Dust spots', () => spots('dust'), '', 'scan-search'),
      tbtn('Blemishes', () => spots('blemish'), '', 'smile'),
      tbtn('Red eyes', redEyes, '', 'eye'),
    ),
    row(tbtn('Open closed eyes', () => emit('openeyes'), '', 'scan-eye')),
    p.heals.length > 0 &&
      row(
        tbtn(
          p.off.heals ? 'Show retouching' : 'Hide retouching',
          () => {
            p.off.heals = !p.off.heals;
            refresh();
            changed('Toggle retouching', ['heals']);
            build();
          },
          '',
          p.off.heals ? 'eye' : 'eye-off',
        ),
        tbtn(
          'Clear all',
          async () => {
            if (await confirmDlg('Clear retouching?', 'All spots on this photo will be removed. You can undo this.', 'Clear')) {
              p.heals = [];
              D.heal = null;
              refresh();
              changed('Clear retouching', ['heals']);
              build();
            }
          },
          '',
          'trash-2',
        ),
      ),
  ];
}
async function spots(kind) {
  setBusy(kind === 'dust' ? 'Looking for dust' : 'Looking for blemishes');
  try {
    const E = engine(),
      pl = AI.plain(E, D.s, 2000);
    let allow = null;
    if (kind === 'blemish') {
      const m = await AI.personPart(E, D.s, 'face'),
        f = await AI.faces(E, D.s);
      if (!f.length) {
        toast('No faces found in this photo.');
        return;
      }
      allow = AI.resample(Float32Array.from(m.data), m.w, m.h, pl.W, pl.H);
      for (const ex of ['eyes', 'lips', 'brows']) {
        const x = await AI.personPart(E, D.s, ex),
          r = AI.resample(Float32Array.from(x.data), x.w, x.h, pl.W, pl.H);
        for (let i = 0; i < r.length; i++) if (r[i] > 10) allow[i] = 0;
      }
      allow = Uint8Array.from(allow);
    } else {
      const sky = await AI.scenePart(E, D.s, 'sky');
      const r = AI.resample(Float32Array.from(sky.data), sky.w, sky.h, pl.W, pl.H);
      if (r.reduce((a, b) => a + b, 0) / r.length > 12) allow = Uint8Array.from(r);
    }
    const f = await findSpots(pl, kind, allow, kind === 'dust' ? 40 : 30);
    D.s.plain = null;
    if (!f.length) toast(kind === 'dust' ? 'No dust spots found.' : 'No blemishes found.');
    else {
      for (const x of f)
        D.rec.p.heals.push({
          id: uid(),
          mode: 'heal',
          pts: [[+x.x.toFixed(4), +x.y.toFixed(4)]],
          r: Math.max(0.0025, x.r),
          feather: 50,
          opacity: 100,
        });
      await refresh();
      changed(kind === 'dust' ? 'Remove dust' : 'Remove blemishes', ['heals']);
      toast(`Fixed ${f.length} spot${f.length > 1 ? 's' : ''}. Tap one to change or delete it.`);
      build();
    }
  } catch (e) {
    toast(e.message, 5000);
  } finally {
    setBusy('');
  }
}
async function redEyes() {
  setBusy('Finding eyes');
  try {
    const f = await AI.faces(engine(), D.s);
    let n = 0;
    const pl = AI.plain(engine(), D.s);
    for (const x of f)
      for (const [c, e] of [
        [468, 469],
        [473, 474],
      ]) {
        const [a, b] = x.lm[c],
          r = Math.hypot((x.lm[e][0] - a) * pl.W, (x.lm[e][1] - b) * pl.H),
          i = (clamp((b * pl.H) | 0, 0, pl.H - 1) * pl.W + clamp((a * pl.W) | 0, 0, pl.W - 1)) * 4,
          d = pl.id.data;
        if (d[i] > 1.35 * Math.max(d[i + 1], d[i + 2]) + 8) {
          D.rec.p.heals.push({ id: uid(), mode: 'redeye', pts: [[a, b]], r: (r * 1.25) / Math.max(pl.W, pl.H), opacity: 100 });
          n++;
        }
      }
    if (n) {
      await refresh();
      changed('Fix red eyes', ['heals']);
      build();
      toast(`Fixed ${n} eye${n > 1 ? 's' : ''}.`);
    } else toast(f.length ? 'No red eyes found.' : 'No faces found.');
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
}

// --- masks
const MT = [
  { head: 'Found for you' },
  ['subject', 'Subject', 'user-round'],
  ['bg', 'Background', 'image'],
  ['sky', 'Sky', 'cloud'],
  ['object', 'Object', 'mouse-pointer-click'],
  ['people', 'People', 'users'],
  ['scene', 'Scene', 'mountain'],
  { head: 'Drawn by you' },
  ['brush', 'Brush', 'brush'],
  ['linear', 'Linear gradient', 'square-split-vertical'],
  ['radial', 'Radial gradient', 'circle-dot'],
  { head: 'By value' },
  ['color', 'Color range', 'pipette'],
  ['lum', 'Luminance range', 'sun-medium'],
  ['depth', 'Depth range', 'layers'],
  ['all', 'Whole photo', 'square'],
];
const newMask = (name) => ({
  id: uid(),
  name,
  on: true,
  opacity: 100,
  invert: false,
  blend: 'normal',
  feather: 0,
  edge: 0,
  comps: [],
  p: maskDefaults(),
});
function addMenu(anchor, op) {
  menu(
    anchor,
    MT.map((x) =>
      x.head
        ? x
        : {
            label: x[1],
            icon: x[2],
            fn: () =>
              x[0] === 'people'
                ? pickPart(AI.PEOPLE_PARTS, 'People', op)
                : x[0] === 'scene'
                  ? pickPart(
                      Object.fromEntries(
                        Object.entries(AI.SCENE)
                          .filter(([k]) => k !== 'person')
                          .map(([k, v]) => [k, v.label]),
                      ),
                      'Scene',
                      op,
                    )
                  : addComp(x[0], x[1], op),
          },
    ),
  );
}
const pickPart = (o, title, op) => {
  const d = dialog(
    title,
    h(
      'div.gridb',
      Object.entries(o).map(([k, l]) =>
        tbtn(l, () => {
          d.close();
          addComp(k, l, op);
        }),
      ),
    ),
  );
};
export async function addComp(type, name, op) {
  const inv = type === 'bg';
  if (inv) type = 'subject';
  const c = { type, op: op || 'add', inv };
  if (type === 'brush') {
    c.bmp = 'brush-' + uid();
    c.strokes = [];
  }
  if (type === 'object') c.bmp = 'obj-' + uid();
  if (type === 'linear') {
    c.a = [0.5, 0.15, 0.5, 0.55];
    c.fresh = true;
  }
  if (type === 'radial') {
    c.a = [0.5, 0.5, 0.2, 0.2];
    c.b = [0, 0.5, 0, 0];
    c.fresh = true;
  }
  if (type === 'color') c.a = [0.6, 0, 0, 0.3];
  if (type === 'lum') {
    c.a = [0.6, 1];
    c.b = [0.15, 0.05];
  }
  if (type === 'depth') {
    c.a = [0.55, 1];
    c.b = [0.2, 0.05];
  }
  if (c.a) while (c.a.length < 4) c.a.push(0);
  if (c.b) while (c.b.length < 4) c.b.push(0);
  if (bmpKey(c) && !c.bmp) c.bmp = bmpKey(c);
  let m = D.mask;
  const p = D.rec.p;
  if (!op || !m) {
    m = newMask(name);
    p.masks.push(m);
  }
  m.comps.push(c);
  D.tool = 'masks';
  D.mask = p.masks.find((x) => x.id === m.id);
  D.comp = c;
  D.showMask ||= 1;
  build();
  await refresh();
  const b = c.bmp && D.s?.bitmaps[c.bmp];
  if (b?.data && type !== 'brush' && type !== 'object') {
    let s = 0;
    for (let i = 0; i < b.data.length; i += 7) s += b.data[i];
    if (s / (b.data.length / 7) < (['teeth', 'eyes', 'iris', 'lips', 'brows'].includes(type) ? 0.004 : 1.2))
      toast(`No ${name.toLowerCase()} found in this photo.`, 4000);
  }
  if (type === 'color') startPick({ type: 'color' }, 'Tap the color to select');
  else if (type === 'lum') startPick({ type: 'lum' }, 'Tap a brightness to select');
  else if (type === 'object') toast('Draw a short line across the object.', 4000);
  else if (type === 'brush') toast('Paint on the photo.', 2500);
  else if (type === 'linear' || type === 'radial') toast('Drag on the photo to place it.', 2500);
  await changed('Add ' + name.toLowerCase() + ' mask', ['masks']);
  build();
  draw();
}
const CN = (c) =>
  ({
    subject: c.inv ? 'Background' : 'Subject',
    object: 'Object',
    brush: 'Brush',
    linear: 'Linear gradient',
    radial: 'Radial gradient',
    color: 'Color range',
    lum: 'Luminance range',
    depth: 'Depth range',
    all: 'Whole photo',
  })[c.type] ||
  AI.PEOPLE_PARTS[c.type] ||
  AI.SCENE[c.type]?.label ||
  c.type;
function maskTool() {
  const p = D.rec.p,
    m = D.mask;
  if (!m)
    return [
      h(
        'div.hd',
        h('h3', 'Masks'),
        tbtn('Add mask', (e) => addMenu(e.currentTarget), '.pri', 'plus'),
      ),
      !p.masks.length &&
        hint(
          'A mask limits an adjustment to part of the photo. Subject, sky, people and depth are found on your device, once per photo, so sliders stay fast.',
        ),
      !p.masks.length &&
        h(
          'div.gridb',
          [
            ['subject', 'Subject', 'user-round'],
            ['bg', 'Background', 'image'],
            ['sky', 'Sky', 'cloud'],
            ['object', 'Object', 'mouse-pointer-click'],
            ['brush', 'Brush', 'brush'],
            ['linear', 'Linear', 'square-split-vertical'],
            ['radial', 'Radial', 'circle-dot'],
          ].map(([t, l, i]) => tbtn(l, () => addComp(t, l), '', i)),
        ),
      h(
        'div.ml',
        [...p.masks].reverse().map((q) =>
          h(
            'div.mk' + (q.on === false ? '.off' : ''),
            h(
              'button.n',
              {
                onclick: () => {
                  D.mask = q;
                  D.comp = null;
                  build();
                  draw();
                },
              },
              icon('layers-2', 16),
              h('span', q.name),
              h('small', q.comps.map(CN).join(', ')),
            ),
            btn(q.on === false ? 'eye-off' : 'eye', 'Show or hide', () => {
              q.on = q.on === false;
              draw();
              changed('Toggle mask', ['masks']);
              build();
            }),
            btn('ellipsis', 'More', (e) => maskMenu(e.currentTarget, q)),
          ),
        ),
      ),
    ];
  const c = D.comp,
    refine = c && !['brush'].includes(c.type);
  return [
    h(
      'div.hd',
      btn('chevron-left', 'All masks', () => {
        D.mask = D.comp = null;
        endPick();
        build();
        draw();
      }),
      h('h3', m.name),
      btn('ellipsis', 'More', (e) => maskMenu(e.currentTarget, m)),
    ),
    h(
      'div.cps',
      m.comps.map((q, i) =>
        h(
          'div.cp' + (q === c ? '.sel' : '') + (q.hide ? '.off' : ''),
          h(
            'button.n',
            {
              onclick: () => {
                D.comp = q === c ? null : q;
                build();
                overlay();
              },
            },
            h('i.op', { sub: '−', int: '∩' }[q.op] && i ? { sub: '−', int: '∩' }[q.op] : '+'),
            CN(q),
          ),
          btn('ellipsis', 'Part options', (e) =>
            menu(e.currentTarget, [
              i > 0 && { label: 'Add', on: q.op === 'add', fn: () => op(q, 'add') },
              i > 0 && { label: 'Subtract', on: q.op === 'sub', fn: () => op(q, 'sub') },
              i > 0 && { label: 'Intersect', on: q.op === 'int', fn: () => op(q, 'int') },
              i > 0 && '-',
              {
                label: 'Invert this part',
                on: q.inv,
                fn: () => {
                  q.inv = !q.inv;
                  fin('Invert part');
                },
              },
              {
                label: q.hide ? 'Show' : 'Hide',
                fn: () => {
                  q.hide = !q.hide;
                  fin('Toggle part');
                },
              },
              {
                label: 'Delete',
                icon: 'trash-2',
                disabled: m.comps.length < 2,
                fn: () => {
                  m.comps.splice(i, 1);
                  D.comp = null;
                  fin('Delete part');
                },
              },
            ]),
          ),
        ),
      ),
    ),
    row(
      tbtn('Add', (e) => addMenu(e.currentTarget, 'add'), '', 'plus'),
      tbtn('Subtract', (e) => addMenu(e.currentTarget, 'sub'), '', 'minus'),
      tbtn('Intersect', (e) => addMenu(e.currentTarget, 'int'), '', 'blend'),
    ),
    c?.type === 'brush' && brushUI(),
    c?.type === 'color' && [
      slider({ key: 3, label: 'Range', min: 0, max: 1, step: 0.01, def: 0.3 }, () => c.a, {
        done: () => changed('Color range', ['masks']),
      }),
      row(tbtn('Pick again', () => startPick({ type: 'color' }, 'Tap the color to select'), '', 'pipette')),
    ],
    (c?.type === 'lum' || c?.type === 'depth') &&
      [
        [0, c.type === 'lum' ? 'From' : 'Far limit', 'a'],
        [1, c.type === 'lum' ? 'To' : 'Near limit', 'a'],
        [0, 'Soft start', 'b'],
        [1, 'Soft end', 'b'],
      ].map(([k, l, q]) =>
        slider({ key: k, label: l, min: 0, max: 1, step: 0.01, def: q === 'a' ? k : 0.1 }, () => c[q], {
          done: () => changed(CN(c), ['masks']),
        }),
      ),
    c?.type === 'radial' &&
      slider({ key: 1, label: 'Feather', min: 0, max: 1, step: 0.01, def: 0.5 }, () => c.b, { done: () => changed('Feather', ['masks']) }),
    c?.type === 'object' &&
      row(
        tbtn(
          'Select again',
          () => {
            delete c.pts;
            delete D.s.bitmaps[c.bmp];
            c.bmp = 'obj-' + uid();
            build();
            draw();
            toast('Draw a short line across the object.');
          },
          '',
          'refresh-cw',
        ),
      ),
    refine && bmpKey(c) && hint('Fix the edge by adding or subtracting a brush.'),
    h(
      'details.mo',
      {
        open: D.moOpen,
        ontoggle: (e) => {
          D.moOpen = e.target.open;
        },
      },
      h('summary', 'Mask options'),
      slider({ key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, () => m, {
        done: () => changed('Mask opacity', ['masks']),
      }),
      slider({ key: 'feather', label: 'Feather', min: 0, max: 100, step: 1, def: 0 }, () => m, {
        done: () => changed('Mask feather', ['masks']),
      }),
      slider({ key: 'edge', label: 'Shrink or grow', min: -100, max: 100, step: 1, def: 0 }, () => m, {
        done: () => changed('Mask edge', ['masks']),
      }),
      chips(
        [
          ['normal', 'Normal'],
          ['darken', 'Darken'],
          ['lighten', 'Lighten'],
          ['color', 'Color'],
          ['luminosity', 'Luminosity'],
        ],
        () => m.blend,
        (v) => {
          m.blend = v;
          draw();
          changed('Blend mode', ['masks']);
        },
        '.scroll',
      ),
      toggle(
        'Invert mask',
        () => m.invert,
        (v) => {
          m.invert = v;
          draw();
          changed('Invert mask', ['masks']);
        },
      ),
    ),
    chips(
      [
        [1, 'Tint'],
        [2, 'Black & white'],
        [3, 'Color on gray'],
        [0, 'Off'],
      ],
      () => D.showMask,
      (v) => {
        D.showMask = +v;
        draw();
      },
      '.scroll',
    ),
    sub('Adjust inside this mask'),
    D.phone &&
      h(
        'nav.secnav',
        MASK_SECTIONS.map((k) =>
          h(
            'button',
            {
              'aria-pressed': (D.msec || 'light') === k,
              onclick: () => {
                D.msec = k;
                build();
              },
            },
            SECTIONS[k].label,
          ),
        ),
      ),
    D.phone ? phoneMaskSec() : MASK_SECTIONS.map(section),
  ];
  function op(q, o) {
    q.op = o;
    fin('Combine masks');
  }
  function fin(t) {
    draw();
    changed(t, ['masks']);
    build();
  }
}
const phoneMaskSec = () => {
  const s = D.sec;
  D.sec = D.msec || 'light';
  const e = section(D.sec);
  D.sec = s;
  return e;
};
const brushUI = () => {
  const B = () => D.brush;
  return h(
    'div.card',
    chips(
      [
        ['0', 'Paint', 'brush'],
        ['1', 'Erase', 'eraser'],
      ],
      () => (D.brush.erase ? '1' : '0'),
      (v) => {
        D.brush.erase = v === '1';
      },
    ),
    slider({ key: 'size', label: 'Size', min: 0.3, max: 40, step: 0.1, def: 6 }, B, { live: false, done() {} }),
    slider({ key: 'soft', label: 'Softness', min: 0, max: 100, step: 1, def: 60 }, B, { live: false, done() {} }),
    slider({ key: 'flow', label: 'Strength', min: 1, max: 100, step: 1, def: 100 }, B, { live: false, done() {} }),
    toggle(
      'Stay inside edges',
      () => D.brush.auto,
      (v) => {
        D.brush.auto = v;
      },
    ),
  );
};
const maskMenu = (a, q) =>
  menu(a, [
    {
      label: 'Rename',
      icon: 'pencil',
      fn: async () => {
        const v = await promptDlg('Mask name', q.name);
        if (v) {
          q.name = v;
          changed('Rename mask', ['masks']);
          build();
        }
      },
    },
    {
      label: 'Duplicate',
      icon: 'copy',
      fn: () => {
        const c = { ...clone(q), id: uid(), name: q.name + ' copy' };
        D.rec.p.masks.push(c);
        D.mask = null;
        draw();
        changed('Duplicate mask', ['masks']);
        build();
      },
    },
    {
      label: 'Duplicate and invert',
      icon: 'copy',
      fn: () => {
        const c = { ...clone(q), id: uid(), name: q.name + ' inverted', invert: !q.invert, p: maskDefaults() };
        D.rec.p.masks.push(c);
        D.mask = c;
        draw();
        changed('Duplicate mask', ['masks']);
        build();
      },
    },
    {
      label: 'Reset adjustments',
      icon: 'rotate-ccw',
      fn: () => {
        q.p = maskDefaults();
        draw();
        changed('Reset mask', ['masks']);
        build();
      },
    },
    {
      label: 'Save as adaptive preset',
      icon: 'bookmark',
      fn: async () => {
        const v = await promptDlg('Preset name', q.name);
        if (!v) return;
        lib.presets.push({ id: uid(), name: v, group: 'My presets', adaptive: true, masks: [clone(q)] });
        saveKV('presets');
        toast('Saved. It finds the area again on each photo.');
      },
    },
    '-',
    {
      label: 'Delete',
      icon: 'trash-2',
      fn: () => {
        const M = D.rec.p.masks;
        M.splice(M.indexOf(q), 1);
        D.mask = D.comp = null;
        draw();
        changed('Delete mask', ['masks']);
        build();
      },
    },
  ]);

// --- presets and looks
let pbase = null;
export const allPresets = () => [...lib.presets, ...ADAPTIVE, ...BUILTIN];
export function presetRecipe(base, pr, t = 1) {
  let p = clone(base);
  if (pr.p) {
    const q = stampPreset(clone(pr.p), pr.builtin || ADAPTIVE.includes(pr));
    if (pr.p.curves) q.curves = { ...defaults().curves, ...q.curves };
    p = complete(mixRecipe(p, q, t));
  }
  if (pr.masks)
    p.masks = [
      ...p.masks,
      ...pr.masks.map((m) => {
        const q = {
          id: uid(),
          on: true,
          opacity: 100,
          invert: false,
          blend: 'normal',
          feather: 0,
          edge: 0,
          ...clone(m),
          comps: clone(m.comps).map((c) => ({
            op: 'add',
            ...c,
            bmp: c.type === 'brush' || c.type === 'object' ? c.bmp : bmpKey(c) || undefined,
          })),
          p: { ...maskDefaults(), ...stampPreset(clone(m.p), pr.builtin || ADAPTIVE.includes(pr)) },
        };
        q.id = uid();
        if (t !== 1)
          for (const k in q.p)
            if (typeof q.p[k] === 'number' && SLIDER[k])
              q.p[k] = clamp(SLIDER[k].def + (q.p[k] - SLIDER[k].def) * t, SLIDER[k].min, SLIDER[k].max);
        return q;
      }),
    ];
  return p;
}
export async function applyPreset(pr) {
  pbase = clone(D.rec.p);
  D.pr = pr;
  D.prT = 100;
  D.rec.p = presetRecipe(pbase, pr, 1);
  build();
  await refresh();
  if (pr.focus) await focusSubject();
  changed('Preset: ' + pr.name);
  build();
}
const prThumb = (nm, id, mk, fn, star) =>
  h(
    'div.pr' + (star?.on ? '.fav' : ''),
    { data: { pid: id } },
    h('button.pv', { onclick: fn, 'aria-label': nm }, h('canvas', { width: 10, height: 10 }), h('span', nm)),
    star && h('button.st', { 'aria-label': 'Favorite', onclick: star.fn }, icon('star', 14)),
  );
let pvMap = new Map();
function presetTool() {
  const fav = (lib.settings.favs ||= []),
    cats = [
      'Looks',
      ...(fav.length ? ['Favorites'] : []),
      ...new Set([...lib.presets.map((p) => p.group), 'Adaptive', ...BUILTIN.map((p) => p.group)]),
    ];
  D.pcat ||= 'Adaptive';
  if (!cats.includes(D.pcat)) D.pcat = 'Adaptive';
  pvMap = new Map();
  const star = (p) => ({
    on: fav.includes(p.id),
    fn: () => {
      fav.includes(p.id) ? fav.splice(fav.indexOf(p.id), 1) : fav.push(p.id);
      saveKV('settings');
      build();
    },
  });
  const isLook = D.pcat === 'Looks';
  let grid;
  if (isLook) {
    if (!lib.looks) {
      looks().then(build);
      return hint('Loading looks');
    }
    const groups = ['All', ...new Set(lib.looks.map((l) => l.group)), ...(lib.luts.length ? ['Imported'] : [])];
    D.lg ||= 'All';
    const ls = D.lg === 'Imported' ? lib.luts : lib.looks.filter((l) => D.lg === 'All' || l.group === D.lg);
    grid = [
      chips(
        groups.map((g) => [g, g]),
        () => D.lg,
        (v) => {
          D.lg = v;
          build();
        },
        '.scroll',
      ),
      h(
        'div.prs',
        [{ id: null, name: 'None' }, ...ls].map((l) => {
          pvMap.set(l.id || 'none', { ...D.rec.p, look: l.id, lookAmt: 100 });
          const e = prThumb(l.name, l.id || 'none', 0, async () => {
            D.rec.p.look = l.id;
            if (l.id) await ensureLook(D.rec.p);
            draw();
            changed('Look: ' + l.name, ['look']);
            build();
          });
          e.classList.toggle('on', D.rec.p.look === l.id);
          return e;
        }),
      ),
    ];
  } else {
    const ps = D.pcat === 'Favorites' ? allPresets().filter((p) => fav.includes(p.id)) : allPresets().filter((p) => p.group === D.pcat);
    grid = h(
      'div.prs',
      ps.map((pr) => {
        if (!pr.adaptive) pvMap.set(pr.id, presetRecipe(D.pr ? pbase || D.rec.p : D.rec.p, pr));
        else pvMap.set(pr.id, null);
        const e = prThumb(pr.name, pr.id, 0, () => applyPreset(pr), star(pr));
        if (!pr.builtin && lib.presets.includes(pr))
          e.append(
            btn(
              'ellipsis',
              'Preset options',
              (ev) =>
                menu(ev.currentTarget, [
                  {
                    label: 'Rename',
                    fn: async () => {
                      const v = await promptDlg('Preset name', pr.name);
                      if (v) {
                        pr.name = v;
                        saveKV('presets');
                        build();
                      }
                    },
                  },
                  {
                    label: 'Move to collection',
                    fn: async () => {
                      const v = await promptDlg('Collection', pr.group);
                      if (v) {
                        pr.group = D.pcat = v;
                        saveKV('presets');
                        build();
                      }
                    },
                  },
                  { label: 'Update with current settings', fn: () => savePreset(pr) },
                  { label: 'Export .xmp', fn: () => exportPreset(pr) },
                  {
                    label: 'Delete',
                    fn: () => {
                      lib.presets.splice(lib.presets.indexOf(pr), 1);
                      saveKV('presets');
                      build();
                    },
                  },
                ]),
              '.pm',
            ),
          );
        e.classList.toggle('on', D.pr === pr);
        return e;
      }),
    );
  }
  return [
    h(
      'div.hd',
      h('h3', 'Presets'),
      btn('plus', 'Save a preset', () => savePreset()),
      btn('ellipsis', 'More', (e) =>
        menu(e.currentTarget, [
          { label: 'Import presets or LUTs', icon: 'upload', fn: importPresets },
          { label: 'Export my presets', icon: 'download', disabled: !lib.presets.length, fn: exportAll },
        ]),
      ),
    ),
    h(
      'nav.secnav',
      cats.map((c) =>
        h(
          'button',
          {
            'aria-pressed': c === D.pcat,
            onclick: () => {
              D.pcat = c;
              D.pr = null;
              build();
            },
          },
          c,
        ),
      ),
    ),
    isLook
      ? D.rec.p.look &&
        slider({ key: 'lookAmt', label: 'Strength', min: 0, max: 200, step: 1, def: 100 }, () => D.rec.p, {
          done: () => changed('Look strength', ['look']),
        })
      : D.pr &&
        slider({ key: 'prT', label: D.pr.name, min: 0, max: 200, step: 1, def: 100 }, () => D, {
          input: (v) => {
            D.rec.p = presetRecipe(pbase, D.pr, v / 100);
          },
          done: () => {
            refresh();
            changed('Preset strength');
          },
        }),
    D.pcat === 'Adaptive' && hint('Adaptive presets find the sky, subject or face in each photo first.'),
    grid,
  ];
}
let pvRun = 0;
async function previews() {
  // small live previews, drawn a few at a time
  if (!D.s || !body) return;
  const run = ++pvRun,
    E = engine(),
    s = D.s;
  await sleep(30);
  const els = [...body.querySelectorAll('.pr')];
  const vis = new Set();
  const io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (e.isIntersecting) vis.add(e.target);
      }),
    { root: null, rootMargin: '120px' },
  );
  els.forEach((e) => io.observe(e));
  await sleep(30);
  let left = els.length;
  const t0 = Date.now();
  while (left && run === pvRun && Date.now() - t0 < 90000) {
    const e = [...vis][0];
    if (!e) {
      await sleep(150);
      if (!body.isConnected && run !== pvRun) break;
      continue;
    }
    vis.delete(e);
    io.unobserve(e);
    left--;
    const q = pvMap.get(e.dataset.pid),
      p = effective(q || D.rec.p);
    try {
      if (p.look) await ensureLook(p);
      if (run !== pvRun || D.s !== s) break;
      p.lbAmount = 0;
      p.nr = p.cnr = 0;
      if (!q) p.masks = [];
      const [w, hh] = E.size(s, p),
        k = 200 / Math.min(w, hh),
        W = Math.round(w * k),
        H = Math.round(hh * k),
        im = E.pixels(s, p, Math.min(W, 360), Math.min(H, 360), { fast: true }),
        c = e.querySelector('canvas');
      c.width = im.width;
      c.height = im.height;
      c.getContext('2d').putImageData(im, 0, 0);
    } catch {}
    await sleep(0);
  }
  io.disconnect();
}
export async function savePreset(old) {
  const p = D.rec.p,
    ed = changedGroups(p).filter((g) => g !== 'heals');
  const st = new Set(ed.filter((g) => g !== 'crop'));
  const nm = h('input', { type: 'text', value: old?.name || '', placeholder: 'Name', 'aria-label': 'Preset name' }),
    gr = h('input', { type: 'text', value: old?.group || 'My presets', 'aria-label': 'Collection' });
  dialog(
    old ? 'Update preset' : 'Save preset',
    [h('label.fl', 'Name', nm), h('label.fl', 'Collection', gr), groupPicker(st)],
    [
      { label: 'Cancel' },
      {
        label: 'Save',
        primary: true,
        fn: () => {
          if (!nm.value.trim()) {
            toast('Give it a name.');
            return false;
          }
          const q = pick(
            p,
            [...st].filter((g) => g !== 'masks'),
          );
          delete q.amt;
          delete q.off;
          const e = pick(
            effective(p),
            Object.keys(SECTIONS).filter((g) => st.has(g)),
          );
          delete e.amt;
          delete e.off;
          const o = { id: old?.id || uid(), name: nm.value.trim(), group: gr.value.trim() || 'My presets', p: { ...q, ...e } };
          if (st.has('masks') && p.masks.length) {
            o.masks = clone(p.masks);
            o.adaptive = true;
          }
          old ? lib.presets.splice(lib.presets.indexOf(old), 1, o) : lib.presets.push(o);
          saveKV('presets');
          D.pcat = o.group;
          build();
          toast('Preset saved.');
        },
      },
    ],
  );
  nm.focus();
}
export const groupPicker = (st) => {
  const el = h('div.gp');
  const f = () =>
    el.replaceChildren(
      row(
        tbtn('All', () => {
          Object.keys(GROUPS).forEach((g) => st.add(g));
          f();
        }),
        tbtn('None', () => {
          st.clear();
          f();
        }),
      ),
      ...Object.entries(GROUPS).map(([g, d]) =>
        h(
          'label.ck',
          h('input', {
            type: 'checkbox',
            checked: st.has(g),
            onchange: (e) => {
              e.target.checked ? st.add(g) : st.delete(g);
            },
          }),
          d.label,
        ),
      ),
    );
  f();
  return el;
};
export function importPresets() {
  const i = h('input', { type: 'file', multiple: true, accept: '.xmp,.lrtemplate,.cube,.json,.zip' });
  i.onchange = async () => {
    let n = 0;
    const bad = [];
    const one = async (name, get) => {
      try {
        if (/\.cube$/i.test(name)) {
          lib.luts.push({ id: 'u-' + uid(), name: name.replace(/.*\/|\.cube$/gi, ''), data: Array.from(parseCube(await get())) });
          n++;
        } else if (/\.json$/i.test(name)) {
          for (const p of [].concat(JSON.parse(await get()).presets || []))
            if (p.name && (p.p || p.masks)) {
              lib.presets.push({ ...p, id: uid() });
              n++;
            }
        } else if (/\.(xmp|lrtemplate)$/i.test(name)) {
          lib.presets.push(parsePreset(await get(), name.replace(/.*\//, '')));
          n++;
        }
      } catch (e) {
        bad.push(e.message);
      }
    };
    for (const f of i.files) {
      if (/\.zip$/i.test(f.name)) {
        const { loadScript } = await import('./util.js');
        await loadScript('vendor/fflate.js');
        const z = fflate.unzipSync(new Uint8Array(await f.arrayBuffer()));
        for (const [k, v] of Object.entries(z)) if (!/__MACOSX|\/$/.test(k)) await one(k, async () => new TextDecoder().decode(v));
      } else await one(f.name, () => f.text());
    }
    saveKV('presets');
    saveKV('luts');
    toast(`Imported ${n}${bad.length ? `. ${bad.length} could not be read: ${bad[0]}` : ''}`, 5000);
    if (n) {
      D.pcat = lib.presets.some((p) => p.group === 'Imported') ? 'Imported' : 'Looks';
      if (D.pcat === 'Looks') D.lg = 'Imported';
    }
    if (app.view === 'develop') build();
  };
  i.click();
}
async function exportPreset(pr) {
  const { saveAll } = await import('./export.js');
  saveAll([[pr.name + '.xmp', new Blob([toXMP({ ...defaults(), ...pr.p }, pr.name)], { type: 'text/xml' })]]);
}
async function exportAll() {
  const { save } = await import('./export.js');
  save('latent-presets.json', new Blob([JSON.stringify({ presets: lib.presets })], { type: 'application/json' }));
}

// --- quick actions
function quickTool() {
  const adapt = (n) => () => applyPreset(ADAPTIVE.find((a) => a.name === n));
  const G = [
    [
      'One tap',
      [
        [
          'Auto everything',
          'wand-sparkles',
          async () => {
            const p = D.rec.p;
            Object.assign(p, autoTone(D.s), autoWB(D.s));
            draw();
            changed('Auto everything', ['light', 'color']);
          },
        ],
        [
          'Straighten',
          'ruler',
          () => {
            upright('level');
          },
        ],
        ['Fix perspective', 'box', () => upright('auto')],
        [
          'Denoise',
          'waves',
          () => {
            Object.assign(D.rec.p, { deepNR: true, nr: 50, cnr: 50 });
            draw();
            changed('Denoise', ['detail']);
          },
        ],
        ['Enlarge', 'maximize-2', () => emit('upscale')],
        ['Match a photo', 'copy-check', () => emit('match')],
      ],
    ],
    [
      'Subject and background',
      [
        ['Pop the subject', 'user-round', adapt('Pop the subject')],
        [
          'Blur background',
          'aperture',
          async () => {
            D.rec.p.lbAmount = 55;
            await focusSubject();
          },
        ],
        ['Gray background', 'contrast', adapt('Black & white background')],
      ],
    ],
    [
      'People',
      [
        ['Smooth skin', 'smile', adapt('Smooth skin')],
        ['Brighten eyes', 'eye', adapt('Brighten eyes')],
        ['Whiten teeth', 'sparkle', adapt('Whiten teeth')],
        ['Light the face', 'sun', adapt('Light the face')],
        ['Portrait polish', 'sparkles', adapt('Full portrait polish')],
        [
          'Blemishes',
          'bandage',
          () => {
            setTool('retouch');
            spots('blemish');
          },
        ],
        ['Open eyes', 'scan-eye', () => emit('openeyes')],
        [
          'Red eye',
          'eye-off',
          () => {
            setTool('retouch');
            redEyes();
          },
        ],
      ],
    ],
    [
      'Sky and land',
      [
        ['Dramatic sky', 'cloud-lightning', adapt('Dramatic sky')],
        ['Sunset sky', 'sunset', adapt('Sunset sky')],
        ['Bluer sky', 'cloud', adapt('Bluer sky')],
        ['Greener plants', 'leaf', adapt('Greener plants')],
        ['Clear water', 'droplets', adapt('Clear water')],
        ['Lift the land', 'mountain', adapt('Lift the land')],
      ],
    ],
    [
      'Clean up',
      [
        [
          'Dust spots',
          'scan-search',
          () => {
            setTool('retouch');
            spots('dust');
          },
        ],
        [
          'Remove something',
          'eraser',
          () => {
            D.retouch.mode = 'remove';
            setTool('retouch');
          },
        ],
      ],
    ],
  ];
  return [
    h('div.hd', h('h3', 'Quick actions')),
    h('button.ask', { onclick: () => emit('assistant') }, icon('message-circle', 18), h('span', 'Describe the edit you want')),
    G.map(([t, l]) => [
      sub(t),
      h(
        'div.qa',
        l.map(([n, i, f]) => h('button', { onclick: f }, icon(i, 20), h('span', n))),
      ),
    ]),
  ];
}
// --- history
function histTool() {
  const box = h('div.hs');
  hist(D.rec).then((H) => {
    box.append(
      row(
        tbtn('Undo', () => undo(D.rec), '', 'undo-2'),
        tbtn('Redo', () => redo(D.rec), '', 'redo-2'),
      ),
      h(
        'div.hd',
        h('h4', 'Snapshots'),
        btn('plus', 'Save snapshot', async () => {
          const v = await promptDlg('Snapshot name', 'Version ' + (H.snaps.length + 1));
          if (v) snapshot(D.rec, v);
        }),
      ),
      H.snaps.length
        ? H.snaps.map((s, i) =>
            h(
              'div.hi',
              h(
                'button.n',
                {
                  onclick: async () => {
                    D.rec.p = complete(clone(s.p));
                    await commit(D.rec, 'Snapshot: ' + s.name);
                  },
                },
                icon('bookmark', 14),
                s.name,
              ),
              btn('trash-2', 'Delete snapshot', () => dropSnap(D.rec, i)),
            ),
          )
        : hint('Save a snapshot to keep a version you like.'),
      row(
        tbtn(
          'Make a virtual copy',
          () => {
            const c = virtualCopy(D.rec);
            toast('Copy made. The original file is shared, so it takes no extra space.');
            emit('goto', c);
          },
          '',
          'copy-plus',
        ),
      ),
      h('h4', 'History'),
      h(
        'div',
        H.steps
          .map((s, i) => h('button.hi' + (i === H.i ? '.on' : i > H.i ? '.fut' : ''), { onclick: () => goStep(D.rec, i) }, s.label))
          .reverse(),
      ),
    );
  });
  return [h('div.hd', h('h3', 'History')), box];
}
function infoTool() {
  const b = h('div');
  import('./library.js').then((m) => b.append(m.infoPanel([D.rec])));
  return [b];
}

export async function matchTo(refCanvas) {
  const E = engine(),
    p = effective(beforeP(D.rec.p)),
    [w, hh] = E.size(D.s, p),
    k = 360 / Math.max(w, hh),
    cur = E.pixels(D.s, p, Math.round(w * k), Math.round(hh * k));
  const t = canvas(360, (360 * refCanvas.height) / refCanvas.width),
    x = t.getContext('2d', { willReadFrequently: true });
  x.drawImage(refCanvas, 0, 0, t.width, t.height);
  const o = matchLook(cur, x.getImageData(0, 0, t.width, t.height));
  D.rec.p = complete({ ...D.rec.p, ...o });
  draw();
  await changed('Match look', ['curve', 'grade', 'color']);
  build();
}
export { auto, spots, upright, reset, sync, host as panelHost };
