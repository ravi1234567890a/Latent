// Sharpening, noise and enlarging. AI denoise is slow here because the test browser draws on the processor.
//   PART=denoise|heal|tools node tests/run.mjs tests/detail.js     (no PART runs all three)
const part = process.env.PART;
// Import a small crop of a sample photo with noise added, and keep the clean one to compare with.
const noisy = async () => {
  const url = await ev(async () => {
    const im = new Image();
    im.src = 'photos/colorado-sign.jpg';
    await im.decode();
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 240;
    const x = c.getContext('2d');
    x.drawImage(im, 900, 800, 1280, 960, 0, 0, 320, 240);
    const d = x.getImageData(0, 0, 320, 240);
    window.clean = d.data.slice();
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < d.data.length; i++) if (i % 4 < 3) d.data[i] += (r() + r() + r() + r() - 2) * 30;
    x.putImageData(d, 0, 0);
    return c.toDataURL('image/png');
  });
  const l = await imp([{ name: 'noisy.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1], 'base64') }]);
  await open(l[0][0]);
};
const error = (p) =>
  ev(async (p) => {
    const { renderCanvas } = await import('./js/core.js');
    const { D } = await import('./js/stage.js');
    const c = await renderCanvas(D.rec, 4000, { p: { ...D.rec.p, ...p } });
    const d = c.getContext('2d').getImageData(0, 0, 320, 240).data;
    let e = 0;
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) e += (d[i] - window.clean[i]) ** 2;
    return Math.sqrt(e / 230400);
  }, p);
const done = () => pg.waitForFunction(() => !document.querySelector('.job'), null, { timeout: 90000 });

if (!part || part === 'denoise') {
  await noisy();
  const a = await error({});
  const old = Math.min(await error({ nr: 50, cnr: 50 }), await error({ nr: 100, cnr: 100 }));
  await ev(async () => (await import('./js/panels.js')).setTool('edit'));
  await P({ dn: 80 });
  await done();
  const b = await error({});
  // Compare both at their best. The fast sliders get their better of 50 and 100. AI denoise at Amount 80
  // keeps a fifth of the fine grain on purpose (the Amount only blends the clean copy back with the original),
  // so 80 alone is not its best, and on this crop it came out level with the sliders (5.44 against 5.40).
  // At 90 it was 5.17. The margin is small, so a failure here is worth a look at the denoise model itself.
  const best = Math.min(b, await error({ dn: 90 }), await error({ dn: 100 }));
  log('error against the clean photo: noisy', a, 'fast', old, 'AI at 80', b, 'AI at its best', best);
  check('AI denoise removes most of the noise', b < a * 0.5);
  check('AI denoise beats the fast sliders', best < old);
  check(
    'the amount can be changed without computing again',
    await ev(async () => (await import('./js/stage.js')).D.s.dn && !document.querySelector('.job')),
  );
  await pg
    .locator('[data-k=dn]')
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await w(300);
  await shot('detail-denoise-' + pg.viewportSize().width);
}
if (!part || part === 'heal') {
  await noisy();
  await P({ dn: 100 });
  await done();
  const px = () =>
    ev(async () => {
      const { renderCanvas } = await import('./js/core.js');
      const { D } = await import('./js/stage.js');
      return [...(await renderCanvas(D.rec, 4000)).getContext('2d').getImageData(48, 132, 1, 1).data].slice(0, 3);
    });
  const a = await px();
  await P({ heals: [{ id: 'h1', mode: 'clone', pts: [[0.15, 0.55]], r: 0.04, feather: 0, opacity: 100, dx: 0.45, dy: 0 }] });
  await done();
  const b = await px();
  log('retouched pixel', a, b);
  check('retouching shows through AI denoise', Math.abs(a[2] - b[2]) > 40);
}
if (!part || part === 'tools') {
  await open('s-geodesic-panels');
  const out = await ev(async () => {
    const { engine } = await import('./js/core.js');
    const { D } = await import('./js/stage.js');
    const { complete, effective } = await import('./js/params.js');
    const E = engine();
    const view = [0.4, 0.4, 256 / D.s.w, 256 / D.s.h];
    const r = (p, o) => E.pixels(D.s, effective(complete(p)), 256, 256, { view, ...o }).data;
    const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    const base = r({});
    const all = { type: 'all', op: 'add' };
    const mask = (q) => ({
      masks: [{ id: 'm' + JSON.stringify(q), on: true, opacity: 100, comps: [all], p: { ...complete({}), masks: [], ...q } }],
    });
    const grey = r({ moire: 100 });
    let sat = [0, 0];
    for (let i = 0; i < grey.length; i += 4)
      [base, grey].forEach((d, k) => (sat[k] += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])));
    const o = {};
    for (const [k, p] of Object.entries({
      sharp: { sharp: 80 },
      texture: { texture: 60 },
      soft: { texture: -60 },
      dehaze: { dehaze: 60 },
      maskNoise: mask({ nr: 80 }),
      maskMoire: mask({ moire: 100 }),
    }))
      o[k] = diff(base, r(p));
    o.edges = diff(base, r({ sharp: 50, sharpM: 50 }, { edges: true }));
    o.legacy = complete({ orient: 0, sharp: 50 }).dv;
    o.fresh = complete({}).dv;
    o.sat = sat[1] / sat[0];
    return o;
  });
  log(out);
  for (const k of ['sharp', 'texture', 'soft', 'dehaze', 'maskNoise', 'maskMoire', 'edges']) check(k + ' changes the photo', out[k] > 0.1);
  check('moiré removal keeps real color', out.sat > 0.93);
  check('older edits keep the older detail tools', out.legacy === 1 && out.fresh === 2);
  const up = await ev(async () => {
    const { upscale } = await import('./js/detail-enlarge.js');
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 40;
    const x = c.getContext('2d');
    x.fillStyle = '#c33';
    x.fillRect(0, 0, 48, 40);
    x.fillStyle = '#fff';
    x.fillRect(12, 0, 12, 40);
    const o = await upscale(c, 2);
    const at = (a, b) => [...o.getContext('2d').getImageData(a, b, 1, 1).data];
    return [o.width, o.height, at(36, 40), at(80, 40)];
  });
  log('enlarged', up);
  check('enlarging keeps size and color', up[0] === 96 && up[1] === 80 && up[2][1] > 235 && Math.abs(up[3][0] - 204) < 16);
}
