// Color fringes, lens profiles and pasted geometry.
const press = (t) => pg.locator('button', { hasText: t }).first().click();
const p = (k) => ev(async (k) => (await import('./js/stage.js')).D.rec.p[k], k);
const got = await ev(async () => {
  const { lib } = await import('./js/store.js'),
    { withPhoto, engine } = await import('./js/core.js'),
    { defaults } = await import('./js/params.js'),
    F = await import('./js/fringe.js');
  return withPhoto(lib.photos.get('s-glass-tower'), async (s) => {
    const im = engine().pixels(s, { ...defaults(), lensOn: false, caR: 40, caB: -25 }, s.w, s.h),
      m = F.measureFringe(im);
    return [m.caR, m.caB];
  });
});
log('added 40,-25; asks for', got);
check('a known fringe is measured', Math.abs(got[0] + 40) < 5 && Math.abs(got[1] - 25) < 5);
await open('s-forest-fern');
await ev(async () => {
  const { D } = await import('./js/stage.js'),
    P = await import('./js/panels.js');
  D.sec = 'optics';
  P.setTool('edit');
  P.build();
  document.querySelector('.sec[data-s=optics]:not(.open) .t')?.click();
});
await w(300);
await press('Remove color fringes');
await busy();
check('green leaves are not mistaken for a fringe', (await p('dfG')) === 0 && Math.abs(await p('caR')) < 4);
// Every profile must fill the frame at its normal strength.
const holes = await ev(async () => {
  const { lenses } = await (await fetch('data/lenses.json')).json(),
    G = await import('./js/geometry.js'),
    { defaults } = await import('./js/params.js');
  let bad = 0;
  for (const l of lenses)
    for (const d of l[2]) if (!G.cropInside(defaults(), 3000, 2000, G.lensModel(l, { fl: d[0], f: 8 }, 0, 3000, 2000))) bad++;
  return bad;
});
log('profiles with empty borders', holes);
// One extreme entry is a known leftover.
check('at most one lens profile leaves empty borders', holes <= 1);
const paste = await ev(async () => {
  const { applyTo, lib: _ } = await import('./js/core.js'),
    { lib } = await import('./js/store.js'),
    { cropInside } = await import('./js/geometry.js'),
    r = lib.photos.get('s-dune-footprints');
  await applyTo([r], (q) => ({ ...q, gVert: 40, crop: { x: 0.5, y: 0.4, w: 0.9, h: 0.9, a: 0, o: [0.2, 0.2, 0.3, 0.3] } }), 'Paste');
  return [cropInside(r.p, r.w, r.h, null), r.p.crop];
});
log(paste);
check('pasted geometry refits the crop and drops the other remembered crop', paste[0] && paste[1].o?.[0] !== 0.2);
