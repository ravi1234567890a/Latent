// Masks: live brush, reuse of earlier masks while dragging, and combining.
const first = await ev(async () => [...(await import('./js/store.js')).lib.photos.values()].find((r) => r.src?.includes('lake-meadow')).id);
await open(first);
await ev(async () => {
  const { D } = await import('./js/stage.js');
  D.mask = null;
  const { addComp, setTool } = await import('./js/panels.js');
  setTool('masks');
  await addComp('brush', 'Brush');
  D.mask.p.exposure = -2;
  D.showMask = 0;
});
const b = await pg.locator('.wrap canvas.main').boundingBox();
const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
await pg.mouse.move(...at(0.3, 0.3));
await pg.mouse.down();
await pg.mouse.move(...at(0.6, 0.35), { steps: 12 });
await w(400);
const px = () =>
  ev(async () => {
    const { engine } = await import('./js/core.js');
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d'),
      s = engine().cv;
    x.drawImage(s, s.width * 0.45, s.height * 0.325, 1, 1, 0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((a, b) => a + b);
  });
const during = await px();
await shot('mask-live-brush');
await pg.mouse.up();
await w(1500);
check('one stroke saved and its part still selected', await ev(async () => {
  const { D } = await import('./js/stage.js');
  return D.comp?.type === 'brush' && D.comp.strokes.length === 1;
}));
const after = await px();
await ev(async () => {
  const { D, draw } = await import('./js/stage.js');
  D.mask.on = false;
  draw();
});
await w(800);
const without = await px();
log('pixel: painting', during, 'released', after, 'mask off', without);
check('the edit shows while painting', during < without * 0.8 && Math.abs(during - after) < 30);

// Many masks: a frame that reuses earlier work must equal a full one.
const r = await ev(async () => {
  const { D } = await import('./js/stage.js'),
    { engine } = await import('./js/core.js'),
    { maskDefaults, effective } = await import('./js/params.js'),
    E = engine(),
    s = D.s,
    W = 600,
    H = 400;
  D.rec.p.masks = Array.from({ length: 20 }, (_, i) => ({
    id: 't' + i, name: 't', on: true, opacity: 100, invert: false, blend: 'normal', feather: i % 3 ? 0 : 20, edge: 0,
    comps: [{ type: 'radial', op: 'add', a: [0.1 + (i % 5) * 0.2, 0.2 + (i >> 2) * 0.15, 0.09, 0.07], b: [0, 0.5, 0, 0] }],
    p: { ...maskDefaults(), exposure: i % 2 ? 0.8 : -0.8, clarity: i % 4 ? 0 : 30 },
  }));
  const read = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d');
    x.drawImage(E.cv, 0, 0);
    return x.getImageData(0, 0, W, H).data;
  };
  const draw = () => {
    const t = performance.now();
    E.render(s, effective(D.rec.p), { W, H, fast: true });
    const d = read();
    return [performance.now() - t, d];
  };
  const q = D.rec.p.masks[19];
  draw();
  draw();
  const whole = draw()[0];
  let reuse = 0,
    d;
  for (const v of [0.2, 0.4, 0.6, 0.8, 1]) {
    q.p.exposure = v;
    [reuse, d] = draw();
  }
  const used = !!E.snap;
  E.dropSnap();
  E.lastKeys = null;
  const [, full] = draw();
  let worst = 0;
  for (let i = 0; i < d.length; i++) worst = Math.max(worst, Math.abs(d[i] - full[i]));
  // Hiding the first part must not turn a subtract into an add.
  const m = { ...q, id: 'h', feather: 0, comps: [{ ...q.comps[0], hide: true }, { type: 'all', op: 'sub' }] };
  const h = E.maskPixels(s, m, 20, 20).d[0];
  return { whole, reuse, used, worst, h };
});
log(r);
check('reused frames match full frames', r.used && r.worst <= 1);
check('hidden base with a subtract selects nothing', r.h === 0);
await shot('mask-many');
