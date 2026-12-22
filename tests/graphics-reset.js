// Browsers, mostly on phones, take the graphics chip away from a page at will. The editor must carry on by itself.
const lose = () =>
  ev(async () => {
    const { app } = await import('./js/core.js');
    app.E.gl.getExtension('WEBGL_lose_context').loseContext();
  });
const back = async () => {
  await pg.waitForFunction(async () => {
    const { app } = await import('./js/core.js'),
      { D } = await import('./js/stage.js');
    return !app.E.lost && !app.E.gl.isContextLost() && app.E.sources.get(D.rec.id) === D.s && document.querySelector('.busy').hidden;
  });
  await w(900);
};
const grab = () =>
  ev(async () => {
    const { engine } = await import('./js/core.js');
    const c = document.createElement('canvas');
    c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(engine().cv, 0, 0, 24, 24);
    return [...x.getImageData(0, 0, 24, 24).data];
  });
const diff = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;

await open('s-lake-meadow');
await P({ exposure: 0.6, saturation: 30, clarity: 25, vig: -30 });
await mask('sky');
await ev(async () => (await import('./js/panels.js')).setTool('edit')); // no mask tint
await P({});
const before = await grab();
await shot('reset-before');
await lose();
await back();
const after = await grab();
await shot('reset-after');
log('difference', diff(before, after));
check('the same picture comes back after a reset', diff(before, after) < 1.5 && Math.max(...before.slice(0, 200)) > 20);
check('one main canvas is on screen', (await pg.locator('canvas.main').count()) === 1);
await P({ exposure: -1 });
check('editing still works after a reset', diff(after, await grab()) > 10);

const ok = await ev(async () => {
  const { renderCanvas, app } = await import('./js/core.js'),
    { lib } = await import('./js/store.js');
  const job = renderCanvas(lib.photos.get('s-full-moon'), 800);
  await new Promise((r) => setTimeout(r, 30));
  app.E.gl.getExtension('WEBGL_lose_context').loseContext();
  const c = await job;
  return c
    .getContext('2d')
    .getImageData(0, 0, c.width, c.height)
    .data.some((v, i) => i % 4 !== 3 && v > 60);
});
check('an export that is running when the reset happens still finishes', ok);
await back();

// Switching photos while the first is still being prepared.
await ev(async () => {
  const { emit, lib } = await import('./js/store.js');
  lib.photos.get('s-shoreline').p.lbAmount = 40; // needs a depth map
  emit('goto', lib.photos.get('s-canazei-ridges'));
  await new Promise((r) => setTimeout(r, 30));
  emit('goto', lib.photos.get('s-shoreline'));
});
await w(1500);
await busy();
await w(1500);
check(
  'the photo opened last is fully prepared',
  await ev(async () => {
    const { D } = await import('./js/stage.js');
    return D.rec.id === 's-shoreline' && !!D.s?.bmpTex.depth;
  }),
);
