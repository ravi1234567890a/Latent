// The Presets tool: collections, live previews, applying and removing, saving, import and export.
import { app, engine, prepare, ensureLook, bmpKey } from './core.js';
import { D, draw, refresh } from './stage.js';
import { SECTIONS, SLIDER, defaults, maskDefaults, complete, effective, pick, changedGroups, mixRecipe } from './params.js';
import { BUILTIN, ADAPTIVE, parsePreset, parseCube, toCube, toXMP } from './recipes.js';
import { xmpInside } from './preset-io.js';
import { stampPreset } from './light-tone.js';
import {
  h,
  icon,
  btn,
  tbtn,
  toast,
  dialog,
  promptDlg,
  confirmDlg,
  menu,
  clamp,
  clone,
  uid,
  hash,
  loadJSON,
  loadScript,
  sleep,
} from './util.js';
import { lib, saveKV, on } from './store.js';
import { build, changed, slider, focusSubject, groupPicker } from './panels.js';

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const phone = () => innerWidth < 900;
export const allPresets = () => [...lib.presets, ...ADAPTIVE, ...BUILTIN];
let sources = {};
const builtinReady = loadJSON('data/presets.json').then(
  (d) => {
    sources = d.sources;
    for (const [group, list] of Object.entries(d.groups))
      for (const q of list) {
        const pr = { id: 'c-' + `${group}-${q.n}`.toLowerCase().replace(/[^a-z0-9+]+/g, '-'), group, name: q.n, src: q.s, builtin: true };
        if (q.p) pr.p = q.p;
        if (q.m) Object.assign(pr, { masks: q.m, adaptive: true });
        BUILTIN.push(pr);
      }
  },
  () => toast('The built-in presets could not be loaded.'),
);
const looks = async () => (lib.looks ||= await loadJSON('data/luts.json'));

// ---------- applying ----------
const stamp = (pr, p) => stampPreset(clone(p), pr.builtin || ADAPTIVE.includes(pr));
const maskOf = (pr, m, i, t) => {
  const q = {
    on: true,
    opacity: 100,
    invert: false,
    blend: 'normal',
    feather: 0,
    edge: 0,
    ...clone(m),
    id: uid(),
    pid: pr.id,
    pn: i,
    comps: clone(m.comps).map((c) => ({
      op: 'add',
      ...c,
      bmp: c.type === 'brush' || c.type === 'object' ? c.bmp : bmpKey(c) || undefined,
    })),
    p: { ...maskDefaults(), ...stamp(pr, m.p), curves: { ...maskDefaults().curves, ...clone(m.p.curves || {}) } },
  };
  return maskAt(q, m, t);
};
// Mask settings at a given strength.
const maskAt = (q, m, t) => {
  for (const k in m.p)
    if (SLIDER[k] && typeof m.p[k] === 'number') q.p[k] = clamp(SLIDER[k].def + (m.p[k] - SLIDER[k].def) * t, SLIDER[k].min, SLIDER[k].max);
  if (m.p.tintS) q.p.tintS = clamp(m.p.tintS * t, 0, 100);
  return q;
};
export function presetRecipe(base, pr, t = 1) {
  let p = clone(base);
  if (pr.p)
    p = complete(
      mixRecipe(p, { ...stamp(pr, pr.p), ...(pr.p.curves ? { curves: { ...defaults().curves, ...clone(pr.p.curves) } } : {}) }, t),
    );
  if (pr.masks) p.masks = [...p.masks, ...pr.masks.map((m, i) => maskOf(pr, m, i, t))];
  return p;
}
/* What each applied preset changed on each photo, so it can be taken off or swapped without touching other edits.
   One slot for the overall preset, and one per adaptive preset, which stack. */
const applied = new Map();
const slots = () => applied.get(D.rec.id) || applied.set(D.rec.id, {}).get(D.rec.id);
const slotOf = (pr) => (pr.adaptive ? pr.id : 'main');
const isOn = (a, p = D.rec.p) =>
  !!a && Object.keys(a.to).every((k) => eq(p[k], a.to[k])) && (!a.pr.masks || p.masks.some((m) => m.pid === a.pr.id));
const maskOn = (pr) => !!pr.masks && D.rec.p.masks.some((m) => m.pid === pr.id);
const active = (pr) => {
  const a = slots()[slotOf(pr)];
  return (a?.pr.id === pr.id && isOn(a)) || (pr.adaptive && maskOn(pr));
};
const mainPreset = () => {
  const a = slots().main;
  return isOn(a) ? a : null;
};
// The recipe without this slot's preset. Settings changed by hand since then stay.
function without(p, a) {
  const q = clone(p);
  for (const k in a.to) if (eq(q[k], a.to[k])) q[k] = clone(a.from[k]);
  if (a.pr.masks) q.masks = q.masks.filter((m) => m.pid !== a.pr.id);
  return q;
}
const baseFor = (pr) => {
  const a = slots()[slotOf(pr)],
    p = a ? without(D.rec.p, a) : clone(D.rec.p);
  if (pr.masks) p.masks = p.masks.filter((m) => m.pid !== pr.id);
  return p;
};
function put(pr, base, t) {
  const q = presetRecipe(base, pr, t),
    from = {},
    to = {};
  for (const k in stamp(pr, pr.p || {})) {
    if (t === 0) q[k] = clone(base[k]);
    from[k] = clone(base[k]);
    to[k] = clone(q[k]);
  }
  if (pr.p?.look && !('lookAmt' in to)) {
    from.lookAmt = base.lookAmt;
    to.lookAmt = q.lookAmt;
  }
  D.rec.p = q;
  slots()[slotOf(pr)] = { pr, from, to, t };
}
on((t) => {
  if (t === 'open') D.preview = null;
});
let focus = null; // the preset whose strength slider is showing
export async function applyPreset(pr) {
  D.preview = null;
  if (active(pr)) return removePreset(pr);
  put(pr, baseFor(pr), 1);
  focus = pr;
  const R = (lib.settings.recentPresets ||= []);
  if (R.includes(pr.id)) R.splice(R.indexOf(pr.id), 1);
  R.unshift(pr.id);
  R.length = Math.min(R.length, 24);
  saveKV('settings');
  build();
  await refresh();
  if (pr.focus) {
    await focusSubject();
    const a = slots()[slotOf(pr)];
    for (const k in a.to) a.to[k] = clone(D.rec.p[k]);
  }
  changed('Preset: ' + pr.name);
  build();
}
function removePreset(pr) {
  const s = slots();
  D.rec.p = baseFor(pr);
  delete s[slotOf(pr)];
  if (focus === pr) focus = null;
  draw();
  changed('Remove preset: ' + pr.name);
  build();
}
function strength() {
  const pr = focus && active(focus) ? focus : mainPreset()?.pr;
  if (!pr) return null;
  const s = slots(),
    a = s[slotOf(pr)];
  if (!a) return null;
  const o = { t: Math.round(a.t * 100) },
    base = without(D.rec.p, a),
    ids = D.rec.p.masks.filter((m) => m.pid === pr.id).map((m) => m.id);
  return slider({ key: 't', label: pr.name, min: 0, max: 200, step: 1, def: 100 }, () => o, {
    input: (v) => {
      put(pr, base, v / 100);
      // Keep mask ids, so the found subject or sky is not worked out again on every step.
      D.rec.p.masks.filter((m) => m.pid === pr.id).forEach((m, i) => ids[i] && (m.id = ids[i]));
    },
    done: () => {
      refresh();
      changed('Preset strength');
    },
  });
}

// ---------- the panel ----------
let query = '',
  searching = false,
  tiles = new Map();
const favs = () => (lib.settings.favs ||= []);
const hidden = () => (lib.settings.hiddenPresets ||= []);
const groupsOf = (list) => [...new Set(list.map((p) => p.group))];
function categories() {
  const hid = hidden(),
    mine = groupsOf(lib.presets);
  return [
    ...(favs().length ? ['Favorites'] : []),
    ...(lib.settings.recentPresets?.length ? ['Recent'] : []),
    ...[...mine, ...['Everyday', 'Adaptive', 'Looks', ...groupsOf(BUILTIN)].filter((g) => !mine.includes(g))].filter(
      (g) => !hid.includes(g),
    ),
  ].filter((g, i, a) => a.indexOf(g) === i);
}
const byIds = (ids) => {
  const m = new Map(allPresets().map((p) => [p.id, p]));
  return ids.map((i) => m.get(i)).filter(Boolean);
};
const lookPreset = (l) => ({ id: 'look:' + l.id, name: l.name, group: 'Looks', p: { look: l.id, lookAmt: 100 }, look: true });
function presetsIn(cat) {
  if (cat === 'Favorites') return byIds(favs());
  if (cat === 'Recent') return byIds(lib.settings.recentPresets || []);
  return allPresets().filter((p) => p.group === cat);
}
function found() {
  const w = query.toLowerCase().split(/\s+/).filter(Boolean),
    hid = hidden(),
    ok = (p) => w.every((x) => `${p.name} ${p.group}`.toLowerCase().includes(x));
  return [...allPresets().filter((p) => !hid.includes(p.group)), ...[...(lib.looks || []), ...lib.luts].map(lookPreset)].filter(ok);
}
function tile(pr) {
  const on = pr.look ? D.rec.p.look === pr.p.look : active(pr),
    fav = favs(),
    pv = h(
      'button.pv',
      { 'aria-label': pr.name, 'aria-pressed': on, onclick: () => (pr.look ? setLook(pr) : applyPreset(pr)) },
      h('canvas', { width: 10, height: 10 }),
      h('span', pr.name),
    );
  const e = h('div.pr' + (fav.includes(pr.id) ? '.fav' : '') + (on ? '.on' : ''), { data: { pid: pr.id } }, pv);
  if (!pr.look)
    e.append(
      h(
        'button.st',
        {
          'aria-label': fav.includes(pr.id) ? 'Remove from favorites' : 'Add to favorites',
          onclick: () => {
            fav.includes(pr.id) ? fav.splice(fav.indexOf(pr.id), 1) : fav.push(pr.id);
            saveKV('settings');
            build();
          },
        },
        icon('star', 14),
      ),
    );
  if (lib.presets.includes(pr)) e.append(btn('ellipsis', 'Preset options', (ev) => options(ev.currentTarget, pr), '.pm'));
  hold(pv, pr);
  tiles.set(pr.id, pr);
  return e;
}
const options = (a, pr) =>
  menu(a, [
    {
      label: 'Rename',
      icon: 'pencil',
      fn: async () => {
        const v = await promptDlg('Preset name', pr.name);
        if (v) edit(pr, { name: v });
      },
    },
    {
      label: 'Move to collection',
      icon: 'folder',
      fn: async () => {
        const v = await promptDlg('Collection', pr.group);
        if (v) {
          D.pcat = v;
          edit(pr, { group: v });
        }
      },
    },
    { label: 'Update with current settings', icon: 'refresh-cw', fn: () => savePreset(pr) },
    { label: 'Export for Lightroom', icon: 'download', fn: () => exportPresets([pr], pr.name) },
    {
      label: 'Delete',
      icon: 'trash-2',
      fn: () => {
        const i = lib.presets.indexOf(pr);
        lib.presets.splice(i, 1);
        saveKV('presets');
        build();
        toast(`${pr.name} deleted.`, 6000, {
          label: 'Undo',
          fn: () => {
            lib.presets.splice(i, 0, pr);
            saveKV('presets');
            build();
          },
        });
      },
    },
  ]);
const edit = (pr, o) => {
  Object.assign(pr, o);
  saveKV('presets');
  build();
};
async function setLook(pr) {
  D.preview = null;
  D.rec.p.look = D.rec.p.look === pr.p.look ? null : pr.p.look;
  if (D.rec.p.look) await ensureLook(D.rec.p);
  draw();
  changed(D.rec.p.look ? 'Look: ' + pr.name : 'Remove look', ['look']);
  build();
}
function grid(box) {
  tiles = new Map();
  const cat = D.pcat;
  let list,
    top = null,
    foot = null;
  if (query) {
    list = found();
    const n = list.length;
    list = list.slice(0, 90);
    top = h('p.hint', { role: 'status' }, n ? `${n} found${n > 90 ? ', showing the first 90' : ''}` : 'No preset has that name.');
  } else if (cat === 'Looks') {
    if (!lib.looks) {
      looks().then(() => {
        if (box.isConnected) grid(box);
      });
      return box.replaceChildren(h('p.hint', 'Loading looks'));
    }
    const gs = ['All', ...groupsOf(lib.looks), ...(lib.luts.length ? ['Imported'] : [])];
    if (!gs.includes(D.lg)) D.lg = 'All';
    top = h(
      'div.chips.scroll',
      gs.map((g) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': D.lg === g,
            onclick: () => {
              D.lg = g;
              grid(box);
            },
          },
          g,
        ),
      ),
    );
    list = (D.lg === 'Imported' ? lib.luts : lib.looks.filter((l) => D.lg === 'All' || l.group === D.lg)).map(lookPreset);
    foot = 'Film looks: RawTherapee Film Simulation Collection, CC BY-SA 4.0';
  } else {
    list = presetsIn(cat);
    const s = [...new Set(list.map((p) => sources[p.src]).filter(Boolean))];
    if (s.length) foot = 'Presets: ' + s.map((x) => `${x.name} (${x.licence})`).join(', ');
  }
  box.replaceChildren(
    ...[
      top,
      h('div.prs' + (lib.settings.presetGrid || query ? '.wrap' : ''), list.map(tile)),
      list.length || query ? null : h('p.hint', 'Nothing here yet.'),
      foot && h('p.hint.src', foot),
    ].filter(Boolean),
  );
  setTimeout(() => box.isConnected && previews(box)); // the panel is attached after this returns
}
export function presetTool() {
  if (!BUILTIN.length) builtinReady.then(() => D.tool === 'presets' && app.view === 'develop' && build());
  const cats = categories();
  if (!cats.includes(D.pcat)) D.pcat = cats.includes('Everyday') ? 'Everyday' : cats[0];
  const box = h('div.pgrid'),
    q = h('input', {
      type: 'search',
      value: query,
      placeholder: 'Search presets and looks',
      'aria-label': 'Search presets',
      oninput: async () => {
        query = q.value.trim();
        await looks().catch(() => {});
        nav.hidden = !!query;
        grid(box);
      },
    }),
    nav = h(
      'nav.secnav.pcats',
      { hidden: !!query },
      cats.map((c) =>
        h(
          'button',
          {
            'aria-pressed': c === D.pcat,
            onclick: () => {
              D.pcat = c;
              build();
            },
          },
          c,
        ),
      ),
    ),
    find = h('div.pfind', { hidden: phone() && !searching && !query }, q);
  grid(box);
  return [
    h(
      'div.hd',
      h('h3', 'Presets'),
      phone() &&
        btn('search', 'Search presets', () => {
          searching = find.hidden;
          find.hidden = !searching;
          if (searching) q.focus();
          else if (query) {
            query = q.value = '';
            nav.hidden = false;
            grid(box);
          }
        }),
      phone() &&
        btn('layout-grid', lib.settings.presetGrid ? 'Show as a strip' : 'Show as a grid', () => {
          lib.settings.presetGrid = !lib.settings.presetGrid;
          saveKV('settings');
          build();
        }),
      btn('plus', 'Save a preset', () => savePreset()),
      btn('ellipsis', 'More', (e) =>
        menu(e.currentTarget, [
          { label: 'Import presets or looks', icon: 'upload', fn: importPresets },
          {
            label: `Export "${D.pcat}"`,
            icon: 'download',
            disabled: D.pcat === 'Looks' || !presetsIn(D.pcat).length,
            fn: () => exportPresets(presetsIn(D.pcat), D.pcat),
          },
          {
            label: 'Export all my presets',
            icon: 'download',
            disabled: !lib.presets.length,
            fn: () => exportPresets(lib.presets, 'Latent presets'),
          },
          { label: 'Choose collections', icon: 'eye', fn: manage },
        ]),
      ),
    ),
    find,
    nav,
    D.pcat === 'Looks' && !query && D.rec.p.look
      ? slider({ key: 'lookAmt', label: 'Strength', min: 0, max: 200, step: 1, def: 100 }, () => D.rec.p, {
          done: () => changed('Look strength', ['look']),
        })
      : strength(),
    box,
  ];
}
function manage() {
  const hid = hidden(),
    all = [...new Set([...groupsOf(lib.presets), 'Adaptive', 'Looks', ...groupsOf(BUILTIN)])];
  const mine = new Set(groupsOf(lib.presets));
  const rows = h('div.gp');
  const f = () =>
    rows.replaceChildren(
      ...all.map((g) =>
        h(
          'div.pcol',
          h(
            'label.ck',
            h('input', {
              type: 'checkbox',
              checked: !hid.includes(g),
              onchange: (e) => {
                e.target.checked ? hid.splice(hid.indexOf(g), 1) : hid.push(g);
                saveKV('settings');
              },
            }),
            g,
          ),
          mine.has(g) &&
            btn('ellipsis', `Options for ${g}`, (e) =>
              menu(e.currentTarget, [
                {
                  label: 'Rename collection',
                  icon: 'pencil',
                  fn: async () => {
                    const v = await promptDlg('Collection name', g);
                    if (!v || v === g) return;
                    for (const p of lib.presets) if (p.group === g) p.group = v;
                    saveKV('presets');
                    d.close();
                    D.pcat = v;
                    build();
                  },
                },
                {
                  label: 'Delete collection',
                  icon: 'trash-2',
                  fn: async () => {
                    const n = lib.presets.filter((p) => p.group === g).length;
                    if (!(await confirmDlg(`Delete ${g}?`, `This deletes ${n} of your presets. Photos keep the edits they already have.`)))
                      return;
                    lib.presets = lib.presets.filter((p) => p.group !== g);
                    saveKV('presets');
                    d.close();
                    build();
                  },
                },
              ]),
            ),
        ),
      ),
    );
  f();
  const d = dialog(
    'Choose collections',
    [h('p.hint', 'Collections that are off stay out of the Presets panel and out of search.'), rows],
    [{ label: 'Done', primary: true }],
    {
      onclose: () => D.tool === 'presets' && build(),
    },
  );
}

// ---------- previews ----------
// Hover with a mouse, or press and hold on a touch screen, to see a preset on the full photo without applying it.
function hold(el, pr) {
  let t = 0,
    held = false;
  const show = async () => {
    const p = recipeFor(pr),
      rec = D.rec,
      mine = (t = {});
    try {
      if (pr.masks && !(await ready(p))) return;
      await ensureLook(p);
    } catch {
      return;
    }
    if (t !== mine || D.rec !== rec) return;
    D.preview = p;
    draw(true);
  };
  const stop = () => {
    if (typeof t === 'number') clearTimeout(t);
    t = 0;
    if (!D.preview) return;
    D.preview = null;
    draw();
  };
  el.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') t = setTimeout(show, 140);
  });
  el.addEventListener('pointerdown', (e) => {
    held = false;
    if (e.pointerType === 'mouse') return;
    t = setTimeout(() => {
      held = true;
      show();
    }, 380);
  });
  for (const k of ['pointerleave', 'pointerup', 'pointercancel']) el.addEventListener(k, stop);
  el.addEventListener('contextmenu', (e) => phone() && e.preventDefault());
  el.addEventListener(
    'click',
    (e) => {
      if (!held) return stop();
      held = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
// Only preview masks whose subject, sky or face has been found already.
const ready = async (p) => p.masks.every((m) => m.comps.every((c) => !bmpKey(c) || c.type === 'brush' || D.s.bitmaps[c.bmp || bmpKey(c)]));
const recipeFor = (pr) => (pr.look ? { ...clone(D.rec.p), ...pr.p } : presetRecipe(baseFor(pr), pr));

const cache = new Map(); // photo + settings + preset -> canvas
const remember = (k, c) => {
  cache.delete(k);
  cache.set(k, c);
  for (const o of cache.keys()) {
    if (cache.size <= 320) break;
    cache.delete(o);
  }
};
const show = (e, c) => {
  const v = e.querySelector('canvas');
  v.width = c.width;
  v.height = c.height;
  v.getContext('2d').drawImage(c, 0, 0);
  e.classList.add('ok');
};
// Is there anything to edit? A mask that selects nothing means the photo has no sky, face and so on.
const empty = (E, s, p, pr) =>
  p.masks
    .filter((m) => m.pid === pr.id)
    .every((m) => {
      const q = E.maskPixels(s, m);
      if (!q) return true;
      let n = 0;
      for (let i = 0; i < q.d.length; i += 64) if (q.d[i] > 60) n++;
      return n < q.d.length / 64 / 5000;
    });
const forget = (E, s, m) => {
  const k = s.id + ':' + m.id,
    c = E.maskCache.get(k);
  if (!c) return;
  E.gl.deleteTexture(c.t);
  E.gl.deleteFramebuffer(c.fb);
  E.maskCache.delete(k);
};
async function drawTile(E, s, pr) {
  const full = recipeFor(pr);
  // Adaptive previews need the subject, sky or face first. That runs once per photo and is kept.
  if (pr.masks) await prepare(s, full);
  else if (full.look) await ensureLook(full);
  if (D.s !== s) return null;
  const p = effective(full),
    extra = full.masks.filter((m) => m.pid === pr.id);
  try {
    const none = extra.length > 0 && empty(E, s, full, pr);
    p.nr = p.cnr = 0;
    if (!s.bmpTex.depth) p.lbAmount = 0;
    const [w, hh] = E.size(s, p),
      k = 200 / Math.min(w, hh),
      im = E.pixels(s, p, Math.min(Math.round(w * k), 360), Math.min(Math.round(hh * k), 360), { fast: true }),
      c = document.createElement('canvas');
    c.width = im.width;
    c.height = im.height;
    c.getContext('2d').putImageData(im, 0, 0);
    c.none = none;
    return c;
  } finally {
    extra.forEach((m) => forget(E, s, m));
  }
}
let run = 0;
export async function previews(root = document.querySelector('.pgrid')) {
  if (!D.s || !root) return;
  const me = ++run,
    E = engine(),
    s = D.s,
    els = [...root.querySelectorAll('.pr')];
  if (!els.length) return;
  const sigs = {},
    keyOf = (pr) => {
      const slot = pr.look ? 'look' : slotOf(pr);
      const b = (sigs[slot] ||= hash(JSON.stringify(pr.look ? { ...D.rec.p, look: 0, lookAmt: 0 } : baseFor(pr))));
      return `${s.id}|${b}|${pr.id}|${hash(JSON.stringify([pr.p, pr.masks]))}`;
    };
  const todo = new Set(),
    wait = new Map();
  let wake = () => {};
  const mark = (e, c) => {
    show(e, c);
    e.classList.toggle('none', !!c.none);
    if (c.none) e.querySelector('.pv span').textContent = tiles.get(e.dataset.pid).name + ' (not found in this photo)';
  };
  for (const e of els) {
    const pr = tiles.get(e.dataset.pid);
    if (!pr) continue;
    const k = keyOf(pr),
      c = cache.get(k);
    if (c) {
      remember(k, c);
      mark(e, c);
    } else wait.set(e, [pr, k]);
  }
  if (!wait.size) return;
  const io = new IntersectionObserver(
    (es) => {
      for (const x of es) x.isIntersecting ? todo.add(x.target) : todo.delete(x.target);
      wake();
    },
    { rootMargin: '120px' },
  );
  for (const e of wait.keys()) io.observe(e);
  while (wait.size && me === run && root.isConnected && D.s === s) {
    // Tiles that need no mask come first, so the panel fills quickly.
    const e = [...todo].sort((a, b) => !!wait.get(a)?.[0].masks - !!wait.get(b)?.[0].masks)[0];
    if (!e) {
      await Promise.race([new Promise((r) => (wake = r)), sleep(1500)]);
      continue;
    }
    const [pr, k] = wait.get(e);
    todo.delete(e);
    wait.delete(e);
    io.unobserve(e);
    try {
      const c = await drawTile(E, s, pr);
      if (c) {
        remember(k, c);
        if (e.isConnected) mark(e, c);
      }
    } catch (x) {
      console.warn('preview', pr.name, x.message);
      e.classList.add('ok');
    }
    await sleep(0);
  }
  io.disconnect();
}

// ---------- saving ----------
export async function savePreset(old) {
  const p = D.rec.p,
    st = new Set(changedGroups(p).filter((g) => g !== 'heals' && g !== 'crop'));
  const nm = h('input', { type: 'text', value: old?.name || '', placeholder: 'Name', 'aria-label': 'Preset name' }),
    names = groupsOf(lib.presets),
    dl = h(
      'datalist',
      { id: 'pgroups' },
      names.map((g) => h('option', { value: g })),
    ),
    gr = h('input', { type: 'text', value: old?.group || (names.includes(D.pcat) ? D.pcat : 'My presets'), 'aria-label': 'Collection' });
  gr.setAttribute('list', 'pgroups');
  dialog(
    old ? 'Update preset' : 'Save preset',
    [h('label.fl', 'Name', nm), h('label.fl', 'Collection', gr), dl, groupPicker(st)],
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
          if (!st.size) {
            toast('Choose at least one group of settings.');
            return false;
          }
          const q = pick(
            p,
            [...st].filter((g) => g !== 'masks'),
          );
          const e = pick(
            effective(p),
            Object.keys(SECTIONS).filter((g) => st.has(g)),
          );
          for (const x of [q, e]) {
            delete x.amt;
            delete x.off;
          }
          const o = { id: old?.id || uid(), name: nm.value.trim(), group: gr.value.trim() || 'My presets', p: { ...q, ...e } };
          if (st.has('masks') && p.masks.length) {
            o.masks = clone(p.masks).map(({ pid, pn, ...m }) => m);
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

// ---------- import and export ----------
export async function readPresets(files) {
  const S = { presets: 0, looks: 0, same: 0, bad: [], notes: [], group: null };
  const dec = (b) => new TextDecoder().decode(b),
    sig = (p) =>
      JSON.stringify([p.name, p.group, p.p, (p.masks || []).map((m) => [m.name, m.p, m.comps.map((c) => [c.type, c.op, c.inv])])]),
    have = new Set(lib.presets.map(sig));
  const take = (p, folder) => {
    if (p.loose && folder) p.group = folder;
    delete p.loose;
    if (p.notes) S.notes.push(`${p.name}: ${p.notes.join(', ')}`);
    delete p.notes;
    if (have.has(sig(p))) return S.same++;
    have.add(sig(p));
    lib.presets.push(p);
    S.group ||= p.group;
    S.presets++;
  };
  const one = async (path, bytes) => {
    const name = path.replace(/.*\//, ''),
      folder = path.split('/').slice(-2, -1)[0] || '';
    if (/^\._|^\.DS_Store$/.test(name)) return;
    try {
      if (/\.zip$/i.test(name)) await unzip(bytes, name.replace(/\.zip$/i, ''));
      else if (/\.cube$/i.test(name)) {
        const t = dec(bytes),
          id = /^# latent-id (u-\w+)/m.exec(t)?.[1] || 'u-' + uid();
        if (lib.luts.some((l) => l.id === id)) return S.same++;
        lib.luts.push({ id, name: name.replace(/\.cube$/i, ''), data: Array.from(parseCube(t)) });
        S.looks++;
      } else if (/\.json$/i.test(name)) {
        const list = [].concat(JSON.parse(dec(bytes)).presets || []).filter((p) => p.name && (p.p || p.masks));
        if (!list.length) throw new Error(`${name} has no presets in it.`);
        for (const p of list)
          take({
            id: uid(),
            name: String(p.name),
            group: String(p.group || 'Imported'),
            p: p.p || {},
            ...(p.masks ? { masks: p.masks, adaptive: true } : {}),
          });
      } else if (/\.(xmp|lrtemplate)$/i.test(name)) take(parsePreset(dec(bytes), name), folder);
      else if (/\.(dng|jpe?g|tiff?|png)$/i.test(name)) {
        const x = xmpInside(bytes);
        if (!x) throw new Error(`${name} carries no Lightroom settings.`);
        take(parsePreset(x, name, { photo: true }), folder);
      }
    } catch (e) {
      S.bad.push(e.message);
    }
  };
  const unzip = async (bytes, outer) => {
    await loadScript('vendor/fflate.js');
    const z = await new Promise((r, j) => fflate.unzip(bytes, (e, d) => (e ? j(new Error(`${outer}.zip could not be opened.`)) : r(d))));
    for (const [k, v] of Object.entries(z)) if (!/__MACOSX|\/$/.test(k)) await one(k.includes('/') ? k : `${outer}/${k}`, v);
  };
  for (const f of files) await one(f.name, new Uint8Array(await f.arrayBuffer()));
  if (S.presets) saveKV('presets');
  if (S.looks) saveKV('luts');
  return S;
}
export function importPresets() {
  // iPhones gray out file types they do not know, so the picker accepts everything and the reader sorts it out.
  const i = h('input', { type: 'file', multiple: true });
  i.onchange = async () => {
    const S = await readPresets(i.files),
      n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`,
      did = [S.presets && n(S.presets, 'preset'), S.looks && n(S.looks, 'look')].filter(Boolean).join(' and ');
    if (S.bad.length || S.notes.length)
      dialog('Import finished', [
        h('p', did ? `Added ${did}.` : 'Nothing was added.'),
        S.same > 0 && h('p.hint', `${S.same} already here, so skipped.`),
        S.bad.length > 0 && [h('h4', 'Could not be read'), ...S.bad.slice(0, 20).map((t) => h('p.hint', t))],
        S.notes.length > 0 && [h('h4', 'Added, but may look different'), ...S.notes.slice(0, 20).map((t) => h('p.hint', t))],
      ]);
    else toast(did ? `Added ${did}.` : S.same ? 'Those presets are already here.' : 'No presets found in that file.', 5000);
    if (S.presets) D.pcat = S.group;
    else if (S.looks) {
      D.pcat = 'Looks';
      D.lg = 'Imported';
    }
    query = '';
    if (app.view === 'develop') build();
  };
  i.click();
}
const safe = (s) =>
  String(s)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim() || 'Preset';
export async function exportPresets(list, name) {
  const { zip, save } = await import('./export.js'),
    files = list.map((pr) => {
      const p = complete({ ...pr.p, ...(pr.p?.curves ? {} : { curves: undefined }) });
      return [`${safe(pr.group)}/${safe(pr.name)}.xmp`, new Blob([toXMP(p, pr.name, pr)], { type: 'text/xml' })];
    });
  // Looks the presets rely on travel with them.
  for (const id of new Set(list.map((p) => p.p?.look).filter((x) => x?.startsWith('u-')))) {
    const l = lib.luts.find((x) => x.id === id);
    if (l) files.push([`Looks/${safe(l.name)}.cube`, new Blob([toCube(l.data, l.name, l.id)], { type: 'text/plain' })]);
  }
  return save(safe(name) + '.zip', await zip(files));
}
