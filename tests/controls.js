// Shared controls: menus, dialogs and messages, by touch and by keyboard.
const count = (s) => pg.locator(s).count();
const more = pg.locator('#bar button[aria-label=More]');
await more.click();
check('menu opens with its first item focused', await ev(() => document.activeElement.matches('.menu button')));
await pg.keyboard.press('End');
await pg.keyboard.press('ArrowDown');
check('arrow keys wrap around', await ev(() => document.activeElement === document.querySelector('.menu button')));
await shot('controls-menu');
await pg.keyboard.press('Escape');
check('Escape closes the menu', !(await count('.menu')));
check('focus returns to the button', await ev(() => document.activeElement.getAttribute('aria-label') === 'More'));
await more.click();
await pg.locator('.menu hr').first().dispatchEvent('pointerdown');
await pg.mouse.click(5, 200);
check('a tap outside closes the menu', !(await count('.menu')) && !(await count('.scrim')));
await ev(async () => {
  const u = await import('./js/util.js');
  window.hit = 0;
  const b = u.tbtn('Open', (e) => u.menu(e.currentTarget, [{ label: 'One', on: true, fn: () => window.hit++ }]));
  b.id = 'tb';
  u.dialog('Test sheet', [u.h('p', 'Text'), b]);
  u.toast('A message', 9000);
});
await pg.locator('#tb').click();
await shot('controls-dialog');
await pg.locator('.menu button').click();
check('a menu works inside a dialog', (await ev(() => window.hit)) === 1);
check('a message shows above a dialog', await ev(() => document.querySelector('#toasts').matches(':popover-open')));
if ((await ev(() => innerWidth)) < 900) {
  const r = await pg.locator('dialog header').boundingBox();
  await pg.mouse.move(100, r.y + 15);
  await pg.mouse.down();
  await pg.mouse.move(100, r.y + 80, { steps: 4 });
  await pg.mouse.move(100, r.y + 190, { steps: 4 });
  await pg.mouse.up();
} else await pg.keyboard.press('Escape');
await w(100);
check('the dialog closes', !(await count('dialog')));
