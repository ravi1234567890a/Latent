// Library: grid, search, filters, albums, metadata and batch work.
import { app, hist, commit, applyTo, virtualCopy, withPhoto, batch, AI, engine, renderCanvas } from './core.js';
import { lib, on, emit, savePhoto, saveKV, thumbURL, removePhotos, addPhoto, shelfPut } from './store.js';
import { groupPicker, presetRecipe, allPresets } from './panels.js';
import { pick, merge, isEdited, defaults, complete, changedGroups, effective } from './params.js';
import { autoWB } from './recipes.js';
import { autoLight } from './light-auto.js';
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
  clone,
  uid,
  debounce,
  loadJSON,
  fmtShutter,
  toBlob,
  canvas,
  $,
} from './util.js';

export const L = {
  src: { type: 'all' },
  q: '',
  f: { rating: 0, flag: '', label: '', kind: '', cam: '', edited: '' },
  sort: 'taken',
  desc: true,
  list: [],
  anchor: null,
  selecting: false,
  openStacks: new Set(),
};
let el,
  grid,
  side,
  top,
  gv,
  clip = null;
// The grid only keeps the cells near the screen in the page, so a library of any size opens and scrolls at the same speed.
const V = { cells: new Map(), focus: null, cols: 0, size: 0, gap: 4, pad: 4, side: 8, w: 0, hh: 0, y: 0 };
const S = () => lib.settings;
const phone = () => innerWidth < 900;
const all = () => [...lib.photos.values()];
export const selected = () => {
  const s = [...app.sel].map((i) => lib.photos.get(i)).filter(Boolean);
  return s.length ? s : app.cur && app.view === 'develop' ? [app.cur] : [];
};

export function mountLibrary(e) {
  el = e;
  side = h('aside.lside');
  top = h('div.ltop');
  grid = h('div.grid', { tabIndex: 0, role: 'listbox', 'aria-label': 'Photos', 'aria-multiselectable': true });
  el.append(side, h('div.lmain', top, grid));
  gv = h('div.gv');
  grid.append(gv);
  let raf = 0;
  grid.addEventListener(
    'scroll',
    () => {
      if (!grid.clientWidth) return;
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        const fast = Math.abs(grid.scrollTop - V.y) > grid.clientHeight;
        V.y = grid.scrollTop;
        drawGrid(false, fast);
      });
    },
    { passive: true },
  );
  new ResizeObserver(() => {
    if (!grid.clientWidth || (grid.clientWidth === V.w && grid.clientHeight === V.hh)) return;
    const row = V.cols ? Math.round((V.y - V.pad) / (V.size + V.gap)) * V.cols : 0,
      keep = V.w === grid.clientWidth ? V.y : null;
    layout();
    grid.scrollTop = V.y = keep ?? (row > 0 ? Math.floor(row / V.cols) * (V.size + V.gap) + V.pad : 0);
    drawGrid();
  }).observe(grid);
  on((t, d) => {
    if (t === 'list' || t === 'removed') refreshSoon();
    else if (t === 'thumb') {
      const c = cell(d.id);
      if (c)
        thumbURL(d).then((u) => {
          const im = c.querySelector('img');
          if (u) im.src = u;
        });
    } else if (t === 'photo' || t === 'edited') {
      const c = cell(d.id);
      if (c) paintCell(c, d);
      sideSoon();
    } else if (t === 'faces') sideSoon();
  });
  grid.addEventListener('click', click);
  grid.addEventListener('dblclick', (e2) => {
    const c = e2.target.closest('.c');
    if (c) emit('goto', lib.photos.get(c.dataset.id));
  });
  grid.addEventListener('contextmenu', (e2) => {
    const c = e2.target.closest('.c');
    if (!c) return;
    e2.preventDefault();
    if (!app.sel.has(c.dataset.id)) select([c.dataset.id]);
    photoMenu({ x: e2.clientX, y: e2.clientY });
  });
  let lp;
  grid.addEventListener('pointerdown', (e2) => {
    const c = e2.target.closest('.c');
    if (c && e2.pointerType === 'touch') {
      const y = grid.scrollTop;
      lp = setTimeout(() => {
        if (Math.abs(grid.scrollTop - y) > 8) return;
        L.selecting = true;
        toggleSel(c.dataset.id);
        L.block = Date.now();
        header();
      }, 420);
    }
  });
  for (const n of ['pointerup', 'pointercancel', 'pointermove'])
    grid.addEventListener(n, (e2) => {
      if (n !== 'pointermove' || Math.abs(e2.movementX) + Math.abs(e2.movementY) > 6) clearTimeout(lp);
    });
  refreshLib();
}
const cell = (id) => V.cells.get(id);
let took = 0,
  soon = 0;
// While photos stream in, refresh less often when the library is large enough for a refresh to take time.
const refreshSoon = () => {
    soon ||= setTimeout(
      () => {
        soon = 0;
        refreshLib();
      },
      Math.max(60, took * 8),
    );
  },
  sideSoon = debounce(() => sidebar(), 200);

// ---------- search ----------
const SYN = {
  beach: 'sea sand coast ocean water shore',
  ocean: 'sea water',
  sea: 'water ocean',
  dog: 'animal',
  cat: 'animal',
  car: 'vehicle road',
  flower: 'plant petals',
  flowers: 'flower plant petals',
  tree: 'plant forest',
  trees: 'tree plant forest',
  forest: 'tree',
  snow: 'mountain',
  city: 'building skyscraper street',
  buildings: 'building skyscraper house',
  building: 'skyscraper house tower',
  night: 'dark lights moon',
  people: 'person',
  portrait: 'person',
  person: 'people',
  man: 'person',
  woman: 'person',
  water: 'sea river lake waterfall',
  desert: 'sand dune earth',
  sunset: 'sky',
  mountains: 'mountain',
  nature: 'tree plant mountain grass sky',
  street: 'road sidewalk building',
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const STOP = new Set(
  'a an the of in on at with and or my me show find all photos photo pictures picture images image taken from by that are is to'.split(' '),
);
const NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5 };
export function parseQuery(q) {
  // turns plain words into tests; anything unknown is matched against text and what the AI saw
  const t = [];
  let s = ' ' + q.toLowerCase().replace(/[,;!?]/g, ' ') + ' ';
  const take = (re, f) => {
    s = s.replace(re, (...m) => {
      t.push(f(m));
      return ' ';
    });
  };
  const day = 864e5,
    now = Date.now(),
    tm = (r) => r.taken || r.added;
  take(/ (\d|one|two|three|four|five)(\+| or more| or better)?[- ]stars?( or more| or better)? /g, (m) => {
    const n = NUMS[m[1]] || +m[1],
      pl = m[2] || m[3];
    return (r) => (pl ? (r.rating || 0) >= n : (r.rating || 0) === n);
  });
  take(/ (unedited|not edited) /g, () => (r) => !isEdited(r.p));
  take(/ edited /g, () => (r) => isEdited(r.p));
  take(/ (picked|picks|flagged) /g, () => (r) => r.flag === 1);
  take(/ (rejected|rejects) /g, () => (r) => r.flag === -1);
  take(/ (closed eyes|eyes closed|blinking) /g, () => (r) => r.faces?.some((f) => Math.min(...f.open) < 0.4));
  take(/ (blurry|out of focus|blurred) /g, () => (r) => r.sharp != null && r.sharp < 0.18);
  take(/ (raw|raws) /g, () => (r) => r.kind === 'raw');
  take(/ (vertical|portrait orientation) /g, () => (r) => r.h > r.w);
  take(/ (horizontal|landscape orientation) /g, () => (r) => r.w > r.h);
  take(/ (black and white|black & white|monochrome|b&w) /g, () => (r) => r.p.mono || (r.sat != null && r.sat < 0.015));
  take(/ today /g, () => (r) => tm(r) > new Date().setHours(0, 0, 0, 0));
  take(/ yesterday /g, () => (r) => {
    const a = new Date().setHours(0, 0, 0, 0);
    return tm(r) < a && tm(r) > a - day;
  });
  take(/ (last|this|past) (week|month|year) /g, (m) => {
    const d = { week: 7, month: 31, year: 366 }[m[2]];
    return (r) => now - tm(r) < d * day;
  });
  take(/ (no people|without people|nobody) /g, () => (r) => r.faces && !r.faces.length);
  take(/ (group|groups) /g, () => (r) => (r.faces?.length || 0) > 2);
  take(/ iso ?(over|above|under|below)? ?(\d+) /g, (m) => (r) => {
    const i = r.exif?.iso;
    return i && (m[1] ? (/over|above/.test(m[1]) ? i > +m[2] : i < +m[2]) : i === +m[2]);
  });
  take(/ (19|20)\d\d(?= )/g, (m) => (r) => new Date(tm(r)).getFullYear() === +m[0]);
  for (const w of s.split(/\s+/)) {
    if (!w || STOP.has(w)) continue;
    const mi = MONTHS.findIndex((x) => x === w || (w.length === 3 && x.startsWith(w) && w !== 'may'));
    if (mi >= 0) {
      t.push((r) => new Date(tm(r)).getMonth() === mi || text(r).includes(w));
      continue;
    }
    const neg = w[0] === '-' && w.length > 1,
      k = neg ? w.slice(1) : w,
      forms = [k, k.replace(/s$/, ''), ...(SYN[k] || SYN[k.replace(/s$/, '')] || '').split(' ')].filter((x) => x.length > 1);
    t.push((r) => {
      const x = text(r),
        hit = forms.some((f) => x.includes(f));
      return neg ? !hit : hit;
    });
  }
  return (r) => t.every((f) => f(r));
}
const COL = [
  ['red', 25],
  ['orange', 60],
  ['yellow', 105],
  ['green', 145],
  ['teal', 195],
  ['blue', 255],
  ['purple', 305],
  ['pink', 350],
];
const text = (r) => {
  const c = r._tx;
  if (c && c.m === r.mod) return c.t;
  const alb = lib.albums.filter((a) => a.ids?.includes(r.id)).map((a) => a.name),
    ppl = (r.faces || []).map((f) => lib.people.find((p) => p.id === f.person)?.name).filter(Boolean);
  const t = [
    r.name,
    r.title,
    r.caption,
    r.keywords,
    r.tags?.map((x) => x[0]),
    r.colors,
    r.exif?.model,
    r.exif?.lens,
    r.artist,
    r.attr?.author,
    r.label,
    alb,
    ppl,
    r.faces?.length ? 'person people' : '',
  ]
    .flat(3)
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  Object.defineProperty(r, '_tx', { value: { m: r.mod, t }, configurable: true, enumerable: false, writable: true });
  return t;
};

const inSrc = (s = L.src) => {
  switch (s.type) {
    case 'recent': {
      const t = Date.now() - 7 * 864e5;
      return (r) => r.added > t;
    }
    case 'album': {
      const a = lib.albums.find((x) => x.id === s.id);
      if (!a) return () => true;
      if (a.rules) return smart(a);
      const ids = new Set(a.ids);
      return (r) => ids.has(r.id);
    }
    case 'folder':
      return (r) => (r.folder || '') === s.id;
    case 'person':
      return (r) => r.faces?.some((f) => f.person === s.id);
    case 'ids': {
      const ids = new Set(s.ids);
      return (r) => ids.has(r.id);
    }
    case 'date':
      return (r) => ymd(r) === s.id;
    default:
      return () => true;
  }
};
const ymd = (r) => {
  const d = new Date(r.taken || r.added);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const smart = (a) => {
  const q = parseQuery(a.rules.q || ''),
    u = a.rules;
  return (r) =>
    q(r) &&
    (!u.rating || r.rating >= u.rating) &&
    (!u.flag || String(r.flag || 0) === u.flag) &&
    (!u.label || r.label === u.label) &&
    (!u.kind || r.kind === u.kind) &&
    (!u.edited || isEdited(r.p) === (u.edited === 'yes'));
};
// IMG_2 comes before IMG_10
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
export function compute() {
  const f = L.f,
    q = L.q.trim() ? parseQuery(L.q) : null;
  const src = inSrc();
  let l = all().filter(
    (r) =>
      src(r) &&
      (!f.rating || (r.rating || 0) >= f.rating) &&
      (f.flag === '' || String(r.flag || 0) === f.flag) &&
      (!f.label || r.label === f.label) &&
      (!f.kind || r.kind === f.kind) &&
      (!f.cam || r.exif?.model === f.cam) &&
      (!f.edited || isEdited(r.p) === (f.edited === 'yes')) &&
      (!q || q(r)),
  );
  const place = L.sort === 'custom' && new Map(lib.albums.find((x) => x.id === L.src.id)?.ids?.map((id, i) => [id, i]));
  const k =
    {
      taken: (r) => r.taken || r.added,
      added: (r) => r.added,
      name: () => 0,
      rating: (r) => r.rating || 0,
      edited: (r) => r.mod || 0,
      size: (r) => r.size || 0,
      sharp: (r) => r.sharp ?? -1,
      custom: (r) => -(place?.get(r.id) ?? 0),
    }[L.sort] || ((r) => r.added);
  const cache = new Map(l.map((r) => [r, k(r)])),
    dir = L.desc ? -1 : 1;
  l.sort((a, b) => {
    const x = cache.get(a),
      y = cache.get(b);
    if (x !== y) return x < y ? -dir : dir;
    return byName(a.name, b.name) * (L.sort === 'name' ? dir : 1);
  });
  const heads = new Map();
  l = l.filter((r) => {
    if (!r.stack || L.openStacks.has(r.stack)) return true;
    if (heads.has(r.stack)) {
      heads.set(r.stack, heads.get(r.stack) + 1);
      return false;
    }
    heads.set(r.stack, 1);
    return true;
  });
  L.heads = heads;
  return (L.list = l);
}
export function refreshLib() {
  const t = performance.now();
  compute();
  header();
  sidebar();
  const none = !L.list.length;
  grid.classList.toggle('none', none);
  grid.querySelector('.empty')?.remove();
  if (none)
    grid.append(
      h(
        'div.empty',
        lib.photos.size
          ? [h('p', 'No photos match.'), tbtn('Clear search and filters', clearFilters)]
          : [h('p', 'Your library is empty.'), tbtn('Import photos', () => emit('import'), '.pri', 'image-plus')],
      ),
    );
  layout();
  drawGrid(true);
  took = performance.now() - t;
}
function layout() {
  const w = grid.clientWidth;
  if (!w) return;
  const ph = phone();
  V.w = w;
  V.hh = grid.clientHeight;
  V.gap = ph ? 2 : 4;
  V.pad = V.gap;
  V.side = ph ? 2 : 8;
  const full = w - V.side * 2;
  V.cols = S().cols || (ph ? 3 : Math.max(1, Math.floor((full + V.gap) / (176 + V.gap))));
  V.size = (full - V.gap * (V.cols - 1)) / V.cols;
  const rows = Math.ceil(L.list.length / V.cols);
  gv.style.height = (rows ? rows * (V.size + V.gap) + V.pad + (ph ? 90 : 80) : 0) + 'px';
}
let late = 0;
function drawGrid(repaint, fast) {
  if (!V.cols) return;
  const step = V.size + V.gap,
    y = grid.scrollTop,
    over = Math.max(400, V.hh * 0.75),
    a = Math.max(0, Math.floor((y - over) / step)) * V.cols,
    b = Math.min(L.list.length, Math.ceil((y + V.hh + over) / step) * V.cols),
    want = new Set();
  const fresh = [];
  for (let i = a; i < b; i++) {
    const r = L.list[i];
    want.add(r.id);
    let c = V.cells.get(r.id);
    if (!c) {
      V.cells.set(r.id, (c = newCell(r)));
      fresh.push(c);
      paintCell(c, r);
    } else if (repaint) paintCell(c, r);
    if (c._i !== i || c._z !== V.size) {
      c._i = i;
      c._z = V.size;
      c.style.cssText += `;width:${V.size}px;height:${V.size}px;left:${V.side + (i % V.cols) * step}px;top:${V.pad + Math.floor(i / V.cols) * step}px`;
      c.setAttribute('aria-posinset', i + 1);
    }
    c.setAttribute('aria-setsize', L.list.length);
  }
  for (const [id, c] of V.cells)
    if (!want.has(id)) {
      c.remove();
      V.cells.delete(id);
    }
  gv.append(...fresh);
  // When someone flings through thousands of photos, wait until they slow down before reading thumbnails.
  clearTimeout(late);
  if (fast) late = setTimeout(loadThumbs, 90);
  else loadThumbs();
}
function loadThumbs() {
  for (const [id, c] of V.cells) {
    const im = c.firstChild,
      r = lib.photos.get(id);
    if (im.dataset.ok || !r) continue;
    im.dataset.ok = 1;
    thumbURL(r).then((u) => {
      if (u) im.src = u;
    });
  }
}
// Arrow keys: move the selection, or extend it with Shift.
export function moveSel(k, extend) {
  if (!L.list.length) return;
  const n = V.cols || 1,
    from = V.focus && app.sel.has(V.focus) ? V.focus : [...app.sel][0],
    i = from ? L.list.findIndex((r) => r.id === from) : -1,
    j = Math.min(L.list.length - 1, Math.max(0, i < 0 ? 0 : i + { arrowright: 1, arrowleft: -1, arrowdown: n, arrowup: -n }[k]));
  V.focus = L.list[j].id;
  if (extend && L.anchor) rangeTo(V.focus);
  else {
    L.anchor = V.focus;
    select([V.focus]);
  }
  reveal(j);
}
function reveal(j) {
  const step = V.size + V.gap,
    y = V.pad + Math.floor(j / V.cols) * step;
  if (y < grid.scrollTop) grid.scrollTop = y - V.pad;
  else if (y + step > grid.scrollTop + V.hh) grid.scrollTop = y + step - V.hh;
}
function rangeTo(id) {
  const a = L.list.findIndex((x) => x.id === L.anchor),
    b = L.list.findIndex((x) => x.id === id);
  if (a < 0) return select([id]);
  select(L.list.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id));
}
const clearFilters = () => {
  L.q = '';
  L.f = { rating: 0, flag: '', label: '', kind: '', cam: '', edited: '' };
  L.src = { type: 'all' };
  refreshLib();
};
function newCell(r) {
  const c = h(
    'div.c',
    { data: { id: r.id }, role: 'option', draggable: !phone() },
    h('img', { alt: r.title || r.name, decoding: 'async', draggable: false }),
    h('div.m'),
  );
  c.addEventListener('dragstart', (e) => {
    if (!app.sel.has(r.id)) select([r.id]);
    e.dataTransfer.setData('text/latent', [...app.sel].join());
  });
  return c;
}
export const labelCss = (n) => S().labels.find((l) => l[0] === n)?.[1];
function paintCell(c, r) {
  const s = app.sel.has(r.id);
  c.classList.toggle('s', s);
  c.setAttribute('aria-selected', s);
  c.classList.toggle('rej', r.flag === -1);
  c.style.setProperty('--lc', labelCss(r.label) || 'transparent');
  const n = r.stack && L.heads?.get(r.stack);
  c.lastChild.replaceChildren(
    ...[
      r.flag === 1 && icon('flag', 13),
      r.flag === -1 && icon('x', 13),
      r.rating > 0 && h('b', '★'.repeat(r.rating)),
      h('span.sp'),
      n > 1 && h('i.n', n),
      r.copy && icon('copy', 12),
      r.kind === 'raw' && h('i.n', 'RAW'),
      isEdited(r.p) && icon('sliders-horizontal', 12),
    ].filter(Boolean),
  );
}

// ---------- selection ----------
export function select(ids) {
  app.sel = new Set(ids);
  L.selecting ||= false;
  repaintSel();
}
function toggleSel(id) {
  app.sel.has(id) ? app.sel.delete(id) : app.sel.add(id);
  if (!app.sel.size) L.selecting = false;
  L.anchor = id;
  repaintSel();
}
function repaintSel() {
  for (const [id, c] of V.cells) {
    const s = app.sel.has(id);
    c.classList.toggle('s', s);
    c.setAttribute('aria-selected', s);
  }
  header();
  emit('selection');
}
function click(e) {
  const c = e.target.closest('.c');
  if (!c) {
    return;
  }
  if (L.block && Date.now() - L.block < 700) {
    L.block = 0;
    return;
  }
  const id = c.dataset.id,
    r = lib.photos.get(id);
  if (e.target.closest('.n') && r.stack) {
    L.openStacks.add(r.stack);
    return refreshLib();
  }
  if (L.selecting || e.metaKey || e.ctrlKey) return toggleSel(id);
  if (e.shiftKey && L.anchor) {
    V.focus = id;
    return rangeTo(id);
  }
  if (phone()) return emit('goto', r);
  L.anchor = id;
  select([id]);
}

// ---------- header ----------
export function header() {
  const sel = [...app.sel].filter((i) => lib.photos.has(i));
  const n = sel.length,
    multi = L.selecting || n > 1;
  const f = L.f;
  const nf = Object.values(f).filter((v) => v && v !== '').length;
  const q = h('input', {
    type: 'search',
    placeholder: 'Search: sunset 5 stars, dogs last month',
    value: L.q,
    'aria-label': 'Search photos',
    enterKeyHint: 'search',
    oninput: debounce(() => {
      L.q = q.value;
      compute();
      const c = document.activeElement === q;
      refreshLib();
      if (c) {
        const i = top.querySelector('input[type=search]');
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      }
    }, 260),
  });
  if (document.activeElement?.type === 'search' && top.contains(document.activeElement)) q.value = document.activeElement.value;
  const un = all().filter((r) => !r.tags).length;
  top.replaceChildren(
    ...[
      h(
        'div.lh',
        btn('panel-left', 'Albums and folders', () => el.classList.toggle('side')),
        h('label.srch', icon('search', 16), q),
        btn('list-filter', 'Filter', () => filterDlg(), nf ? '.on' : ''),
        btn('arrow-up-down', 'Sort', (e) =>
          menu(e.currentTarget, [
            ...Object.entries({
              taken: 'Date taken',
              added: 'Date added',
              edited: 'Last edited',
              name: 'Name',
              rating: 'Rating',
              size: 'File size',
              sharp: 'Sharpness',
              ...(L.src.type === 'album' ? { custom: 'Album order' } : {}),
            }).map(([k, l]) => ({
              label: l,
              on: L.sort === k,
              fn: () => {
                L.sort = k;
                refreshLib();
              },
            })),
            '-',
            {
              label: 'Reverse order',
              on: !L.desc,
              fn: () => {
                L.desc = !L.desc;
                refreshLib();
              },
            },
            '-',
            ...[2, 3, 4, 6, 8, 0].map((c) => ({
              label: c ? c + ' columns' : 'Fit columns',
              on: (S().cols || 0) === c,
              fn: () => {
                S().cols = c;
                saveKV('settings');
                refreshLib();
              },
            })),
          ]),
        ),
        btn(
          'list-checks',
          'Select',
          () => {
            L.selecting = !L.selecting;
            if (!L.selecting) app.sel.clear();
            repaintSel();
          },
          L.selecting ? '.on' : '',
        ),
      ),
      L.q &&
        un > 0 &&
        h(
          'div.note',
          h(
            'span',
            `${un} photo${un > 1 ? 's have' : ' has'} not been looked at yet, so search only knows ${un > 1 ? 'their' : 'its'} name and details.`,
          ),
          tbtn('Analyze', () => analyze(all().filter((r) => !r.tags))),
        ),
      ...(multi
        ? [
            h(
              'div.bar',
              h('b', n + ' selected'),
              rateRow(sel),
              h('span.sp'),
              btn('square-dashed', n === L.list.length ? 'Select none' : 'Select all', () => {
                n === L.list.length ? app.sel.clear() : L.list.forEach((r) => app.sel.add(r.id));
                repaintSel();
              }),
              btn('copy-check', 'Sync edits', () => syncDlg()),
              btn('folder-plus', 'Add to album', (e) => albumMenu(e.currentTarget)),
              btn('share', 'Export', () => emit('export')),
              btn('ellipsis', 'More actions', (e) => photoMenu(e.currentTarget)),
            ),
          ]
        : []),
    ].filter(Boolean),
  );
  const c = top.querySelector('.count');
  if (c) c.textContent = L.list.length;
  const t = $('#ltitle');
  if (t) t.textContent = `${srcName()}, ${L.list.length}`;
}
export const srcName = () =>
  ({
    all: 'All photos',
    recent: 'Recently added',
    ids: L.src.name,
    album: lib.albums.find((a) => a.id === L.src.id)?.name,
    folder: L.src.id || 'No folder',
    person: lib.people.find((p) => p.id === L.src.id)?.name || 'Unnamed person',
    date: L.src.id,
  })[L.src.type] || 'Photos';
export const rateRow = (ids) => {
  const rs = ids.map((i) => lib.photos.get(i)),
    v = rs[0]?.rating || 0;
  return h(
    'div.rate',
    { role: 'group', 'aria-label': 'Rating' },
    [1, 2, 3, 4, 5].map((i) =>
      h(
        'button' + (i <= v ? '.on' : ''),
        { 'aria-label': i + ' stars', onclick: () => setAll(rs, { rating: v === i ? 0 : i }) },
        icon('star', 18),
      ),
    ),
    h(
      'button' + (rs[0]?.flag === 1 ? '.on' : ''),
      { 'aria-label': 'Pick', title: 'Pick', onclick: () => setAll(rs, { flag: rs[0]?.flag === 1 ? 0 : 1 }) },
      icon('flag', 18),
    ),
    h(
      'button' + (rs[0]?.flag === -1 ? '.on' : ''),
      { 'aria-label': 'Reject', title: 'Reject', onclick: () => setAll(rs, { flag: rs[0]?.flag === -1 ? 0 : -1 }) },
      icon('flag-off', 18),
    ),
    h('button', { 'aria-label': 'Color label', title: 'Color label', onclick: (e) => labelMenu(e.currentTarget, rs) }, icon('tag', 18)),
  );
};
export function setAll(rs, o) {
  for (const r of rs) {
    Object.assign(r, o);
    savePhoto(r);
  }
  header();
  emit('meta', rs);
}
export const labelMenu = (a, rs) => {
  const m = menu(a, [
    ...S().labels.map(([n]) => ({ label: n, on: rs[0]?.label === n, fn: () => setAll(rs, { label: rs[0]?.label === n ? null : n }) })),
    { label: 'No label', fn: () => setAll(rs, { label: null }) },
    '-',
    { label: 'Edit labels', fn: () => emit('settings', 'labels') },
  ]);
  [...m.querySelectorAll('button')].slice(0, S().labels.length).forEach((b, i) => {
    b.querySelector('.nic').style.cssText = `background:${S().labels[i][1]};width:12px;height:12px;border-radius:6px`;
  });
};
function filterDlg() {
  const cams = [
    ...new Set(
      all()
        .map((r) => r.exif?.model)
        .filter(Boolean),
    ),
  ];
  const f = L.f;
  const s = (k, l, o) =>
    h(
      'label.fl',
      l,
      h(
        'select',
        {
          onchange: (e) => {
            f[k] = k === 'rating' ? +e.target.value : e.target.value;
            refreshLib();
          },
        },
        o.map(([v, t]) => h('option', { value: v, selected: String(f[k]) === String(v) }, t)),
      ),
    );
  dialog(
    'Filter',
    [
      s('rating', 'Rating', [[0, 'Any'], ...[1, 2, 3, 4, 5].map((i) => [i, i + ' stars and up'])]),
      s('flag', 'Flag', [
        ['', 'Any'],
        ['1', 'Picked'],
        ['0', 'Unflagged'],
        ['-1', 'Rejected'],
      ]),
      s('label', 'Color label', [['', 'Any'], ...S().labels.map((l) => [l[0], l[0]])]),
      s('kind', 'File type', [
        ['', 'Any'],
        ['raw', 'RAW'],
        ['img', 'JPEG, PNG and similar'],
        ['heic', 'HEIC'],
        ['tiff', 'TIFF'],
        ['hdr', 'HDR'],
      ]),
      s('cam', 'Camera', [['', 'Any'], ...cams.map((c) => [c, c])]),
      s('edited', 'Edits', [
        ['', 'Any'],
        ['yes', 'Edited'],
        ['no', 'Not edited'],
      ]),
    ],
    [
      { label: 'Clear', fn: clearFilters },
      {
        label: 'Save as smart album',
        fn: async (d) => {
          d.close();
          const n = await promptDlg('Smart album name', L.q || 'Smart album');
          if (n) {
            const a2 = { id: uid(), name: n, rules: { ...L.f, q: L.q } };
            lib.albums.push(a2);
            saveKV('albums');
            go({ type: 'album', id: a2.id });
          }
          return false;
        },
      },
      { label: 'Done', primary: true },
    ],
  );
}

// ---------- sidebar ----------
export const go = (s) => {
  L.src = s;
  app.sel.clear();
  L.selecting = false;
  el.classList.remove('side');
  refreshLib();
  grid.scrollTop = 0;
};
function sidebar() {
  const I = (ic, l, s, n, extra) => {
    const act = JSON.stringify(L.src) === JSON.stringify(s);
    const b = h('div.si' + (act ? '.on' : ''), h('button', { onclick: () => go(s) }, icon(ic, 16), h('span', l), h('small', n)), extra);
    if (s.type === 'album' || s.type === 'folder') {
      b.addEventListener('dragover', (e) => e.preventDefault());
      b.addEventListener('drop', (e) => {
        const ids = e.dataTransfer.getData('text/latent').split(',').filter(Boolean);
        if (!ids.length) return;
        e.preventDefault();
        e.stopPropagation();
        if (s.type === 'folder')
          setAll(
            ids.map((i) => lib.photos.get(i)),
            { folder: s.id },
          );
        else addToAlbum(s.id, ids);
        sideSoon();
      });
    }
    return b;
  };
  const A = all(),
    folders = [...new Set([...lib.folders, ...A.map((r) => r.folder).filter(Boolean)])].sort();
  const cnt = (a) => (a.rules ? A.filter(smart(a)).length : a.ids.filter((i) => lib.photos.has(i)).length);
  const more = (a) =>
    btn('ellipsis', 'Album options', (e) =>
      menu(e.currentTarget, [
        {
          label: 'Rename',
          fn: async () => {
            const v = await promptDlg('Album name', a.name);
            if (v) {
              a.name = v;
              saveKV('albums');
              refreshLib();
            }
          },
        },
        {
          label: 'Move to group',
          fn: async () => {
            const v = await promptDlg('Group (leave empty for none)', a.group || '');
            if (v != null) {
              a.group = v;
              saveKV('albums');
              sidebar();
            }
          },
        },
        !a.rules && { label: 'Share album', icon: 'share', fn: () => emit('sharealbum', a) },
        {
          label: 'Delete album',
          icon: 'trash-2',
          fn: async () => {
            if (await confirmDlg('Delete album?', `"${a.name}" will be removed. The photos stay in your library.`)) {
              lib.albums.splice(lib.albums.indexOf(a), 1);
              saveKV('albums');
              go({ type: 'all' });
            }
          },
        },
      ]),
    );
  const groups = new Map();
  for (const a of lib.albums) {
    const g = a.group || '';
    groups.has(g) ? groups.get(g).push(a) : groups.set(g, [a]);
  }
  const ppl = lib.people
    .map((p) => [p, A.filter((r) => r.faces?.some((f) => f.person === p.id)).length])
    .filter((x) => x[1])
    .sort((a, b) => b[1] - a[1]);
  side.replaceChildren(
    ...[
      h(
        'div.sh',
        h('b', 'Library'),
        btn('x', 'Close', () => el.classList.remove('side'), '.ponly'),
      ),
      I('images', 'All photos', { type: 'all' }, A.length),
      I('clock', 'Recently added', { type: 'recent' }, A.filter((r) => r.added > Date.now() - 7 * 864e5).length),
      h(
        'div.si',
        h('button', { onclick: () => emit('view', 'people') }, icon('users', 16), h('span', 'People'), h('small', ppl.length || '')),
      ),
      h(
        'div.si',
        h(
          'button',
          { onclick: () => emit('view', 'map') },
          icon('map', 16),
          h('span', 'Map'),
          h('small', A.filter((r) => r.gps).length || ''),
        ),
      ),
      h(
        'div.sh',
        h('b', 'Albums'),
        btn('plus', 'New album', (e) =>
          menu(e.currentTarget, [
            { label: 'New album', fn: () => newAlbum() },
            { label: 'New smart album', fn: () => filterDlg() },
          ]),
        ),
      ),
      [...groups]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([g, l]) => [
          g && h('div.sg', g),
          l.map((a) => I(a.rules ? 'sparkles' : 'folder-heart', a.name, { type: 'album', id: a.id }, cnt(a), more(a))),
        ])
        .flat(2)
        .filter(Boolean),
      h(
        'div.sh',
        h('b', 'Folders'),
        btn('plus', 'New folder', async () => {
          const v = await promptDlg('Folder name', '');
          if (v) {
            lib.folders.push(v);
            saveKV('folders');
            sidebar();
          }
        }),
      ),
      folders.map((f) => I('folder', f, { type: 'folder', id: f }, A.filter((r) => r.folder === f).length)),
      ppl.length
        ? [
            h('div.sh', h('b', 'People')),
            ...ppl.slice(0, 12).map(([p, n]) => I('user-round', p.name || 'Unnamed', { type: 'person', id: p.id }, n)),
          ].flat()
        : [],
      h('div.sh', h('b', 'Dates')),
      [...new Set(A.map(ymd))]
        .sort()
        .reverse()
        .slice(0, 24)
        .map((d) =>
          I(
            'calendar',
            new Date(d + '-15').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
            { type: 'date', id: d },
            A.filter((r) => ymd(r) === d).length,
          ),
        ),
    ]
      .flat(9)
      .filter(Boolean),
  );
}
export async function newAlbum(ids) {
  const v = await promptDlg('Album name', '');
  if (!v) return;
  const a = { id: uid(), name: v, ids: ids || [...app.sel] };
  lib.albums.push(a);
  saveKV('albums');
  sidebar();
  toast(a.ids.length ? `Added ${a.ids.length} to ${v}.` : `${v} created.`);
  return a;
}
export function addToAlbum(id, ids) {
  const a = lib.albums.find((x) => x.id === id);
  if (!a?.ids) return;
  const n = ids.filter((i) => !a.ids.includes(i));
  a.ids.push(...n);
  saveKV('albums');
  toast(`Added ${n.length} to ${a.name}.`);
  sidebar();
}
export const albumMenu = (a) => {
  const ids = selected().map((r) => r.id);
  menu(a, [
    { label: 'New album', icon: 'plus', fn: () => newAlbum(ids) },
    '-',
    ...lib.albums.filter((x) => x.ids).map((x) => ({ label: x.name, fn: () => addToAlbum(x.id, ids) })),
  ]);
};

// ---------- copy, sync, batch ----------
export async function copyEdits(ask = true) {
  const r = selected()[0];
  if (!r) return;
  const st = new Set(S().copyGroups || changedGroups(r.p).filter((g) => !['crop', 'heals'].includes(g)));
  const fin = () => {
    clip = { p: pick(r.p, [...st]), n: st.size, name: r.name };
    S().copyGroups = null;
    toast(`Copied ${st.size} setting group${st.size === 1 ? '' : 's'} from ${r.name}.`);
  };
  if (!ask) return fin();
  dialog(
    'Copy edits',
    [h('p.hint', `From ${r.name}. Settings that differ from the original are ticked.`), groupPicker(st)],
    [{ label: 'Cancel' }, { label: 'Copy', primary: true, fn: fin }],
  );
}
export async function pasteEdits() {
  if (!clip) return toast('Copy edits from a photo first.');
  const rs = selected();
  if (!rs.length) return toast('Select the photos to paste on.');
  await many('Pasting', rs, (p) => merge(p, clip.p), 'Paste edits');
  toast(`Pasted on ${rs.length} photo${rs.length > 1 ? 's' : ''}.`);
}
async function many(label, rs, fn, step) {
  if (rs.length < 30) return applyTo(rs, fn, step);
  return batch(label, rs, async (r) => {
    await hist(r);
    r.p = complete(fn(clone(r.p), r));
    await commit(r, step, { quiet: r.id !== app.cur?.id });
  });
}
export function syncDlg() {
  const rs = selected();
  if (rs.length < 2) return toast('Select two or more photos. Edits come from the first one you selected.');
  const from = app.view === 'develop' && app.cur ? app.cur : rs[0],
    to = rs.filter((r) => r !== from),
    st = new Set(changedGroups(from.p).filter((g) => !['crop', 'heals'].includes(g)));
  dialog(
    'Sync edits',
    [
      h(
        'p.hint',
        `From ${from.name} to ${to.length} other photo${to.length > 1 ? 's' : ''}. Subject, sky and people masks are found again on each photo.`,
      ),
      groupPicker(st),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Sync',
        primary: true,
        fn: async () => {
          const part = pick(from.p, [...st]);
          await many('Syncing', to, (p) => merge(p, part), 'Sync edits');
          toast(`Synced to ${to.length}.`);
        },
      },
    ],
  );
}
export function presetDlg() {
  const rs = selected();
  if (!rs.length) return toast('Select some photos first.');
  const l = h('div.list');
  const groups = {};
  for (const p of allPresets()) (groups[p.group] ||= []).push(p);
  for (const [g, ps] of Object.entries(groups))
    l.append(
      h('div.sg', g),
      ...ps.map((p) =>
        h(
          'button',
          {
            onclick: async () => {
              d.close();
              await many(p.name, rs, (q) => presetRecipe(q, p), 'Preset: ' + p.name);
              toast(`${p.name} applied to ${rs.length}.`);
            },
          },
          p.name,
        ),
      ),
    );
  const d = dialog(`Apply a preset to ${rs.length}`, l);
}
export async function autoAll() {
  const rs = selected();
  await batch('Auto edit', rs, (r) =>
    withPhoto(r, async (s) => {
      Object.assign(r.p, autoWB(s));
      Object.assign(r.p, autoLight(s, r.p));
      await commit(r, 'Auto', { quiet: r.id !== app.cur?.id });
    }),
  );
}
export function matchExposure() {
  const rs = selected();
  if (rs.length < 2) return toast('Select two or more photos. The first one sets the brightness.');
  const mean = async (r) =>
    withPhoto(r, (s) => {
      const E = engine(),
        p = effective(r.p),
        [w, hh] = E.size(s, p),
        k = 200 / Math.max(w, hh),
        d = E.pixels(s, p, Math.round(w * k), Math.round(hh * k), { fast: true }).data;
      let m = 0;
      for (let i = 0; i < d.length; i += 4) m += Math.log2(((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255) ** 2.2 + 0.004);
      return m / (d.length / 4);
    });
  (async () => {
    const t = await mean(rs[0]);
    await batch('Matching brightness', rs.slice(1), async (r) => {
      for (let i = 0; i < 3; i++) {
        const e = t - (await mean(r));
        if (Math.abs(e) < 0.03) break;
        r.p.exposure = Math.max(-5, Math.min(5, +(r.p.exposure + e * 0.9).toFixed(2)));
      }
      await commit(r, 'Match brightness', { quiet: r.id !== app.cur?.id });
    });
  })();
}
export async function resetEdits() {
  const rs = selected();
  await many(
    'Resetting',
    rs,
    (p, r) => ({ ...defaults(), curves: { ...defaults().curves, ...(r.matched ? { l: r.matched } : {}) } }),
    'Reset all edits',
  );
  toast(`Reset ${rs.length}. Undo from History.`);
}
export function renameDlg() {
  const rs = selected();
  if (!rs.length) return;
  const i = h('input', { type: 'text', value: rs.length > 1 ? '{date}-{n}' : rs[0].name.replace(/\.\w+$/, ''), 'aria-label': 'New name' }),
    pv = h('p.hint');
  import('./export.js').then(({ nameFor }) => {
    const f = () => {
      pv.textContent = 'Example: ' + nameFor(rs[0], i.value, 0) + (rs[0].name.match(/\.\w+$/)?.[0] || '');
    };
    i.oninput = f;
    f();
    dialog(
      `Rename ${rs.length} photo${rs.length > 1 ? 's' : ''}`,
      [i, h('p.hint', 'You can use {name} {title} {date} {time} {n} {camera} {rating}.'), pv],
      [
        { label: 'Cancel' },
        {
          label: 'Rename',
          primary: true,
          fn: () => {
            rs.forEach((r, k) => {
              r.name = nameFor(r, i.value, k) + (r.name.match(/\.\w+$/)?.[0] || '');
              savePhoto(r);
            });
            refreshLib();
          },
        },
      ],
    );
  });
}
export async function del() {
  const rs = selected();
  if (!rs.length) return;
  if (
    !(await confirmDlg(
      `Delete ${rs.length} photo${rs.length > 1 ? 's' : ''}?`,
      'They are removed from this library along with their edits. Files elsewhere on your device are not touched.',
    ))
  )
    return;
  const next = app.view === 'develop' ? L.list[L.list.indexOf(app.cur) + 1] || L.list[L.list.indexOf(app.cur) - 1] : null;
  app.sel.clear();
  await removePhotos(rs.map((r) => r.id));
  if (app.view === 'develop') next && lib.photos.has(next.id) ? emit('goto', next) : emit('view', 'library');
  refreshLib();
}
export function stackSel() {
  const rs = selected();
  if (rs.length < 2) return toast('Select the photos to stack.');
  const id = uid();
  setAll(rs, { stack: id });
  app.sel.clear();
  L.selecting = false;
  refreshLib();
}
export function unstack() {
  setAll(selected(), { stack: undefined });
  refreshLib();
}
export function autoStack() {
  const l = all()
    .filter((r) => r.taken)
    .sort((a, b) => a.taken - b.taken);
  let n = 0;
  for (let i = 0; i < l.length; i++) {
    const g = [l[i]];
    while (l[i + 1] && l[i + 1].taken - l[i].taken < 2500 && l[i + 1].exif?.model === l[i].exif?.model) g.push(l[++i]);
    if (g.length > 1) {
      const id = uid();
      g.forEach((r) => {
        r.stack = id;
        savePhoto(r, true);
      });
      n++;
    }
  }
  refreshLib();
  toast(n ? `Made ${n} stack${n > 1 ? 's' : ''} from photos taken within seconds of each other.` : 'No bursts found.');
}
export async function toVideo(rs = selected()) {
  let n = 0;
  await batch('Sending to Video', rs, async (r) => {
    const c = await renderCanvas(r, 3840);
    const t = canvas(480, (480 * c.height) / c.width);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    await shelfPut({
      id: 'photo-' + r.id,
      kind: 'image',
      name: r.name.replace(/\.\w+$/, '') + '.jpg',
      blob: await toBlob(c, 'image/jpeg', 0.93),
      thumb: await toBlob(t, 'image/jpeg', 0.8),
      width: c.width,
      height: c.height,
      duration: null,
      source: 'photo',
      createdAt: Date.now(),
    });
    n++;
  });
  if (n) toast(`${n} sent to the Video workspace.`, 5000, { label: 'Open Video', fn: () => emit('view', 'video') });
}
export function photoMenu(a) {
  const n = selected().length;
  menu(a, [
    n === 1 && { label: 'Edit', icon: 'sliders-horizontal', fn: () => emit('goto', selected()[0]) },
    { label: 'Copy edits', icon: 'copy', fn: () => copyEdits() },
    { label: 'Paste edits', icon: 'clipboard-paste', disabled: !clip, fn: pasteEdits },
    n > 1 && { label: 'Sync edits', icon: 'copy-check', fn: syncDlg },
    { label: 'Apply preset', icon: 'swatch-book', fn: presetDlg },
    { label: 'Auto edit', icon: 'wand-sparkles', fn: autoAll },
    n > 1 && { label: 'Match brightness', icon: 'sun', fn: matchExposure },
    { label: 'Reset edits', icon: 'rotate-ccw', fn: resetEdits },
    '-',
    n > 1 && { label: 'Compare', icon: 'columns-2', fn: () => emit('compare') },
    n > 1 && { label: 'Merge: HDR, panorama, focus', icon: 'layers', fn: () => emit('merge') },
    n > 1 && { label: 'Stack', icon: 'square-stack', fn: stackSel },
    selected().some((r) => r.stack) && { label: 'Unstack', fn: unstack },
    {
      label: 'Virtual copy',
      icon: 'copy-plus',
      fn: () => {
        selected().forEach(virtualCopy);
      },
    },
    '-',
    { label: 'Add to album', icon: 'folder-plus', fn: () => albumMenu(a) },
    L.src.type === 'album' && {
      label: 'Remove from album',
      fn: () => {
        const al = lib.albums.find((x) => x.id === L.src.id);
        if (al.ids) {
          const s = selected().map((r) => r.id);
          al.ids = al.ids.filter((i) => !s.includes(i));
          saveKV('albums');
          app.sel.clear();
          refreshLib();
        }
      },
    },
    {
      label: 'Move to folder',
      icon: 'folder',
      fn: async () => {
        const rs = selected(),
          v = await promptDlg('Folder', rs[0].folder || '');
        if (v != null) {
          setAll(rs, { folder: v });
          refreshLib();
        }
      },
    },
    { label: 'Info and keywords', icon: 'info', fn: () => dialog(n > 1 ? n + ' photos' : selected()[0].name, infoPanel(selected())) },
    { label: 'Rename', icon: 'pencil', fn: renameDlg },
    '-',
    { label: 'Export', icon: 'share', fn: () => emit('export') },
    { label: 'Slideshow, print, book, web gallery', icon: 'presentation', fn: () => emit('outputs') },
    { label: 'Send to Video', icon: 'clapperboard', fn: () => toVideo() },
    { label: 'Delete', icon: 'trash-2', fn: del },
  ]);
}

// ---------- AI analysis ----------
export async function analyze(rs) {
  if (!rs.length) return toast('Everything has been analyzed.');
  await batch('Analyzing', rs, (r) =>
    withPhoto(r, async (s) => {
      const E = engine();
      r.tags = await AI.sceneTags(E, s);
      const f = await AI.faces(E, s);
      r.faces = f.map((x, i) => ({ box: x.box, open: x.open, focus: x.focus, emb: x.emb, person: r.faces?.[i]?.person }));
      stats(r, s);
      assignPeople(r);
      savePhoto(r);
    }),
  );
  refreshLib();
  emit('faces');
}
function stats(r, s) {
  const pl = AI.plain(engine(), s),
    {
      W,
      H,
      id: { data: d },
    } = pl;
  const st = 32,
    cells = [];
  for (let y = 1; y < H - st; y += st)
    for (let x = 1; x < W - st; x += st) {
      let e = 0;
      for (let j = 0; j < st; j += 2)
        for (let i = 0; i < st; i += 2) {
          const q = ((y + j) * W + x + i) * 4 + 1;
          e += Math.abs(4 * d[q] - d[q - 4] - d[q + 4] - d[q - W * 4] - d[q + W * 4]);
        }
      cells.push(e / 256);
    }
  cells.sort((a, b) => b - a);
  r.sharp = +Math.min(1, (cells[(cells.length * 0.04) | 0] || 0) / 70).toFixed(3);
  const c = {},
    { px } = s.small;
  let sa = 0,
    n = 0;
  for (let i = 0; i < px.length; i += 16) {
    const R = Math.cbrt(px[i]),
      G = Math.cbrt(px[i + 1]),
      B = Math.cbrt(px[i + 2]),
      a = 1.2 * (R - G),
      b = 0.5 * (R + G) - B,
      ch = Math.hypot(a, b);
    sa += ch;
    n++;
    if (ch < 0.09) continue;
    const g = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
      k = COL.map(([nm, v]) => [Math.abs(((v - g + 540) % 360) - 180), nm]).sort((x, y) => x[0] - y[0])[0][1];
    c[k] = (c[k] || 0) + 1;
  }
  r.sat = +(sa / n).toFixed(3);
  r.colors = Object.entries(c)
    .filter(([, v]) => v / n > 0.12)
    .map(([k]) => k);
  r.phash = phash(pl.c);
}
export function phash(c) {
  const t = canvas(9, 8),
    x = t.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, 0, 0, 9, 8);
  const d = x.getImageData(0, 0, 9, 8).data,
    g = (i) => d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  let s = '';
  for (let y = 0; y < 8; y++) for (let i = 0; i < 8; i++) s += g(y * 9 + i) > g(y * 9 + i + 1) ? 1 : 0;
  return s;
}
export const ham = (a, b) => {
  let n = 0;
  for (let i = 0; i < 64; i++) n += a[i] !== b[i];
  return n;
};
export function assignPeople(r) {
  for (const f of r.faces || []) {
    if (f.person || !f.emb) continue;
    let best = null,
      bs = 0.55;
    for (const o of all())
      for (const g of o.faces || []) {
        if (g === f || !g.person || !g.emb) continue;
        const v = AI.samePerson(f.emb, g.emb);
        if (v > bs) {
          bs = v;
          best = g.person;
        }
      }
    if (!best) {
      best = uid();
      lib.people.push({ id: best, name: '' });
      saveKV('people');
    }
    f.person = best;
  }
}

// ---------- info ----------
export function infoPanel(rs) {
  const r = rs[0],
    many2 = rs.length > 1;
  if (!r) return h('p.hint', 'Select a photo.');
  const fld = (k, l, area) => {
    const same = rs.every((x) => (x[k] || '') === (r[k] || ''));
    const i = h(area ? 'textarea' : 'input', {
      value: same ? r[k] || '' : '',
      placeholder: same ? '' : 'Different values',
      onchange: () => setAll(rs, { [k]: i.value.trim() }),
    });
    return h('label.fl', l, i);
  };
  const kws = h('div.kws'),
    kin = h('input', { type: 'text', placeholder: 'Add keywords, separated by commas', 'aria-label': 'Add keywords', list: 'kwl' });
  const kw = () => {
    const c = {};
    rs.forEach((x) => (x.keywords || []).forEach((k) => (c[k] = (c[k] || 0) + 1)));
    kws.replaceChildren(
      ...Object.entries(c).map(([k, n]) =>
        h(
          'span.kw' + (n < rs.length ? '.part' : ''),
          k,
          h(
            'button',
            {
              'aria-label': 'Remove ' + k,
              onclick: () => {
                rs.forEach((x) => {
                  x.keywords = (x.keywords || []).filter((z) => z !== k);
                  savePhoto(x);
                });
                kw();
              },
            },
            icon('x', 12),
          ),
        ),
      ),
    );
  };
  const add = (v) => {
    const l = v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!l.length) return;
    rs.forEach((x) => {
      x.keywords = [...new Set([...(x.keywords || []), ...l])];
      savePhoto(x);
    });
    kin.value = '';
    kw();
  };
  kin.onchange = () => add(kin.value);
  kw();
  const sug = [...new Set((r.tags || []).map((t) => t[0].split(',')[0].split(';')[0]))].filter((t) => !(r.keywords || []).includes(t));
  const ex = r.exif || {};
  const KV = (k, v) => v && h('div.kv', h('span', k), h('b', v));
  const dt = r.taken ? new Date(r.taken - new Date(r.taken).getTimezoneOffset() * 6e4).toISOString().slice(0, 19) : '';
  return h(
    'div.info',
    h('div.hd', h('h3', many2 ? rs.length + ' photos' : r.name)),
    h(
      'div.rates',
      rateRow(rs.map((x) => x.id)),
      h('i.lab', { style: { background: labelCss(r.label) || 'transparent' } }),
      h('span', r.label || ''),
    ),
    fld('title', 'Title'),
    fld('caption', 'Caption', true),
    h('label.fl', 'Keywords', kin),
    h(
      'datalist#kwl',
      [...new Set(all().flatMap((x) => x.keywords || []))].slice(0, 300).map((k) => h('option', { value: k })),
    ),
    kws,
    sug.length > 0 &&
      h(
        'div.kws',
        h('small', 'Seen in the photo:'),
        sug.map((t) =>
          h(
            'button.kw',
            {
              onclick: (e) => {
                add(t);
                e.currentTarget.remove();
              },
            },
            '+ ' + t,
          ),
        ),
      ),
    !r.tags && tbtn('Analyze this photo', () => analyze(rs), '', 'scan-search'),
    fld('artist', 'Creator'),
    fld('copyright', 'Copyright'),
    h(
      'label.fl',
      'Date taken',
      h('input', {
        type: 'datetime-local',
        step: 1,
        value: dt,
        onchange: (e) => {
          const t = +new Date(e.target.value);
          if (!t) return;
          const d = t - (r.taken || t);
          rs.forEach((x) => {
            x.taken = many2 && x.taken ? x.taken + d : t;
            savePhoto(x);
          });
        },
      }),
    ),
    h(
      'div.kv',
      h('span', 'Location'),
      h('b', r.gps ? r.gps.map((v) => v.toFixed(4)).join(', ') : 'None'),
      tbtn(r.gps ? 'Change' : 'Set on map', () => emit('setgps', rs)),
    ),
    !many2 && [
      KV('Size', `${r.w || '?'} × ${r.h || '?'}${r.w ? ` (${((r.w * r.h) / 1e6).toFixed(1)} MP)` : ''}`),
      KV('File', r.size ? (r.size / 1e6).toFixed(1) + ' MB' : ''),
      KV('Camera', [ex.make && !ex.model?.startsWith(ex.make) ? ex.make : '', ex.model].filter(Boolean).join(' ')),
      KV('Lens', ex.lens),
      KV(
        'Settings',
        [ex.fl && Math.round(ex.fl) + ' mm', ex.f && 'f/' + ex.f, fmtShutter(ex.t), ex.iso && 'ISO ' + ex.iso].filter(Boolean).join('  '),
      ),
      KV('Faces', r.faces?.length),
      KV('Folder', r.folder),
      r.attr &&
        h(
          'p.hint',
          `Photo by ${r.attr.author}, ${r.attr.license}. `,
          h('a', { href: r.attr.url, target: '_blank', rel: 'noopener' }, 'Source'),
        ),
    ],
  );
}
export async function seedSamples() {
  const l = await loadJSON('data/samples.json');
  let i = 0;
  const kw = (t) =>
    t
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 3 && !/under|with|from|over|across/.test(w));
  for (const s of l)
    addPhoto({
      id: 's-' + s.id,
      name: s.id + '.jpg',
      title: s.title,
      file: 's-' + s.id,
      kind: 'img',
      src: `photos/${s.id}.jpg`,
      thumb: `photos/${s.id}.t.jpg`,
      w: s.w,
      h: s.h,
      exif: s.exif,
      keywords: kw(s.title),
      added: Date.now() - i++ * 1000,
      folder: 'Sample photos',
      attr: { author: s.author, license: s.license, url: s.url },
    });
  addPhoto({
    id: 's-aurora',
    name: 'aurora-iss030.nef',
    title: 'Aurora from orbit (camera RAW)',
    file: 's-aurora',
    kind: 'raw',
    src: 'photos/aurora-iss030.raw.json',
    thumb: 'photos/aurora-iss030.t.jpg',
    exif: { make: 'NIKON CORPORATION', model: 'NIKON D3S' },
    keywords: ['aurora', 'space', 'night'],
    added: Date.now() + 1,
    folder: 'Sample photos',
    attr: {
      author: 'NASA',
      license: 'Public domain',
      url: 'https://eol.jsc.nasa.gov/SearchPhotos/photo.pl?mission=ISS030&roll=E&frame=122639',
    },
  });
  for (const r of lib.photos.values()) if (r.src) r.mod = 1;
}
