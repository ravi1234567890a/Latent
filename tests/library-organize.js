// Undo, batch edits, stacks, folders and keywords.
const phoneSize = (await pg.viewportSize()).width < 900;
const tag = phoneSize ? 'phone' : 'desk';
await ev(async () => {
  Object.assign(window, { L: await import('./js/library.js'), S: await import('./js/store.js'), C: await import('./js/core.js') });
  window.ph = (id) => S.lib.photos.get(id);
});
const ids = await ev(() => [...S.lib.photos.keys()].slice(0, 4));
const clickIn = (n) => pg.locator('dialog').last().getByRole('button', { name: n, exact: true }).click();
const fill = async (v, b) => {
  await w(250);
  await pg.locator('dialog input[type=text]').last().fill(v);
  await clickIn(b);
  await w(400);
};

// ratings
await ev((ids) => {
  ph(ids[0]).rating = 2;
  L.setAll(ids.map(ph), { rating: 5 });
}, ids);
check('a message offers to undo a rating on many photos', await pg.locator('.toast button', { hasText: 'Undo' }).last().isVisible());
await ev(() => L.undoLast());
check('undo brings back each rating', (await ev((ids) => ids.map((i) => ph(i).rating || 0).join(), ids)) === '2,0,0,0');
await ev(() => L.redoLast());
check('redo applies it again', (await ev((ids) => ids.map((i) => ph(i).rating).join(), ids)) === '5,5,5,5');
if (!phoneSize) {
  await pg.locator('.grid').focus();
  await pg.keyboard.press('Control+z');
  await w(300);
  check('Ctrl Z works in the library', (await ev((ids) => ph(ids[0]).rating, ids)) === 2);
}

// albums
await ev((ids) => {
  S.lib.albums.push({ id: 'al', name: 'Best', ids: [ids[0]] });
  L.addToAlbum('al', ids);
}, ids);
const inAl = () => ev(() => S.lib.albums.find((a) => a.id === 'al').ids.length);
check('photos join an album once', (await inAl()) === 4);
await ev(() => L.undoLast());
check('undo takes them out again', (await inAl()) === 1);

// batch edits
await ev((ids) => {
  ph(ids[1]).p.exposure = 1;
  L.select(ids.slice(0, 3));
  L.adjustDlg();
}, ids);
await w(300);
await pg.locator('dialog .sl input.v').first().fill('0.5');
await pg.locator('dialog .sl input.v').first().press('Enter');
await shot('library-adjust-' + tag);
await clickIn('Apply');
await w(1500);
const exps = () => ev((ids) => ids.map((i) => ph(i).p.exposure).join(), ids);
check('adjust together adds to each photo: ' + (await exps()), (await exps()) === '0.5,1.5,0.5,0');
await ev(() => L.undoLast());
await w(300);
check('undo takes back a batch edit: ' + (await exps()), (await exps()) === '0,1,0,0');
await ev(() => L.redoLast());
await w(300);
check('redo puts it back: ' + (await exps()), (await exps()) === '0.5,1.5,0.5,0');

// stacks
const list = () => ev(() => L.L.list.length);
const n0 = await list();
await ev((ids) => {
  L.select(ids.slice(0, 3));
  L.stackSel();
}, ids);
await w(300);
check('a stack closes to one photo', (await list()) === n0 - 2);
await pg.locator('.stk').first().click();
await w(300);
check('its count opens it', (await list()) === n0);
await shot('library-stack-' + tag);
await pg.locator('.stk').first().click();
await w(300);
check('and closes it again', (await list()) === n0 - 2);
await ev(async (ids) => {
  const top = L.L.list.find((r) => r.stack);
  const other = ids.map(ph).find((r) => r.stack && r !== top);
  window.other = other.id;
  L.toggleStack(top);
  L.select([other.id]);
  L.photoMenu({ x: 300, y: 100 });
}, ids);
await pg.getByRole('menuitem', { name: 'Make stack cover' }).click();
await ev(() => L.toggleStack(ph(other)));
check('the chosen cover stands for the stack', await ev(() => L.L.list.find((r) => r.stack).id === other));
await ev(() => {
  L.select([other]);
  L.unstack();
});
check('unstack frees every photo in it', (await list()) === n0 && (await ev(() => ![...S.lib.photos.values()].some((r) => r.stack))));
await ev(async (ids) => {
  ids.forEach((i, k) => {
    ph(i).taken = 1.7e12 + k * 1500;
    ph(i).exif = { model: 'X' };
  });
  L.autoStack();
}, ids);
check('burst stacking says what it will do first', /1 stack from 4/.test(await pg.locator('dialog p.hint').innerText()));
await clickIn('Stack');
await w(300);
check('bursts are stacked', (await list()) === n0 - 3);
await ev(() => L.undoLast());
check('undo removes automatic stacks', (await list()) === n0);

// folders
await ev((ids) => {
  ph(ids[0]).folder = 'Trips/Italy/Rome';
  ph(ids[1]).folder = 'Trips/Italy';
  ph(ids[2]).folder = 'Trips';
  L.go({ type: 'folder', id: 'Trips' });
}, ids);
check('a folder shows the folders inside it', (await list()) === 3);
if (phoneSize) await pg.getByRole('button', { name: 'Albums and folders' }).click();
await w(300);
await shot('library-folders-' + tag);
await pg.locator('.si', { hasText: 'Italy' }).getByRole('button', { name: 'Folder options' }).click();
await pg.getByRole('menuitem', { name: 'Rename or move' }).click();
await fill('Trips/Italia', 'Save');
check(
  'renaming moves the folders inside too',
  (await ev(
    (ids) =>
      ids
        .slice(0, 3)
        .map((i) => ph(i).folder)
        .join(),
    ids,
  )) === 'Trips/Italia/Rome,Trips/Italia,Trips',
);
await ev(() => L.undoLast());
check('undo brings the folder back', (await ev((ids) => ph(ids[0]).folder, ids)) === 'Trips/Italy/Rome');

// keywords
await ev((ids) => {
  ph(ids[0]).keywords = ['roma', 'city'];
  ph(ids[1]).keywords = ['Rome', 'roma'];
  L.keywordDlg();
}, ids);
await w(300);
await pg.locator('dialog input[type=search]').fill('rom');
await shot('library-keywords-' + tag);
await pg.getByRole('button', { name: 'Rename roma' }).click();
await fill('Rome', 'Save');
check(
  'renaming to an existing keyword merges them',
  (await ev((ids) => [ph(ids[0]).keywords, ph(ids[1]).keywords].join('|'), ids)) === 'Rome,city|Rome',
);
await pg.locator('dialog .si button', { hasText: 'Rome' }).first().click();
await w(300);
check('tapping a keyword shows its photos', (await list()) === 2 && (await pg.locator('.fchips button').innerText()) === 'Keyword: Rome');

// deleting an album can be undone
await ev(() => L.go({ type: 'album', id: 'al' }));
if (phoneSize) await pg.getByRole('button', { name: 'Albums and folders' }).click();
await pg.locator('.si', { hasText: 'Best' }).getByRole('button', { name: 'Album options' }).click();
await pg.getByRole('menuitem', { name: 'Delete album' }).click();
await clickIn('Delete');
await w(300);
const has = () => ev(() => S.lib.albums.some((a) => a.id === 'al'));
const gone = !(await has());
await ev(() => L.undoLast());
check('a deleted album comes back with undo', gone && (await has()));
