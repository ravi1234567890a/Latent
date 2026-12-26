// The Color, Cut and Deliver pages: node video/tests/serve.mjs & node video/tests/pages.mjs
import { open } from './browser.mjs';
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
const real = errors => errors.filter(e => !/ReadPixels|404|gl_context/.test(e));
{
  const { b, p, errors } = await open(),
    page = async n => {
      await p.locator('#spaces').getByRole('tab', { name: n, exact: true }).click();
      await p.waitForTimeout(900);
    },
    clip = f => p.evaluate(f);
  await p.evaluate(() => latentVideo.seek(40));
  await page('Color');
  ok(
    'the clip under the playhead is chosen',
    await clip(() => latentVideo.vclip?.s === 0 && latentVideo.vclip.type === 'av'),
  );
  ok('the strip lists every shot', (await p.locator('.cstrip button').count()) === 5);
  await p.getByRole('button', { name: 'Serial', exact: true }).click();
  await p.keyboard.press('Alt+p');
  await p.keyboard.press('Alt+l');
  ok('nodes are added by button and by key', (await p.locator('.nd').count()) === 4);
  const n = await clip(() => [latentVideo.S.node, latentVideo.vclip.nodes.map(n => n.join || 'serial').join()]);
  ok('the last one is selected', n[0] === 3, n[1]);
  const row = p.locator('.pals .row', { has: p.getByText('Contrast', { exact: true }) }).locator('input[type=number]');
  await row.fill('35');
  await row.press('Enter');
  await p.waitForTimeout(300);
  ok(
    'a slider changes only its node',
    await clip(() => latentVideo.vclip.nodes[2].p.con === 35 && latentVideo.vclip.p.con === 8),
  );
  const w = await p.locator('.pals .wheels canvas').nth(3).boundingBox();
  await p.mouse.move(w.x + w.width / 2, w.y + w.height / 2);
  await p.mouse.down();
  await p.mouse.move(w.x + w.width * 0.8, w.y + w.height / 2, { steps: 4 });
  await p.mouse.up();
  ok('the offset wheel moves', await clip(() => latentVideo.vclip.nodes[2].p.ox > 20));
  await p.getByRole('tab', { name: 'Key', exact: true }).click();
  await p.getByRole('button', { name: 'Pick a color' }).click();
  const v = await p.locator('#view').boundingBox();
  await p.mouse.click(v.x + v.width * 0.5, v.y + v.height * 0.85);
  await p.waitForTimeout(500);
  const k = await clip(() => latentVideo.vclip.nodes[2].key?.p);
  ok('a color picked in the picture becomes the key', k?.h > 50 && k.h < 160, JSON.stringify(k));
  await p.getByRole('tab', { name: 'Windows', exact: true }).click();
  await p.locator('.pals').getByRole('button', { name: 'Ellipse', exact: true }).click();
  ok(
    'a window belongs to its node',
    await clip(() => latentVideo.vclip.masks?.at(-1).to === latentVideo.vclip.nodes[2].id),
  );
  await p.locator('.nd').first().click();
  await p.keyboard.press('Alt+d');
  ok('a node can be switched off', await clip(() => latentVideo.vclip.nodeOff === true));
  await p.keyboard.press('Control+z');
  ok('and undone', await clip(() => !latentVideo.vclip.nodeOff));
  await p.getByRole('button', { name: 'Grab still' }).click();
  await p.locator('.still .pic').click();
  await p.waitForSelector('#wipe img', { timeout: 30000 });
  const i = await p.locator('#wipe').boundingBox();
  ok('a still lies exactly over the picture', Math.abs(i.x - v.x) < 1 && Math.abs(i.width - v.width) < 1);
  await p.locator('.cstrip button').nth(2).click();
  await p.waitForTimeout(500);
  await p.getByRole('button', { name: /Use the grade of/ }).click();
  ok(
    'a still’s grade goes on another clip',
    await clip(() => latentVideo.vclip.s > 0 && latentVideo.vclip.nodes.length === 3),
  );
  await p.waitForTimeout(1500);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/color.png' });

  await page('Cut');
  ok('leaving the page closes the comparison', (await p.locator('#wipe').count()) === 0);
  await p.locator('#left .card').first().click();
  await p.waitForTimeout(800);
  const len = () =>
    clip(() => [
      Math.max(...latentVideo.q.clips.filter(c => c.tr === latentVideo.S.tv).map(c => c.s + c.d)),
      latentVideo.q.clips.filter(c => c.tr === latentVideo.S.tv).length,
    ]);
  const l0 = await len();
  await p.evaluate(() => latentVideo.seek(125));
  await p.getByRole('button', { name: 'Smart insert' }).click();
  const l1 = await len(),
    at = await clip(() => latentVideo.q.clips.some(c => latentVideo.S.sel.has(c.id) && c.s === 120));
  ok(
    'smart insert uses the nearest cut and splits nothing',
    at && l1[1] === l0[1] + 1 && l1[0] > l0[0],
    l0 + ' to ' + l1,
  );
  await p.getByRole('button', { name: 'Append', exact: true }).click();
  const l2 = await len();
  ok('append goes to the end', l2[1] === l1[1] + 1 && l2[0] > l1[0]);
  await p.evaluate(() => latentVideo.seek(20));
  await p.getByRole('button', { name: 'Ripple overwrite' }).click();
  const l3 = await len();
  ok('ripple overwrite swaps one clip', l3[1] === l2[1] && l3[0] !== l2[0]);
  await p.evaluate(() => latentVideo.seek(20));
  await p.getByRole('button', { name: 'Close up' }).click();
  await p.waitForFunction(() => latentVideo.q.clips.some(c => c.s === 20 && c.p?.scale === 150), null, {
    timeout: 60000,
  });
  ok('close up adds a tighter copy above', true);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/cut.png' });
  await page('Deliver');
  await p.waitForTimeout(1500);
  ok('export settings are on the page', await p.locator('#left').getByText('YouTube 4K').isVisible());
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/deliver.png' });
  await p.evaluate(() => ((latentVideo.S.in = 0), (latentVideo.S.out = 12), latentVideo.panels.update()));
  await p.waitForTimeout(1200);
  await p
    .locator('#left')
    .getByRole('button', { name: /Small draft/ })
    .click();
  await p.waitForTimeout(800);
  await p.locator('#left').getByRole('button', { name: 'Export', exact: true }).click();
  await p.locator('#right').getByRole('button', { name: 'Save' }).waitFor({ timeout: 120000 });
  ok('an export runs in the queue beside it', true);
  await page('Edit');
  ok('back on the Edit page', await p.locator('#tlc').isVisible());
  ok('no errors', !real(errors).length, real(errors).join(' ').slice(0, 600));
  await b.close();
}
{
  const { b, p, errors } = await open({ w: 390, h: 844, phone: true });
  await p.evaluate(() => latentVideo.seek(40));
  await p.evaluate(() => latentVideo.panels.ph.open('nodes'));
  await p.waitForTimeout(500);
  await p.locator('#right').getByRole('button', { name: 'Serial', exact: true }).tap();
  await p.waitForTimeout(900);
  ok('phone: a node can be added', (await p.locator('.nd').count()) === 2);
  ok(
    'phone: nothing is wider than the screen',
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/phone-nodes.png' });
  await p.evaluate(() => latentVideo.panels.ph.open('adjust'));
  await p.waitForTimeout(500);
  ok(
    'phone: Adjust says which node it changes',
    (await p.locator('.nch [aria-pressed=true]').textContent()) === 'Node 2',
  );
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/phone-adjust.png' });
  ok('phone: no errors', !real(errors).length, real(errors).join(' ').slice(0, 600));
  await b.close();
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
