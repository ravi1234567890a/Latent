// Search words, filters and smart albums.
const phoneSize = (await pg.viewportSize()).width < 900;
await ev(async () => {
  const { lib } = await import('./js/store.js');
  const { complete } = await import('./js/params.js');
  const { refreshLib } = await import('./js/library.js');
  lib.photos.clear();
  const add = (id, o) =>
    lib.photos.set(id, { id, name: id + '.jpg', kind: 'img', w: 3000, h: 2000, added: 1, mod: 1, p: complete({}), ...o });
  const at = (y, m, d) => +new Date(y, m - 1, d, 12);
  add('coast', {
    tags: [
      ['sea', 0.5],
      ['sky', 0.3],
    ],
    colors: ['orange'],
    rating: 5,
    taken: at(2024, 6, 15),
    exif: { make: 'Canon', model: 'EOS R5', lens: 'RF 24-70mm F2.8 L', f: 2.8, fl: 35, iso: 100 },
  });
  add('stadium', {
    tags: [
      ['seat', 0.5],
      ['stage', 0.2],
    ],
    rating: 3,
    taken: at(2024, 12, 2),
    exif: { make: 'Sony', model: 'A7 IV', f: 8, fl: 200, iso: 6400 },
    faces: [{ open: [1, 1], person: 'p1' }, { open: [1, 1] }],
  });
  add('road', { tags: [['street', 0.5]], keywords: ['Trips/Italy', 'ice-cream'], taken: at(2023, 7, 1), label: 'Red', flag: 1, h: 4000 });
  add('IMG_1234', {
    tags: [
      ['tree', 0.5],
      ['carpet', 0.1],
    ],
    caption: 'Zoë at the old mill',
    taken: at(2022, 1, 8),
    gps: [1, 2],
  });
  add('blue-sky', { tags: [['sky', 0.8]], colors: ['blue'], rating: 1, taken: at(2024, 6, 20) });
  lib.people.push({ id: 'p1', name: 'Anna Berg' });
  lib.albums.push({ id: 'x', name: 'Holiday picks', ids: ['road', 'coast'] });
  refreshLib();
});
const find = (q) =>
  ev(async (q) => {
    const { parseQuery } = await import('./js/library.js');
    const { lib } = await import('./js/store.js');
    return [...lib.photos.values()]
      .filter(parseQuery(q))
      .map((r) => r.id)
      .join();
  }, q);
for (const [q, want] of [
  ['sea', 'coast'],
  ['car', ''],
  ['tree', 'IMG_1234'],
  ['stad', 'stadium'],
  ['1234', 'IMG_1234'],
  ['sunset', 'coast'],
  ['zoe', 'IMG_1234'],
  ['"old mill"', 'IMG_1234'],
  ['anna', 'stadium'],
  ['person:anna', 'stadium'],
  ['holiday', 'coast,road'],
  ['album:holiday 5 stars', 'coast'],
  ['ice-cream', 'road'],
  ['italy', 'road'],
  ['camera:canon lens:24-70', 'coast'],
  ['camera:"a7 iv"', 'stadium'],
  ['sea or street', 'coast,road'],
  ['sky -sea', 'blue-sky'],
  ['5 stars', 'coast'],
  ['3 stars or more', 'coast,stadium'],
  ['3+ stars', 'coast,stadium'],
  ['under 3 stars', 'road,IMG_1234,blue-sky'],
  ['unrated picked', 'road'],
  ['iso over 1000', 'stadium'],
  ['iso 100', 'coast'],
  ['over 100mm', 'stadium'],
  ['35mm', 'coast'],
  ['f/2.8', 'coast'],
  ['june 2024', 'coast,blue-sky'],
  ['2024-12', 'stadium'],
  ['before 2023', 'IMG_1234'],
  ['after june 2024', 'stadium'],
  ['since june 2024', 'coast,stadium,blue-sky'],
  ['2022 to 2023', 'road,IMG_1234'],
  ['two people', 'stadium'],
  ['red label', 'road'],
  ['no keywords 2024', 'coast,stadium,blue-sky'],
  ['no location 2022', ''],
  ['vertical', 'road'],
  ['weekend 2022', 'IMG_1234'],
  ['photos of the sky in 2024', 'coast,blue-sky'],
]) {
  const got = await find(q);
  check(`"${q}" finds ${want || 'nothing'}${got === want ? '' : ', got ' + got}`, got === want);
}

// typing keeps the same search box, so the phone keyboard stays open
const box = pg.locator('.srch input');
await box.click();
await box.evaluate((e) => (e.mark = 1));
await box.pressSequentially('sky', { delay: 120 });
await w(500);
check(
  'the search box keeps its focus and text while results update',
  await ev(() => document.activeElement.mark === 1 && document.activeElement.value === 'sky'),
);
check('results follow the search', (await pg.locator('.grid .c').count()) === 2);
await box.fill('');
await w(400);

// filters: panel, chips, smart album
await pg.getByRole('button', { name: 'Filter', exact: true }).click();
await pg.locator('dialog select').first().selectOption('ge 3');
await pg.locator('dialog').getByLabel('People').selectOption('none');
await w(200);
await shot('library-filter-' + (phoneSize ? 'phone' : 'desk'));
await pg.locator('dialog').getByLabel('People').selectOption('');
check('the panel counts matches', /^2 photos/.test(await pg.locator('dialog p.hint').innerText()));
await pg.locator('dialog').getByRole('button', { name: 'Save as smart album' }).click();
await w(200);
await pg.locator('dialog').getByRole('button', { name: 'Create' }).click();
await w(300);
await pg.locator('dialog input[type=text]').fill('Good ones');
await pg.locator('dialog').getByRole('button', { name: 'Save', exact: true }).click();
await w(400);
const got = await ev(async () => {
  const { lib } = await import('./js/store.js');
  const { L } = await import('./js/library.js');
  return [
    lib.albums.at(-1).name,
    lib.albums.at(-1).rules.rating,
    L.src.id === lib.albums.at(-1).id,
    L.list.length,
    Object.keys(L.f).length,
  ];
});
log(got);
check('a filter becomes a smart album', got[0] === 'Good ones' && got[1] === 3 && got[2] && got[3] === 2 && got[4] === 0);
await ev(async () => {
  const { L, refreshLib } = await import('./js/library.js');
  L.src = { type: 'all' };
  Object.assign(L.f, { flag: '1', label: 'Red' });
  refreshLib();
});
await w(200);
await shot('library-chips-' + (phoneSize ? 'phone' : 'desk'));
await pg.getByRole('button', { name: 'Remove filter: Picked' }).click();
check('a filter chip can be removed', (await pg.locator('.fchips button').count()) === 1);
