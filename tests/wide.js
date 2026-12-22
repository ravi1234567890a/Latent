// Imports Display P3 pictures and checks that colors outside sRGB survive opening, editing and exporting.
//   node tests/run.mjs tests/wide.js [390 800]
const fs = require('fs'),
  path = require('path'),
  out = path.join(process.cwd(), 'tests/out');
const patches = [
  [255, 0, 0],
  [0, 255, 0],
  [200, 60, 40],
  [128, 128, 128],
];
const made = await ev(async (patches) => {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 400;
  const x = c.getContext('2d', { colorSpace: 'display-p3' });
  patches.forEach((p, i) => {
    x.fillStyle = `color(display-p3 ${p.map((v) => v / 255).join(' ')})`;
    x.fillRect(i * 200, 0, 200, 400);
  });
  const got = [];
  for (const t of ['png', 'jpeg', 'webp']) {
    const b = await new Promise((r) => c.toBlob(r, 'image/' + t, 1));
    got.push([t, btoa(Array.from(new Uint8Array(await b.arrayBuffer()), (v) => String.fromCharCode(v)).join(''))]);
  }
  return got;
}, patches);
const files = made.map(([t, b]) => {
  const p = path.join(out, 'p3-patches.' + t);
  fs.writeFileSync(p, Buffer.from(b, 'base64'));
  return p;
});
for (const r of await imp(files)) {
  await open(r[0]);
  const v = await ev(async () => {
    const { D } = await import('./js/stage.js'),
      { engine } = await import('./js/core.js'),
      { effective } = await import('./js/params.js'),
      { fullCanvas } = await import('./js/export.js');
    const c = await fullCanvas(D.s, effective(D.rec.p), 800, 400, 'p3'),
      d = c.getContext('2d').getImageData(0, 0, 800, 400).data;
    return {
      name: D.rec.name,
      wide: D.s.wide,
      rv: D.rec.rv,
      px: [0, 1, 2, 3].map((i) => [...d.slice((200 * 800 + i * 200 + 100) * 4, (200 * 800 + i * 200 + 100) * 4 + 3)]),
    };
  });
  log(v);
  check(v.name + ' opens as wide color', v.wide && v.rv === 3);
  check(
    v.name + ' exports the same colors',
    v.px.every((p, i) => p.every((c, k) => Math.abs(c - patches[i][k]) <= 4)),
  );
}
// The same through a 16-bit TIFF in Display P3 and back.
const back = await ev(async () => {
  const { D } = await import('./js/stage.js'),
    { exportOne, EXPORT_DEF } = await import('./js/export.js'),
    { decode } = await import('./js/decode.js');
  const [[name, blob]] = await exportOne(D.rec, { ...EXPORT_DEF, fmt: 'tiff', space: 'p3', size: 'full' }),
    d = await decode(blob, name);
  const { engine } = await import('./js/core.js'),
    { defaults } = await import('./js/params.js'),
    s = engine().addSource('back', d.img, d.w, d.h, { wide: d.wide }),
    px = engine().pixels(s, defaults(), 800, 400, { out: 1 }).data;
  engine().dropSource('back');
  return { wide: d.wide, px: [0, 1, 2, 3].map((i) => [...px.slice((200 * 800 + i * 200 + 100) * 4, (200 * 800 + i * 200 + 100) * 4 + 3)]) };
});
log(back);
check(
  'a 16-bit Display P3 TIFF comes back the same',
  back.wide && back.px.every((p, i) => p.every((c, k) => Math.abs(c - patches[i][k]) <= 4)),
);
await shot('wide');
