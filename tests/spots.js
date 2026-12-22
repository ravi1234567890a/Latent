// Dust finding and view, red eyes and pet eyes, on a drawn picture where the right answer is known.
const fs = await import('fs');
const DUST = [
  [200, 150, 8],
  [500, 260, 12],
  [820, 120, 6],
  [1100, 300, 16],
  [1350, 180, 9],
];
const url = await ev((dust) => {
  const c = document.createElement('canvas');
  c.width = 1500;
  c.height = 1000;
  const x = c.getContext('2d'),
    g = x.createLinearGradient(0, 0, 0, 1000);
  g.addColorStop(0, '#6f9fd0');
  g.addColorStop(1, '#d8c0a8');
  x.fillStyle = g;
  x.fillRect(0, 0, 1500, 1000);
  for (const [u, v, r] of dust) {
    const f = x.createRadialGradient(u, v, r * 0.6, u, v, r * 1.2);
    f.addColorStop(0, 'rgba(40,50,60,.16)');
    f.addColorStop(1, 'rgba(40,50,60,0)');
    x.fillStyle = f;
    x.fillRect(u - 40, v - 40, 80, 80);
  }
  for (const [u, col] of [
    [450, '#d02530'],
    [1050, '#bff5aa'],
  ]) {
    for (const [r, k] of [
      [60, '#5a4028'],
      [30, col],
    ]) {
      x.fillStyle = k;
      x.beginPath();
      x.arc(u, 700, r, 0, 7);
      x.fill();
    }
  }
  return c.toDataURL('image/png');
}, DUST);
fs.writeFileSync('tests/out/spots.png', Buffer.from(url.split(',')[1], 'base64'));
const r = await imp(['tests/out/spots.png']);
await open(r[0][0]);
await ev(async () => (await import('./js/panels.js')).setTool('retouch'));
const heals = () => ev(async () => (await import('./js/stage.js')).D.rec.p.heals);
const pixel = (u, v) =>
  ev(
    async ([u, v]) => {
      const { D } = await import('./js/stage.js'),
        { engine } = await import('./js/core.js'),
        { defaults } = await import('./js/params.js'),
        d = engine().pixels(D.s, { ...defaults(), lensOn: false }, 1500, 1000).data;
      return [...d.slice((v * 1500 + u) * 4, (v * 1500 + u) * 4 + 3)];
    },
    [u, v],
  );
const tap = async (u, v) => {
  const q = await ev(
    async ([a, b]) => {
      const { G } = await import('./js/stage.js'),
        r = document.querySelector('.wrap').getBoundingClientRect(),
        [x, y] = G.m.toOut(a, b);
      return [r.left + G.x + x * G.dw, r.top + G.y + y * G.dh];
    },
    [u / 1500, v / 1000],
  );
  await pg.mouse.click(...q);
  await w(400);
  await busy();
  await w(400);
};
const view = () => ev(() => document.querySelector('canvas.before').hidden);
await pg.getByRole('button', { name: 'Show dust view' }).click();
await w(800);
check('dust view is shown', !(await view()));
await shot('dust-view');
await pg.getByRole('button', { name: 'Hide dust view' }).click();
await w(400);
check('dust view is hidden again', await view());

await pg.getByRole('button', { name: 'Red eye', exact: true }).click();
await tap(456, 694); // a little off the middle
let c = await pixel(450, 706);
log('red pupil', c);
check('red pupil turns dark and neutral', Math.max(...c) < 60 && Math.max(...c) - Math.min(...c) < 20);
await pg.getByRole('button', { name: 'Pet', exact: true }).click();
await tap(1056, 706);
c = await pixel(1050, 715);
log('pet pupil', c);
check('pet pupil turns dark', Math.max(...c) < 60);
c = await pixel(1050, 750);
check('the iris around it stays', Math.abs(c[0] - 0x5a) < 12 && Math.abs(c[2] - 0x28) < 12);

const n = (await heals()).length;
await pg.getByRole('button', { name: 'Dust spots' }).click();
await w(800);
await busy();
await w(500);
const f = (await heals()).slice(n),
  hit = DUST.filter(([u, v, r]) => f.some((q) => Math.hypot(q.pts[0][0] * 1500 - u, q.pts[0][1] * 1000 - v) < r));
log('dust found', hit.length, 'of', DUST.length, 'false', f.length - hit.length);
check('all dust is found, and nothing else', hit.length === DUST.length && f.length === DUST.length);
