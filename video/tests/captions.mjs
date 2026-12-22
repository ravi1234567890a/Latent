// Captions: limits, timing after corrections, split and join, styles, and the Captions tab at desktop and phone size.
// Run: serve the repository root on port 8123, then  node video/tests/captions.mjs [folder for pictures]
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
const run = async phone => {
  const p = await b.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone,
    isMobile: phone,
  });
  const errs = [];
  p.on('pageerror', e => errs.push(e.stack));
  p.on('response', r => r.status() >= 400 && !r.url().includes('favicon') && errs.push(r.url()));
  const shot = n => out && p.screenshot({ path: `${out}/cap-${n}-${phone ? 'phone' : 'desk'}.png` });
  await p.goto(url);
  await p.waitForFunction(() => window.latentVideo?.panels && window.latentVideo.T, null, { timeout: 60000 });
  await p.getByText('Open the finished demo').click();
  await p.waitForTimeout(3500);
  if (!phone) {
    const r = await p.evaluate(async () => {
      const C = await import('./js/captions.js'),
        T = await import('./js/text.js'),
        M = await import('./js/model.js'),
        words = M.spreadWords(
          'So we went to the the station um early that morning, and nobody was there. Extraordinarily quiet it was',
          0,
          9,
        ),
        R = {};
      R.over = [];
      for (const max of [4, 8, 15, 28, 60])
        for (const maxw of [0, 1, 3])
          for (const g of C.group(words, { max, maxw }))
            if (g.words.length > 1 && (g.text.length > max || (maxw && g.words.length > maxw))) R.over.push(g.text);
      R.all = C.group(words, { max: 15 }).map(g => g.text).join(' ') === words.map(w => w.w).join(' ');
      R.rep = C.repeats(words).length;
      const mk = () => ({ id: 'a', s: 1, e: 5, text: 'one two tree four', words: M.spreadWords('one two tree four', 1, 5) });
      const i = mk(),
        t0 = i.words.map(w => w.s);
      C.retext(i, 'one two three four');
      R.typo = i.words.every((w, n) => w.s === t0[n]) && i.text === 'one two three four';
      const j = mk();
      C.retext(j, 'one two and tree four');
      R.ins = j.words.length === 5 && j.words.at(-1).s === t0[3] && j.words.every((w, n) => !n || w.s >= j.words[n - 1].s - 1e-9);
      const l = [mk()],
        s = C.splitAt(l, l[0], 2);
      R.split = [l[0].text, s.text, l[0].e <= s.s];
      C.join(l, l[0], l[1]);
      R.join = [l.length, l[0].text];
      R.vtt = C.wordVTT([mk()]).includes('one <00:00:0');
      // every style draws, in both shapes, and never leaves the picture
      R.bad = [];
      const cv = document.createElement('canvas'),
        x = cv.getContext('2d', { willReadFrequently: true });
      for (const [w, h] of [[480, 270], [270, 480]])
        for (const [n, st] of T.CAPSTYLES) {
          cv.width = w;
          cv.height = h;
          const text = 'Extraordinarily long captions with many many words that would never fit on two lines at all',
            it = { s: 0, e: 4, text, words: M.spreadWords(text, 0, 4) };
          T.drawCaption(x, { w: w * 4, h: h * 4, caps: { style: { ...st, y: 50 } } }, it, 2, w, h);
          const d = x.getImageData(0, 0, w, h).data;
          let ink = 0,
            edge = 0;
          for (let k = 3; k < d.length; k += 4)
            if (d[k] > 40) {
              ink++;
              const X = ((k - 3) / 4) % w;
              if (X < 2 || X > w - 3) edge++;
            }
          if (ink < 50 || edge) R.bad.push([n, w, ink, edge]);
        }
      return R;
    });
    assert.deepEqual(r.over, []);
    assert(r.all && r.typo && r.ins && r.vtt, JSON.stringify(r));
    assert.equal(r.rep, 1);
    assert.deepEqual(r.split, ['one two', 'tree four', true]);
    assert.deepEqual(r.join, [1, 'one two tree four']);
    assert.deepEqual(r.bad, []);
  }
  // the tab itself
  await p.evaluate(async () => {
    const A = window.latentVideo,
      M = await import('./js/model.js'),
      C = await import('./js/captions.js'),
      w = M.spreadWords('Good morning um the the forest is awake and nobody told the rabit about it', 0.5, 9);
    w.find(o => o.w === 'rabit').c = 0.3;
    A.edit('Test captions', () => {
      A.q.caps.items = C.group(w, {});
      A.q.caps.on = true;
    });
    A.seek(60);
    A.panels.show('captions');
  });
  await p.waitForTimeout(700);
  await shot('list');
  const T = p.locator('.cap textarea'),
    n0 = await T.count();
  await T.first().click();
  await T.first().evaluate(e => e.setSelectionRange(5, 5));
  await p.keyboard.press('Enter');
  await p.waitForTimeout(400);
  assert.equal(await T.count(), n0 + 1);
  assert.equal(await T.first().inputValue(), 'Good morning'.slice(0, 4));
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(400);
  assert.equal(await T.count(), n0);
  await p.getByLabel('Find in captions').fill('rabit');
  await p.getByLabel('Replace with').fill('rabbit');
  await p.getByRole('button', { name: 'Replace 1' }).click();
  await p.waitForTimeout(500);
  const text = () => p.evaluate(() => window.latentVideo.q.caps.items.map(i => i.text).join(' '));
  assert((await text()).includes('the rabbit about'));
  assert.equal(await p.getByText('unsure word').count(), 0);
  await p.getByRole('button', { name: 'Edit by text' }).click();
  await p.waitForTimeout(400);
  const len = () => p.evaluate(() => Math.max(...window.latentVideo.q.clips.map(c => c.s + c.d)));
  const L0 = await len();
  await p.getByRole('button', { name: 'Remove 1 repeated word' }).click();
  await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Remove 1 filler word' }).click();
  await p.waitForTimeout(400);
  assert(!/ um | the the /.test(await text()), await text());
  assert((await len()) < L0);
  const W = p.locator('.words [data-n]');
  await W.nth(2).click();
  await W.nth(3).click();
  await shot('words');
  assert(await p.getByRole('button', { name: 'Cut 2 words' }).isVisible());
  await p.getByRole('button', { name: 'Highlight', exact: true }).click();
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.words .hl').count(), 2);
  await p.getByRole('button', { name: 'Style', exact: true }).click();
  await p.waitForTimeout(1500);
  await shot('style');
  await p.locator('.reels .card', { hasText: 'Hype' }).locator('button').click();
  await p.waitForTimeout(500);
  assert(await p.evaluate(() => window.latentVideo.q.caps.items.every(i => i.words.length === 1 || i.text.length <= 15)));
  await shot('hype');
  assert.deepEqual(errs, []);
  await p.close();
};
await Promise.all([run(false), run(true)]);
await b.close();
console.log('ok');
