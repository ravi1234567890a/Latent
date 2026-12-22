// Edits must survive closing the page, a dropped database connection and a failed save.
const stored = (s, k) =>
  ev(
    ([s, k]) =>
      new Promise((ok, no) => {
        const r = indexedDB.open('latent');
        r.onerror = () => no(r.error);
        r.onsuccess = () => {
          const g = r.result.transaction(s).objectStore(s).get(k);
          g.onsuccess = () => (r.result.close(), ok(g.result && JSON.parse(JSON.stringify(g.result))));
        };
      }),
    [s, k],
  );
const edit = (exposure, then) =>
  ev(
    async ([exposure, then]) => {
      const core = await import('./js/core.js'),
        store = await import('./js/store.js');
      const r = store.lib.photos.get('s-full-moon');
      await core.hist(r);
      r.p.exposure = exposure;
      await core.commit(r, 'Exposure ' + exposure, { thumb: false });
      if (then === 'hide') dispatchEvent(new Event('pagehide'));
    },
    [exposure, then],
  );
const ready = () => pg.waitForFunction('window.latentReady', null, { timeout: 25000 });
await w(600);

await edit(0.5, 'hide');
await w(120);
check('leaving the page saves the last edit at once', (await stored('photos', 's-full-moon'))?.p.exposure === 0.5);
check('its history is saved with it', (await stored('hist', 's-full-moon'))?.steps.at(-1).p.exposure === 0.5);

await edit(0.7);
await pg.reload();
await ready();
check(
  'an edit made just before a reload survives',
  (await ev(async () => (await import('./js/store.js')).lib.photos.get('s-full-moon').p.exposure)) === 0.7,
);

// Make the browser refuse writes, then allow them again.
await ev(() => {
  const real = IDBObjectStore.prototype.put;
  window.allow = () => (IDBObjectStore.prototype.put = real);
  IDBObjectStore.prototype.put = function () {
    this.transaction.abort();
  };
});
await edit(0.9);
await w(700);
check('a failed save is not reported as saved', (await stored('photos', 's-full-moon')).p.exposure === 0.7);
check('the user is told about a failed save', await pg.getByText('could not save your latest changes').isVisible());
await ev(() => window.allow());
await w(5000);
check('a failed save is tried again', (await stored('photos', 's-full-moon')).p.exposure === 0.9);

// Another tab upgrading or a browser dropping the connection both close it.
await ev(async () => {
  const real = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...a) {
    IDBDatabase.prototype.transaction = real;
    this.close();
    return real.apply(this, a);
  };
});
await edit(1.1);
await w(900);
check('saving goes on after the connection drops', (await stored('photos', 's-full-moon')).p.exposure === 1.1);

const same = await ev(async () => {
  const { hist } = await import('./js/core.js'),
    { lib } = await import('./js/store.js');
  const r = lib.photos.get('s-jellyfish');
  const [a, b] = await Promise.all([hist(r), hist(r)]);
  return a === b;
});
check('two readers share one history', same);

const bad = await ev(async () => {
  const { lib, savePhoto, saveNow } = await import('./js/store.js');
  const a = lib.photos.get('s-jellyfish'),
    b = lib.photos.get('s-shoreline');
  a.oops = () => {};
  b.title = 'Still saved';
  savePhoto(a);
  savePhoto(b);
  await saveNow();
  delete a.oops;
});
check('one value that cannot be stored does not block the rest', (await stored('photos', 's-shoreline')).title === 'Still saved');

await ev(async () => {
  const { removePhotos, savePhoto, lib } = await import('./js/store.js');
  savePhoto(lib.photos.get('s-shoreline'));
  await removePhotos(['s-shoreline']);
});
await w(600);
check('a deleted photo does not come back', !(await stored('photos', 's-shoreline')));

const retried = await ev(async () => {
  const { loadJSON } = await import('./js/util.js');
  const real = window.fetch;
  window.fetch = () => Promise.reject(new TypeError('offline'));
  const first = await loadJSON('data/scene-labels.json').then(
    () => 'ok',
    () => 'failed',
  );
  window.fetch = real;
  return first === 'failed' && !!(await loadJSON('data/scene-labels.json'));
});
check('a file that failed to download is tried again', retried);

await ev(async () => {
  const { wipe, savePhoto, lib } = await import('./js/store.js');
  savePhoto(lib.photos.get('s-full-moon'));
  await wipe();
  savePhoto(lib.photos.get('s-full-moon'));
  dispatchEvent(new Event('pagehide'));
});
await w(600);
check('erasing the library leaves nothing behind', !(await stored('photos', 's-full-moon')));
