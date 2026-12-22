// Quick check that the main paths still work. Takes well under a minute.
const mod = (f, a) => ev(f, a);
check('sample library loads', (await mod(async () => (await import('./js/store.js')).lib.photos.size)) >= 23);

await open('s-lake-meadow');
const mean = () =>
  mod(async () => {
    const { renderCanvas } = await import('./js/core.js');
    const { D } = await import('./js/stage.js');
    const c = await renderCanvas(D.rec, 64);
    const x = document.createElement('canvas');
    x.width = x.height = 16;
    const g = x.getContext('2d');
    g.drawImage(c, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / 768;
  });
const before = await mean();
await P({ exposure: 1 });
const after = await mean();
log('mean brightness', before, after);
check('exposure brightens the photo', after > before + 10);

await mask('sky');
check('sky mask is added', (await mod(async () => (await import('./js/stage.js')).D.rec.p.masks.length)) === 1);
await shot('smoke-develop');

for (const id of ['presets', 'crop', 'retouch', 'masks', 'quick', 'history', 'info', 'edit']) {
  await mod(async (id) => (await import('./js/panels.js')).setTool(id), id);
  await w(200);
}
check('panels open', await pg.locator('canvas').first().isVisible());
