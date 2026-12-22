// The Retouch panel.
import { D, draw, overlay, refresh, setBusy } from './stage.js';
import { emit } from './store.js';
import { h, tbtn, confirmDlg } from './util.js';
import { WAYS } from './erase.js';
import { isNew, removeSpot, removeFound } from './retouch-stage.js';

// Set by panels.js, which owns the shared controls.
let ui;
export const connectRetouch = (o) => (ui = o);

const MODES = [
  ['remove', 'Remove', 'eraser'],
  ['heal', 'Heal', 'bandage'],
  ['clone', 'Clone', 'stamp'],
  ['redeye', 'Red eye', 'eye'],
  ['gen', 'Generative', 'sparkles'],
];
const HINTS = {
  remove: 'Paint over anything you want gone, with its shadow. It is rebuilt from the rest of the photo, on your device.',
  object: 'Draw a line across a thing, or a loop around it. Its edges are found for you.',
  heal: 'Copies texture from nearby and matches color and light.',
  clone: 'Copies pixels exactly from another spot. Drag the dashed circle to choose where.',
  redeye: 'Tap the red pupil.',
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
    row(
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
    hint(HINTS[R.mode === 'remove' && R.pick === 'object' ? 'object' : R.mode]),
    spotCard(p),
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
