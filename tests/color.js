// White balance, color mixer, point color, grading and black and white.
const run = ev;
const chroma = (c) =>
  run(async (c) => {
    const { rgb2lab } = await import('./js/engine.js');
    const l = rgb2lab(...c);
    return Math.hypot(l[1], l[2]);
  }, c);
// Taps the photo at (u, v) of the frame with a picking tool active. Drags by (dx, dy) when given.
const tap = async (u, v, dx = 0, dy = 0) => {
  const b = await pg.locator('canvas.main').boundingBox();
  const x = b.x + b.width * u,
    y = b.y + b.height * v;
  await pg.mouse.move(x, y);
  await pg.mouse.down();
  if (dx || dy) await pg.mouse.move(x + dx, y + dy, { steps: 4 });
  await pg.mouse.up();
  await w(500);
};
const pick = (type, o = {}) =>
  run(
    async (k) => {
      const s = await import('./js/stage.js');
      s.endPick();
      s.startPick(k);
    },
    { type, ...o },
  );
const recipe = () => run(async () => JSON.parse(JSON.stringify((await import('./js/stage.js')).D.rec.p)));
// Linear color on screen at (u, v), and what a tool reads there.
const colorAt = (u, v, at) =>
  run(
    async ([u, v, at]) => {
      const { D, G } = await import('./js/stage.js');
      const { engine } = await import('./js/core.js');
      const { sampleColor } = await import('./js/color-sample.js');
      if (at) return sampleColor(engine(), D.s, G.p, [u, v], [0.01, 0.01], at);
      const f = engine().floats(D.s, G.p, 5, 5, { view: [u - 0.005, v - 0.005, 0.01, 0.01], out: 2 });
      return [0, 1, 2].map((c) => f.reduce((s, x, i) => (i % 4 === c ? s + x / 25 : s), 0));
    },
    [u, v, at],
  );
const panel = async (sec) => {
  await run(async (sec) => {
    const { D } = await import('./js/stage.js');
    const p = await import('./js/panels.js');
    if (D.tool !== 'edit') p.setTool('edit');
    D.sec = sec;
    p.build();
  }, sec);
  const t = pg.locator(`.sec[data-s=${sec}] button.t`);
  if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
  await t.scrollIntoViewIfNeeded();
  await w(300);
};
const sec = (s) => pg.locator(`.sec[data-s=${s}]`);

// ---- white balance
const left = await run(async () => {
  const { wbFrom } = await import('./js/recipes.js');
  const { wbMatrix, rgb2lab } = await import('./js/engine.js');
  return Math.max(
    ...[
      [0.3, 0.25, 0.12],
      [0.4, 0.2, 0.06],
      [0.15, 0.2, 0.35],
      [0.25, 0.32, 0.22],
      [0.3, 0.22, 0.3],
    ].map((c) => {
      const { temp, tint } = wbFrom(...c),
        M = wbMatrix(temp, tint),
        l = rgb2lab(...[0, 1, 2].map((i) => M[i * 3] * c[0] + M[i * 3 + 1] * c[1] + M[i * 3 + 2] * c[2]));
      return Math.hypot(l[1], l[2]);
    }),
  );
});
log('color left after picking gray', left);
check('gray picker makes the picked color neutral', left < 0.004);

await open('s-lake-meadow');
await P({ exposure: 0.6, temp: 40, tint: 20 });
await pick('wb');
await tap(0.45, 0.45);
const wb = await chroma(await colorAt(0.45, 0.45));
log('wb pick on an edited photo', wb);
check('gray picker works on an edited photo', wb < 0.012);

// ---- point color reads the edited color
await P({ exposure: 1, temp: 30, tint: 0, points: [] });
await pick('point');
await tap(0.3, 0.08);
let p = await recipe();
check('point color is added', p.points.length === 1);
const want = await run(async (c) => (await import('./js/engine.js')).rgb2lab(...c), await colorAt(0.3, 0.08, 'point'));
check('point color matches the edited photo', Math.hypot(...want.map((x, i) => x - p.points[0].lab[i])) < 0.02);
const c0 = await colorAt(0.3, 0.08);
await P({ points: [{ ...p.points[0], s: -100 }] });
const c1 = await colorAt(0.3, 0.08);
log('sky chroma before and after', await chroma(c0), await chroma(c1));
check('point color changes the picked color', (await chroma(c1)) < (await chroma(c0)) * 0.35);

// ---- panels
await P({ exposure: 0, temp: 0, points: [{ ...p.points[0], s: 0 }] });
await panel('mixer');
const show = sec('mixer').getByRole('button', { name: 'Show range' });
await show.last().click();
await w(500);
const shown = await run(async () => (await import('./js/stage.js')).D.viz);
check('range preview turns on', shown?.n === 1);
await shot('color-point-range');
await show.last().click();
check('range preview turns off', !(await run(async () => (await import('./js/stage.js')).D.viz)));

await P({ points: [] });
await panel('mixer');
await pick('mixer', { pre: 'sat' });
await tap(0.3, 0.08, 0, 60);
p = await recipe();
log(
  'mixer drag',
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => p['sat' + i]),
);
check('drag on the sky lowers blue or aqua', Math.min(p.sat4, p.sat5) < -20 && p.sat0 === 0 && p.sat2 === 0);

// ---- black and white
await P({ sat4: 0, sat5: 0, sat6: 0, mono: true });
await panel('mixer');
await pick('mixer', { pre: 'bw' });
await tap(0.3, 0.08, 0, 60);
p = await recipe();
log(
  'black and white drag',
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => p['bw' + i]),
);
check('drag works in black and white', Math.min(p.bw4, p.bw5) < -20 && p.bw0 === 0 && p.bw2 === 0);
await pg.mouse.move(5, 5);
await P({ bw4: 0, bw5: 0, bw6: 0 });
await shot('color-mono-flat');
await sec('mixer').getByRole('button', { name: 'Auto mix' }).click();
await w(700);
p = await recipe();
log(
  'auto mix',
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => p['bw' + i]),
);
check(
  'auto mix sets the sliders',
  [0, 1, 2, 3, 4, 5, 6, 7].some((i) => p['bw' + i] !== 0),
);
await shot('color-mono-auto');

// ---- grading
await P({ mono: false, ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => ['bw' + i, 0])) });
await panel('grade');
await sec('grade').getByRole('button', { name: 'Highlights' }).click();
const wh = pg.locator('.wh1 canvas');
await wh.scrollIntoViewIfNeeded();
const b = await wh.boundingBox();
const cx = b.x + b.width / 2,
  cy = b.y + b.height / 2;
await pg.mouse.move(cx + 4, cy);
await pg.mouse.down();
check('touching the handle does not move it', (await recipe()).ghS === 0);
await pg.mouse.move(cx + b.width * 0.2, cy + 3, { steps: 4 });
await pg.mouse.up();
p = await recipe();
log('highlight wheel', p.ghH, p.ghS);
check('dragging the wheel adds color', p.ghS > 30);
await pg.mouse.move(cx, b.y + b.height * 0.04);
await pg.mouse.down();
await pg.mouse.up();
const p2 = await recipe();
check('the ring changes hue and keeps saturation', p2.ghS === p.ghS && p2.ghH !== p.ghH);
await wh.focus();
await pg.keyboard.press('ArrowUp');
check('arrow keys work on the wheel', (await recipe()).ghS === p.ghS + 1);
await shot('color-grade');
await sec('grade').getByRole('button', { name: 'Show range' }).click();
await w(400);
await shot('color-grade-range');

// ---- the same tools inside a mask
await mask('sky');
await pick('point');
await tap(0.3, 0.08);
check('point color works in a mask', (await run(async () => (await import('./js/stage.js')).D.mask.p.points.length)) === 1);

// ---- pushing a JPEG sky keeps it smooth, and older edits keep their old look
const rough = (v) =>
  run(async (v) => {
    const { engine } = await import('./js/core.js');
    const { D } = await import('./js/stage.js');
    const { defaults } = await import('./js/params.js');
    const { encS } = await import('./js/engine.js');
    const W = 200,
      f = engine().floats(D.s, { ...defaults(), lum5: -100, sat5: 60, mixV: v }, W, W, { view: [0.7, 0.08, W / 3200, W / 2134], out: 2 });
    const y = Array.from({ length: W * W }, (_, i) => encS(0.2126 * f[i * 4] + 0.7152 * f[i * 4 + 1] + 0.0722 * f[i * 4 + 2]));
    let e = 0;
    for (let j = 5; j < W - 5; j += 2)
      for (let i = 5; i < W - 5; i += 2) {
        let m = 0;
        for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) m += y[(j + b) * W + i + a] / 81;
        e += (y[j * W + i] - m) ** 2;
      }
    return Math.sqrt(e);
  }, v);
const [r1, r2] = [await rough(1), await rough(2)];
log('sky roughness, old and new mixer', r1, r2);
check('a pushed sky stays smooth', r2 < r1 * 0.6);
const versions = await run(async () => {
  const { complete } = await import('./js/params.js');
  return [complete({ sat5: 40 }).mixV, complete({ exposure: 1 }).mixV, complete({ points: [{ lab: [0.5, 0, 0], s: 9 }] }).mixV];
});
check('older mixer edits keep the old math', versions.join() === '1,2,1');
