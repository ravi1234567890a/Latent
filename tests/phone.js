// Phone layout: tips, thumbnails, tools in reach, Back, video without the top bar, and a phone on its side. Run at 390 800.
const vis = (s) => pg.locator(s).first().isVisible();
await open('s-grand-canyon');
check('tips start with the first photo', await vis('.tip'));
await shot('phone-tip');
for (let i = 0; i < 4; i++) await pg.locator('.tip button').first().click();
await open('s-lake-meadow');
check('tips do not come back', !(await vis('.tip')));

const right = await ev(() => document.querySelector('.tools button:last-child').getBoundingClientRect().right);
check(`every tool is on screen ${right}`, right <= 391);

const edit = pg.locator('.tools button[data-t=edit]');
await edit.click();
await w(700);
check('hiding the panel shows thumbnails', (await vis('.film .on')) && (await ev(() => document.querySelector('.film .on img').naturalWidth > 0)));
await shot('phone-film');
await pg.locator('.film button:not(.on)').first().click();
await w(1500);
await busy();
check('a thumbnail opens its photo', await ev(async () => document.querySelector('.film .on').dataset.id === (await import('./js/core.js')).app.cur.id && (await import('./js/core.js')).app.cur.id !== 's-lake-meadow'));
await edit.click();
check('the panel comes back', !(await vis('.film')));

await pg.locator('#bar button[aria-label=More]').click();
await pg.locator('.menu button', { hasText: 'Split before' }).click();
await w(400);
check('split view opens from More', await vis('.split'));
await ev(async () => { const { D, draw } = await import('./js/stage.js'); D.split = 0; draw(); });
await pg.locator('#bar button[aria-label=More]').click();
await pg.locator('.menu button', { hasText: 'Zoom' }).click();
await pg.locator('.menu button', { hasText: '200%' }).click();
check('zoom opens from More', (await ev(async () => (await import('./js/stage.js')).D.zoom)) === 2);
await ev(async () => (await import('./js/stage.js')).setZoom(0));

await pg.locator('.secnav button', { hasText: 'Curve' }).click();
await w(400);
const c = await ev(() => [document.querySelector('.curve').getBoundingClientRect().bottom, document.querySelector('.pb').getBoundingClientRect().bottom]);
await shot('phone-curve');
check(`the whole curve is visible ${c}`, c[0] <= c[1] + 1);

await pg.goBack();
await w(400);
check('Back goes to the library', (await ev(() => document.body.dataset.view)) === 'library');

await pg.locator('.ws button', { hasText: 'Video' }).click();
await pg.waitForSelector('.vid iframe', { timeout: 9000 });
await w(2500);
check('the top bar is hidden in Video', !(await vis('#bar')));
check('Video fills the screen', await ev(() => document.querySelector('.vid iframe').getBoundingClientRect().height === innerHeight));
await shot('phone-video');
await ev(() => window.studio.goto('photo'));
await w(300);
check('the top bar returns with Photo', await vis('#bar'));

await pg.setViewportSize({ width: 780, height: 360 });
await open('s-grand-canyon');
await shot('phone-side');
const st = await ev(() => document.querySelector('.stage').getBoundingClientRect().height);
check(`the photo keeps its height on its side ${st}`, st > 240);
