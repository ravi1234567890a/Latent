// The Retouch panel.
import { D, draw, overlay, refresh, setBusy } from './stage.js';
import { emit } from './store.js';
import { h, tbtn, confirmDlg, toast, uid } from './util.js';
import { engine } from './core.js';
import { faces } from './ai.js';
import { WAYS } from './erase.js';
import { isNew, removeSpot, removeFound } from './retouch-stage.js';

// Set by panels.js, which owns the shared controls.
let ui;
export const connectRetouch = (o) => (ui = o);

const MODES = [
  ['remove', 'Remove', 'eraser'],
  ['portrait', 'Portrait', 'smile'],
  ['heal', 'Heal', 'bandage'],
  ['clone', 'Clone', 'stamp'],
  ['redeye', 'Red eye', 'eye'],
  ['gen', 'Generative', 'sparkles'],
];
const HINTS = {
  remove: 'Paint over anything you want gone, with its shadow. It is rebuilt from the rest of the photo, on your device.',
  object: 'Draw a line across a thing, or a loop around it. Its edges are found for you.',
  portrait: 'Pores and the shape of the face are kept. Remove single blemishes with the button below.',
  heal: 'Copies texture from nearby and matches color and light.',
  clone: 'Copies pixels exactly from another spot. Drag the dashed circle to choose where.',
  redeye: 'Tap the red pupil. It does not have to be exact.',
  pet: 'Tap the glowing pupil. Works for green, yellow, blue, white and red glow.',
  gen: 'Paint an area and describe what should be there. Needs your own API key in Settings.',
};
const quiet = { live: false, done() {} };

function spotCard(p) {
  const { slider, chips, row, changed, build } = ui,
    q = p.heals[D.heal],
    again = async (label, busy) => {
      setBusy(busy);
      await refresh();
      changed(label, ['heals']);
      build();
    };
  if (!q) return null;
  const name = q.label || MODES.find((r) => r[0] === q.mode)?.[1] || 'Spot';
  return h(
    'div.card',
    h('b', `${name} ${D.heal + 1}`),
    isNew(q) &&
      chips(
        [
          ['new', 'Done'],
          ['add', 'Add to it', 'plus'],
          ['cut', 'Take away', 'minus'],
        ],
        () => D.retouch.edit,
        (v) => {
          D.retouch.edit = v;
          build();
        },
      ),
    (isNew(q) || q.mode !== 'remove') &&
      slider({ key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, () => q, {
        live: false,
        done: () => {
          refresh();
          changed('Spot opacity', ['heals']);
        },
      }),
    q.mode === 'redeye' &&
      q.v &&
      slider({ key: 'dark', label: 'Darkness', min: 0, max: 100, step: 1, def: 70 }, () => q, {
        live: false,
        done: () => {
          refresh();
          changed('Pupil darkness', ['heals']);
        },
      }),
    row(
      q.pet &&
        tbtn(
          q.spark === 0 ? 'Add sparkle' : 'Remove sparkle',
          () => {
            q.spark = q.spark === 0 ? 1 : 0;
            again('Eye sparkle', 'Fixing the eye');
          },
          '',
          'sparkle',
        ),
      isNew(q) &&
        tbtn(
          `Try another (${((q.v || 0) % WAYS.length) + 1} of ${WAYS.length})`,
          () => {
            q.v = ((q.v || 0) + 1) % WAYS.length;
            again('Another result', 'Removing');
          },
          '',
          'refresh-cw',
        ),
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
      tbtn('Delete', removeSpot, '', 'trash-2'),
    ),
  );
}
// ---------- portrait ----------
const SLIDERS = [
  ['skin', 'Smooth skin'],
  ['tone', 'Even skin tone'],
  ['shine', 'Reduce shine'],
  ['under', 'Brighten under eyes'],
  ['teeth', 'Whiten teeth'],
  ['eyes', 'Brighten eyes'],
];
const NATURAL = { skin: 35, tone: 30, shine: 30, under: 35, teeth: 30, eyes: 20 };
const centre = (f) => [f.box[0] + f.box[2] / 2, f.box[1] + f.box[3] / 2, f.box[2]].map((v) => +v.toFixed(4));
let facesOf = null;
async function lookForFaces() {
  const s = D.s,
    R = D.retouch;
  R.faces = null;
  R.who = -1;
  facesOf = s;
  setBusy('Looking for faces');
  let f = [];
  try {
    f = await faces(engine(), s);
  } catch (e) {
    toast(e.message, 5000);
  } finally {
    setBusy('');
  }
  if (D.s !== s) return;
  R.faces = f;
  overlay();
  ui.build();
}
const entryFor = (f) => {
  const c = centre(f);
  return D.rec.p.heals.find((q) => q.mode === 'portrait' && Math.hypot(q.face[0] - c[0], q.face[1] - c[1]) < c[2] * 0.4);
};
function portraitCard() {
  const { slider, chips, row, hint, changed, build } = ui,
    R = D.retouch;
  if (facesOf !== D.s) {
    lookForFaces();
    return hint('Looking for faces');
  }
  if (!R.faces) return hint('Looking for faces');
  if (!R.faces.length) return hint('No faces found in this photo.');
  const who = R.who >= 0 && R.faces[R.who] ? [R.faces[R.who]] : R.faces;
  let timer;
  const set = (o) => {
    for (const f of who) {
      let q = entryFor(f);
      if (!q) D.rec.p.heals.push((q = { id: uid(), mode: 'portrait', label: 'Portrait', face: centre(f) }));
      Object.assign(q, o);
    }
  };
  const finish = async (label) => {
    clearTimeout(timer);
    const p = D.rec.p;
    p.heals = p.heals.filter((q) => q.mode !== 'portrait' || SLIDERS.some(([k]) => q[k]));
    await refresh();
    changed(label, ['heals']);
  };
  const view = {};
  for (const [k] of SLIDERS)
    Object.defineProperty(view, k, {
      get: () => entryFor(who[0])?.[k] || 0,
      set: (v) => set({ [k]: v }),
    });
  return [
    R.faces.length > 1 &&
      chips(
        [[-1, 'Everyone'], ...R.faces.map((_, i) => [i, 'Face ' + (i + 1)])],
        () => R.who,
        (v) => {
          R.who = +v;
          build();
          overlay();
        },
        '.scroll',
      ),
    SLIDERS.map(([key, label]) =>
      slider({ key, label, min: 0, max: 100, step: 1, def: 0 }, () => view, {
        live: false,
        input: () => {
          clearTimeout(timer);
          timer = setTimeout(refresh, 220);
        },
        done: () => finish(label),
      }),
    ),
    row(
      tbtn(
        'Natural polish',
        async () => {
          set(NATURAL);
          await finish('Natural polish');
          build();
        },
        '.pri',
        'wand-sparkles',
      ),
      who.some(entryFor) &&
        tbtn(
          'Reset',
          async () => {
            set(Object.fromEntries(SLIDERS.map(([k]) => [k, 0])));
            await finish('Reset portrait');
            build();
          },
          '',
          'rotate-ccw',
        ),
    ),
  ];
}
function peopleCard() {
  const { row, hint, build } = ui,
    n = D.found.filter((f) => f.on).length;
  return h(
    'div.card',
    h('b', D.found.length > 1 ? `${D.found.length} people found` : '1 person found'),
    hint('Red ones will be removed. Tap a person on the photo to change that.'),
    row(
      tbtn(n ? `Remove ${n}` : 'Remove', () => n && removeFound(), n ? '.pri' : '', 'eraser'),
      tbtn('Cancel', () => {
        D.found = null;
        overlay();
        build();
      }),
    ),
  );
}
export function retouchTool({ spots, redEyes }) {
  const { slider, chips, row, sub, hint, changed, build } = ui,
    p = D.rec.p,
    R = D.retouch;
  if (D.heal != null && !p.heals[D.heal]) D.heal = null;
  if (D.found) return [h('div.hd', h('h3', 'Retouch')), peopleCard()];
  return [
    h('div.hd', h('h3', 'Retouch'), p.heals.length ? h('span.dim', p.heals.length + (p.heals.length > 1 ? ' spots' : ' spot')) : null),
    chips(
      MODES,
      () => R.mode,
      (v) => {
        R.mode = v;
        R.edit = 'new';
        D.heal = null;
        build();
        overlay();
      },
      '.scroll',
    ),
    R.mode === 'remove' &&
      chips(
        [
          ['paint', 'Paint', 'brush'],
          ['object', 'Select object', 'mouse-pointer-click'],
        ],
        () => R.pick,
        (v) => {
          R.pick = v;
          build();
        },
      ),
    R.mode === 'redeye' &&
      chips(
        [
          [0, 'Person'],
          [1, 'Pet'],
        ],
        () => (R.pet ? 1 : 0),
        (v) => {
          R.pet = +v;
          build();
        },
      ),
    R.mode === 'portrait' && portraitCard(),
    hint(HINTS[R.mode === 'remove' && R.pick === 'object' ? 'object' : R.mode === 'redeye' && R.pet ? 'pet' : R.mode]),
    spotCard(p),
    R.mode !== 'portrait' &&
      !(R.mode === 'remove' && R.pick === 'object' && R.edit === 'new') &&
      slider({ key: 'size', label: 'Brush size', min: 0.3, max: 30, step: 0.1, def: 3 }, () => R, quiet),
    ['heal', 'clone'].includes(R.mode) && [
      slider({ key: 'feather', label: 'Feather', min: 0, max: 100, step: 1, def: 40 }, () => R, quiet),
      slider({ key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, () => R, quiet),
    ],
    sub('Automatic'),
    row(
      // searchPeople (background people) is built but has no button yet: it finds false people and misses heads
      tbtn('Dust spots', () => spots('dust'), '', 'scan-search'),
      tbtn('Blemishes', () => spots('blemish'), '', 'smile'),
      tbtn('Red eyes', redEyes, '', 'eye'),
      tbtn('Open closed eyes', () => emit('openeyes'), '', 'scan-eye'),
    ),
    row(
      tbtn(
        R.dust ? 'Hide dust view' : 'Show dust view',
        () => {
          R.dust = !R.dust;
          draw();
          build();
        },
        R.dust ? '.on' : '',
        'contrast',
      ),
    ),
    R.dust && [
      slider({ key: 'dustAt', label: 'Dust sensitivity', min: 0, max: 100, step: 1, def: 50 }, () => R, {
        live: false,
        input: () => draw(),
        done() {},
      }),
      hint('Dust shows as white dots on black. Pick Heal or Remove and tap each one.'),
    ],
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
          R.pins === false ? 'Show markers' : 'Hide markers',
          () => {
            R.pins = R.pins === false;
            overlay();
            build();
          },
          '',
          'circle-dot',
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
