// Slideshow video: records the chosen photos with music and saves the file.
await ev(async () => {
  const { lib } = await import('./js/store.js');
  const { slideshowVideo } = await import('./js/slideshow.js');
  slideshowVideo([...lib.photos.values()].filter((r) => r.src).slice(0, 2));
});
await w(300);
await pg.locator('dialog select').nth(0).selectOption('2');
await pg.locator('dialog select').nth(1).selectOption('ramen');
const dl = pg.waitForEvent('download', { timeout: 60000 });
await pg.getByRole('button', { name: 'Make video' }).click();
await w(1500);
await shot('slideshow');
const d = await dl;
const path = await d.path();
const size = require('fs').statSync(path).size;
log('video', d.suggestedFilename(), size);
check('a video file is saved', /slideshow\.(mp4|webm)/.test(d.suggestedFilename()) && size > 100000);
await w(500);
check('the slideshow closes afterwards', (await pg.locator('dialog.slideshow').count()) === 0);
await ev(async () => {
  const { lib } = await import('./js/store.js');
  const { slideshowVideo } = await import('./js/slideshow.js');
  slideshowVideo([...lib.photos.values()].filter((r) => r.src).slice(0, 2));
});
await pg.getByRole('button', { name: 'Make video' }).click();
await w(1000);
await pg.keyboard.press('Escape');
await w(400);
check('Escape cancels it', (await pg.locator('dialog.slideshow').count()) === 0);
