// Library: grid, search, filters, albums, metadata and batch work.
import { app, hist, goStep, commit, applyTo, virtualCopy, withPhoto, batch, AI, engine, renderCanvas } from './core.js';
import { lib, on, emit, savePhoto, saveKV, thumbURL, removePhotos, addPhoto, shelfPut } from './store.js';
import { groupPicker, presetRecipe, allPresets, slider } from './panels.js';
import { pick, merge, isEdited, defaults, complete, changedGroups, effective, SLIDER } from './params.js';
import { autoWB } from './recipes.js';
import { autoLight } from './light-auto.js';
import {
  emptyState,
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
  f: {},
  sort: 'taken',
  desc: true,
  list: [],
  anchor: null,
  selecting: false,
  openStacks: new Set(),
  tree: new Map(),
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
  loadJSON('data/scene-labels.json')
    .then((l) => l.forEach((x) => x && x.split(' ').forEach((w) => KNOWN.add(w))))
    .catch(() => {});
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
const plain = (t) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
// Words the app knows the meaning of are matched whole, so "sea" does not find "seat". Other words match from their start.
const KNOWN = new Set(Object.entries(SYN).flatMap(([k, v]) => [k, ...v.split(' ')]));
const has = (x, w, whole) => x.includes(' ' + w + ' ') || x.includes(' ' + w + 's ') || (!whole && x.includes(' ' + w));
const nameMatch = (name, w) => (' ' + plain(name)).includes(' ' + w);
const day = 864e5,
  tm = (r) => r.taken || r.added;
const WARM = ['red', 'orange', 'yellow', 'pink'];
const cmp = (op, a, b) => (/over|above|>|longer|faster/.test(op) ? a > b : /under|below|<|wider|shorter/.test(op) ? a < b : null);
export function parseQuery(q) {
  // "a or b" and "a | b" find either side
  const alt = q.split(/\s+(?:or|OR)\s+(?!more|less|better)|\s*\|\s*/).filter((x) => x.trim());
  if (alt.length > 1) {
    const l = alt.map(parseOne);
    return (r) => l.some((f) => f(r));
  }
  return parseOne(q);
}
function parseOne(q) {
  // turns plain words into tests; anything unknown is matched against text and what the AI saw
  const t = [];
  let s = '  ' + plain(q).replace(/[“”]/g, '"').replace(/\s+/g, '  ') + '  ';
  const take = (re, f) => {
    s = s.replace(re, (...m) => {
      const x = f(m);
      if (!x) return m[0];
      t.push(x);
      return ' ';
    });
  };
  // exact phrases and named fields come first, so nothing inside them is read as something else
  const field = {
    camera: (r) => [r.exif?.make, r.exif?.model],
    lens: (r) => [r.exif?.lens],
    folder: (r) => [r.folder],
    keyword: (r) => r.keywords,
    title: (r) => [r.title],
    caption: (r) => [r.caption],
    name: (r) => [r.name],
    label: (r) => [r.label],
    by: (r) => [r.artist, r.attr?.author],
  };
  const F = {
    cam: 'camera',
    kw: 'keyword',
    tag: 'keyword',
    keywords: 'keyword',
    file: 'name',
    filename: 'name',
    creator: 'by',
    person: 'person',
    album: 'album',
  };
  take(/ (-?)([a-z]+):(?:"([^"]*)"|([^\s"]+))/g, (m) => {
    const k = F[m[2]] || m[2],
      v = (m[3] ?? m[4]).replace(/\s+/g, ' ').trim(),
      no = !!m[1];
    if (k === 'person' || k === 'album') {
      const f = k === 'person' ? inPeople(v) : inAlbums(v);
      return (r) => !!f?.(r) !== no;
    }
    const g = field[k];
    return g && ((r) => (g(r) || []).some((x) => x && plain(String(x)).includes(v)) !== no);
  });
  take(/ (-?)"([^"]+)"/g, (m) => (r) => text(r).all.includes(m[2].replace(/\s+/g, ' ').trim()) !== !!m[1]);
  s = s.replace(/[,;!?"]/g, ' ').replace(/\s+/g, '  ');
  const num = '(\\d|one|two|three|four|five)';
  const re = (x) => new RegExp(' ' + x.replace(/ (?!\*)/g, ' +') + ' ', 'g');
  take(re(`(under|below|over|above|at least|at most) ${num} stars?`), (m) => {
    const n = NUMS[m[2]] || +m[2],
      f = { u: (v) => v < n, b: (v) => v < n, o: (v) => v > n, a: (v) => v > n }[m[1][0]];
    return m[1] === 'at least' ? (r) => (r.rating || 0) >= n : m[1] === 'at most' ? (r) => (r.rating || 0) <= n : (r) => f(r.rating || 0);
  });
  take(
    re(`${num}(\\+| or more| or better| and up| or less| or fewer)?[- ]*stars?( or more| or better| and up| or less| or fewer)?`),
    (m) => {
      const n = NUMS[m[1]] || +m[1],
        x = (m[2] || m[3] || '').trim();
      return /less|fewer/.test(x) ? (r) => (r.rating || 0) <= n : x ? (r) => (r.rating || 0) >= n : (r) => (r.rating || 0) === n;
    },
  );
  take(re('(unrated|not rated|no stars|no rating)'), () => (r) => !r.rating);
  take(re('(unedited|not edited)'), () => (r) => !isEdited(r.p));
  take(re('edited'), () => (r) => isEdited(r.p));
  take(re('(picked|picks|flagged)'), () => (r) => r.flag === 1);
  take(re('(rejected|rejects)'), () => (r) => r.flag === -1);
  take(re('(unflagged|not flagged)'), () => (r) => !r.flag);
  take(re('(closed eyes|eyes closed|blinking)'), () => (r) => r.faces?.some((f) => Math.min(...f.open) < 0.4));
  take(re('(blurry|out of focus|blurred)'), () => (r) => r.sharp != null && r.sharp < 0.18);
  take(re('(raw|raws)'), () => (r) => r.kind === 'raw');
  take(re('(vertical|portrait orientation)'), () => (r) => r.h > r.w);
  take(re('(horizontal|landscape orientation)'), () => (r) => r.w > r.h);
  take(re('(black and white|black & white|monochrome|b&w)'), () => (r) => r.p.mono || (r.sat != null && r.sat < 0.015));
  take(re('(no|without|missing) (keywords?|location|gps|album|albums|title|caption|label)'), (m) => {
    if (/^album/.test(m[2])) {
      const ids = new Set(lib.albums.flatMap((a) => a.ids || []));
      return (r) => !ids.has(r.id);
    }
    const k = m[2];
    return /^key/.test(k) ? (r) => !r.keywords?.length : /loc|gps/.test(k) ? (r) => !r.gps : (r) => !r[k];
  });
  // dates
  const start = (d = 0) => new Date().setHours(0, 0, 0, 0) - d * day;
  const span = (a, b) => (r) => tm(r) >= a && tm(r) < b;
  take(re('today'), () => span(start(), Infinity));
  take(re('yesterday'), () => span(start(1), start()));
  take(re('(?:last|past) (\\d+) (day|week|month|year)s?'), (m) => {
    const d = new Date();
    if (m[2] === 'month') d.setMonth(d.getMonth() - m[1]);
    else if (m[2] === 'year') d.setFullYear(d.getFullYear() - m[1]);
    else d.setDate(d.getDate() - m[1] * (m[2] === 'week' ? 7 : 1));
    return span(+d, Infinity);
  });
  take(re('(last|this|past) (week|month|year)'), (m) => {
    const n = new Date();
    if (m[2] === 'year' && m[1] !== 'past') {
      const y = n.getFullYear() - (m[1] === 'last');
      return span(+new Date(y, 0, 1), +new Date(y + 1, 0, 1));
    }
    if (m[2] === 'month' && m[1] === 'this') return span(+new Date(n.getFullYear(), n.getMonth(), 1), Infinity);
    return span(Date.now() - { week: 7, month: 31, year: 366 }[m[2]] * day, Infinity);
  });
  take(re('weekends?'), () => (r) => [0, 6].includes(new Date(tm(r)).getDay()));
  const mon = '(' + MONTHS.map((x) => x + '|' + x.slice(0, 3)).join('|') + ')';
  const mi = (x) => MONTHS.findIndex((y) => y.startsWith(x));
  take(re(`(before|after|since|until) (?:${mon} )?((?:19|20)\\d\\d)(?:-(\\d\\d?))?(?:-(\\d\\d?))?`), (m) => {
    const y = +m[3],
      mo = m[2] ? mi(m[2]) : m[4] ? m[4] - 1 : null,
      a = +new Date(y, mo ?? 0, +(m[5] || 1)),
      b = m[5] ? a + day : mo == null ? +new Date(y + 1, 0, 1) : +new Date(y, mo + 1, 1);
    return { before: span(-Infinity, a), until: span(-Infinity, b), after: span(b, Infinity), since: span(a, Infinity) }[m[1]];
  });
  take(re('((?:19|20)\\d\\d)-(\\d\\d?)(?:-(\\d\\d?))?'), (m) => {
    const a = new Date(+m[1], m[2] - 1, +(m[3] || 1));
    return span(+a, m[3] ? +a + day : +new Date(+m[1], +m[2], 1));
  });
  take(re('(?:from )?((?:19|20)\\d\\d) (?:to|-) ((?:19|20)\\d\\d)'), (m) => span(+new Date(+m[1], 0, 1), +new Date(+m[2] + 1, 0, 1)));
  take(re('((?:19|20)\\d\\d)'), (m) => (r) => new Date(tm(r)).getFullYear() === +m[1]);
  // people
  take(re('(no people|without people|nobody)'), () => (r) => r.faces && !r.faces.length);
  take(re('(groups?|crowd)'), () => (r) => (r.faces?.length || 0) > 2);
  take(re(`${num} (?:people|persons?|faces?)`), (m) => (r) => (r.faces?.length || 0) === (NUMS[m[1]] || +m[1]));
  // camera settings
  take(re('iso *(over|above|under|below|<|>)? *(\\d+)'), (m) => (r) => {
    const i = r.exif?.iso;
    return !!i && (m[1] ? cmp(m[1], i, +m[2]) : i === +m[2]);
  });
  take(re('(over|above|under|below|longer than|wider than|shorter than|<|>)? *(\\d+(?:\\.\\d+)?) *mm'), (m) => (r) => {
    const f = r.exif?.fl;
    return !!f && (m[1] ? cmp(m[1], f, +m[2]) : Math.abs(f - m[2]) < 0.6);
  });
  take(re('(over|above|under|below|<|>)? *f/?(\\d+(?:\\.\\d+)?)'), (m) => (r) => {
    const f = r.exif?.f;
    return !!f && (m[1] ? cmp(m[1], f, +m[2]) : Math.abs(f - m[2]) < 0.06);
  });
  take(re('(red|yellow|green|blue|purple) label'), (m) => (r) => (r.label || '').toLowerCase() === m[1]);
  take(re('(sunsets?|sunrises?)'), (m) => (r) => {
    const x = text(r);
    return has(x.words, m[1].replace(/s$/, '')) || (has(x.words, 'sky', true) && !!r.colors?.some((c) => WARM.includes(c)));
  });
  for (const w of s.split(/\s+/)) {
    if (!w || w === '-' || STOP.has(w)) continue;
    const mo = w.length > 2 && w !== 'may' ? MONTHS.findIndex((x) => x === w || (w.length === 3 && x.startsWith(w))) : w === 'may' ? 4 : -1;
    if (mo >= 0) {
      t.push((r) => new Date(tm(r)).getMonth() === mo || has(text(r).words, w, true));
      continue;
    }
    const neg = w[0] === '-',
      k = (neg ? w.slice(1) : w).replace(/[^\p{L}\p{N}_]+/gu, ' ').trim(),
      one = k.replace(/s$/, ''),
      whole = KNOWN.has(k) || KNOWN.has(one) || k.length < 3,
      also = (SYN[k] || SYN[one] || '').split(' ').filter(Boolean),
      al = inAlbums(k),
      pp = inPeople(k);
    if (!k) continue;
    t.push((r) => {
      const x = text(r),
        hit =
          has(x.words, k, whole) ||
          (one.length > 1 && has(x.words, one, whole)) ||
          also.some((f) => has(x.seen, f, true)) ||
          (!whole && x.file.includes(k)) ||
          al?.(r) ||
          pp?.(r);
      return neg ? !hit : !!hit;
    });
  }
  return (r) => t.every((f) => f(r));
}
function inAlbums(w) {
  const l = lib.albums.filter((a) => a.ids && nameMatch(a.name, w));
  if (!l.length) return null;
  const ids = new Set(l.flatMap((a) => a.ids));
  return (r) => ids.has(r.id);
}
function inPeople(w) {
  const l = new Set(lib.people.filter((p) => p.name && nameMatch(p.name, w)).map((p) => p.id));
  return l.size ? (r) => r.faces?.some((f) => l.has(f.person)) : null;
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
// What each photo can be found by: written words, what the app saw in it, and its file name.
const text = (r) => {
  const c = r._tx;
  if (c && c.m === r.mod && c.k === r.keywords && c.n === r.name) return c;
  const flat = (l) => plain(l.flat(3).filter(Boolean).join(' '));
  const words = (t) => ' ' + t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  const seen = words(flat([r.tags?.map((x) => x[0]), r.colors, r.keywords, r.title, r.faces?.length ? 'person people' : ''])),
    rest = flat([r.caption, r.exif?.make, r.exif?.model, r.exif?.lens, r.artist, r.attr?.author, r.label, r.folder]),
    file = plain(r.name);
  const v = {
    m: r.mod,
    k: r.keywords,
    n: r.name,
    seen,
    file,
    words: seen + words(rest) + words(file),
    all: flat([r.title, r.caption, r.keywords, r.name, rest]),
  };
  Object.defineProperty(r, '_tx', { value: v, configurable: true, enumerable: false, writable: true });
  return v;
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
      return (r) => (r.folder || '') === s.id || (!!s.id && !!r.folder?.startsWith(s.id + '/'));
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
// One test for the filter panel and for smart albums.
export function tester(f) {
  const t = [];
  const add = (v, g) => v && t.push(g);
  add(f.q?.trim(), f.q?.trim() && parseQuery(f.q));
  add(
    f.rating || f.rop === 'eq',
    { eq: (r) => (r.rating || 0) === +f.rating, le: (r) => (r.rating || 0) <= f.rating }[f.rop] || ((r) => (r.rating || 0) >= f.rating),
  );
  add(f.flag, (r) => String(r.flag || 0) === f.flag);
  add(f.label, f.label === '-' ? (r) => !r.label : (r) => r.label === f.label);
  add(f.kind, (r) => r.kind === f.kind);
  add(f.cam, (r) => r.exif?.model === f.cam);
  add(f.lens, (r) => r.exif?.lens === f.lens);
  add(f.kw, f.kw === '-' ? (r) => !r.keywords?.length : (r) => r.keywords?.some((k) => k === f.kw || k.startsWith(f.kw + '/')));
  add(f.edited, (r) => isEdited(r.p) === (f.edited === 'yes'));
  add(f.shape, { wide: (r) => r.w > r.h, tall: (r) => r.h > r.w, square: (r) => r.w && r.w === r.h }[f.shape]);
  add(f.ppl, { none: (r) => r.faces && !r.faces.length, one: (r) => r.faces?.length === 1, many: (r) => r.faces?.length > 1 }[f.ppl]);
  add(f.gps, (r) => !!r.gps === (f.gps === 'yes'));
  add(f.from, (r) => tm(r) >= +new Date(f.from + 'T00:00'));
  add(f.to, (r) => tm(r) < +new Date(f.to + 'T00:00') + day);
  if (f.album) {
    const ids = new Set(lib.albums.flatMap((a) => a.ids || []));
    t.push((r) => ids.has(r.id) === (f.album === 'yes'));
  }
  return (r) => t.every((g) => g(r));
}
export const smart = (a) => tester(a.rules);
// IMG_2 comes before IMG_10
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
export function compute() {
  const src = inSrc(),
    ok = tester({ ...L.f, q: L.q });
  let l = all().filter((r) => src(r) && ok(r));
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
  // A closed stack shows its cover and a count. An open one shows its photos side by side.
  const groups = new Map();
  for (const r of l) if (r.stack) groups.get(r.stack)?.push(r) || groups.set(r.stack, [r]);
  L.heads = new Map();
  if (groups.size) {
    const out = [];
    for (const r of l) {
      const g = r.stack && groups.get(r.stack);
      if (!g || g.length < 2) {
        out.push(r);
        continue;
      }
      if (g.done) continue;
      g.done = true;
      const top = g.find((x) => x.cover) || g[0];
      L.heads.set(top.id, g.length);
      out.push(top);
      if (L.openStacks.has(r.stack)) out.push(...g.filter((x) => x !== top));
    }
    l = out;
  }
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
      lib.photos.size
        ? emptyState('search', 'No photos match', 'Try other words, or remove a filter.', tbtn('Clear search and filters', clearFilters))
        : emptyState(
            'images',
            'Your library is empty',
            'Add photos from this device to start editing.',
            tbtn('Import photos', () => emit('import'), '.pri', 'image-plus'),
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
  L.f = {};
  if (input) input.value = '';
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
  const n = L.heads?.get(r.id),
    open = r.stack && L.openStacks.has(r.stack);
  c.classList.toggle('st', !!open);
  c.lastChild.replaceChildren(
    ...[
      r.flag === 1 && icon('flag', 13),
      r.flag === -1 && icon('x', 13),
      r.rating > 0 && h('b', '★'.repeat(r.rating)),
      h('span.sp'),
      n > 1 && h('i.n.stk', { title: open ? 'Close stack' : 'Open stack' }, icon('square-stack', 11), n),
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
  if (e.target.closest('.stk')) return toggleStack(r);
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
let input, tools, extra, fbtn, sbtn;
function buildHeader() {
  // The search box is made once, so typing never loses its place or closes the phone keyboard.
  input = h('input', {
    type: 'search',
    placeholder: phone() ? 'Search photos' : 'Search: sunset 5 stars, dogs last month',
    value: L.q,
    'aria-label': 'Search photos',
    enterKeyHint: 'search',
    oninput: debounce(() => {
      if (L.q === input.value) return;
      L.q = input.value;
      refreshLib();
      grid.scrollTop = 0;
    }, 200),
    onkeydown: (e) => {
      if (e.key === 'Enter') input.blur();
    },
  });
  fbtn = btn('list-filter', 'Filter', () => filterDlg());
  sbtn = btn('list-checks', 'Select', () => {
    L.selecting = !L.selecting;
    if (!L.selecting) app.sel.clear();
    repaintSel();
  });
  tools = h(
    'div.lh',
    btn('panel-left', 'Albums and folders', () => el.classList.toggle('side')),
    h('label.srch', icon('search', 16), input),
    fbtn,
    btn('arrow-up-down', 'Sort', (e) => sortMenu(e.currentTarget)),
    sbtn,
  );
  extra = h('div');
  top.append(tools, extra);
}
const sortMenu = (a) =>
  menu(a, [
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
  ]);
export function header() {
  if (!input) buildHeader();
  const sel = [...app.sel].filter((i) => lib.photos.has(i));
  const n = sel.length,
    multi = L.selecting || n > 1;
  const chips = chipsFor(L.f);
  fbtn.classList.toggle('on', chips.length > 0);
  sbtn.classList.toggle('on', L.selecting);
  let un = 0;
  if (L.q) for (const r of lib.photos.values()) if (!r.tags) un++;
  extra.replaceChildren(
    ...[
      // Active filters stay in sight, because a forgotten filter looks like missing photos.
      chips.length > 0 &&
        h(
          'div.fchips',
          chips.map(([k, l]) =>
            h(
              'button',
              {
                'aria-label': 'Remove filter: ' + l,
                onclick: () => {
                  delete L.f[k];
                  if (k === 'rating') delete L.f.rop;
                  refreshLib();
                },
              },
              l,
              icon('x', 13),
            ),
          ),
          chips.length > 1 &&
            h(
              'button.clr',
              {
                onclick: () => {
                  L.f = {};
                  refreshLib();
                },
              },
              'Clear all',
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
      multi &&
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
    ].filter(Boolean),
  );
  const t = $('#ltitle');
  if (t) t.textContent = `${srcName()}, ${L.list.length}`;
}
const KINDS = { raw: 'RAW', img: 'JPEG, PNG and similar', heic: 'HEIC', tiff: 'TIFF', hdr: 'HDR' };
const FLAGS = { 1: 'Picked', 0: 'Unflagged', '-1': 'Rejected' };
const SHAPES = { wide: 'Horizontal', tall: 'Vertical', square: 'Square' };
const PPL = { none: 'No people', one: 'One person', many: 'Two or more people' };
const chipsFor = (f) =>
  [
    (f.rating || f.rop === 'eq') && [
      'rating',
      `${f.rating || 0} star${+f.rating === 1 ? '' : 's'}${{ eq: '', le: ' or fewer' }[f.rop] ?? ' and up'}`,
    ],
    f.flag && ['flag', FLAGS[f.flag]],
    f.label && ['label', f.label === '-' ? 'No label' : f.label + ' label'],
    f.kind && ['kind', KINDS[f.kind]],
    f.cam && ['cam', f.cam],
    f.lens && ['lens', f.lens],
    f.kw && ['kw', f.kw === '-' ? 'No keywords' : 'Keyword: ' + f.kw],
    f.edited && ['edited', f.edited === 'yes' ? 'Edited' : 'Not edited'],
    f.shape && ['shape', SHAPES[f.shape]],
    f.ppl && ['ppl', PPL[f.ppl]],
    f.gps && ['gps', f.gps === 'yes' ? 'Has location' : 'No location'],
    f.album && ['album', f.album === 'yes' ? 'In an album' : 'Not in an album'],
    f.from && ['from', 'From ' + f.from],
    f.to && ['to', 'Until ' + f.to],
  ].filter(Boolean);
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
// ---------- undo ----------
// Ratings, flags, keywords, albums, folders, stacks and batch edits can all be taken back, newest first.
const past = [],
  future = [];
const plural = (n) => `${n} photo${n === 1 ? '' : 's'}`;
function note(e) {
  past.push(e);
  if (past.length > 60) past.shift();
  future.length = 0;
}
const grab = (rs, keys) => rs.map((r) => [r.id, Object.fromEntries(keys.map((k) => [k, clone(r[k])]))]);
// Call before changing anything. keys: the photo fields about to change.
export const remember = (label, rs, keys) => note({ label, was: grab(rs, keys) });
const rememberAlbums = (label) => note({ label, albums: clone(lib.albums) });
async function swap(e, back) {
  if (e.was) {
    const now = [];
    for (const [id, o] of e.was) {
      const r = lib.photos.get(id);
      if (!r) continue;
      now.push(...grab([r], Object.keys(o)));
      for (const [k, v] of Object.entries(o)) v === undefined ? delete r[k] : (r[k] = v);
      savePhoto(r);
    }
    e.was = now;
  }
  if (e.albums) {
    const now = clone(lib.albums),
      live = new Map(lib.albums.map((a) => [a.id, a])),
      old = new Set(e.albums.map((a) => a.id));
    lib.albums = [
      ...e.albums.map((a) => {
        const l = live.get(a.id);
        if (!l) return a;
        for (const k of ['name', 'group', 'ids', 'rules']) a[k] === undefined ? delete l[k] : (l[k] = a[k]);
        return l;
      }),
      ...lib.albums.filter((a) => !old.has(a.id)),
    ];
    e.albums = now;
    saveKV('albums');
  }
  if (e.people) {
    [lib.people, e.people] = [e.people, lib.people];
    saveKV('people');
    emit('faces');
  }
  if (e.folders) {
    [lib.folders, e.folders] = [e.folders, lib.folders];
    saveKV('folders');
  }
  if (e.step)
    for (const id of e.ids) {
      const r = lib.photos.get(id);
      if (!r) continue;
      const hs = await hist(r),
        s = hs.steps[back ? hs.i : hs.i + 1];
      if (s?.label === e.step && s.t >= e.t) await goStep(r, hs.i + (back ? -1 : 1));
    }
}
// A new message about a change takes the place of the last one, so Undo is always about the newest.
let told;
const tell = (...a) => {
  told?.remove();
  told = toast(...a);
};
let swapping = false;
async function travel(from, to, back) {
  if (swapping) return;
  const e = from.pop();
  if (!e) return toast(back ? 'Nothing to undo in the library.' : 'Nothing to redo in the library.', 1600);
  swapping = true;
  try {
    await swap(e, back);
  } finally {
    swapping = false;
  }
  to.push(e);
  refreshLib();
  emit('selection');
  tell(`${back ? 'Undid' : 'Redid'} ${e.label}`, 1600);
}
// For other views: a message with an undo button for the newest change.
export const tellUndo = (msg) => tell(msg, 5000, undoFor(past.at(-1)));
export const undoLast = () => travel(past, future, true);
export const redoLast = () => travel(future, past, false);
// Undo offered on a message only takes back the change that message is about.
const undoFor = (e) => ({
  label: 'Undo',
  fn: () => (past.at(-1) === e ? undoLast() : toast('Something else changed since. Undo that first.')),
});
const NAMES = {
  rating: 'rating',
  flag: 'flag',
  label: 'color label',
  folder: 'folder',
  stack: 'stack',
  gps: 'location',
  title: 'title',
  caption: 'caption',
  artist: 'creator',
  copyright: 'copyright',
};
const SAID = {
  rating: (v) => (v ? `Rated ${v} star${v > 1 ? 's' : ''}` : 'Rating removed'),
  flag: (v) => ({ 1: 'Picked', '-1': 'Rejected' })[v] || 'Flag removed',
  label: (v) => (v ? `Labeled ${v}` : 'Label removed'),
  folder: (v) => (v ? `Moved to ${v}` : 'Taken out of the folder'),
};
export function setAll(rs, o) {
  rs = rs.filter(Boolean);
  if (!rs.length) return;
  const k = Object.keys(o)[0];
  remember(`${NAMES[k] || k} on ${plural(rs.length)}`, rs, Object.keys(o));
  for (const r of rs) {
    Object.assign(r, o);
    savePhoto(r);
  }
  if (rs.length > 1 && SAID[k]) tell(`${SAID[k](o[k])}, ${plural(rs.length)}.`, 5000, undoFor(past.at(-1)));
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
const tally = (f) => {
  const c = new Map();
  for (const r of lib.photos.values()) for (const v of [f(r)].flat()) if (v) c.set(v, (c.get(v) || 0) + 1);
  return [...c].sort((a, b) => byName(a[0], b[0]));
};
// Edits the filter in use, or the rules of a smart album.
function filterDlg(album) {
  const f = album ? { ...album.rules } : L.f;
  let count;
  const upd = () => {
    if (!album) refreshLib();
    const ok = tester(album ? f : { ...f, q: L.q }),
      n = album ? all().filter(ok).length : L.list.length;
    count.textContent = `${n} photo${n === 1 ? '' : 's'} match`;
  };
  const set = (k, v) => {
    v === '' ? delete f[k] : (f[k] = v);
    upd();
  };
  const s = (k, l, o) =>
    h(
      'label.fl',
      l,
      h(
        'select',
        { onchange: (e) => set(k, e.target.value) },
        o.map(([v, t]) => h('option', { value: v, selected: String(f[k] ?? '') === String(v) }, t)),
      ),
    );
  const any = (o) => [['', 'Any'], ...o];
  const from = (g) => any(tally(g).map(([v, n]) => [v, `${v} (${n})`]));
  const stars = h(
    'label.fl',
    'Rating',
    h(
      'select',
      {
        onchange: (e) => {
          const [op, n] = e.target.value.split(' ');
          delete f.rating;
          delete f.rop;
          if (op) {
            f.rating = +n;
            if (op !== 'ge') f.rop = op;
          }
          upd();
        },
      },
      [
        ['', 'Any'],
        ...[1, 2, 3, 4, 5].map((i) => ['ge ' + i, `${i} star${i > 1 ? 's' : ''} and up`]),
        ...[0, 1, 2, 3, 4, 5].map((i) => ['eq ' + i, i ? `Exactly ${i}` : 'Not rated']),
        ...[1, 2, 3, 4].map((i) => ['le ' + i, `${i} or fewer`]),
      ].map(([v, t]) => h('option', { value: v, selected: v === (f.rating || f.rop ? `${f.rop || 'ge'} ${f.rating || 0}` : '') }, t)),
    ),
  );
  const date = (k, l) => h('label.fl', l, h('input', { type: 'date', value: f[k] || '', onchange: (e) => set(k, e.target.value) }));
  const words =
    album &&
    h(
      'label.fl',
      'Search words',
      h('input', { type: 'text', value: f.q || '', placeholder: 'sunset, dogs, f/2.8', oninput: (e) => set('q', e.target.value) }),
    );
  const d = dialog(
    album ? 'Smart album rules' : 'Filter',
    [
      (count = h('p.hint', { 'aria-live': 'polite' })),
      words,
      h(
        'div.fgrid',
        stars,
        s('flag', 'Flag', any(['1', '0', '-1'].map((k) => [k, FLAGS[k]]))),
        s('label', 'Color label', any([...S().labels.map((l) => [l[0], l[0]]), ['-', 'No label']])),
        s(
          'edited',
          'Edits',
          any([
            ['yes', 'Edited'],
            ['no', 'Not edited'],
          ]),
        ),
        s('kw', 'Keyword', [['', 'Any'], ['-', 'No keywords'], ...from((r) => r.keywords || []).slice(1)]),
        s('ppl', 'People', any(Object.entries(PPL))),
        date('from', 'From'),
        date('to', 'Until'),
        s(
          'cam',
          'Camera',
          from((r) => r.exif?.model),
        ),
        s(
          'lens',
          'Lens',
          from((r) => r.exif?.lens),
        ),
        s('kind', 'File type', any(Object.entries(KINDS))),
        s('shape', 'Shape', any(Object.entries(SHAPES))),
        s(
          'gps',
          'Location',
          any([
            ['yes', 'Has location'],
            ['no', 'No location'],
          ]),
        ),
        s(
          'album',
          'Albums',
          any([
            ['yes', 'In an album'],
            ['no', 'Not in an album'],
          ]),
        ),
      ),
    ],
    album
      ? [
          { label: 'Cancel' },
          {
            label: album.id ? 'Save' : 'Create',
            primary: true,
            fn: async (d) => {
              if (!album.id) {
                d.close();
                const n = await promptDlg('Smart album name', f.q || 'Smart album');
                if (!n) return false;
                album = { id: uid(), name: n };
                lib.albums.push(album);
                L.f = {};
                L.q = input.value = '';
              }
              album.rules = f;
              saveKV('albums');
              go({ type: 'album', id: album.id });
            },
          },
        ]
      : [
          {
            label: 'Clear',
            fn: () => {
              L.f = {};
              refreshLib();
            },
          },
          {
            label: 'Save as smart album',
            fn: () => {
              const rules = { ...L.f, q: L.q };
              filterDlg({ rules });
            },
          },
          { label: 'Done', primary: true },
        ],
  );
  upd();
  return d;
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
  const I = (ic, l, s, n, extra, depth) => {
    const act = JSON.stringify(L.src) === JSON.stringify(s);
    const b = h(
      'div.si' + (act ? '.on' : ''),
      { style: depth ? { paddingLeft: depth * 14 + 'px' } : null },
      h('button', { onclick: () => go(s) }, icon(ic, 16), h('span', l), h('small', n)),
      extra,
    );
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
  // One pass over the library for every count in the sidebar.
  const A = all(),
    F = new Map(),
    dates = new Map(),
    who = new Map(),
    kws = new Set(),
    week = Date.now() - 7 * day;
  let recent = 0,
    gps = 0;
  const up = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const f of lib.folders) for (let x = f; x; x = x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '') F.has(x) || F.set(x, 0);
  for (const r of A) {
    if (r.added > week) recent++;
    if (r.gps) gps++;
    for (let x = r.folder || ''; x; x = x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '') up(F, x);
    up(dates, ymd(r));
    if (r.faces?.length) for (const x of new Set(r.faces.map((f) => f.person))) up(who, x);
    r.keywords?.forEach((k) => kws.add(k));
  }
  const folders = [...F.keys()].sort(byName),
    parents = new Set(folders.filter((f) => f.includes('/')).map((f) => f.slice(0, f.lastIndexOf('/'))));
  const shown = (f) => {
    for (let x = f; x.includes('/'); ) {
      x = x.slice(0, x.lastIndexOf('/'));
      if (!isOpen(x)) return false;
    }
    return true;
  };
  const isOpen = (f) => L.tree.get(f) ?? folders.length <= 40;
  const cnt = (a) => {
    if (!a.rules) return a.ids.reduce((n, i) => n + lib.photos.has(i), 0);
    const ok = smart(a);
    return A.reduce((n, r) => n + !!ok(r), 0);
  };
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
        a.rules && { label: 'Edit rules', icon: 'list-filter', fn: () => filterDlg(a) },
        !a.rules && { label: 'Share album', icon: 'share', fn: () => emit('sharealbum', a) },
        {
          label: 'Delete album',
          icon: 'trash-2',
          fn: async () => {
            if (await confirmDlg('Delete album?', `"${a.name}" will be removed. The photos stay in your library.`)) {
              rememberAlbums(`deleting ${a.name}`);
              lib.albums.splice(lib.albums.indexOf(a), 1);
              saveKV('albums');
              go({ type: 'all' });
              tell(`Deleted ${a.name}.`, 5000, undoFor(past.at(-1)));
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
    .map((p) => [p, who.get(p.id) || 0])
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
      I('clock', 'Recently added', { type: 'recent' }, recent),
      h(
        'div.si',
        h('button', { onclick: () => emit('view', 'people') }, icon('users', 16), h('span', 'People'), h('small', ppl.length || '')),
      ),
      h('div.si', h('button', { onclick: () => emit('view', 'map') }, icon('map', 16), h('span', 'Map'), h('small', gps || ''))),
      h('div.si', h('button', { onclick: () => keywordDlg() }, icon('tag', 16), h('span', 'Keywords'), h('small', kws.size || ''))),
      h(
        'div.sh',
        h('b', 'Albums'),
        btn('plus', 'New album', (e) =>
          menu(e.currentTarget, [
            { label: 'New album', fn: () => newAlbum() },
            { label: 'New smart album', fn: () => filterDlg({ rules: {} }) },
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
          const v = tidy(await promptDlg('Folder name. Use / for a folder inside another.', ''));
          if (v) {
            lib.folders.push(v);
            saveKV('folders');
            sidebar();
          }
        }),
      ),
      folders.filter(shown).map((f) =>
        I(
          parents.has(f) && isOpen(f) ? 'folder-open' : 'folder',
          f.slice(f.lastIndexOf('/') + 1),
          { type: 'folder', id: f },
          F.get(f),
          [
            parents.has(f) &&
              btn(isOpen(f) ? 'chevron-down' : 'chevron-right', isOpen(f) ? 'Hide subfolders' : 'Show subfolders', () => {
                L.tree.set(f, !isOpen(f));
                sidebar();
              }),
            btn('ellipsis', 'Folder options', (e) => folderMenu(e.currentTarget, f)),
          ],
          f.split('/').length - 1,
        ),
      ),
      ppl.length
        ? [
            h('div.sh', h('b', 'People')),
            ...ppl.slice(0, 12).map(([p, n]) => I('user-round', p.name || 'Unnamed', { type: 'person', id: p.id }, n)),
          ].flat()
        : [],
      h('div.sh', h('b', 'Dates')),
      [...dates.keys()]
        .sort()
        .reverse()
        .slice(0, 24)
        .map((d) =>
          I(
            'calendar',
            new Date(d + '-15').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
            { type: 'date', id: d },
            dates.get(d),
          ),
        ),
    ]
      .flat(9)
      .filter(Boolean),
  );
}
const tidy = (v) =>
  v &&
  v
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean)
    .join('/');
const folderMenu = (a, f) => {
  const inside = (x) => x === f || x?.startsWith(f + '/');
  const move = (to, label) => {
    const rs = all().filter((r) => inside(r.folder)),
      name = (x) => (to == null ? '' : to + x.slice(f.length));
    note({ label, was: grab(rs, ['folder']), folders: lib.folders });
    for (const r of rs) {
      r.folder = name(r.folder);
      savePhoto(r, true);
    }
    lib.folders = [...new Set(lib.folders.map((x) => (inside(x) ? name(x) : x)).filter(Boolean))];
    if (to && !rs.length) lib.folders = [...new Set([...lib.folders, to])];
    saveKV('folders');
    if (L.src.type === 'folder' && inside(L.src.id)) L.src = to ? { type: 'folder', id: name(L.src.id) } : { type: 'all' };
    refreshLib();
    tell(to ? `Now called ${to}.` : `Removed ${f}. Its photos are still in your library.`, 5000, undoFor(past.at(-1)));
  };
  menu(a, [
    {
      label: 'New folder inside',
      icon: 'folder-plus',
      fn: async () => {
        const v = tidy(await promptDlg('Folder name', ''));
        if (!v) return;
        lib.folders.push(f + '/' + v);
        L.tree.set(f, true);
        saveKV('folders');
        sidebar();
      },
    },
    {
      label: 'Rename or move',
      icon: 'pencil',
      fn: async () => {
        const v = tidy(await promptDlg('Folder name', f));
        if (!v || v === f) return;
        if (v.startsWith(f + '/')) return toast('A folder cannot go inside itself.');
        move(v, 'renaming ' + f);
      },
    },
    {
      label: 'Remove folder',
      icon: 'trash-2',
      fn: async () => {
        if (await confirmDlg('Remove folder?', `"${f}" and the folders in it go away. The photos stay in your library.`, 'Remove'))
          move(null, 'removing ' + f);
      },
    },
  ]);
};
// Every keyword in use: find, rename, merge, delete.
export function keywordDlg() {
  const list = h('div.kwm');
  let q = '';
  const change = (from, to) => {
    const rs = all().filter((r) => r.keywords?.includes(from));
    remember(to ? `renaming ${from}` : `deleting ${from}`, rs, ['keywords']);
    for (const r of rs) {
      r.keywords = [...new Set(r.keywords.map((k) => (k === from ? to : k)).filter(Boolean))];
      savePhoto(r, true);
    }
    if (L.f.kw === from) to ? (L.f.kw = to) : delete L.f.kw;
    refreshLib();
    paint();
    tell(to ? `${from} is now ${to} on ${plural(rs.length)}.` : `Deleted ${from} from ${plural(rs.length)}.`, 5000, undoFor(past.at(-1)));
  };
  const paint = () => {
    const l = tally((r) => r.keywords || []),
      m = l.filter(([k]) => plain(k).includes(plain(q)));
    list.replaceChildren(
      ...(m.length
        ? m.slice(0, 500).map(([k, n]) =>
            h(
              'div.si',
              h(
                'button',
                {
                  onclick: () => {
                    d.close();
                    L.f.kw = k;
                    go({ type: 'all' });
                  },
                },
                icon('tag', 16),
                h('span', k),
                h('small', n),
              ),
              btn('pencil', 'Rename ' + k, async () => {
                const v = await promptDlg('Rename keyword. An existing name merges the two.', k);
                if (v && v !== k) change(k, v);
              }),
              btn('trash-2', 'Delete ' + k, () => change(k, null)),
            ),
          )
        : [h('p.hint', l.length ? 'No keyword matches.' : 'No keywords yet. Add them in Info and keywords on any photo.')]),
    );
  };
  const d = dialog('Keywords', [
    h('input', {
      type: 'search',
      placeholder: 'Find a keyword',
      'aria-label': 'Find a keyword',
      oninput: (e) => {
        q = e.target.value;
        paint();
      },
    }),
    list,
  ]);
  paint();
}
// Turn what the app saw into real keywords, which travel with exported files.
export async function autoKeywords(rs = selected()) {
  const need = rs.filter((r) => !r.tags);
  if (need.length) await analyze(need);
  const add = new Map();
  for (const r of rs) {
    const l = (r.tags || [])
      .filter(([t, v]) => v > 0.06 && !/^(wall|floor|ceiling|base|box|case|pole)$/.test(t))
      .map(([t]) => t)
      .filter((t) => !r.keywords?.includes(t));
    if (l.length) add.set(r, l);
  }
  if (!add.size) return toast('No new keywords to add.');
  remember(`keywords on ${plural(add.size)}`, [...add.keys()], ['keywords']);
  for (const [r, l] of add) {
    r.keywords = [...(r.keywords || []), ...l];
    savePhoto(r);
  }
  tell(`Added keywords to ${plural(add.size)}.`, 5000, undoFor(past.at(-1)));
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
  const had = new Set(a.ids),
    n = ids.filter((i) => !had.has(i));
  if (!n.length) return toast(`Already in ${a.name}.`);
  rememberAlbums('adding to ' + a.name);
  a.ids = a.ids.concat(n);
  saveKV('albums');
  tell(`Added ${n.length} to ${a.name}.`, 5000, undoFor(past.at(-1)));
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
  const u = await many('Pasting', rs, (p) => merge(p, clip.p), 'Paste edits');
  tell(`Pasted on ${plural(rs.length)}.`, 5000, u);
}
async function many(label, rs, fn, step) {
  const t = Date.now();
  if (rs.length < 30) await applyTo(rs, fn, step);
  else
    await batch(label, rs, async (r) => {
      await hist(r);
      r.p = complete(fn(clone(r.p), r));
      await commit(r, step, { quiet: r.id !== app.cur?.id });
    });
  return edited(step, rs, t);
}
// Batch edits are taken back through each photo's own history.
function edited(step, rs, t) {
  note({ label: `${step.toLowerCase()} on ${plural(rs.length)}`, step, ids: rs.map((r) => r.id), t });
  return undoFor(past.at(-1));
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
          const u = await many('Syncing', to, (p) => merge(p, part), 'Sync edits');
          tell(`Synced to ${to.length}.`, 5000, u);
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
              const u = await many(p.name, rs, (q) => presetRecipe(q, p), 'Preset: ' + p.name);
              tell(`${p.name} applied to ${rs.length}.`, 5000, u);
            },
          },
          p.name,
        ),
      ),
    );
  const d = dialog(`Apply a preset to ${rs.length}`, l);
}
export async function autoAll() {
  const rs = selected(),
    t = Date.now();
  await batch('Auto edit', rs, (r) =>
    withPhoto(r, async (s) => {
      Object.assign(r.p, autoWB(s));
      Object.assign(r.p, autoLight(s, r.p));
      await commit(r, 'Auto', { quiet: r.id !== app.cur?.id });
    }),
  );
  const u = edited('Auto', rs, t);
  if (rs.length > 1) tell(`Auto edit done on ${rs.length}.`, 5000, u);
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
    const t0 = Date.now(),
      t = await mean(rs[0]);
    await batch('Matching brightness', rs.slice(1), async (r) => {
      for (let i = 0; i < 3; i++) {
        const e = t - (await mean(r));
        if (Math.abs(e) < 0.03) break;
        r.p.exposure = Math.max(-5, Math.min(5, +(r.p.exposure + e * 0.9).toFixed(2)));
      }
      await commit(r, 'Match brightness', { quiet: r.id !== app.cur?.id });
    });
    tell(`Matched ${plural(rs.length - 1)}.`, 5000, edited('Match brightness', rs.slice(1), t0));
  })();
}
export async function resetEdits() {
  const rs = selected();
  const u = await many(
    'Resetting',
    rs,
    (p, r) => ({ ...defaults(), curves: { ...defaults().curves, ...(r.matched ? { l: r.matched } : {}) } }),
    'Reset all edits',
  );
  tell(`Reset ${plural(rs.length)}.`, 5000, u);
}
// Move sliders on many photos by the same amount, each from where it is now.
export function adjustDlg() {
  const rs = selected();
  if (!rs.length) return toast('Select some photos first.');
  const by = {};
  const keys = [
    'exposure',
    'contrast',
    'highlights',
    'shadows',
    'whites',
    'blacks',
    'temp',
    'tint',
    'vibrance',
    'saturation',
    'clarity',
    'dehaze',
  ];
  dialog(
    `Adjust ${plural(rs.length)}`,
    [
      h('p.hint', 'Each photo keeps its own settings. These amounts are added on top.'),
      keys.map((k) => slider({ ...SLIDER[k], def: 0 }, () => by, { live: false, done: () => {} })),
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Apply',
        primary: true,
        fn: async () => {
          const l = Object.entries(by).filter(([, v]) => v);
          if (!l.length) return;
          const u = await many(
            'Adjusting',
            rs,
            (p) => {
              for (const [k, v] of l) p[k] = +Math.min(SLIDER[k].max, Math.max(SLIDER[k].min, (p[k] || 0) + v)).toFixed(2);
              return p;
            },
            'Adjust together',
          );
          tell(`Adjusted ${plural(rs.length)}.`, 5000, u);
        },
      },
    ],
  );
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
            remember('rename', rs, ['name']);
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
export function toggleStack(r) {
  L.openStacks.has(r.stack) ? L.openStacks.delete(r.stack) : L.openStacks.add(r.stack);
  refreshLib();
}
const inStack = (r) => all().filter((x) => x.stack === r.stack);
export function stackSel() {
  const rs = selected();
  if (rs.length < 2) return toast('Select the photos to stack.');
  setAll(rs, { stack: uid(), cover: undefined });
  app.sel.clear();
  L.selecting = false;
  refreshLib();
  tell(`Stacked ${rs.length} photos.`, 5000, undoFor(past.at(-1)));
}
export function unstack() {
  const ids = new Set(
    selected()
      .map((r) => r.stack)
      .filter(Boolean),
  );
  setAll(
    all().filter((r) => ids.has(r.stack)),
    { stack: undefined, cover: undefined },
  );
  refreshLib();
}
function setCover(r) {
  const rs = inStack(r);
  remember('stack cover', rs, ['cover']);
  for (const x of rs) {
    x === r ? (x.cover = true) : delete x.cover;
    savePhoto(x);
  }
  refreshLib();
}
function findBursts(gap) {
  const l = all()
      .filter((r) => r.taken && !r.stack)
      .sort((a, b) => a.taken - b.taken),
    out = [];
  for (let i = 0; i < l.length; i++) {
    const g = [l[i]];
    while (l[i + 1] && l[i + 1].taken - l[i].taken <= gap * 1000 && l[i + 1].exif?.model === l[i].exif?.model) g.push(l[++i]);
    if (g.length > 1) out.push(g);
  }
  return out;
}
export function autoStack() {
  let gap = 2,
    found;
  const msg = h('p.hint', { 'aria-live': 'polite' });
  const upd = () => {
    found = findBursts(gap);
    const n = found.reduce((a, g) => a + g.length, 0);
    msg.textContent = found.length ? `${found.length} stack${found.length > 1 ? 's' : ''} from ${n} photos.` : 'No bursts with this gap.';
  };
  dialog(
    'Stack bursts',
    [
      h('p', 'Groups photos taken close together with the same camera. Photos already in a stack stay as they are.'),
      h(
        'label.fl',
        'Longest gap between shots',
        h(
          'select',
          {
            onchange: (e) => {
              gap = +e.target.value;
              upd();
            },
          },
          [
            [1, '1 second'],
            [2, '2 seconds'],
            [5, '5 seconds'],
            [15, '15 seconds'],
            [60, '1 minute'],
            [300, '5 minutes'],
          ].map(([v, t]) => h('option', { value: v, selected: v === gap }, t)),
        ),
      ),
      msg,
    ],
    [
      { label: 'Cancel' },
      {
        label: 'Stack',
        primary: true,
        fn: () => {
          if (!found.length) return;
          remember('automatic stacks', found.flat(), ['stack', 'cover']);
          for (const g of found) {
            const id = uid();
            for (const r of g) {
              r.stack = id;
              savePhoto(r, true);
            }
          }
          refreshLib();
          tell(`Made ${found.length} stack${found.length > 1 ? 's' : ''}.`, 5000, undoFor(past.at(-1)));
        },
      },
    ],
  );
  upd();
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
  if (n) tell(`${n} sent to the Video workspace.`, 5000, { label: 'Open Video', fn: () => emit('view', 'video') });
}
export function photoMenu(a) {
  const n = selected().length;
  menu(a, [
    past.length > 0 && { label: 'Undo ' + past.at(-1).label, icon: 'undo-2', fn: undoLast },
    n === 1 && { label: 'Edit', icon: 'sliders-horizontal', fn: () => emit('goto', selected()[0]) },
    { label: 'Copy edits', icon: 'copy', fn: () => copyEdits() },
    { label: 'Paste edits', icon: 'clipboard-paste', disabled: !clip, fn: pasteEdits },
    n > 1 && { label: 'Sync edits', icon: 'copy-check', fn: syncDlg },
    { label: 'Apply preset', icon: 'swatch-book', fn: presetDlg },
    { label: 'Auto edit', icon: 'wand-sparkles', fn: autoAll },
    n > 1 && { label: 'Adjust together', icon: 'sliders-horizontal', fn: adjustDlg },
    n > 1 && { label: 'Match brightness', icon: 'sun', fn: matchExposure },
    { label: 'Reset edits', icon: 'rotate-ccw', fn: resetEdits },
    '-',
    n > 1 && { label: 'Compare', icon: 'columns-2', fn: () => emit('compare') },
    n > 1 && { label: 'Merge: HDR, panorama, focus', icon: 'layers', fn: () => emit('merge') },
    n > 1 && { label: 'Stack', icon: 'square-stack', fn: stackSel },
    n === 1 &&
      selected()[0].stack && {
        label: L.openStacks.has(selected()[0].stack) ? 'Close stack' : 'Open stack',
        fn: () => toggleStack(selected()[0]),
      },
    n === 1 && selected()[0].stack && !selected()[0].cover && { label: 'Make stack cover', fn: () => setCover(selected()[0]) },
    selected().some((r) => r.stack) && {
      label: 'Select whole stack',
      fn: () => {
        const st = new Set(
          selected()
            .map((r) => r.stack)
            .filter(Boolean),
        );
        st.forEach((x) => L.openStacks.add(x));
        refreshLib();
        select([
          ...app.sel,
          ...all()
            .filter((r) => st.has(r.stack))
            .map((r) => r.id),
        ]);
      },
    },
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
    lib.albums.find((x) => x.id === L.src.id)?.ids && {
      label: 'Remove from album',
      fn: () => {
        const al = lib.albums.find((x) => x.id === L.src.id);
        const s = new Set(selected().map((r) => r.id));
        rememberAlbums('removing from ' + al.name);
        al.ids = al.ids.filter((i) => !s.has(i));
        saveKV('albums');
        app.sel.clear();
        refreshLib();
        tell(`Removed ${s.size} from ${al.name}.`, 5000, undoFor(past.at(-1)));
      },
    },
    {
      label: 'Move to folder',
      icon: 'folder',
      fn: async () => {
        const rs = selected(),
          v = tidy(await promptDlg('Folder', rs[0].folder || ''));
        if (v != null) {
          setAll(rs, { folder: v });
          refreshLib();
        }
      },
    },
    L.src.type === 'person' && {
      label: 'Not ' + (personName(L.src.id) || 'this person'),
      icon: 'user-round',
      fn: () => whoDlg(selected().flatMap((r) => r.faces.filter((f) => f.person === L.src.id).map((f) => [r, f]))),
    },
    { label: 'Info and keywords', icon: 'info', fn: () => dialog(n > 1 ? n + ' photos' : selected()[0].name, infoPanel(selected())) },
    { label: 'Keywords from what is in the photo', icon: 'tag', fn: () => autoKeywords() },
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
      r.faces = f.map((x, i) => ({ box: x.box, open: x.open, focus: x.focus, emb: x.emb, ...kept(r.faces, x.box) }));
      stats(r, s);
      assignPeople(r);
      savePhoto(r);
    }),
  );
  refreshLib();
  emit('faces');
}
// Names and corrections stay with the face they were given to when a photo is analyzed again.
const kept = (old, b) => {
  const f = old?.find(
    (q) =>
      Math.abs(q.box[0] + q.box[2] / 2 - b[0] - b[2] / 2) < b[2] * 0.4 && Math.abs(q.box[1] + q.box[3] / 2 - b[1] - b[3] / 2) < b[3] * 0.4,
  );
  return f ? { person: f.person, not: f.not, skip: f.skip } : {};
};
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
// Groups of photos that look the same. Hashes that differ in 5 bits or fewer must agree on at least one of 6 slices,
// so only photos that share a slice are compared and a large library takes seconds.
export function lookalikes(rs, max = 5) {
  const pop = (v) => {
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  };
  const n = rs.length,
    hi = new Int32Array(n),
    lo = new Int32Array(n),
    ar = rs.map((r) => (r.w && r.h ? r.w / r.h : 0)),
    cuts = [0, 11, 22, 33, 44, 54, 64],
    tabs = Array.from({ length: 6 }, () => new Map());
  rs.forEach((r, i) => {
    hi[i] = parseInt(r.phash.slice(0, 32), 2);
    lo[i] = parseInt(r.phash.slice(32), 2);
    tabs.forEach((t, k) => {
      const key = r.phash.slice(cuts[k], cuts[k + 1]);
      t.get(key)?.push(i) || t.set(key, [i]);
    });
  });
  const used = new Uint8Array(n),
    out = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    const g = [];
    tabs.forEach((t, k) => {
      for (const j of t.get(rs[i].phash.slice(cuts[k], cuts[k + 1])))
        if (j !== i && !used[j] && pop(hi[i] ^ hi[j]) + pop(lo[i] ^ lo[j]) <= max && (!ar[i] || !ar[j] || Math.abs(ar[i] - ar[j]) < 0.05)) {
          used[j] = 1;
          g.push(rs[j]);
        }
    });
    used[i] = 1;
    if (g.length) out.push([rs[i], ...g]);
  }
  return out;
}
export const ham = (a, b) => {
  let n = 0;
  for (let i = 0; i < 64; i++) n += a[i] !== b[i];
  return n;
};
export function assignPeople(r) {
  for (const f of r.faces || []) {
    if (f.person || f.skip || !f.emb) continue;
    // two faces in one photo are two people
    const here = new Set(r.faces.map((q) => q.person).filter(Boolean));
    let best = null,
      bs = 0.55;
    for (const o of lib.photos.values())
      for (const g of o.faces || []) {
        if (g === f || !g.person || !g.emb || here.has(g.person) || f.not?.includes(g.person)) continue;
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
export async function faceCrop(c, r, f) {
  const u = await thumbURL(r);
  if (!u) return;
  const b = await createImageBitmap(await (await fetch(u)).blob()),
    z = Math.max(f.box[2] * b.width, f.box[3] * b.height) * 1.6,
    x = (f.box[0] + f.box[2] / 2) * b.width - z / 2,
    y = (f.box[1] + f.box[3] / 2) * b.height - z / 2;
  c.getContext('2d').drawImage(b, x, y, z, z, 0, 0, c.width, c.height);
}
export const personName = (id) => lib.people.find((p) => p.id === id)?.name || '';
// Every change to who is who goes through here, so it can be undone. list: [photo, face, new person id, '' for a new person, or null for "not a face to track"]
export function setPeople(list, label) {
  const rs = [...new Set(list.map((x) => x[0]))];
  note({ label, was: grab(rs, ['faces']), people: clone(lib.people) });
  let made = null;
  for (const [, f, to] of list) {
    if (f.person && f.person !== to) f.not = [...new Set([...(f.not || []), f.person])];
    if (to === null) {
      f.person = undefined;
      f.skip = true;
      continue;
    }
    if (to === '' && !made) lib.people.push({ id: (made = uid()), name: '' });
    f.person = to || made;
    f.not = f.not?.filter((x) => x !== f.person);
    f.skip = undefined;
  }
  rs.forEach((r) => savePhoto(r));
  saveKV('people');
  emit('faces');
  return made;
}
export function mergePeople(to, rest) {
  const list = [];
  for (const r of lib.photos.values()) for (const f of r.faces || []) if (rest.includes(f.person)) list.push([r, f, to]);
  const nm = [to, ...rest].map(personName).find(Boolean) || '';
  setPeople(list, 'merging people');
  for (const [, f] of list) f.not = f.not?.filter((x) => !rest.includes(x));
  lib.people = lib.people.filter((p) => !rest.includes(p.id)).map((p) => (p.id === to ? { ...p, name: nm } : p));
  saveKV('people');
  tell(nm ? `Merged into ${nm}.` : 'Merged.', 5000, undoFor(past.at(-1)));
}
// Correct who is in the picture. list: [photo, face] pairs that all get the same answer.
export function whoDlg(list, done) {
  const now = list[0][1].person;
  const named = lib.people.filter((p) => p.name && p.id !== now).sort((a, b) => byName(a.name, b.name));
  const set = (to, msg) => {
    d.close();
    setPeople(
      list.map(([r, f]) => [r, f, to]),
      'a change of person',
    );
    refreshLib();
    done?.();
    tell(msg, 5000, undoFor(past.at(-1)));
  };
  const i = h('input', { type: 'text', placeholder: 'Type a name', 'aria-label': 'Name', list: 'whol' });
  const use = () => {
    const v = i.value.trim();
    if (!v) return;
    const p = lib.people.find((q) => q.name.toLowerCase() === v.toLowerCase());
    if (p) return set(p.id, `Now ${p.name}.`);
    d.close();
    const id = setPeople(
      list.map(([r, f]) => [r, f, '']),
      'a change of person',
    );
    lib.people.find((q) => q.id === id).name = v;
    saveKV('people');
    refreshLib();
    done?.();
    tell(`Now ${v}.`, 5000, undoFor(past.at(-1)));
  };
  i.onkeydown = (e) => {
    if (e.key === 'Enter') use();
  };
  const d = dialog(
    'Who is this?',
    [
      h('label.fl', 'Name', i),
      h(
        'datalist#whol',
        named.map((p) => h('option', { value: p.name })),
      ),
      h(
        'div.list',
        named.slice(0, 40).map((p) => h('button', { onclick: () => set(p.id, `Now ${p.name}.`) }, p.name)),
        h('button', { onclick: () => set('', 'Moved to a new person.') }, 'Someone else, not named yet'),
        h('button', { onclick: () => set(null, 'This face is left out of People.') }, 'Not a face, or do not track it'),
      ),
    ],
    [{ label: 'Cancel' }, { label: 'Save', primary: true, fn: () => (use(), false) }],
  );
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
                remember('keyword ' + k, rs, ['keywords']);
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
    remember(`keywords on ${plural(rs.length)}`, rs, ['keywords']);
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
          remember('date taken', rs, ['taken']);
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
      r.faces?.length > 0 &&
        h(
          'div.kws',
          h('small', 'People:'),
          r.faces
            .filter((f) => !f.skip)
            .map((f) => {
              const c = h('canvas', { width: 64, height: 64 });
              faceCrop(c, r, f).catch(() => {});
              const b = h(
                'button.kw.face',
                {
                  'aria-label': 'Change who this is',
                  onclick: () => whoDlg([[r, f]], () => (b.lastChild.textContent = personName(f.person) || 'Add a name')),
                },
                c,
                h('span', personName(f.person) || 'Add a name'),
              );
              return b;
            }),
        ),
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
