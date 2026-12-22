// The filmstrip marks the photo that is open.
await open('s-lake-meadow');
await pg.keyboard.press('ArrowRight');
await w(1500);
await busy();
const [cur, on] = await ev(async () => [(await import('./js/core.js')).app.cur.id, document.querySelector('.film .on, [data-id].on')?.dataset.id]);
check(`filmstrip marks the open photo ${cur} ${on}`, cur === on);
