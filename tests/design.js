// The Design workspace: make a picture, paint, select, add text, an adjustment and a mask, save and reopen PSD.
await pg.click('.ws button[data-w="design"]');
const f = await (await pg.waitForSelector('iframe[title="Design editor"]')).contentFrame();
await f.waitForFunction('window.designReady');
const tap = async (label) => f.locator(`[aria-label="${label}"]`).first().click();
check('the start page offers a new design', await f.locator('#empty').isVisible());
await f.locator('#empty').getByRole('button', { name: /Square post/ }).click();
check('the start page leaves once a design is open', !(await f.locator('#empty').isVisible()));
await w(400);
const box = await f.locator('#over').boundingBox();
const at = (u, v) => {
  // a point as a share of the picture, which sits centred in the stage
  const s = Math.min(box.width, box.height) - (box.width < 500 ? 24 : 80);
  return [box.x + box.width / 2 + (u - 0.5) * s, box.y + box.height / 2 + (v - 0.5) * s];
};
const drag = async (a, b) => {
  await pg.mouse.move(...at(...a));
  await pg.mouse.down();
  await pg.mouse.move(...at(...b), { steps: 8 });
  await pg.mouse.up();
  await w(200);
};
// The colour shown at a point of the picture.
const color = async (u, v) => {
  const [x, y] = at(u, v);
  return f.evaluate(
    ([x, y]) => {
      const c = document.querySelector('#view'),
        r = c.getBoundingClientRect();
      return [...c.getContext('2d').getImageData((x - r.x) * devicePixelRatio, (y - r.y) * devicePixelRatio, 1, 1).data];
    },
    [x - frame.x, y - frame.y],
  );
};
const frame = await (await pg.$('iframe[title="Design editor"]')).boundingBox();
const dark = (c) => c[0] < 80 && c[1] < 80;
check('new picture is white', (await color(0.5, 0.5))[0] > 240);
await tap('Brush');
await drag([0.2, 0.2], [0.8, 0.2]);
check('brush paints', dark(await color(0.5, 0.2)));
await tap('Undo');
await w(200);
check('undo removes the stroke', (await color(0.5, 0.2))[0] > 240);
await tap('Redo');
await w(200);
check('redo brings it back', dark(await color(0.5, 0.2)));
await tap('Eraser');
await drag([0.4, 0.2], [0.6, 0.2]);
check('eraser clears to transparency', (await color(0.5, 0.2))[0] > 200);
await tap('Rectangle select');
await drag([0.2, 0.5], [0.5, 0.8]);
await tap('Paint bucket');
await pg.mouse.click(...at(0.35, 0.65));
await w(300);
check('bucket fills the selection', dark(await color(0.35, 0.65)));
check('bucket stays inside it', (await color(0.7, 0.65))[0] > 240);
await f.locator('#over').focus();
await pg.keyboard.press('Control+d');
await tap('Shape');
await drag([0.6, 0.5], [0.85, 0.75]);
check('shape drawn', dark(await color(0.72, 0.62)));
await tap('Move and transform');
await drag([0.72, 0.62], [0.72, 0.4]);
check('move moves the shape', dark(await color(0.72, 0.4)) && (await color(0.72, 0.68))[0] > 240);
await tap('Text');
await pg.mouse.click(...at(0.5, 0.9));
await f.locator('textarea').fill('Latent Design');
await f.locator('dialog .tb.pri').click();
await w(500);
await shot('design-1');
const openLayers = async () => {
  if (await f.locator('#top .ly').isVisible())
    if ((await f.locator('#top .ly').getAttribute('aria-pressed')) !== 'true') await f.locator('#top .ly').click();
};
await openLayers();
const count = () => f.locator('.layers li').count();
check('three layers', (await count()) === 3);
await tap('Add adjustment layer');
await f.getByRole('menuitem', { name: 'Invert' }).click();
await w(400);
check('invert adjustment', (await color(0.5, 0.5))[0] < 30);
await tap('Delete layer');
await w(200);
await f.locator('.layers li').last().locator('.nm').click(); // the background
for (const name of ['Gaussian blur', 'Add noise']) {
  await f.locator('.addfx').getByRole('button', { name: 'Filter' }).click();
  await f.getByRole('menuitem', { name }).click();
  await w(300);
}
await f.locator('.addfx').getByRole('button', { name: 'Style' }).click();
await f.getByRole('menuitemcheckbox', { name: 'Drop shadow' }).click();
await w(300);
check('filters and style listed', (await f.locator('.props section').count()) === 3);
await tap('Add mask');
await w(300);
check('mask added', (await f.locator('.th.m').count()) === 1);
await shot('design-2');
if (await f.locator('#top .ly').isVisible()) await f.locator('#top .ly').click();
// PSD and PNG export
for (const format of ['psd', 'png']) {
  await f.locator('#top .tb.pri').click();
  await f.locator('dialog select').selectOption(format);
  const got = pg.waitForEvent('download');
  await f.locator('dialog .tb.pri').click();
  const d = await got;
  const p = require('path').join('tests/out', 'design.' + format);
  await d.saveAs(p);
  check(format + ' saved', require('fs').statSync(p).size > 1000);
}
await f.locator('input[type=file]').setInputFiles('tests/out/design.psd');
await w(2500);
await openLayers();
check('psd reopens with its layers', (await count()) === 3);
await shot('design-3');
await tap('Magic wand');
if (await f.locator('#top .ly').isVisible()) await f.locator('#top .ly').click();
await f.locator('#opts').getByRole('button', { name: 'Subject' }).click();
await f.waitForFunction(() => !document.querySelector('#jobs .job'), null, { timeout: 30000 });
await w(300);
check('subject found', (await f.locator('#opts').getByRole('button', { name: 'Select menu' }).count()) === 1);
await shot('design-4');

// The PSD we wrote follows the format closely enough to be read back pixel for pixel.
const same = await f.evaluate(async () => {
  const { writePsd, readPsd } = await import('./psd.js');
  const make = (seed) => {
    const c = document.createElement('canvas');
    c.width = 301;
    c.height = 77;
    const x = c.getContext('2d');
    x.fillStyle = seed;
    x.fillRect(10, 10, 200, 40);
    x.fillStyle = '#0f08';
    x.fillRect(100, 0, 90, 77);
    return c;
  };
  const a = make('#f00'),
    b = make('#00f');
  const file = writePsd({
    w: 301,
    h: 77,
    layers: [
      { name: 'Bottom', canvas: a, opacity: 1, blend: 'source-over' },
      { name: 'Üpper ☆', canvas: b, opacity: 0.6, blend: 'multiply', clip: true, hidden: true, mask: { gray: a, disabled: true } },
    ],
    merged: a,
  });
  const r = await readPsd(await file.arrayBuffer()),
    px = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.join();
  const u = r.layers[1];
  return [
    r.layers.length === 2,
    px(r.layers[0].canvas) === px(a),
    px(u.canvas) === px(b),
    u.name === 'Üpper ☆' && u.blend === 'multiply' && u.clip && u.hidden && Math.abs(u.opacity - 0.6) < 0.01 && u.mask.disabled,
  ];
});
check('psd round trip: ' + same, same.every(Boolean));
