// Remove by painting, retry, refine, select an object, and carry on without the model.
await open('s-mountain-tarn');
const st = () =>
  ev(async () => {
    const { D } = await import('./js/stage.js');
    return { n: D.rec.p.heals.length, q: D.rec.p.heals.at(-1), sel: D.heal, photos: (await import('./js/store.js')).lib.photos.size };
  });
const drag = async (pts) => {
  const q = await ev(async (pts) => {
    const { G } = await import('./js/stage.js');
    const r = document.querySelector('.wrap').getBoundingClientRect();
    return pts.map(([a, b]) => {
      const [u, v] = G.m.toOut(a, b);
      return [r.left + G.x + u * G.dw, r.top + G.y + v * G.dh];
    });
  }, pts);
  await pg.mouse.move(...q[0]);
  await pg.mouse.down();
  for (const p of q.slice(1)) await pg.mouse.move(...p, { steps: 8 });
  await pg.mouse.up();
  await w(300);
  await busy();
  await w(300);
};
await ev(async () => (await import('./js/panels.js')).setTool('retouch'));
await pg.getByRole('button', { name: 'Select object' }).click();
await drag([
  [0.52, 0.87],
  [0.56, 0.87],
]);
let s = await st();
log('object', s.n, s.q?.area?.box);
check('an object is selected and removed', s.n === 1 && !!s.q.area);
await shot('retouch-object');
await pg.getByRole('button', { name: /Try another/ }).click();
await w(300);
await busy();
check('another answer', (await st()).q.v === 1);
await pg.getByRole('button', { name: 'Add to it' }).click();
await drag([
  [0.45, 0.88],
  [0.5, 0.88],
]);
s = await st();
check('area can be extended', s.n === 1 && s.q.more?.length === 1);
await shot('retouch-refined');
await pg.keyboard.press('Delete');
await w(500);
await busy();
s = await st();
check('Delete removes the spot, not the photo', s.n === 0 && s.photos >= 23 && !(await pg.locator('dialog[open]').count()));
await pg.route('**/erase.json', (r) => r.abort());
await ev(async () => {
  const { D } = await import('./js/stage.js');
  D.retouch.pick = 'paint';
});
await pg.reload();
await pg.waitForFunction('window.latentReady');
await open('s-mountain-tarn');
await ev(async () => (await import('./js/panels.js')).setTool('retouch'));
await drag([
  [0.35, 0.3],
  [0.38, 0.3],
]);
check('removal still works without the model', (await st()).n === 1);
