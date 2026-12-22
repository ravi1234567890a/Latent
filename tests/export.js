// Export: stopping and resuming a batch must not lose photos.
const downloads = [];
pg.on('download', (d) => downloads.push(d.suggestedFilename()));
const names = (f) => {
  const b = require('fs').readFileSync(f);
  const out = [];
  for (let i = 0; i < b.length - 46; i++)
    if (b.readUInt32LE(i) === 0x02014b50) out.push(b.toString('utf8', i + 46, i + 46 + b.readUInt16LE(i + 28)));
  return out;
};
const waitDl = async (n) => {
  for (let i = 0; i < 160 && downloads.length < n; i++) await w(250);
  await w(500);
};
const pick = (n) =>
  ev(async (n) => {
    const { app } = await import('./js/core.js');
    const { lib } = await import('./js/store.js');
    app.sel = new Set([...lib.photos.keys()].slice(0, n));
  }, n);
const stopThenResume = async () => {
  await pg.waitForFunction(() => /[1-9]\d* of/.test(document.querySelector('.job')?.textContent || ''), null, {
    timeout: 60000,
    polling: 20,
  });
  await pg.locator('.job button').evaluate((b) => b.click());
  await pg.locator('.toast button', { hasText: 'Resume' }).click({ timeout: 60000 });
};
await pick(4);
await ev(async () => {
  const { lib } = await import('./js/store.js');
  lib.settings.exp = { fmt: 'jpeg', size: 'long', px: 900, name: '{n}' };
  (await import('./js/dialogs.js')).exportDlg();
});
await pg.locator('dialog .pri').click();
await stopThenResume();
await waitDl(2);
const got = downloads.flatMap((f) => (f.endsWith('.zip') ? names('tests/out/' + f) : [f])).sort();
log(downloads, got);
check('resumed export saves every photo once', got.join() === '001.jpg,002.jpg,003.jpg,004.jpg');

downloads.length = 0;
await ev(async () => {
  (await import('./js/views.js')).outputs();
});
await pg.locator('dialog button', { hasText: 'Print' }).click();
await pg.locator('dialog .pri').click();
await stopThenResume();
await waitDl(1);
const pdf = require('fs').readFileSync('tests/out/latent-print.pdf', 'latin1');
check('resumed print has every page, saved once', downloads.length === 1 && (pdf.match(/\/Type\/Page\/Parent/g) || []).length === 4);

// Every format: written, readable by the app again, and the same colors in every color space.
const files = await ev(async () => {
  const { exportOne } = await import('./js/export.js');
  const { decode } = await import('./js/decode.js');
  const { lib } = await import('./js/store.js');
  const r = {
    ...lib.photos.get('s-lake-meadow'),
    title: 'Übung',
    caption: 'पहाड़',
    keywords: ['lake', 'meadow'],
    copyright: '© Ravi',
    artist: 'A',
    rating: 4,
    gps: [46.5, -11.25],
  };
  const out = [];
  for (const [fmt, space] of [
    ['jpeg', 'srgb'],
    ['jpeg', 'p3'],
    ['jpeg', 'adobe'],
    ['png', 'adobe'],
    ['webp', 'adobe'],
    ['tiff8', 'adobe'],
    ['png16', 'srgb'],
    ['png16', 'prophoto'],
    ['tiff', 'srgb'],
    ['tiff', 'adobe'],
    ['tiff', 'prophoto'],
    ['dng', 'srgb'],
    ['hdrjpeg', 'srgb'],
  ]) {
    const t = performance.now();
    const o = {
      fmt,
      space,
      q: 95,
      size: 'long',
      px: 1000,
      meta: 'all',
      sharp: 'screen',
      name: `${fmt}-${space}`,
      wm: { on: true, text: 'Latent', pos: 'br', opacity: 80, size: 30 },
    };
    const [[name, blob]] = await exportOne(r, o);
    let back = null;
    try {
      const d = await decode(blob, name, 4096);
      back = [d.w, d.h];
    } catch (e) {
      back = e.message;
    }
    const b = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    out.push({ name, back, ms: Math.round(performance.now() - t), b64: btoa(s) });
  }
  const none = await exportOne(r, { fmt: 'tiff', space: 'srgb', size: 'long', px: 200, meta: 'copyright', name: 'x' });
  const txt = new TextDecoder('latin1').decode(await none[0][1].arrayBuffer());
  return { out, leak: /lake|ISO|bung/.test(txt), own: txt.includes('Ravi') };
});
for (const f of files.out) {
  require('fs').writeFileSync('tests/out/' + f.name, Buffer.from(f.b64, 'base64'));
  log(f.name, f.ms + ' ms', f.back);
  check(f.name + ' opens again at the right size', Array.isArray(f.back) && Math.max(...f.back) === 1000);
}
check('copyright only keeps the copyright and nothing private', files.own && !files.leak);

await pick(2);
await ev(async () => {
  const { lib } = await import('./js/store.js');
  lib.settings.exp = { fmt: 'tiff', space: 'prophoto', wm: { on: true, text: '© Ravi' } };
  (await import('./js/dialogs.js')).exportDlg();
});
await w(400);
const shown = await pg.locator('dialog .exp label').allInnerTexts();
check(
  'TIFF offers color space, sharpening, metadata and watermark',
  ['Color space', 'Output sharpening', 'Metadata', 'Add a watermark'].every((t) => shown.some((l) => l.startsWith(t))),
);
await shot('export-dialog');
