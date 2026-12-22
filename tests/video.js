// The Video tab opens the video editor inside the app.
await pg.getByText('Video', { exact: true }).first().click();
const frame = await (await pg.waitForSelector('iframe', { timeout: 15000 })).contentFrame();
await frame.waitForLoadState('load');
await w(6000);
check('video editor draws inside the app', (await frame.evaluate(() => document.body.innerText.trim().length)) > 40);
log((await frame.evaluate(() => document.body.innerText)).slice(0, 300));
await shot('video-tab-' + pg.viewportSize().width);
// phones hide the app's top bar here, so the way back is the link on the editor's start screen
await (pg.viewportSize().width < 900 ? frame.locator('.tophoto') : pg.getByText('Photo', { exact: true }).first()).click();
await w(500);
check('Photo tab comes back', await pg.locator('[data-view=library], .grid, #bar').first().isVisible());
