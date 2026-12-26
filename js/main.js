// App shell: views, toolbar, shortcuts, settings, backup and the Video workspace.
import { app, engine, undo, redo, snapshot, virtualCopy, hist, AI, renderCanvas } from './core.js';
import {
  lib,
  on,
  emit,
  openDB,
  loadCatalog,
  saveKV,
  savePhoto,
  persistent,
  thumbURL,
  dbGet,
  dbPut,
  dbKeys,
  shelfAll,
  shelfPut,
  wipe,
} from './store.js';
import {
  D,
  mountStage,
  openPhoto,
  draw,
  setZoom,
  zoomLabel,
  bumpBrush,
  setReference,
  focusPeaking,
  setBusy,
  endPick,
  rotate90,
  overlay,
} from './stage.js';
import { mountPanels, setTool, TOOLS, build, scopeBox, addComp } from './panels.js';
import * as Lib from './library.js';
import {
  pickFiles,
  dropFiles,
  importDlg,
  exportDlg,
  mergeDlg,
  upscaleDlg,
  openEyes,
  choosePhoto,
  matchDlg,
  compare,
  duplicates,
  addResult,
} from './dialogs.js';
import { people, map, outputs } from './views.js';
import { startSync, cloudPanel, keyPanel, shareAlbum, sharedView, assistant, generative, markMeta } from './connect.js';
import { save, zip } from './export.js';
import { complete } from './params.js';
import {
  $,
  $$,
  h,
  btn,
  tbtn,
  icon,
  toast,
  dialog,
  confirmDlg,
  promptDlg,
  menu,
  clone,
  clamp,
  debounce,
  loadJSON,
  loadScript,
  job,
  toBlob,
} from './util.js';

const { L, selected, setAll } = Lib;
const phone = () => innerWidth < 900;
const V = {};
let film, bar, strip, frame, researchFrame;

// ---------- views ----------
async function show(v, arg) {
  if (v === 'video') return openVideo();
  if (v === 'research') return openResearch();
  if (v === 'design') return openDesign();
  if (app.view === 'develop' && v !== 'develop') {
    endPick();
    D.before = false;
  }
  app.view = v;
  if (v !== 'library') guardBack();
  const slot = ['library', 'develop'].includes(v) ? v : 'other';
  for (const k in V) V[k].hidden = k !== slot;
  document.body.dataset.view = v;
  topbar();
  tabs('photo');
  if (v === 'library') Lib.refreshLib();
  if (slot === 'other') {
    V.other.replaceChildren();
    V.other.className = 'view oth ' + v;
    try {
      await { people, map, compare: (r) => compare(r, arg || selected()), duplicates, shared: sharedView }[v](V.other, arg);
    } catch (e) {
      V.other.replaceChildren(
        h(
          'div.empty',
          h('p', e.message),
          tbtn('Back to library', () => show('library')),
        ),
      );
    }
  }
}
// The phone's Back button returns to the library instead of closing the app.
function guardBack() {
  if (phone() && !history.state?.latent) history.pushState({ latent: 1 }, '');
}
addEventListener('popstate', () => {
  if (history.state?.latent || app.view === 'library' || app.view == null) return;
  const open = $('.menu') || $('dialog[open]');
  if (open) {
    open.matches('dialog') ? open.close() : open.remove();
    guardBack();
  } else show('library');
});
async function edit(rec) {
  if (!rec) return;
  if (!L.list.includes(rec)) Lib.compute();
  if (app.view !== 'develop') {
    await show('develop');
  }
  if (!app.sel.has(rec.id) || (!app.autoSync && app.sel.size < 2)) app.sel = new Set([rec.id]);
  filmstrip();
  topbar();
  build();
  await openPhoto(rec);
  filmstrip(); // again, now that the new photo is the current one
  topbar();
  if (phone() && !lib.settings.tips) tips();
}
// First-time guidance on phones: one short tip at a time over the edge of the photo, never blocking it.
const TIPS = [
  ['images', 'Swipe left or right for the next photo'],
  ['eye', 'Hold the photo to see the original'],
  ['zoom-in', 'Double-tap or pinch to zoom in'],
  ['chevron-down', 'Tap the lit tool again to hide its controls and see your other photos'],
];
function tips(i = 0) {
  $('.tip')?.remove();
  const done = () => {
    $('.tip')?.remove();
    lib.settings.tips = true;
    saveKV('settings');
  };
  const last = i === TIPS.length - 1;
  V.develop.querySelector('.stage').append(
    h(
      'div.tip',
      { role: 'note' },
      icon(TIPS[i][0], 20),
      h('span', TIPS[i][1]),
      h('button', { type: 'button', onclick: () => (last ? done() : tips(i + 1)) }, last ? 'Done' : 'Next'),
      !last && btn('x', 'Skip tips', done),
    ),
  );
}
const near = (d) => {
  const i = L.list.findIndex((r) => r.id === app.cur?.id);
  const n = L.list[clamp(i + d, 0, L.list.length - 1)];
  if (n && n !== app.cur) edit(n);
};
function openVideo() {
  if (!frame) {
    const box = V.video,
      f = h('iframe', { title: 'Video editor', allow: 'microphone; fullscreen; autoplay; screen-wake-lock; clipboard-write' });
    box.replaceChildren(h('div.empty', h('p', 'Opening the video editor')));
    fetch('video/index.html')
      .then((r) => {
        if (!r.ok) throw 0;
        frame = f;
        f.onload = () => f.contentWindow.studioShown?.();
        f.src = 'video/index.html';
        box.replaceChildren(f);
      })
      .catch(() =>
        box.replaceChildren(
          h(
            'div.empty',
            h('p', 'The video editor is still being built. It will open here.'),
            tbtn('Back to photos', () => show('library')),
          ),
        ),
      );
  }
  app.view = 'video';
  guardBack();
  for (const k in V) V[k].hidden = k !== 'video';
  document.body.dataset.view = 'video';
  topbar();
  tabs('video');
  if (frame) frame.contentWindow.studioShown?.(); // after the layout change, because the editor measures the space above it
}
function openResearch() {
  if (!researchFrame) {
    const box = V.research;
    const f = h('iframe', { title: 'Research Desk', allow: 'fullscreen; clipboard-write' });
    box.replaceChildren(h('div.empty', h('p', 'Opening Latent Research Desk')));
    fetch('research/index.html').then((r) => {
      if (!r.ok) throw new Error('Research Desk could not be loaded.');
      researchFrame = f;
      f.src = 'research/index.html';
      box.replaceChildren(f);
    }).catch(() => box.replaceChildren(h('div.empty', h('p', 'Research Desk could not be loaded.'))));
  }
  app.view = 'research';
  guardBack();
  for (const k in V) V[k].hidden = k !== 'research';
  document.body.dataset.view = 'research';
  topbar();
  tabs('research');
}
// The Design workspace: layered editing in its own page, like Video.
let designFrame;
function openDesign() {
  if (!designFrame) {
    designFrame = h('iframe', { title: 'Design editor', allow: 'fullscreen; clipboard-write', src: 'design/index.html' });
    designFrame.onload = () => designFrame.contentWindow.studioShown?.();
    V.design.replaceChildren(designFrame);
  }
  app.view = 'design';
  guardBack();
  for (const k in V) V[k].hidden = k !== 'design';
  document.body.dataset.view = 'design';
  topbar();
  tabs('design');
  designFrame.contentWindow?.studioShown?.();
}
async function toDesign() {
  const rec = D.rec;
  if (!rec) return;
  const j = job('Preparing the photo for Design');
  try {
    const c = await renderCanvas(rec, 4096);
    await shelfPut({
      id: 'for-design',
      kind: 'image',
      name: rec.name.replace(/\.\w+$/, '') + '.png',
      blob: await toBlob(c, 'image/png'),
      source: 'for-design',
      createdAt: Date.now(),
    });
    openDesign();
  } catch (e) {
    toast('Could not send the photo: ' + e.message, 6000);
  } finally {
    j.done();
  }
}
window.studio = {
  save: (n, b) => save(n, b),
  goto: (v) => {
    if (v === 'photo') {
      show('library');
      fromShelf();
    }
  },
  toast: (t) => toast(t),
};
async function fromShelf() {
  try {
    const seen = new Set(lib.settings.shelfSeen || []);
    const l = (await shelfAll()).filter((x) => (x.source === 'video' || x.source === 'design') && x.kind === 'image' && x.blob && !seen.has(x.id));
    for (const x of l) {
      await addResult(x.blob, x.name || 'Video still.jpg', null, { folder: x.source === 'design' ? 'From design' : 'From video' });
      seen.add(x.id);
    }
    if (l.length) {
      lib.settings.shelfSeen = [...seen];
      saveKV('settings');
      toast(`${l.length} picture${l.length > 1 ? 's' : ''} added to your library.`);
    }
  } catch {
    /* the shelf is optional */
  }
}

// ---------- top bar ----------
const tabs = (v) => $$('.ws button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.w === v));
function topbar() {
  const dev = app.view === 'develop',
    lb = app.view === 'library',
    r = app.cur;
  const ws = h(
    'div.ws',
    { role: 'group', 'aria-label': 'Workspace' },
    [
      ['photo', 'Photo'],
      ['design', 'Design'],
      ['video', 'Video'],
      ['research', 'Research'],
    ].map(([k, l]) =>
      h(
        'button',
        {
          data: { w: k },
          'aria-pressed': k === 'photo' ? ['library', 'develop'].includes(app.view) : app.view === k,
          onclick: () => show(k === 'photo' ? 'library' : k),
        },
        l,
      ),
    ),
  );
  const mid = dev
    ? [h('div.nm', h('b', r?.title || r?.name || ''), h('small', `${L.list.indexOf(r) + 1} of ${L.list.length}`))]
    : [h('span#ltitle')];
  const right = dev
    ? [
        btn('undo-2', 'Undo', () => undo(D.rec)),
        btn('redo-2', 'Redo', () => redo(D.rec)),
        btn('eye', 'Hold to see the original', null, '#bfr'),
        btn('columns-2', 'Split before and after', () => run('split'), D.split ? '.on' : ''),
        h('button.zl', { id: 'zl', title: 'Zoom', onclick: zoomMenu }, zoomLabel() || 'Fit'),
        btn('ellipsis', 'More', moreDev),
        tbtn('Export', () => exportDlg(), '.pri', 'share'),
      ]
    : lb
      ? [
          tbtn(
            'Import',
            (e) =>
              menu(e.currentTarget, [
                { label: 'Choose photos', icon: 'image-plus', fn: () => pickFiles() },
                !('ontouchstart' in window && phone()) && { label: 'Choose a folder', icon: 'folder-open', fn: () => pickFiles(true) },
              ]),
            '.pri',
            'image-plus',
          ),
          btn('presentation', 'Slideshow, print, book, web gallery', () => outputs()),
          btn('ellipsis', 'More', moreLib),
        ]
      : [];
  bar.replaceChildren(
    ...[
      dev && phone() ? btn('arrow-left', 'Back to library', () => show('library')) : ws,
      dev && !phone() && btn('layout-grid', 'Back to library', () => show('library')),
      ...mid,
      h('span.sp'),
      ...right,
    ].filter(Boolean),
  );
  const b = $('#bfr');
  if (b) {
    const st = (v) => {
      D.before = v;
      draw();
    };
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId);
      st(true);
    };
    b.onpointerup = b.onpointercancel = () => st(false);
    b.oncontextmenu = (e) => e.preventDefault();
    b.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        st(!D.before);
      }
    };
  }
  if (lb) Lib.header();
}
const zoomMenu = (e) =>
  menu(
    e.currentTarget,
    [
      ['Fit', 0],
      ['50%', 0.5],
      ['100%', 1],
      ['200%', 2],
      ['400%', 4],
    ].map(([l, z]) => ({ label: l, on: D.zoom === z, fn: () => setZoom(z) })),
  );
const moreLib = (e) =>
  menu(e.currentTarget, [
    { label: 'Analyze for search and faces', icon: 'scan-search', fn: () => Lib.analyze([...lib.photos.values()].filter((r) => !r.tags)) },
    { label: 'Find duplicates', icon: 'copy', fn: () => show('duplicates') },
    { label: 'Stack bursts automatically', icon: 'square-stack', fn: () => Lib.autoStack() },
    { label: 'Shared albums', icon: 'share', fn: () => show('shared') },
    '-',
    { label: 'Back up or restore', icon: 'archive', fn: () => settings('backup') },
    { label: 'Settings', icon: 'settings', fn: () => settings() },
    !phone() && { label: 'Keyboard shortcuts', icon: 'keyboard', fn: () => settings('keys') },
    { label: 'Credits', icon: 'info', fn: () => settings('credits') },
  ]);
const moreDev = (e) =>
  menu(e.currentTarget, [
    phone() && { label: 'Split before and after', icon: 'columns-2', on: !!D.split, fn: () => run('split') },
    phone() && { label: `Zoom: ${zoomLabel() || 'Fit'}`, icon: 'zoom-in', fn: () => zoomMenu({ currentTarget: $('#bar [aria-label=More]') }) },
    phone() && { label: 'Scopes', icon: 'chart-area', fn: () => dialog('Scopes', scopeBox()) },
    { label: 'Show clipping', icon: 'triangle-alert', on: D.clip, fn: () => run('clip') },
    { label: 'Soft proof for print', icon: 'printer', on: D.proof, fn: () => run('proof') },
    { label: 'Show faces and focus', icon: 'scan-face', on: D.faces, fn: () => run('faces') },
    { label: 'Focus peaking', icon: 'focus', on: D.focus, fn: () => run('peak') },
    { label: 'Show focus point', icon: 'focus', on: D.af, fn: () => run('af') },
    { label: D.ref ? 'Close reference photo' : 'Reference photo', icon: 'image', on: !!D.ref, fn: () => run('reference') },
    '-',
    { label: 'Open in Design', icon: 'layers', fn: toDesign },
    { label: 'Save snapshot', icon: 'bookmark', fn: () => run('snapshot') },
    { label: 'Virtual copy', icon: 'copy-plus', fn: () => run('vcopy') },
    { label: 'Copy edits', icon: 'copy', fn: () => Lib.copyEdits() },
    { label: 'Paste edits', icon: 'clipboard-paste', fn: () => Lib.pasteEdits() },
    !phone() && {
      label: 'Auto sync selected photos',
      icon: 'refresh-cw',
      on: app.autoSync,
      fn: () => {
        app.autoSync = !app.autoSync;
        toast(app.autoSync ? 'Edits now go to every photo selected in the filmstrip.' : 'Auto sync is off.');
        filmstrip();
      },
    },
    '-',
    { label: 'Enlarge with AI', icon: 'maximize-2', fn: () => upscaleDlg() },
    { label: 'Send to Video', icon: 'clapperboard', fn: () => Lib.toVideo([D.rec]) },
    phone() && { label: 'Touch tips', icon: 'info', fn: () => tips() },
    { label: 'Settings', icon: 'settings', fn: () => settings() },
  ]);

// ---------- filmstrip ----------
const fio = new IntersectionObserver(
  (es) =>
    es.forEach(async (x) => {
      if (!x.isIntersecting) return;
      const r = lib.photos.get(x.target.dataset.id),
        im = x.target.firstChild;
      fio.unobserve(x.target);
      if (r) im.src = (await thumbURL(r)) || '';
    }),
  { rootMargin: '300px' },
);
function filmstrip() {
  // Very long lists show the few hundred photos around the open one.
  const at = Math.floor(L.list.indexOf(app.cur) / 200),
    part = L.list.length > 800 ? L.list.slice(Math.max(0, (at - 1) * 200), Math.max(1, at + 2) * 200) : L.list;
  const want = part.map((r) => r.id).join();
  if (film.dataset.k !== want) {
    film.dataset.k = want;
    film.replaceChildren(
      ...part.map((r) => {
        const b = h(
          'button',
          {
            data: { id: r.id },
            title: r.name,
            onclick: (e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) {
                app.sel.has(r.id) ? app.sel.delete(r.id) : app.sel.add(r.id);
                app.sel.add(app.cur.id);
                filmstrip();
              } else {
                app.sel = app.autoSync && app.sel.has(r.id) ? app.sel : new Set([r.id]);
                edit(r);
              }
            },
          },
          h('img', { alt: r.title || r.name }),
        );
        fio.observe(b);
        return b;
      }),
    );
  }
  for (const b of film.children) {
    b.classList.toggle('on', b.dataset.id === app.cur?.id);
    b.classList.toggle('s', app.sel.size > 1 && app.sel.has(b.dataset.id));
  }
  film.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---------- commands and shortcuts ----------
const dev = (f) => () => {
  if (app.view === 'develop' && D.rec) f();
};
const any = (f) => () => {
  if (['library', 'develop'].includes(app.view)) f(selected());
};
const CMD = {
  import: ['Import photos', 'mod+i', () => pickFiles()],
  export: ['Export', 'mod+e', any(() => exportDlg())],
  library: ['Library', 'g', () => show('library')],
  develop: ['Edit photo', 'e', () => edit(selected()[0] || L.list[0])],
  next: ['Next photo', 'arrowright', dev(() => near(1))],
  prev: ['Previous photo', 'arrowleft', dev(() => near(-1))],
  undo: ['Undo', 'mod+z', () => (app.view === 'library' ? Lib.undoLast() : app.view === 'develop' && D.rec && undo(D.rec))],
  redo: ['Redo', 'mod+shift+z', () => (app.view === 'library' ? Lib.redoLast() : app.view === 'develop' && D.rec && redo(D.rec))],
  zoom: ['Zoom in and out', 'z', dev(() => setZoom(D.zoom ? 0 : 1))],
  before: [
    'Before and after',
    '\\',
    dev(() => {
      D.before = !D.before;
      draw();
    }),
  ],
  split: [
    'Split before and after',
    'y',
    dev(() => {
      D.split = D.split ? 0 : 0.5;
      draw();
      topbar();
    }),
  ],
  clip: [
    'Show clipping',
    'j',
    dev(() => {
      D.clip = !D.clip;
      draw();
    }),
  ],
  proof: [
    'Soft proof',
    's',
    dev(() => {
      D.proof = !D.proof;
      draw();
      toast(D.proof ? 'Showing how matte paper would look. Colors that cannot be printed are marked.' : 'Soft proof is off.');
    }),
  ],
  faces: [
    'Show faces and focus',
    'shift+f',
    dev(async () => {
      D.faces = !D.faces;
      if (D.faces) {
        setBusy('Finding faces');
        try {
          const f = await AI.faces(engine(), D.s);
          if (!f.length) toast('No faces found.');
        } catch (e) {
          toast(e.message);
        }
        setBusy('');
      }
      overlay();
    }),
  ],
  peak: ['Focus peaking', 'shift+p', dev(() => focusPeaking(!D.focus))],
  af: [
    'Show focus point',
    'shift+o',
    dev(() => {
      D.af = !D.af;
      D.afPt = null; // look again, so a photo without one says so each time
      overlay();
    }),
  ],
  reference: [
    'Reference photo',
    'shift+r',
    dev(async () => {
      if (D.ref) return setReference(null);
      const r = await choosePhoto('Choose a reference photo');
      if (r) setReference(r);
    }),
  ],
  tedit: ['Edit panel', 'd', dev(() => setTool('edit'))],
  tpre: ['Presets', 'shift+d', dev(() => setTool('presets'))],
  tcrop: ['Crop', 'r', dev(() => setTool('crop'))],
  tret: ['Retouch', 'q', dev(() => setTool('retouch'))],
  tmask: ['Masks', 'w', dev(() => setTool('masks'))],
  mbrush: ['New brush mask', 'k', dev(() => addComp('brush', 'Brush'))],
  mlinear: ['New linear gradient mask', 'm', dev(() => addComp('linear', 'Linear gradient'))],
  mradial: ['New radial gradient mask', 'shift+m', dev(() => addComp('radial', 'Radial gradient'))],
  mover: [
    'Show or hide the mask overlay',
    'o',
    dev(() => {
      if (D.tool !== 'masks') return;
      D.showMask = D.showMask === 1 ? 0 : 1;
      draw();
      build();
    }),
  ],
  thist: ['History', 'h', dev(() => setTool('history'))],
  bigger: ['Bigger brush', ']', dev(() => bumpBrush(1.15))],
  smaller: ['Smaller brush', '[', dev(() => bumpBrush(1 / 1.15))],
  rotr: ['Rotate right', 'mod+]', dev(() => rotate90(1))],
  rotl: ['Rotate left', 'mod+[', dev(() => rotate90(-1))],
  snapshot: [
    'Save snapshot',
    'mod+n',
    dev(async () => {
      const n = await promptDlg('Snapshot name', new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
      if (n) {
        await snapshot(D.rec, n);
        toast('Snapshot saved. Find it in History.');
      }
    }),
  ],
  vcopy: [
    'Virtual copy',
    "mod+'",
    any((rs) => {
      const c = rs.map(virtualCopy);
      toast(`Made ${c.length} virtual cop${c.length > 1 ? 'ies' : 'y'}.`);
    }),
  ],
  copy: ['Copy edits', 'mod+shift+c', any(() => Lib.copyEdits())],
  paste: ['Paste edits', 'mod+shift+v', any(() => Lib.pasteEdits())],
  sync: ['Sync edits', 'mod+shift+s', any(() => Lib.syncDlg())],
  auto: ['Auto edit', 'mod+u', any(() => Lib.autoAll())],
  reset: ['Reset edits', 'mod+shift+r', any(() => Lib.resetEdits())],
  ...Object.fromEntries(
    [0, 1, 2, 3, 4, 5].map((n) => [
      'r' + n,
      [
        n ? `Rate ${n} star${n > 1 ? 's' : ''}` : 'Remove rating',
        String(n),
        any((rs) => {
          setAll(rs, { rating: n });
          flash(n ? '★'.repeat(n) : 'No rating');
        }),
      ],
    ]),
  ),
  pick: [
    'Pick',
    'p',
    any((rs) => {
      setAll(rs, { flag: 1 });
      flash('Picked');
    }),
  ],
  reject: [
    'Reject',
    'x',
    any((rs) => {
      setAll(rs, { flag: -1 });
      flash('Rejected');
    }),
  ],
  unflag: [
    'Remove flag',
    'u',
    any((rs) => {
      setAll(rs, { flag: 0 });
      flash('Unflagged');
    }),
  ],
  ...Object.fromEntries(
    [0, 1, 2, 3].map((i) => [
      'l' + i,
      [
        'Color label ' + (i + 1),
        String(6 + i),
        any((rs) => {
          const n = lib.settings.labels[i]?.[0];
          if (n) {
            setAll(rs, { label: rs[0]?.label === n ? null : n });
            flash(rs[0]?.label || 'No label');
          }
        }),
      ],
    ]),
  ),
  all: [
    'Select all',
    'mod+a',
    () => {
      if (app.view === 'library') Lib.select(L.list.map((r) => r.id));
    },
  ],
  stack: ['Stack selected', 'mod+g', any(() => Lib.stackSel())],
  compare: ['Compare selected', 'c', any((rs) => (rs.length > 1 ? show('compare', rs) : toast('Select two or more photos to compare.')))],
  del: ['Delete', 'delete', any(() => Lib.del())],
  search: [
    'Search',
    '/',
    () => {
      show('library');
      $('.srch input')?.focus();
    },
  ],
  ask: ['Describe an edit', 'shift+a', dev(() => assistant())],
};
const run = (k) => CMD[k][2]();
const flash = (t) => app.view === 'develop' && toast(t, 900);
const keyOf = (k) => lib.settings.keys?.[k] ?? CMD[k][1];
const norm = (e) => {
  let k = e.key.toLowerCase();
  if (k === ' ') k = 'space';
  if (k === 'backspace') k = 'delete';
  return (
    (e.metaKey || e.ctrlKey ? 'mod+' : '') +
    (e.shiftKey && (k.length > 1 || /[a-z]/.test(k)) ? 'shift+' : '') +
    (e.altKey ? 'alt+' : '') +
    k
  );
};
const pretty = (k) =>
  (k || 'None')
    .split('+')
    .map(
      (x) =>
        ({
          mod: /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl',
          shift: 'Shift',
          alt: 'Alt',
          arrowright: '→',
          arrowleft: '←',
          delete: 'Delete',
        })[x] || x.toUpperCase(),
    )
    .join(' ');
addEventListener('keydown', (e) => {
  if (e.defaultPrevented || $('dialog[open]') || app.view === 'video' || app.view === 'design') return;
  const t = e.target,
    typing = t.matches?.('textarea,select,input:not([type=range]):not([type=checkbox])');
  if (e.key === 'Escape') {
    if (typing) return t.blur();
    if ($('.menu')) return $('.menu').remove();
    if (D.pick) return endPick();
    if (D.mask && app.view === 'develop') {
      D.mask = null;
      D.comp = null;
      draw();
      return build();
    }
    if (app.view !== 'library') return show('library');
    app.sel.clear();
    L.selecting = false;
    return Lib.refreshLib();
  }
  if (typing) return;
  const k = norm(e);
  if (t.type === 'range' && /^(arrow|shift\+arrow)/.test(k)) return;
  if (app.view === 'library' && /^(shift\+)?arrow/.test(k)) {
    Lib.moveSel(k.replace('shift+', ''), k.startsWith('shift'));
    return e.preventDefault();
  }
  if (k === 'enter' && app.view === 'library' && !t.closest('button')) return run('develop');
  const hit = Object.keys(CMD).find((c) => keyOf(c) === k);
  if (hit) {
    e.preventDefault();
    run(hit);
  }
});

// ---------- settings ----------
const tabsOf = {
  general: 'General',
  labels: 'Color labels',
  keys: 'Shortcuts',
  sync: 'Cloud sync',
  backup: 'Backup',
  ai: 'AI',
  credits: 'Credits',
};
function settings(tab = 'general') {
  const b = h('div.setb'),
    n = h(
      'nav.chips.scroll',
      Object.entries(tabsOf).map(([k, l]) => h('button', { onclick: () => go(k), data: { v: k } }, l)),
    );
  const go = async (k) => {
    [...n.children].forEach((x) => x.setAttribute('aria-pressed', x.dataset.v === k));
    const c = await PAGES[k](() => go(k));
    b.replaceChildren(...[c].flat(9).filter(Boolean));
  };
  go(tab);
  dialog('Settings', [n, b], [], { wide: true });
}
const ck = (l, k, f) =>
  h(
    'label.tg',
    h('span', l),
    h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: !!lib.settings[k],
      onchange: (e) => {
        lib.settings[k] = e.target.checked;
        saveKV('settings');
        f?.();
      },
    }),
  );
const mb = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB');
const PAGES = {
  async general(again) {
    const q = await navigator.storage?.estimate?.().catch(() => null),
      smp = [...lib.photos.values()].filter((r) => r.src).length;
    const miss = h('p.hint');
    return [
      h('h3', 'Your library'),
      h(
        'p',
        persistent()
          ? 'Everything is saved in this browser as you work.'
          : 'This browser is not letting the app save. Work from this visit will be lost when you close it, so export or back up before you leave.',
      ),
      q?.usage > 0 && h('p.hint', `Using ${mb(q.usage)}${q.quota ? ' of about ' + mb(q.quota) + ' this browser allows' : ''}.`),
      h(
        'div.row',
        tbtn('Check for missing files', async () => {
          const k = new Set((await dbKeys('files')).map(String)),
            m = [...lib.photos.values()].filter((r) => !r.src && !r.cloud && !k.has(r.file));
          miss.textContent = m.length
            ? `${m.length} photo${m.length > 1 ? 's are' : ' is'} missing the original: ${m
                .slice(0, 5)
                .map((r) => r.name)
                .join(', ')}. Import the same file again and it reconnects, even if you renamed it.`
            : 'All originals are here.';
        }),
        smp > 0 &&
          tbtn(`Remove ${smp} sample photos`, async () => {
            if (!(await confirmDlg('Remove the sample photos?', 'Your own photos stay.', 'Remove'))) return;
            const { removePhotos } = await import('./store.js');
            await removePhotos([...lib.photos.values()].filter((r) => r.src).map((r) => r.id));
            lib.settings.seeded = true;
            saveKV('settings');
            again();
          }),
        !smp &&
          tbtn('Bring back sample photos', async () => {
            await Lib.seedSamples();
            again();
          }),
      ),
      miss,
      h('h3', 'Defaults'),
      h(
        'label.fl',
        'Copyright added on import',
        h('input', {
          type: 'text',
          value: lib.settings.copyright || '',
          onchange: (e) => {
            lib.settings.copyright = e.target.value;
            saveKV('settings');
          },
        }),
      ),
      h('h3', 'Start over'),
      h(
        'div.row',
        tbtn(
          'Erase everything',
          async () => {
            if (
              await confirmDlg(
                'Erase the whole library?',
                'Every photo, edit and album saved in this browser is deleted. Make a backup first if you might want them.',
                'Erase',
              )
            ) {
              await wipe();
              location.reload();
            }
          },
          '',
          'trash-2',
        ),
      ),
    ];
  },
  labels(again) {
    const l = lib.settings.labels;
    const sv = () => {
      saveKV('settings');
      markMeta();
      Lib.refreshLib();
    };
    return [
      h('p', 'Add as many as you like. Renaming a label updates the photos that use it.'),
      l.map((x, i) =>
        h(
          'div.lbl',
          h('input', {
            type: 'color',
            value: x[1],
            'aria-label': 'Color',
            onchange: (e) => {
              x[1] = e.target.value;
              sv();
            },
          }),
          h('input', {
            type: 'text',
            value: x[0],
            'aria-label': 'Name',
            onchange: (e) => {
              const v = e.target.value.trim();
              if (!v || l.some((q) => q !== x && q[0] === v)) {
                e.target.value = x[0];
                return;
              }
              for (const r of lib.photos.values())
                if (r.label === x[0]) {
                  r.label = v;
                  savePhoto(r, true);
                }
              x[0] = v;
              sv();
            },
          }),
          btn('trash-2', 'Delete label', () => {
            l.splice(i, 1);
            sv();
            again();
          }),
        ),
      ),
      tbtn(
        'Add label',
        () => {
          l.push(['Label ' + (l.length + 1), '#5bb8c9']);
          sv();
          again();
        },
        '',
        'plus',
      ),
    ];
  },
  keys(again) {
    const K = (lib.settings.keys ||= {});
    return [
      h('p', 'Press a shortcut to change it, then press the new keys.'),
      h(
        'div.keys',
        Object.keys(CMD).map((k) =>
          h(
            'div',
            h('span', CMD[k][0]),
            h(
              'button.kb',
              {
                onclick: (e) => {
                  const b = e.currentTarget;
                  b.textContent = 'Press keys';
                  const f = (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) return;
                    removeEventListener('keydown', f, true);
                    if (ev.key !== 'Escape') {
                      const v = norm(ev),
                        o = Object.keys(CMD).find((c) => c !== k && keyOf(c) === v);
                      if (o) {
                        K[o] = '';
                        toast(`${CMD[o][0]} no longer has a shortcut.`);
                      }
                      K[k] = v;
                      saveKV('settings');
                    }
                    again();
                  };
                  addEventListener('keydown', f, true);
                },
              },
              pretty(keyOf(k)),
            ),
          ),
        ),
      ),
      tbtn(
        'Reset all shortcuts',
        () => {
          lib.settings.keys = {};
          saveKV('settings');
          again();
        },
        '',
        'rotate-ccw',
      ),
    ];
  },
  sync: () => cloudPanel(),
  ai: () => keyPanel(),
  backup() {
    const o = { files: true };
    const n = [...lib.photos.values()].filter((r) => !r.src),
      sz = n.reduce((a, r) => a + (r.size || 0), 0);
    return [
      h(
        'p',
        'A backup is a file you keep. It holds your edits, history, albums, presets, ratings and, if you choose, the original photos. Restoring adds to what is here and never overwrites newer edits.',
      ),
      h(
        'p.hint',
        lib.settings.lastBackup
          ? 'Last backup: ' + new Date(lib.settings.lastBackup).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '.'
          : 'You have not made a backup yet.',
      ),
      h(
        'label.ck',
        h('input', {
          type: 'checkbox',
          checked: true,
          onchange: (e) => {
            o.files = e.target.checked;
          },
        }),
        `Include original photos (${mb(sz)})`,
      ),
      h(
        'div.row',
        tbtn('Back up now', () => backup(o.files), '.pri', 'archive'),
        tbtn(
          'Restore',
          () => {
            const i = h('input', { type: 'file', multiple: true, accept: '.zip,application/zip' });
            i.onchange = () => restore([...i.files]);
            i.click();
          },
          '',
          'archive-restore',
        ),
      ),
    ];
  },
  async credits() {
    const l = await loadJSON('data/samples.json');
    return [
      h('p', 'Nothing in this app was generated. Every photo, look, model and icon comes from the people below.'),
      h('h3', 'Sample photos'),
      h(
        'ul.cr',
        l.map((s) => h('li', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title), ` by ${s.author} (${s.license})`)),
      ),
      h('h3', 'Looks and lenses'),
      h(
        'ul.cr',
        [
          [
            'Film looks',
            'RawTherapee Film Simulation Collection by Pat David, Pavlov Dmitry and Michael Ezra (CC BY-SA 4.0)',
            'https://rawpedia.rawtherapee.com/Film_Simulation',
          ],
          ['Lens profiles', 'Lensfun database contributors (CC BY-SA 3.0)', 'https://lensfun.github.io'],
          ['World map', 'Natural Earth through world-atlas (public domain)', 'https://www.naturalearthdata.com'],
        ].map(([a, b, u]) => h('li', h('a', { href: u, target: '_blank', rel: 'noopener' }, a), ': ' + b)),
      ),
      h('h3', 'On-device AI and software'),
      h(
        'ul.cr',
        CREDITS.map(([a, b]) => h('li', a + ': ' + b)),
      ),
      h('p.hint', 'Latent is an independent project and is not connected to Adobe.'),
    ];
  },
};
let CREDITS = [];

// ---------- backup ----------
const enc = (k, v) =>
  ArrayBuffer.isView(v)
    ? {
        $b: v.constructor.name,
        d: btoa(Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), (c) => String.fromCharCode(c)).join('')),
      }
    : v;
const TY = { Float32Array, Uint8Array, Uint8ClampedArray, Uint16Array, Float64Array };
const dec = (k, v) => (v && v.$b && TY[v.$b] ? new TY[v.$b](Uint8Array.from(atob(v.d), (c) => c.charCodeAt(0)).buffer) : v);
async function backup(files) {
  const j = job('Preparing backup');
  try {
    const ph = [...lib.photos.values()].map((r) => {
        return clone(r);
      }),
      hs = {};
    for (const r of ph) {
      const x = await hist(lib.photos.get(r.id));
      if (x.steps.length > 1 || x.snaps.length) hs[r.id] = x;
    }
    const bm = {};
    for (const k of await dbKeys('bitmaps')) if (/:patch:/.test(k)) bm[k] = await dbGet('bitmaps', k);
    const cat = {
      app: 'latent',
      v: 1,
      at: Date.now(),
      photos: ph,
      hist: hs,
      bitmaps: bm,
      albums: lib.albums,
      presets: lib.presets,
      folders: lib.folders,
      people: lib.people,
      luts: lib.luts,
      settings: lib.settings,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    let part = [['catalog.json', new Blob([JSON.stringify(cat, enc)])]],
      size = 0,
      n = 1,
      ok = true;
    const flushP = async (more) => {
      ok = (await save(`latent-backup-${stamp}${n > 1 || more ? '-part' + n : ''}.zip`, await zip(part))) && ok;
      part = [];
      size = 0;
      n++;
    };
    const seen = new Set();
    let i = 0;
    for (const r of ph) {
      j.set(++i / ph.length, 'Backing up');
      if (j.signal.aborted) return;
      if (seen.has(r.file)) continue;
      seen.add(r.file);
      const t = await dbGet('thumbs', r.id);
      if (t) part.push([`thumbs/${r.id}.jpg`, t]);
      if (files && !r.src) {
        const b = await dbGet('files', r.file);
        if (b) {
          if (size && size + b.size > 3.5e8) await flushP(true);
          part.push([`files/${r.file}/${r.name}`, b]);
          size += b.size;
        }
      }
    }
    if (part.length) await flushP(false);
    if (ok) {
      lib.settings.lastBackup = Date.now();
      saveKV('settings');
      toast(n > 2 ? `Backup saved in ${n - 1} parts. Keep them together.` : 'Backup saved.');
    }
  } catch (e) {
    toast('Backup failed: ' + e.message, 7000);
  } finally {
    j.done();
  }
}
async function restore(zips) {
  if (!zips.length) return;
  const j = job('Restoring');
  let add = 0,
    upd = 0,
    fl = 0;
  try {
    await loadScript('vendor/fflate.js');
    let cat = null;
    const th = [];
    for (const z of zips) {
      const o = await new Promise(async (r, x) => fflate.unzip(new Uint8Array(await z.arrayBuffer()), (e, d) => (e ? x(e) : r(d)))).catch(
        () => {
          throw new Error(`${z.name} is not a Latent backup.`);
        },
      );
      const have = new Set((await dbKeys('files')).map(String));
      for (const [n, d] of Object.entries(o)) {
        if (n === 'catalog.json') cat = JSON.parse(new TextDecoder().decode(d), dec);
        else if (n.startsWith('files/')) {
          const id = n.split('/')[1];
          if (!have.has(id)) {
            await dbPut('files', id, new Blob([d]));
            fl++;
          }
        } else if (n.startsWith('thumbs/')) th.push([n.slice(7, -4), d]);
      }
    }
    if (cat) {
      if (cat.app !== 'latent') throw new Error('This is not a Latent backup.');
      const got = new Set();
      for (const p of cat.photos) {
        const l = lib.photos.get(p.id);
        if (l && (l.mod || 0) >= (p.mod || 0)) continue;
        p.p = complete(p.p);
        l ? upd++ : add++;
        got.add(p.id);
        lib.photos.set(p.id, p);
        await dbPut('photos', p.id, clone(p));
        if (cat.hist[p.id]) await dbPut('hist', p.id, cat.hist[p.id]);
      }
      for (const [k, v] of Object.entries(cat.bitmaps || {})) await dbPut('bitmaps', k, v);
      for (const k of ['albums', 'presets', 'people', 'luts']) {
        const h2 = new Map(lib[k].map((x) => [x.id, x]));
        for (const x of cat[k] || []) {
          const e = h2.get(x.id);
          if (!e) lib[k].push(x);
          else if (x.ids) e.ids = [...new Set([...e.ids, ...x.ids])];
        }
        saveKV(k);
      }
      lib.folders = [...new Set([...lib.folders, ...(cat.folders || [])])];
      saveKV('folders');
      for (const x of cat.settings?.labels || []) if (!lib.settings.labels.some((q) => q[0] === x[0])) lib.settings.labels.push(x);
      saveKV('settings');
      for (const [id, d] of th) if (got.has(id)) await dbPut('thumbs', id, new Blob([d], { type: 'image/jpeg' }));
      for (const id of got) {
        const r = lib.photos.get(id);
        r.tv = (r.tv || 0) + 1;
      }
    }
    $('dialog')?.close();
    show('library');
    toast(`Restored ${add} photo${add === 1 ? '' : 's'}, updated ${upd}, brought back ${fl} original${fl === 1 ? '' : 's'}.`, 6000);
  } catch (e) {
    toast(e.message, 7000);
  }
  j.done();
}

// ---------- start ----------
on((t, d) => {
  if (t === 'view') show(d);
  else if (t === 'goto') edit(d);
  else if (t === 'step') near(d);
  else if (t === 'import') pickFiles();
  else if (t === 'export') exportDlg();
  else if (t === 'merge') mergeDlg();
  else if (t === 'compare') show('compare', selected());
  else if (t === 'outputs') outputs();
  else if (t === 'sharealbum') shareAlbum(d);
  else if (t === 'setgps') show('map', { set: d });
  else if (t === 'settings') {
    $('dialog')?.close();
    settings(d);
  } else if (t === 'assistant') assistant();
  else if (t === 'generate') generative(d);
  else if (t === 'upscale') upscaleDlg();
  else if (t === 'match') matchDlg();
  else if (t === 'openeyes') openEyes();
  else if (t === 'zoom' || t === 'drawn') {
    const z = $('#zl');
    if (z) z.textContent = zoomLabel();
  } else if (t === 'tool') [...strip.children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === D.tool));
  else if (t === 'openfail') {
    D.panelErr = true;
  } else if (t === 'thumb') {
    const b = film.querySelector(`[data-id="${CSS.escape(d.id)}"]`);
    if (b)
      thumbURL(d).then((u) => {
        b.firstChild.src = u || '';
      });
  } else if (t === 'meta' && app.view === 'develop' && D.tool === 'info') build();
  if (t === 'list' || t === 'removed') film.dataset.k = '';
});
addEventListener('dragover', (e) => {
  if ([...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    document.body.classList.add('drop');
  }
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('drop');
});
addEventListener('drop', (e) => {
  document.body.classList.remove('drop');
  if (e.dataTransfer.files.length && !$('dialog[open]')) {
    e.preventDefault();
    dropFiles(e.dataTransfer);
  }
});
addEventListener('paste', (e) => {
  const f = [...e.clipboardData.files];
  if (f.length && !e.target.matches('input,textarea')) importDlg(f);
});
let was;
const size = debounce(() => {
  const p = phone();
  if (p !== was) {
    was = p;
    D.phone = p;
    film.dataset.k = '';
    if (app.view === 'develop') {
      filmstrip();
      build();
      draw();
    }
    topbar();
    Lib.refreshLib();
  }
}, 120);
addEventListener('resize', size);
async function start() {
  const root = $('#app');
  D.phone = was = phone();
  if (D.phone) D.sec = 'light';
  bar = h('header#bar');
  V.library = h('section.view.lib');
  const st = h('div.stage'),
    pn = h('aside.pan');
  strip = h(
    'nav.tools',
    { 'aria-label': 'Tools' },
    TOOLS.map(([k, l, i]) =>
      h(
        'button',
        {
          data: { t: k },
          'aria-pressed': k === 'edit',
          onclick: () => {
            if (D.phone && D.tool === k && !pn.classList.contains('min')) {
              pn.classList.add('min');
              filmstrip();
              draw();
              return;
            }
            setTool(k);
          },
        },
        icon(i, 20),
        h('span', l),
      ),
    ),
  );
  film = h('div.film');
  V.develop = h('section.view.dev', { hidden: true }, st, film, pn, strip);
  V.other = h('section.view.oth', { hidden: true });
  V.video = h('section.view.vid', { hidden: true });
  V.research = h('section.view.vid', { hidden: true });
  V.design = h('section.view.vid', { hidden: true });
  root.replaceChildren(bar, V.library, V.develop, V.other, V.video, V.research, V.design);
  try {
    mountStage(st);
  } catch (e) {
    root.replaceChildren(
      h(
        'div.empty',
        h('p', 'This app needs WebGL 2, which this browser does not offer. Try a current Chrome, Edge, Safari or Firefox.'),
        h('p.hint', e.message),
      ),
    );
    return;
  }
  mountPanels(pn);
  await openDB();
  await loadCatalog();
  if (!lib.photos.size && !lib.settings.seeded) {
    await Lib.seedSamples();
    lib.settings.seeded = true;
    saveKV('settings');
  }
  Lib.mountLibrary(V.library);
  await show('library');
  if (!persistent()) toast('This browser is not letting the app save. Export or back up before you close it.', 8000);
  loadJSON('data/credits.json')
    .then((c) => {
      CREDITS = c;
    })
    .catch(() => {});
  fromShelf();
  startSync();
  window.latentReady = true;
}
start();
