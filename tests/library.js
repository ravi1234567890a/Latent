// The library: a large catalog, scrolling, selecting and sorting.
const phoneSize = (await pg.viewportSize()).width < 900;
const N = 20000;
await ev(async (N) => {
  const { lib } = await import('./js/store.js');
  const { complete } = await import('./js/params.js');
  const { refreshLib } = await import('./js/library.js');
  const src = [...lib.photos.values()];
  for (let i = 0; i < N; i++) {
    const s = src[i % src.length];
    const id = 'g' + i;
    lib.photos.set(id, {
      ...s,
      id,
      name: `IMG_${i}.jpg`,
      rating: i % 6,
      flag: [0, 1, -1][i % 3],
      folder: 'Trip ' + (i % 40),
      taken: Date.now() - (i + 1) * 36e5,
      p: complete({}),
      mod: 1,
    });
  }
  for (let k = 0; k < 20; k++)
    lib.albums.push({ id: 'a' + k, name: 'Album ' + k, ids: Array.from({ length: 1000 }, (_, i) => 'g' + (i * 20 + k)) });
  refreshLib();
}, N);
const time = (f) =>
  ev(async (f) => {
    const L = await import('./js/library.js');
    const { lib } = await import('./js/store.js');
    const t = performance.now();
    await new Function('L', 'lib', f)(L, lib);
    document.body.offsetHeight;
    return Math.round(performance.now() - t);
  }, f);
const cells = () => pg.locator('.grid .c').count();
let t = await time('L.refreshLib()');
log('refresh', t, 'ms, cells', await cells());
check('a 20,000 photo library refreshes quickly', t < 900);
check('only nearby photos are in the page', (await cells()) < 200);
t = await time('L.select(["g7"])');
log('select', t);
check('selecting is quick', t < 200);
await time('L.select([])');

// scroll to the end and look for real pictures there
await ev(() => (document.querySelector('.grid').scrollTop = 1e9));
await w(900);
const last = () =>
  ev(async () => {
    const { L } = await import('./js/library.js');
    const g = document.querySelector('.grid').getBoundingClientRect();
    const seen = [...document.querySelectorAll('.grid .c')].filter((c) => {
      const r = c.getBoundingClientRect();
      return r.bottom > g.top && r.top < g.bottom;
    });
    const end = seen.find((c) => c.dataset.id === L.list.at(-1).id);
    return { n: seen.length, end: !!end, pictures: seen.every((c) => c.firstChild.naturalWidth > 0) };
  });
const e = await last();
log(e);
check('the last photo shows, with its picture', e.end && e.pictures);
await shot('library-end-' + (phoneSize ? 'phone' : 'desk'));

// opening the editor and coming back keeps the place
const y = await ev(() => document.querySelector('.grid').scrollTop);
await ev(async () => (await import('./js/store.js')).emit('view', 'people'));
await w(300);
await ev(async () => (await import('./js/store.js')).emit('view', 'library'));
await w(400);
check('leaving and coming back keeps the place', Math.abs((await ev(() => document.querySelector('.grid').scrollTop)) - y) < 4);

if (!phoneSize) {
  await ev(() => (document.querySelector('.grid').scrollTop = 0));
  await w(300);
  await pg.locator('.grid .c').first().click();
  for (let i = 0; i < 12; i++) await pg.keyboard.press('ArrowDown');
  await w(300);
  const s = await ev(async () => {
    const { app } = await import('./js/core.js');
    const c = document.querySelector('.grid .c.s');
    const g = document.querySelector('.grid').getBoundingClientRect();
    const r = c?.getBoundingClientRect();
    return { n: app.sel.size, seen: !!r && r.top >= g.top - 1 && r.bottom <= g.bottom + 1 };
  });
  check('arrow keys keep the selected photo in view', s.n === 1 && s.seen);
  await pg.keyboard.press('Shift+ArrowRight');
  await pg.keyboard.press('Shift+ArrowRight');
  check('Shift and arrows extend the selection', (await ev(async () => (await import('./js/core.js')).app.sel.size)) === 3);
  // resizing keeps the same photos on screen
  const top = () =>
    ev(() => {
      const g = document.querySelector('.grid').getBoundingClientRect();
      return Math.min(
        ...[...document.querySelectorAll('.grid .c')].filter((c) => c.getBoundingClientRect().bottom > g.top + 20).map((c) => c._i),
      );
    });
  await ev(() => (document.querySelector('.grid').scrollTop = 200000));
  await w(300);
  const a = await top();
  await pg.setViewportSize({ width: 1000, height: 760 });
  await w(400);
  const b = await top();
  log('first photo on screen before and after resizing', a, b);
  check('resizing keeps the place', Math.abs(a - b) < 12);
  await pg.setViewportSize({ width: 1200, height: 760 });
}
// natural name order
const names = await ev(async () => {
  const { L, refreshLib } = await import('./js/library.js');
  L.q = 'IMG_1';
  L.sort = 'name';
  L.desc = false;
  refreshLib();
  const up = L.list.slice(0, 3).map((r) => r.name);
  L.desc = true;
  refreshLib();
  const down = L.list[0].name;
  L.q = '';
  L.sort = 'taken';
  refreshLib();
  return [...up, down];
});
log(names);
check('IMG_10 sorts after IMG_1', names[0] === 'IMG_1.jpg' && names[1] === 'IMG_10.jpg' && names[2] === 'IMG_11.jpg');
