// Crop, straighten, perspective and optics, driven with real pointer drags.
const useTool = (t) => ev(async (t) => (await import('./js/panels.js')).setTool(t), t);
const recipe = (k) => ev(async (k) => (await import('./js/stage.js')).D.rec.p[k], k);
const setCrop = (c) =>
  ev(async (c) => {
    const { D, draw } = await import('./js/stage.js');
    D.rec.p.crop = c;
    draw();
  }, c);
// Page position of a point in the crop frame, 0..1 each way.
const at = (u, v) =>
  ev(
    async ([u, v]) => {
      const s = await import('./js/stage.js');
      const f = s.cropFrame(),
        r = document.querySelector('.wrap').getBoundingClientRect();
      return [r.left + s.G.x + (f.x + f.w * u) * s.G.dw, r.top + s.G.y + (f.y + f.h * v) * s.G.dh];
    },
    [u, v],
  );
const drag = async (from, dx, dy) => {
  await pg.mouse.move(...from);
  await pg.mouse.down();
  for (let i = 1; i <= 6; i++) await pg.mouse.move(from[0] + (dx * i) / 6, from[1] + (dy * i) / 6);
  await pg.mouse.up();
  await w(250);
};
const near = (a, b, e = 0.01) => Math.abs(a - b) < e;

await open('s-glass-tower');
await useTool('crop');
await w(500);
await drag(await at(1, 1), -80, -60);
let c = await recipe('crop');
log('corner drag', c);
check('dragging a corner makes the crop smaller', c.w < 0.95 && c.w > 0.4 && c.a === 0);
await drag(await at(0.5, 0.5), 30, 20);
let c2 = await recipe('crop');
log('inside drag', c2);
check('dragging inside moves the crop without turning it', c2.x > c.x && near(c2.w, c.w) && c2.a === 0);

// The crop slides along the edge of the picture.
await setCrop({ x: 0.5, y: 0.3, w: 0.6, h: 0.6, a: 0 });
await w(300);
await drag(await at(0.5, 0.5), 40, -40);
c = await recipe('crop');
check('a crop at the top edge still slides sideways', c.x > 0.53 && near(c.y, 0.3, 0.02) && near(c.w, 0.6));

const slide = (k, v) =>
  ev(
    ([k, v]) => {
      const r = document.querySelector(`.sl[data-k="${k}"] input[type=range]`);
      r.value = v;
      r.dispatchEvent(new Event('input'));
      r.dispatchEvent(new Event('change'));
    },
    [k, v],
  );
// Share of the output that is empty, in percent.
const empty = () =>
  ev(async () => {
    const { D } = await import('./js/stage.js'),
      { engine } = await import('./js/core.js'),
      { effective } = await import('./js/params.js');
    const d = engine().pixels(D.s, effective(D.rec.p), 300, 200).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 128) n++;
    return n / 600;
  });
await setCrop({ x: 0.5, y: 0.5, w: 1, h: 1, a: 0 });
for (const v of [5, 12]) await slide('a', v);
c = await recipe('crop');
check('straightening trims the crop and leaves no empty corners', c.w < 0.9 && (await empty()) === 0);
await slide('a', 0);
c = await recipe('crop');
check('straightening back to 0 brings the whole crop back', c.w === 1 && c.h === 1 && !c.o);

// Draw a line that should be level.
await ev(async () => {
  const { startPick } = await import('./js/stage.js');
  startPick({ type: 'level' });
});
await drag(await at(0.3, 0.5), 120, 12);
c = await recipe('crop');
log('level line', c);
check('a drawn line becomes level', near(c.a, (Math.atan2(12, 120) * 180) / Math.PI, 0.6));
await setCrop({ x: 0.5, y: 0.5, w: 1, h: 1, a: 0 });

await useTool('edit');
await ev(async () => {
  const { D } = await import('./js/stage.js');
  const { build } = await import('./js/panels.js');
  D.sec = 'geometry';
  build();
  const s = document.querySelector('.sec[data-s=geometry]:not(.open) .t');
  if (s) s.click();
});
await w(300);
await slide('gVert', 40);
check('the Vertical slider leaves no empty corners', (await empty()) === 0 && (await recipe('crop')).w < 1);
await slide('gVert', 0);
check('and gives the picture back at 0', (await recipe('crop')).w === 1);

const up = (m) => ev(async (m) => (await import('./js/panels.js')).upright(m), m);
const lean = async (kind) => Math.abs(await recipe(kind));
await open('s-colorado-sign');
await up('auto');
await w(300);
log('sign auto', await recipe('gRot'), await recipe('gVert'), await recipe('gHorz'));
check('Auto straightens the posts of the sign', (await recipe('gVert')) > 10 && (await recipe('gVert')) < 30 && (await empty()) === 0);
await up('full');
check('Full also turns the sign to face the camera', (await recipe('gHorz')) < -35 && (await empty()) === 0);
await shot('crop-lens-full');
await up('off');
check(
  'Off restores the photo',
  (await lean('gVert')) + (await lean('gHorz')) + (await lean('gRot')) === 0 && (await recipe('crop')).w === 1,
);
for (const id of ['s-shoreline', 's-lake-meadow']) {
  await open(id);
  await up('auto');
  check('Auto leaves ' + id + ' alone', (await lean('gVert')) + (await lean('gHorz')) + (await lean('gRot')) === 0);
}

// Guided: draw along the two posts of the sign, then move the end of a line.
await open('s-colorado-sign');
await up('guided');
await w(300);
const on = (s, t) =>
  ev(
    async ([s, t]) => {
      const { G } = await import('./js/stage.js');
      const [u, v] = G.m.toOut(s, t),
        r = document.querySelector('.wrap').getBoundingClientRect();
      return [r.left + G.x + u * G.dw, r.top + G.y + v * G.dh];
    },
    [s, t],
  );
const post = async (s0, t0, s1, t1) => {
  const a = await on(s0, t0),
    b = await on(s1, t1);
  await pg.mouse.move(...a);
  await pg.mouse.down();
  await pg.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 });
  await pg.mouse.move(...b, { steps: 4 });
  await shot('crop-lens-guide');
  await pg.mouse.up();
  await w(700);
};
await post(0.115, 0.36, 0.118, 0.75);
await post(0.416, 0.35, 0.412, 0.74);
log('guided', await recipe('gRot'), await recipe('gVert'), await recipe('guides'));
check(
  'two drawn lines set the vertical correction',
  (await recipe('guides')).length === 2 && (await recipe('gVert')) !== 0 && (await empty()) === 0,
);
const h1 = await ev(() => {
  const r = document.querySelector('svg.ov [data-h=g1b]').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
});
const v0 = await recipe('gVert');
await drag(h1, 14, 0);
await w(600);
check('moving the end of a line solves again', (await recipe('gVert')) !== v0);
await shot('crop-lens-guided');
