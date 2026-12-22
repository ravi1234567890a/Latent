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
  await pg.waitForFunction(() => /[1-9]\d* of/.test(document.querySelector('.job')?.textContent || ''), null, { timeout: 60000, polling: 20 });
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
