// Portrait sliders on a photo with a face: PHOTO=/path/to/portrait.jpg node tests/run.mjs tests/portrait.js 390 800
if (!process.env.PHOTO) throw new Error('Set PHOTO to a picture with a face. None is kept in the repository.');
const r = await imp([process.env.PHOTO]);
await open(r[0][0]);
await ev(async () => (await import('./js/panels.js')).setTool('retouch'));
await pg.getByRole('button', { name: 'Portrait', exact: true }).click();
await w(500);
await busy();
// Mean change inside and outside the first face, 0..255.
const look = () =>
  ev(async () => {
    const { D } = await import('./js/stage.js');
    const { engine } = await import('./js/core.js');
    const { defaults } = await import('./js/params.js');
    const s = D.s,
      W = 600,
      H = Math.round((600 * s.h) / s.w),
      d = engine().pixels(s, { ...defaults(), lensOn: false }, W, H).data,
      b = D.retouch.faces[0].box,
      old = window.before;
    window.before = d;
    if (!old) return null;
    const t = { in: 0, out: 0, ni: 0, no: 0 };
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4,
          e = Math.abs(d[i] - old[i]) + Math.abs(d[i + 1] - old[i + 1]) + Math.abs(d[i + 2] - old[i + 2]),
          inside = x / W > b[0] && x / W < b[0] + b[2] && y / H > b[1] && y / H < b[1] + b[3],
          far = x / W < b[0] - b[2] * 0.5 || x / W > b[0] + b[2] * 1.5;
        if (inside) ((t.in += e), t.ni++);
        else if (far) ((t.out += e), t.no++);
      }
    return [t.in / t.ni, t.out / (t.no || 1)];
  });
const heals = () => ev(async () => (await import('./js/stage.js')).D.rec.p.heals.length);
await look();
await pg.getByRole('button', { name: 'Natural polish' }).click();
await pg.getByRole('button', { name: 'Reset', exact: true }).waitFor();
const [face, rest] = await look();
log('change in the face', face, 'elsewhere', rest);
check('the face changes', face > 1);
check('the rest of the photo does not', rest < 0.01);
await shot('portrait');
await pg.getByRole('button', { name: 'Reset', exact: true }).click();
await pg.getByRole('button', { name: 'Reset', exact: true }).waitFor({ state: 'detached' });
check('Reset leaves nothing behind', (await heals()) === 0);
check('Reset brings the photo back', (await look())[0] > 1);
