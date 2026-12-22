// Titles: every template draws, moves in, settles, leaves, and can be added and restyled in the editor.
// Run: serve the repository root on port 8123, then  node video/tests/titles.mjs [folder for pictures]
import { createRequire } from 'module';
import { execSync } from 'child_process';
import assert from 'assert';
const root = execSync('npm root -g').toString().trim(),
  { chromium } = createRequire(root + '/')('playwright');
const out = process.argv[2],
  url = process.env.URL || 'http://localhost:8123/video/index.html';
const b = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
for (const phone of [false, true]) {
  const p = await b.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone,
    isMobile: phone,
  });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('response', r => r.status() >= 400 && !r.url().includes('favicon') && errs.push(r.url()));
  await p.goto(url);
  await p.waitForFunction(() => window.latentVideo?.panels && window.latentVideo.T, null, { timeout: 60000 });
  await p.waitForTimeout(1500);
  if (!phone) {
    const r = await p.evaluate(async () => {
      const t = await import('./js/text.js'),
        c = Object.assign(document.createElement('canvas'), { width: 480, height: 270 }),
        x = c.getContext('2d', { willReadFrequently: true }),
        q = { w: 1920, h: 1080, fps: 30 },
        ink = lt => {
          t.drawTitle(x, x.clip_, lt, q, 0.25);
          let n = 0;
          const d = x.getImageData(0, 0, 480, 270).data;
          for (let i = 3; i < d.length; i += 4) n += d[i] > 8;
          return n;
        },
        res = [];
      for (const T of t.TITLES) {
        x.clip_ = { d: 150, text: T[1] };
        const full = { ...t.TITLE, ...T[1] };
        res.push([T[0], ink(0), ink(2.5), ink(4.99), t.titleStill(full, 2.6, 5)]);
        // a title that says it is still must look the same a moment later
        if (t.titleStill(full, 2.6, 5)) {
          ink(2.6);
          const a = c.toDataURL();
          ink(2.9);
          if (a !== c.toDataURL()) res.push(['MOVES ' + T[0], 0, 0, 0]);
        }
      }
      return res;
    });
    for (const [n, , mid] of r) assert(mid > 20, 'nothing drawn: ' + n);
    console.log(r.length, 'templates draw');
  }
  await p.getByText('Open the finished demo').click();
  await p.waitForTimeout(4000);
  // the gallery
  await p.evaluate(() => {
    const A = window.latentVideo;
    A.panels.show('titles');
  });
  await p.waitForTimeout(1200);
  const n = await p.locator('.reels .card').count();
  assert(n >= 30, 'cards: ' + n);
  if (out) await p.screenshot({ path: `${out}/titles-${phone ? 'phone' : 'desk'}.png` });
  const add = await p.evaluate(async () => {
    const A = window.latentVideo,
      n = A.q.clips.length,
      t = await import('./js/text.js');
    A.panels.addTitle(t.TITLES.findIndex(x => x[0] === 'Letter drop'));
    const c = A.sel[0];
    return [A.q.clips.length - n, c.text.unit, c.text.anim];
  });
  assert.deepEqual(add, [1, 'char', 'bounceInDown']);
  await p.waitForTimeout(500);
  if (out) await p.screenshot({ path: `${out}/added-${phone ? 'phone' : 'desk'}.png` });
  assert.deepEqual(errs, []);
  await p.close();
}
await b.close();
console.log('ok');
