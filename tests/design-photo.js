// A photo sent from Photo to Design: subject, remove, clone, gradient, curves, crop, canvas turn, and back to the library.
await open('s-lake-meadow');
await pg.click('#bar [aria-label="More"]');
const t0 = Date.now();
await pg.getByRole('menuitem', { name: 'Open in Design' }).click({ timeout: 60000 });
const f = await (await pg.waitForSelector('iframe[title="Design editor"]', { timeout: 30000 })).contentFrame();
await f.waitForFunction('window.designReady');
await f.waitForSelector('body.has', { timeout: 30000 });
await w(1200);
log('sent to Design in ms', Date.now() - t0);
check(
  'photo arrived',
  (await f
    .locator('.layers li')
    .count()
    .catch(() => 0)) >= 1,
);
const box = await (await f.$('#over')).boundingBox();
const at = (u, v) => [box.x + box.width * u, box.y + box.height * v];
const drag = async (a, b) => {
  await pg.mouse.move(...at(...a));
  await pg.mouse.down();
  await pg.mouse.move(...at(...b), { steps: 8 });
  await pg.mouse.up();
  await w(200);
};
const tap = async (l) => f.locator(`[aria-label="${l}"]`).first().click();
const idle = async () => {
  await w(500);
  await f.waitForFunction(() => !document.querySelector('#jobs .job'), null, { timeout: 90000 });
  await w(500);
};
await shot('photo-0');
await tap('Rectangle select');
await f.locator('#opts').getByRole('button', { name: 'Subject' }).click();
await idle();
await shot('photo-1');
await f.locator('#over').focus();
await pg.keyboard.press('Control+d');
await tap('Remove objects');
await drag([0.42, 0.62], [0.55, 0.64]);
await idle();
await shot('photo-2');
check('removal made a new layer', (await f.locator('.layers li').count()) === 2);
await tap('Clone stamp');
await pg.mouse.click(...at(0.3, 0.4));
await drag([0.6, 0.4], [0.68, 0.42]);
await tap('Gradient');
await f.locator('#opts').getByRole('button', { name: 'Color to clear' }).click();
await drag([0.5, 0.25], [0.5, 0.5]);
await tap('Add adjustment layer');
await f.getByRole('menuitem', { name: 'Curves' }).click();
const c = await f.locator('canvas.curve').boundingBox();
await pg.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.7);
await pg.mouse.down();
await pg.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.45, { steps: 5 });
await pg.mouse.up();
await w(500);
await shot('photo-3');
await tap('Crop');
await drag([0.3, 0.35], [0.7, 0.65]);
await f.locator('#opts .tb.pri').click();
await w(500);
await tap('Menu');
await f.getByRole('menuitem', { name: 'Image' }).click();
await f.getByRole('menuitem', { name: /Turn/ }).click();
await w(700);
await shot('photo-4');
await tap('Menu');
await f.getByRole('menuitem', { name: 'Send to photo library' }).click();
await w(4000);
await shot('photo-5');
check('back in Photo', (await pg.evaluate(() => document.body.dataset.view)) === 'library');
check('picture added to the library', (await pg.getByText('added to your library').count()) > 0);
// The design is still there after leaving.
await pg.click('.ws button[data-w="design"]');
await w(500);
check('design kept', (await f.locator('.layers li').count()) >= 3);
