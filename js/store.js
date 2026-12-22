// Catalog: photos, files, thumbnails, albums, presets, history. Lives in IndexedDB, with an in-memory fallback.
import { complete, defaults } from './params.js';
import { toast } from './util.js';
const STORES = ['photos', 'files', 'thumbs', 'kv', 'bitmaps', 'hist'];
let db = null;
const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
const req = (r) =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
export const persistent = () => !!db;
const connect = async () => {
  const r = indexedDB.open('latent', 1);
  r.onupgradeneeded = () => {
    for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
  };
  const d = await req(r);
  d.onversionchange = () => d.close(); // another tab is upgrading or erasing the database
  return d;
};
export async function openDB() {
  try {
    db = await connect();
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    db = null;
  }
}
// Browsers, Safari above all, can drop the connection while a page sits in the background. Reconnect and try once more.
let reconnecting = null;
async function withDB(f) {
  const used = db;
  try {
    return await f(used);
  } catch (e) {
    const gone = e?.name === 'InvalidStateError' || (e?.name === 'UnknownError' && /connection/i.test(e.message));
    if (!gone) throw e;
    if (db === used)
      await (reconnecting ||= connect()
        .then((d) => (db = d))
        .finally(() => (reconnecting = null)));
    return f(db);
  }
}
const read = (s, f) => withDB((d) => req(f(d.transaction(s, 'readonly').objectStore(s))));
// Runs f(transaction) and resolves only when the browser has committed all of it. On failure, none of it is kept.
const write = (stores, f) =>
  withDB(
    (d) =>
      new Promise((ok, no) => {
        const t = d.transaction(stores, 'readwrite');
        t.oncomplete = () => ok();
        t.onabort = () => no(t.error || new DOMException('The browser cancelled the save.', 'AbortError'));
        try {
          f(t);
          t.commit?.(); // no need to wait for replies, so a save started while the page closes still lands
        } catch (e) {
          t.onabort = null;
          if (t.error == null && e?.name !== 'InvalidStateError') t.abort();
          no(e);
        }
      }),
  );
let warned = 0;
function warnSave(e) {
  if (Date.now() - warned < 3e4) return;
  warned = Date.now();
  toast(
    e?.name === 'QuotaExceededError'
      ? 'This browser is out of storage. Export or delete some photos to keep saving.'
      : 'The browser could not save your latest changes. Keep this page open while the app tries again.',
    8000,
  );
}
export const dbGet = async (s, k) => (db ? read(s, (o) => o.get(k)) : mem[s].get(k));
export async function dbPut(s, k, v) {
  if (!db) {
    mem[s].set(k, v);
    return;
  }
  try {
    await write([s], (t) => t.objectStore(s).put(v, k));
  } catch (e) {
    if (e?.name === 'QuotaExceededError') warnSave(e);
    throw e;
  }
}
export const dbDel = async (s, k) => (db ? write([s], (t) => t.objectStore(s).delete(k)) : mem[s].delete(k));
export const dbAll = async (s) => (db ? read(s, (o) => o.getAll()) : [...mem[s].values()]);
export const dbKeys = async (s) => (db ? read(s, (o) => o.getAllKeys()) : [...mem[s].keys()]);

// ---------- saving ----------
// Changes wait here until the browser confirms them. A failed save goes back in the queue and is tried again.
const pending = new Map(); // 'store:key' -> { s, k, get, id }
let saving = null,
  saveTimer = 0,
  dueBy = 0,
  tries = 0,
  erased = false;
// get() returns the value at the moment of saving, or undefined when there is nothing left to save.
export function saveLater(s, k, get, wait = 350, id) {
  if (erased) return;
  pending.set(s + ':' + k, { s, k, get, id });
  const now = Date.now();
  dueBy ||= now + 1500; // a long run of changes still saves every second or so
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, Math.max(0, Math.min(now + wait, dueBy) - now));
}
const putAll = async (rows) => {
  const put = (l) => write([...new Set(l.map((r) => r[0].s))], (t) => l.forEach(([j, v]) => t.objectStore(j.s).put(v, j.k)));
  try {
    await put(rows);
  } catch (e) {
    if (e?.name !== 'DataCloneError') throw e;
    // One value the browser cannot store must not hold up everything else.
    for (const r of rows)
      await put([r]).catch((x) => {
        if (x?.name !== 'DataCloneError') throw x;
        console.error('cannot store', r[0].s, r[0].k, x);
      });
  }
};
export function saveNow() {
  clearTimeout(saveTimer);
  if (erased || !pending.size) return saving || Promise.resolve();
  const jobs = [...pending.values()];
  pending.clear();
  dueBy = 0;
  const run = (async () => {
    const rows = jobs.map((j) => [j, j.get()]).filter((r) => r[1] !== undefined);
    try {
      if (!db) for (const [j, v] of rows) mem[j.s].set(j.k, structuredClone(v));
      else if (rows.length) await putAll(rows);
      tries = 0;
    } catch (e) {
      console.error('save failed', e);
      for (const j of jobs) if (!pending.has(j.s + ':' + j.k)) pending.set(j.s + ':' + j.k, j);
      warnSave(e);
      clearTimeout(saveTimer);
      if (!erased) saveTimer = setTimeout(saveNow, Math.min(3e4, 1000 * 2 ** tries++));
      return;
    }
    const ids = jobs.filter((j) => j.id).map((j) => j.id);
    if (ids.length) emit('saved', ids);
  })();
  saving = run;
  run.finally(() => saving === run && (saving = null));
  return run;
}
// Phones often close a page without warning once it is hidden, so nothing is left waiting by then.
addEventListener('pagehide', () => saveNow());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveNow());

export async function wipe() {
  erased = true; // nothing still waiting may bring the old library back
  clearTimeout(saveTimer);
  pending.clear();
  try {
    if (db) await write(STORES, (t) => STORES.forEach((s) => t.objectStore(s).clear()));
    else for (const s of STORES) mem[s].clear();
  } catch (e) {
    erased = false;
    throw e;
  }
}

export const lib = {
  photos: new Map(),
  albums: [],
  presets: [],
  folders: [],
  luts: [],
  settings: {
    cols: 0,
    labels: [
      ['Red', '#e5484d'],
      ['Yellow', '#e8c13a'],
      ['Green', '#46a758'],
      ['Blue', '#3e8ee8'],
      ['Purple', '#8e5bd9'],
    ],
    copyGroups: null,
    keys: {},
    dev: {},
    tone: {},
  },
  people: [],
};
const subs = new Set();
export const on = (f) => (subs.add(f), () => subs.delete(f));
export const emit = (type, d) => {
  for (const f of [...subs]) f(type, d);
};
export async function loadCatalog() {
  for (const p of await dbAll('photos')) {
    p.p = complete(p.p);
    lib.photos.set(p.id, p);
  }
  for (const k of ['albums', 'presets', 'folders', 'people', 'luts']) lib[k] = (await dbGet('kv', k)) || lib[k];
  Object.assign(lib.settings, (await dbGet('kv', 'settings')) || {});
}
export const saveKV = (k) => {
  saveLater('kv', k, () => lib[k]);
  return saveNow();
};
export function savePhoto(rec, quiet, wait = 350) {
  rec.mod = Date.now();
  saveLater('photos', rec.id, () => lib.photos.get(rec.id), wait, rec.id);
  if (!quiet) emit('photo', rec);
}
export function addPhoto(rec) {
  rec.p = complete(rec.p || defaults());
  lib.photos.set(rec.id, rec);
  savePhoto(rec, true);
  emit('list');
}
export async function removePhotos(ids) {
  const gone = ids.map((id) => lib.photos.get(id)).filter(Boolean);
  for (const r of gone) lib.photos.delete(r.id);
  const used = new Set([...lib.photos.values()].map((r) => r.file)),
    files = new Set(gone.map((r) => r.file).filter((f) => !used.has(f)));
  for (const a of lib.albums) if (a.ids) a.ids = a.ids.filter((i) => !ids.includes(i));
  emit('list');
  emit('removed', ids);
  await saveNow(); // finish any save of these photos first
  const bitmaps = files.size ? (await dbKeys('bitmaps')).filter((k) => files.has(String(k).split(':')[0])) : [];
  const keys = { photos: gone.map((r) => r.id), thumbs: gone.map((r) => r.id), hist: gone.map((r) => r.id), files: [...files], bitmaps };
  if (db)
    await write(Object.keys(keys), (t) => Object.entries(keys).forEach(([s, l]) => l.forEach((k) => t.objectStore(s).delete(k)))).catch(
      (e) => {
        console.error('delete failed', e);
        toast('The browser could not remove those photos from its storage, so they may come back after a reload.', 7000);
      },
    );
  else for (const [s, l] of Object.entries(keys)) l.forEach((k) => mem[s].delete(k));
  saveKV('albums');
}

// Original bytes: from this browser, or from the bundled sample set.
export async function fileBlob(rec) {
  const b = await dbGet('files', rec.file);
  if (b) return b;
  if (rec.src?.endsWith('.raw.json')) {
    const { b64file } = await import('./util.js');
    return new Blob([await b64file(rec.src)]);
  }
  if (rec.src) {
    const r = await fetch(rec.src);
    if (r.ok) return r.blob();
  }
  if (rec.cloud) {
    const r = await fetch('/_blob/' + rec.cloud);
    if (r.ok) {
      const x = await r.blob();
      dbPut('files', rec.file, x).catch(() => {});
      return x;
    }
  }
  throw new Error(`The original file for ${rec.name} is missing. Import it again to relink it.`);
}
const urls = new Map();
export async function thumbURL(rec) {
  const k = rec.id + ':' + (rec.tv || 0);
  if (urls.has(k)) return urls.get(k);
  const b = await dbGet('thumbs', rec.id);
  let u = b ? URL.createObjectURL(b) : rec.thumb || rec.cloudThumb || null;
  for (const [q, v] of urls)
    if (q.startsWith(rec.id + ':')) {
      if (v?.startsWith?.('blob:')) setTimeout(() => URL.revokeObjectURL(v), 4000);
      urls.delete(q);
    }
  urls.set(k, u);
  return u;
}
export async function setThumb(rec, blob) {
  await dbPut('thumbs', rec.id, blob).catch(() => {});
  rec.tv = (rec.tv || 0) + 1;
  const m = rec.mod;
  savePhoto(rec, true);
  if (m) rec.mod = m;
  emit('thumb', rec);
}

// Shared media shelf that the Video workspace reads.
let shelf;
const openShelf = () =>
  (shelf ||= (() => {
    const r = indexedDB.open('studio-shared', 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('media')) r.result.createObjectStore('media', { keyPath: 'id' });
    };
    return req(r);
  })());
export async function shelfPut(rec) {
  const d = await openShelf();
  return req(d.transaction('media', 'readwrite').objectStore('media').put(rec));
}
export async function shelfAll() {
  const d = await openShelf();
  return req(d.transaction('media', 'readonly').objectStore('media').getAll());
}
