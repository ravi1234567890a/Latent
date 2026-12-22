// Lens blur: a sharp subject stays clean, points of light become even discs, and tiles match the whole.
const r = await ev(async () => {
  const { engine } = await import('./js/core.js'),
    { defaults } = await import('./js/params.js'),
    E = engine(),
    W = 1600,
    H = 1000;
  const run = (paint, depth, o = {}, view) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    paint(c.getContext('2d'));
    const s = E.addSource('lb-test', c, W, H),
      z = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) z[y * W + x] = depth(x, y);
    E.setBitmap(s, 'depth', z, W, H);
    const p = { ...defaults(), lbAmount: 100, lbFocus: 50, lbRange: 10, lbBoost: 0, ...o },
      d = view ? E.pixels(s, p, W * view[2], H * view[3], { view, snap: true }) : E.pixels(s, p, W, H);
    E.dropSource('lb-test');
    return d;
  };
  const at = (d, x, y, c = 0) => d.data[(y * d.width + x) * 4 + c],
    fill = (x, c, ...r) => ((x.fillStyle = c), x.fillRect(...r));
  // red subject in focus on the left, blue background far behind
  const scene = (x) => (fill(x, '#00f', 0, 0, W, H), fill(x, '#f00', 0, 0, 800, H)),
    a = run(scene, (x) => (x < 800 ? 128 : 0));
  let bleed = 0,
    dull = 255;
  for (let x = 806; x < 860; x++) bleed = Math.max(bleed, at(a, x, 500));
  for (let x = 740; x < 795; x++) dull = Math.min(dull, at(a, x, 500));
  // the same with the red in front: it must spread over the sharp blue
  const b = run(scene, (x) => (x < 800 ? 255 : 128)),
    spread = [806, 816, 826, 836, 880].map((x) => at(b, x, 500));
  // one light far behind
  const dot = (x) => (fill(x, '#000', 0, 0, W, H), fill(x, '#fff', 796, 496, 8, 8)),
    c = run(dot, () => 0),
    vals = [];
  for (let y = -26; y <= 26; y += 2) for (let x = -26; x <= 26; x += 2) if (Math.hypot(x, y) < 26) vals.push(at(c, 800 + x, 500 + y));
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length,
    rough = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length) / mean;
  // tiles
  const { lib } = await import('./js/store.js'),
    { renderCanvas } = await import('./js/core.js'),
    ph = await renderCanvas(lib.photos.get('s-forest-fern'), 1600),
    draw = (x) => x.drawImage(ph, 0, 0, W, H),
    dep = (x, y) => (x + y) / 11,
    all = run(draw, dep),
    part = run(draw, dep, {}, [0.25, 0.25, 0.5, 0.5]);
  let worst = 0,
    sum = 0,
    n = 0;
  for (let y = 0; y < 500; y += 3)
    for (let x = 0; x < 800; x += 3) {
      const d = Math.abs(at(part, x, y, 1) - at(all, x + 400, y + 250, 1));
      worst = Math.max(worst, d);
      sum += d;
      n++;
    }
  // painted sharp
  const line = [
      {
        r: 0.08,
        soft: 20,
        flow: 100,
        erase: true,
        auto: false,
        pts: [
          [0.2, 0.5],
          [0.8, 0.5],
        ],
      },
    ],
    grid = (x) => {
      fill(x, '#888', 0, 0, W, H);
      for (let i = 0; i < W; i += 8) fill(x, '#fff', i, 0, 4, H);
    },
    k = run(grid, () => 0, { lbPaint: line }),
    crisp = (y) => Math.abs(at(k, 802, y) - at(k, 806, y));
  return {
    bleed,
    dull,
    spread,
    mean: +mean.toFixed(1),
    rough: +rough.toFixed(3),
    worst,
    avg: +(sum / n).toFixed(2),
    paint: [crisp(500), crisp(100)],
  };
});
log(r);
check('a sharp subject does not smear into the background', r.bleed < 25 && r.dull > 243);
check(
  'a blurred foreground spreads over what is behind it',
  r.spread[0] > 60 && r.spread[4] < 20 && r.spread.every((v, i, a) => !i || v <= a[i - 1] + 2),
);
check('lights become even discs', r.mean > 8 && r.rough < 0.15);
check('a zoomed part matches the whole photo', r.avg < 1.5);
check('painting keeps a part sharp', r.paint[0] > 80 && r.paint[1] < 8);
await open('s-colorado-sign');
await P({ lbAmount: 70 });
await shot('lens-blur');
await ev(async () => {
  const { D } = await import('./js/stage.js'),
    P = await import('./js/panels.js');
  D.sec = 'blur';
  P.setTool('edit');
  P.build();
  document.querySelector('.sec[data-s=blur]:not(.open) .t')?.click();
});
await w(400);
await pg.locator('label', { hasText: 'Show depth' }).first().click();
await busy();
await w(600);
await shot('lens-depth');
await pg.locator('label', { hasText: 'Show depth' }).first().click();
await pg.locator('button', { hasText: 'Paint blur' }).first().click();
await busy();
await w(300);
await shot('lens-brush');
const box = await ev(async () => {
  const r = document.querySelector('svg.ov').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height * 0.4];
});
await pg.mouse.move(...box);
await pg.mouse.down();
await pg.mouse.move(box[0] + 50, box[1] + 10, { steps: 5 });
await pg.mouse.up();
await w(700);
const n = await ev(async () => (await import('./js/stage.js')).D.rec.p.lbPaint.length);
check('the brush paints on the photo', n === 1);
await shot('lens-painted');
