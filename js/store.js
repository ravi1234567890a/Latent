// Catalog: photos, files, thumbnails, albums, presets, history. Lives in IndexedDB, with an in-memory fallback.
import { complete, defaults } from './params.js';
import { debounce, toast } from './util.js';
const STORES = ['photos', 'files', 'thumbs', 'kv', 'bitmaps', 'hist'];
let db = null;
const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
const req = (r) =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
export const persistent = () => !!db;
export async function openDB() {
  try {
    const r = indexedDB.open('latent', 1);
    r.onupgradeneeded = () => {
      for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
    };
    db = await req(r);
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    db = null;
  }
}
const tx = (s, m) => db.transaction(s, m).objectStore(s);
export const dbGet = async (s, k) => (db ? req(tx(s, 'readonly').get(k)) : mem[s].get(k));
export async function dbPut(s, k, v) {
  if (!db) {
    mem[s].set(k, v);
    return;
  }
  try {
    await req(tx(s, 'readwrite').put(v, k));
  } catch (e) {
    if (e?.name === 'QuotaExceededError') toast('This browser is out of storage. Export or delete some photos to keep saving.', 6000);
    throw e;
  }
}
export const dbDel = async (s, k) => (db ? req(tx(s, 'readwrite').delete(k)) : mem[s].delete(k));
export const dbAll = async (s) => (db ? req(tx(s, 'readonly').getAll()) : [...mem[s].values()]);
export const dbKeys = async (s) => (db ? req(tx(s, 'readonly').getAllKeys()) : [...mem[s].keys()]);
export async function wipe() {
  for (const s of STORES)
    if (db) await req(tx(s, 'readwrite').clear());
    else mem[s].clear();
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
export const saveKV = (k) => dbPut('kv', k, structuredClone(lib[k])).catch(() => {});
const dirty = new Set();
const flush = debounce(async () => {
  const ids = [...dirty];
  dirty.clear();
  for (const id of ids) {
    const p = lib.photos.get(id);
    if (p) await dbPut('photos', id, structuredClone(p)).catch(() => {});
  }
  emit('saved', ids);
}, 350);
export function savePhoto(rec, quiet) {
  rec.mod = Date.now();
  dirty.add(rec.id);
  flush();
  if (!quiet) emit('photo', rec);
}
export function addPhoto(rec) {
  rec.p = complete(rec.p || defaults());
  lib.photos.set(rec.id, rec);
  savePhoto(rec, true);
  emit('list');
}
export async function removePhotos(ids) {
  for (const id of ids) {
    const r = lib.photos.get(id);
    if (!r) continue;
    lib.photos.delete(id);
    await dbDel('photos', id);
    await dbDel('thumbs', id);
    await dbDel('hist', id);
    if (![...lib.photos.values()].some((x) => x.file === r.file)) {
      await dbDel('files', r.file);
      for (const k of await dbKeys('bitmaps')) if (String(k).startsWith(r.file + ':')) await dbDel('bitmaps', k);
    }
  }
  for (const a of lib.albums) if (a.ids) a.ids = a.ids.filter((i) => !ids.includes(i));
  saveKV('albums');
  emit('list');
  emit('removed', ids);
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
