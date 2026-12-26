// node video/tests/assistant.mjs   The assistant works on the device, with no key and nothing sent out.
import { start, open, check } from './lib.mjs';
const { browser, url, close } = await start();
const page = await open(await browser.newContext({ viewport: { width: 1360, height: 800 } }), url);
const paid = [];
page.on('request', r => /anthropic|openai|googleapis/.test(r.url()) && paid.push(r.url()));
await page.waitForTimeout(1500);
await page.getByText('Open the finished demo').click();
await page.waitForTimeout(6000);
await page.getByRole('button', { name: 'Assistant' }).click();
const box = page.locator('.scrim textarea');
const say = async t => {
  await box.fill(t);
  await page.getByRole('button', { name: 'Make the changes' }).click();
  await page.waitForTimeout(800);
  return page.locator('.scrim').last().innerText();
};
let out = await say('add a title that says Day One, warm up every shot, and fade out the music at the end');
console.log(out);
check(/Worked out on this device/.test(out) && /changes? made/.test(out), 'plain words edit the timeline on this device');
out = await say('fade in at the start and fade out at the end');
check(/faded the picture/.test(out), 'the picture fades');
out = await say('paint a dragon over it');
check(/did not understand that on this device/.test(out), 'unknown requests say so');
check((await page.locator('.scrim input[type=password]').isVisible()), 'the key box appears only as a fallback');
check(paid.length === 0, 'nothing went to a paid service');
check(page.errors.length === 0, 'no page errors ' + page.errors.join(' | '));
await close();
