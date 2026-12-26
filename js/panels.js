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
  GROUPS,
  defaults,
  maskDefaults,
  complete,
  effective,
  pick,
  merge,
  changedGroups,
  lin,
  setVigCenter,
} from './params.js';
import { mapping } from './geometry.js';
import { autoWB, matchLook, ADAPTIVE } from './recipes.js';
import { connectRetouch, retouchTool } from './retouch-ui.js';
import { connectColor, mixerUI, gradeUI, clearViz } from './color-panels.js';
import { isOldLight, updateLight } from './light-tone.js';
import { autoLight, AUTO_KEYS } from './light-auto.js';
import { curveEditor } from './light-curve.js';
import { peekFor } from './light-peek.js';
import { hdrPanel } from './light-hdr.js';
import { h, icon, btn, tbtn, toast, dialog, promptDlg, confirmDlg, menu, clamp, clone, uid, loadJSON, canvas, $ } from './util.js';
import { lib, saveKV, emit, on } from './store.js';
import { presetTool, previews, applyPreset } from './presets.js';
import { upright, autoLevel, fitCrop } from './perspective.js';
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
        const at = D.mask.comps.indexOf(D.comp); // keep the same part selected
        D.mask = d.p.masks.find((m) => m.id === D.mask.id) || null;
        D.comp = D.mask?.comps[at] || null;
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
    if (inMask() && KEY_SECTION[key]) D.hideOv = !fin; // show the edit, not the overlay, while dragging
    opt.peek?.(fin);
    if (opt.live !== false) draw(!fin);
    if (fin) (opt.done || (() => changed(label, [KEY_SECTION[key]].filter(Boolean))))();
  };
  r.oninput = () => set(+r.value);
  r.onchange = () => set(+r.value, true);
  const again = (e) => (e.shiftKey && opt.auto ? opt.auto() : set(d, true));
  r.ondblclick = again;
  row.firstChild.ondblclick = (e) => {
    e.preventDefault();
    again(e);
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
// A slider that reshapes the photo: the crop follows, so no empty corners show.
const fitted = (s, sec) =>
  sl(s.key, {
    input: () => fitCrop(true),
    done: () => {
      fitCrop();
      draw();
      changed(s.label, [sec]);
    },
  });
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

// Paint over what the depth got wrong.
const lensBrush = () => {
  const set = async (v) => {
    D.lbBrush = D.lbBrush === v ? null : v;
    endPick();
    if (D.lbBrush) {
      P().lbV = 2;
      if (!P().lbAmount) P().lbAmount = 50;
      await refresh();
    }
    draw();
    build();
  };
  return [
    sub('Touch up'),
    row(
      tbtn('Paint sharp', () => set('sharp'), D.lbBrush === 'sharp' ? '.pri' : '', 'brush'),
      tbtn('Paint blur', () => set('blur'), D.lbBrush === 'blur' ? '.pri' : '', 'aperture'),
    ),
    D.lbBrush && brushSliders(),
    P().lbPaint?.length > 0 &&
      row(
        tbtn('Remove touch-ups', () => {
          P().lbPaint = [];
          draw();
          changed('Remove touch-ups', ['blur']);
          build();
        }),
      ),
  ];
};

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
      !inMask() && tbtn('Auto one slider', autoOneMenu, '', 'sliders-horizontal'),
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
    SECTIONS.light.sliders.map((s) => sl(s.key, { auto: () => autoOne(s.key), peek: peekFor(s.key) })),
    !inMask() &&
      (D.s?.headroom > 1.05
        ? hint('This photo holds highlight detail beyond normal white. Turn on HDR to edit it and show it on HDR screens.')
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
            clearViz();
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
  curve: () => [curveUI(), sl('cSat'), sub('Regions'), ['pHi', 'pLi', 'pDa', 'pSh'].map((k) => sl(k))],
  hdr: () => hdrPanel({ P, changed, sl, toggle, hint, sub, build }),
  mixer: mixerUI,
  grade: gradeUI,
  effects: () => {
    const k = SECTIONS.effects.sliders.filter((s) => !inMask() || !MASK_KEYS_SKIP.has(s.key)).map((s) => s.key);
    return inMask()
      ? k.map((x) => sl(x))
      : [
          k.slice(0, 3).map((x) => sl(x)),
          sub('Vignette'),
          chips(
            [
              ['light', 'Light'],
              ['color', 'Rich color'],
              ['paint', 'Paint'],
            ],
            () => P().vigStyle || 'light',
            (v) => {
              P().vigStyle = v;
              if (!P().vig) P().vig = -40;
              sync();
              draw();
              changed('Vignette style', ['effects']);
            },
          ),
          k.filter((x) => /^vig(?![XY])/.test(x)).map((x) => sl(x)),
          row(
            tbtn(
              'Tap to center',
              () => {
                if (!P().vig) P().vig = -40;
                sync();
                draw();
                startPick({ type: 'vigCenter' }, 'Tap where the vignette should be centered');
              },
              D.pick?.type === 'vigCenter' ? '.pri' : '',
              'focus',
            ),
            tbtn('Center on subject', vignetteSubject, '', 'user'),
          ),
          ['vigX', 'vigY'].map((x) => sl(x)),
          sub('Film grain'),
          k.filter((x) => /^grain/.test(x)).map((x) => sl(x)),
          P().grain > 0 &&
            P().grainV < 2 && [
              hint(
                'This photo uses the earlier film grain and still looks the same. The new grain looks right at every zoom level and in every export.',
              ),
              row(
                tbtn('Update grain', () => {
                  P().grainV = 2;
                  draw();
                  changed('Update grain', ['effects']);
                  build();
                }),
              ),
            ],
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
    toggle(
      'Show depth',
      () => D.lbMap,
      async (v) => {
        D.lbMap = v;
        if (v && !D.s.bmpTex.depth) {
          setBusy('Measuring depth');
          try {
            await AI.depth(engine(), D.s);
          } catch (e) {
            D.lbMap = false;
            toast(e.message);
          }
          setBusy('');
          sync();
        }
        draw();
        build();
      },
    ),
    D.lbMap && h('p.hint', 'Orange is blurred in front of the focus, blue is blurred behind it. The rest stays sharp.'),
    lensBrush(),
    P().lbAmount > 0 &&
      P().lbV < 2 && [
        h('p.hint', 'This photo uses the first version of lens blur. The new one is smoother and cleaner around edges.'),
        row(
          tbtn('Update lens blur', () => {
            P().lbV = 2;
            draw();
            changed('Update lens blur', ['blur']);
            build();
          }),
        ),
      ],
  ],
  detail: () =>
    inMask()
      ? ['sharp', 'nr', 'cnr', 'moire'].map((k) => sl(k))
      : [
          ['sharp', 'sharpR', 'sharpD'].map((k) => sl(k)),
          sl('sharpM', {
            input: () => {
              D.edges = P().dv > 1; // white is sharpened, black is left alone
            },
            done: () => {
              D.edges = false;
              draw();
              changed('Masking', ['detail']);
            },
          }),
          sub('Noise reduction'),
          sl('dn', {
            done: async () => {
              changed('AI denoise', ['detail']);
              await refresh();
            },
          }),
          hint('Measures the noise in this photo and removes it with an AI model on your device. The first time takes a moment.'),
          P().deepNR &&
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
          fitCrop();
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
      row(tbtn('Remove color fringes', removeFringes, '', 'wand')),
      SECTIONS.optics.sliders.map((s) => (['dist', 'lpDist'].includes(s.key) ? fitted(s, 'optics') : sl(s.key))),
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
    D.pick?.guides && hint('Draw up to four lines along edges that should be straight up or level. Drag the ends to adjust them.'),
    P().guides?.length > 0 &&
      row(
        tbtn(
          'Remove last line',
          () => {
            P().guides = P().guides.slice(0, -1);
            emit('guides');
          },
          '',
          'undo-2',
        ),
        tbtn(
          'Clear lines',
          () => {
            P().guides = [];
            emit('guides');
          },
          '',
          'trash-2',
        ),
      ),
    SECTIONS.geometry.sliders.map((s) => fitted(s, 'geometry')),
    toggle(
      'Crop away empty edges',
      () => D.keepCrop !== false,
      (v) => {
        D.keepCrop = v;
        if (!v) return;
        fitCrop();
        draw();
        changed('Crop away empty edges', ['crop']);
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
function autoOne(k) {
  if (inMask()) return toast('Auto works on the whole photo.');
  Object.assign(P(), autoLight(D.s, P(), k));
  draw();
  sync();
  changed('Auto ' + SLIDER[k].label.toLowerCase(), ['light']);
}
const autoOneMenu = (e) =>
  menu(
    e.currentTarget,
    AUTO_KEYS.map((k) => ({ label: SLIDER[k].label, fn: () => autoOne(k) })),
  );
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
  Object.assign(p, autoLight(D.s, p));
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
const curveUI = () => curveEditor({ P, changed, chips, row, bind: (f) => binds.push(f) });
// Color mixer, point color and grading live in color-panels.js.
connectRetouch({ slider, chips, row, sub, hint, changed, build });
connectColor({ slider, chips, row, sub, P, inMask, changed, build: () => build(), sync, bind: (f) => (binds.push(f), f()) });

// ---------- geometry, optics, blur ----------
async function removeFringes() {
  const s = D.s,
    p = D.rec.p;
  setBusy('Looking for color fringes');
  await new Promise((r) => setTimeout(r, 30));
  try {
    const { how, ...v } = (await import('./fringe.js')).autoFringe(s, p);
    if (D.s !== s) return;
    const none = Math.abs(v.caR) < 4 && Math.abs(v.caB) < 4 && !v.dfP && !v.dfG;
    if (none) toast('No color fringes found.');
    else {
      Object.assign(p, v);
      draw();
      sync();
      changed('Remove color fringes', ['optics']);
    }
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy('');
  }
}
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
async function vignetteSubject() {
  setBusy('Finding the subject');
  try {
    const p = D.rec.p,
      s = D.s,
      m = await AI.subject(engine(), s);
    let sum = 0,
      x = 0,
      y = 0;
    for (let j = 0; j < m.h; j += 2)
      for (let i = 0; i < m.w; i += 2) {
        const v = m.data[j * m.w + i];
        if (v < 128) continue;
        sum += v;
        x += v * i;
        y += v * j;
      }
    if (!sum) return toast('No clear subject in this photo. Use Tap to center.');
    setVigCenter(p, ...mapping(p, s.w, s.h, s.lens).toOut(x / sum / m.w, y / sum / m.h));
    if (!p.vig) p.vig = -40;
    changed('Vignette center', ['effects']);
    sync();
    draw();
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy('');
  }
}
export async function focusSubject() {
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
            if (D.viz || D.lbMap || D.lbBrush) {
              D.lbMap = false;
              D.lbBrush = null;
              clearViz();
              draw();
            }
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
          k !== 'hdr' &&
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
  D.lbMap = false;
  D.lbBrush = null;
  clearViz();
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
  D.preview = null;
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
        retouch: () => retouchTool({ spots, redEyes }),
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
                clearViz();
                draw();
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
        setAngle(v, undefined, true);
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
        setAngle(p.crop.a);
        draw();
        changed('Straighten', ['crop']);
      },
    }),
    row(
      tbtn('Auto level', autoLevel, '', 'wand'),
      tbtn(
        'Draw a line',
        () => {
          startPick({ type: 'level' }, 'Drag along something that should be level or upright');
          build();
        },
        D.pick?.type === 'level' ? '.pri' : '',
        'ruler',
      ),
    ),
    row(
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
// The panel lives in retouch-ui.js, painting on the photo in retouch-stage.js.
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
    const pl = AI.plain(engine(), D.s, 2600),
      d = pl.id.data;
    D.s.plain = null;
    for (const x of f)
      for (const [c, e] of [
        [468, 469],
        [473, 474],
      ]) {
        const [a, b] = [x.lm[c][0] * pl.W, x.lm[c][1] * pl.H],
          r = Math.max(2, Math.hypot(x.lm[e][0] * pl.W - a, x.lm[e][1] * pl.H - b));
        let all = 0,
          red = 0,
          sx = 0,
          sy = 0;
        for (let v = Math.max(0, Math.floor(b - r)); v <= Math.min(pl.H - 1, b + r); v++)
          for (let u = Math.max(0, Math.floor(a - r)); u <= Math.min(pl.W - 1, a + r); u++) {
            if (Math.hypot(u - a, v - b) > r) continue;
            const i = (v * pl.W + u) * 4;
            all++;
            if (d[i] > 60 && d[i] > 1.75 * (Math.max(d[i + 1], d[i + 2]) + 8)) {
              red++;
              sx += u;
              sy += v;
            }
          }
        if (red > 3 && red > all * 0.08) {
          D.rec.p.heals.push({
            id: uid(),
            mode: 'redeye',
            v: 2,
            pts: [[+(sx / red / pl.W).toFixed(4), +(sy / red / pl.H).toFixed(4)]],
            r: +(r / Math.max(pl.W, pl.H)).toFixed(5),
            opacity: 100,
          });
          n++;
        }
      }
    if (n) {
      await refresh();
      changed('Fix red eyes', ['heals']);
      build();
      toast(`Fixed ${n} eye${n > 1 ? 's' : ''}.`);
    } else toast(f.length ? 'No red eyes found. You can also tap one with the Red eye tool.' : 'No faces found.');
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
            fn: () => (x[0] === 'people' ? pickPeople(op) : x[0] === 'scene' ? pickScene(op) : addComp(x[0], x[1], op)),
          },
    ),
  );
}
async function pickScene(op) {
  setBusy('Looking at the scene');
  let l = [];
  try {
    l = await AI.sceneFound(engine(), D.s);
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
  if (!l.length) return toast('No separate scene parts found in this photo.');
  const d = dialog(
    'Scene',
    h(
      'div.gridb',
      l.map(([k, label, share]) =>
        tbtn(`${label} ${Math.max(1, Math.round(share * 100))}%`, () => {
          d.close();
          addComp(k, label, op);
        }),
      ),
    ),
  );
}
// Choose people by their picture, then what to select on them.
async function pickPeople(op) {
  const s = D.s;
  setBusy('Finding people');
  let l = [];
  try {
    l = await AI.people(engine(), s);
  } catch (e) {
    toast(e.message);
  }
  setBusy('');
  if (D.s !== s) return;
  if (!l.length) return toast('No people found. Try Subject or Object.', 4000);
  const one = op === 'int', // an intersection takes one choice
    keys = Object.keys(AI.PEOPLE_PARTS),
    who = new Set(l.length === 1 ? [0] : []),
    parts = new Set(['person']),
    pl = AI.plain(engine(), s);
  let apart = false;
  const face = (q, i) => {
    const c = canvas(112, 112),
      side = Math.min(q.box[2] * pl.W, q.box[3] * pl.H),
      [cx, cy, z] = q.face
        ? [q.face[0] * pl.W, q.face[1] * pl.H, q.face[2] * pl.W * 2]
        : [(q.box[0] + q.box[2] / 2) * pl.W, q.box[1] * pl.H + side / 2, side * 1.15];
    c.getContext('2d').drawImage(pl.c, cx - z / 2, cy - z / 2, z, z, 0, 0, 112, 112);
    return h('button.pp', { type: 'button', onclick: () => pick(who, i) }, c, h('span', 'Person ' + (i + 1)));
  };
  const pick = (set, v) => {
    if (set.has(v)) {
      if (set === who || set.size > 1) set.delete(v);
    } else {
      // "Whole person" already holds every part.
      if (one || v === 'person') set.clear();
      if (set === parts && v !== 'person') set.delete('person');
      set.add(v);
    }
    show();
  };
  const A = h('div.pps', l.map(face)),
    B = h(
      'div.chips',
      keys.map((k) => h('button', { type: 'button', onclick: () => pick(parts, k) }, AI.PEOPLE_PARTS[k])),
    ),
    show = () => {
      [...A.children].forEach((b, i) => b.setAttribute('aria-pressed', who.has(i)));
      [...B.children].forEach((b, i) => b.setAttribute('aria-pressed', parts.has(keys[i])));
    };
  show();
  dialog(
    'People',
    [
      l.length > 1 && h('p.hint', one ? 'Choose one person, or none for everyone.' : 'Choose one or more people, or none for everyone.'),
      A,
      sub('What to select'),
      B,
      !op &&
        toggle(
          'Separate mask for each',
          () => apart,
          (v) => {
            apart = v;
          },
        ),
    ].filter(Boolean),
    [
      { label: 'Cancel' },
      {
        label: op ? { add: 'Add', sub: 'Subtract', int: 'Intersect' }[op] : 'Create mask',
        primary: true,
        fn: () => {
          const all = l.map((_, i) => i),
            W = who.size && who.size < l.length ? all.filter((i) => who.has(i)) : apart ? all : [undefined];
          (async () => {
            let first = true;
            for (const w of W)
              for (const k of parts) {
                const label =
                  w == null ? AI.PEOPLE_PARTS[k] : `Person ${w + 1}` + (k === 'person' ? '' : ' ' + AI.PEOPLE_PARTS[k].toLowerCase());
                await addComp(k, label, op || (first || apart ? undefined : 'add'), {
                  who: w,
                  name: !apart && W.length > 1 ? `${W.length} people` : null,
                });
                first = false;
              }
          })();
        },
      },
    ],
  );
}
export async function addComp(type, name, op, extra) {
  const inv = type === 'bg';
  if (inv) type = 'subject';
  const c = { type, op: op || 'add', inv };
  if (extra?.who != null) c.who = extra.who;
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
    m = newMask(extra?.name || name);
    p.masks.push(m);
  }
  m.comps.push(c);
  D.tool = 'masks';
  D.mask = p.masks.find((x) => x.id === m.id);
  D.comp = c;
  D.showMask ||= 4;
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
const CN = (c) => (c.who == null ? partName(c) : `Person ${c.who + 1}` + (c.type === 'person' ? '' : ': ' + partName(c).toLowerCase()));
const partName = (c) =>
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
// Small black and white picture of a mask, redrawn only when the mask changes.
const thumbs = new Map();
function maskThumb(m) {
  const E = engine(),
    s = D.s,
    k = 44 / Math.min(s.w, s.h),
    w = Math.min(120, Math.round(s.w * k)),
    hh = Math.min(120, Math.round(s.h * k)),
    n = D.rec.p.masks.length,
    key = s.id + m.id;
  let c = thumbs.get(key);
  if (!c) {
    if (thumbs.size > 80) thumbs.clear();
    thumbs.set(key, (c = h('canvas.mt', { width: w, height: hh, 'aria-hidden': 'true' })));
  }
  requestAnimationFrame(() => {
    if (D.s !== s || !c.isConnected) return;
    E.maskTex(s, m, n);
    const sig = E.maskCache.get(s.id + ':' + m.id)?.sig;
    if (!sig || c.sig === sig) return;
    const q = E.maskPixels(s, m, w, hh, n);
    c.sig = sig;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(q.d.buffer), w, hh), 0, 0);
  });
  return c;
}
function moveMask(q, d) {
  const M = D.rec.p.masks,
    i = M.indexOf(q);
  M.splice(i, 1);
  M.splice(i + d, 0, q);
  draw();
  changed('Reorder masks', ['masks']);
  build();
}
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
            ['people', 'People', 'users'],
            ['object', 'Object', 'mouse-pointer-click'],
            ['brush', 'Brush', 'brush'],
            ['linear', 'Linear', 'square-split-vertical'],
            ['radial', 'Radial', 'circle-dot'],
          ].map(([t, l, i]) => tbtn(l, () => (t === 'people' ? pickPeople() : addComp(t, l)), '', i)),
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
              maskThumb(q),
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
      row(
        tbtn('Pick again', () => startPick({ type: 'color' }, 'Tap the color to select'), '', 'pipette'),
        (c.more?.length || 0) < 4 &&
          tbtn('Add a color', () => startPick({ type: 'color', add: true, force: true }, 'Tap another color to include'), '', 'plus'),
      ),
      c.more?.length > 0 && hint(`Selecting ${c.more.length + 1} colors. Pick again to start over.`),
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
    slider({ key: 'amount', label: 'Amount', min: 0, max: 200, step: 1, def: 100 }, () => m, {
      done: () => changed('Mask amount', ['masks']),
    }),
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
      slider({ key: 'grow', label: 'Shrink or grow', min: -100, max: 100, step: 1, def: 0 }, () => m, {
        done: () => changed('Mask edge', ['masks']),
      }),
      // Only for masks made with the first version of that slider.
      m.edge
        ? slider({ key: 'edge', label: 'Edge level', min: -100, max: 100, step: 1, def: 0 }, () => m, {
            done: () => changed('Mask edge', ['masks']),
          })
        : '',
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
        [4, 'Auto'],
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
const brushSliders = () => {
  const B = () => D.brush;
  return [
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
  ];
};
const brushUI = () => {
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
    brushSliders(),
  );
};
const maskMenu = (a, q) =>
  menu(a, [
    D.rec.p.masks.indexOf(q) < D.rec.p.masks.length - 1 && { label: 'Move up', icon: 'arrow-up-down', fn: () => moveMask(q, 1) },
    D.rec.p.masks.indexOf(q) > 0 && { label: 'Move down', icon: 'arrow-up-down', fn: () => moveMask(q, -1) },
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
export { allPresets, presetRecipe, applyPreset, savePreset, importPresets } from './presets.js';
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
            Object.assign(p, autoWB(D.s));
            Object.assign(p, autoLight(D.s, p));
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
            D.rec.p.dn = 80;
            changed('AI denoise', ['detail']);
            refresh();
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
