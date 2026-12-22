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
