const ev = (f, a) => pg.evaluate(f, a);
const open = async (id) => {
  await ev(async (id) => {
    const { lib, emit } = await import('./js/store.js');
    emit('goto', lib.photos.get(id));
  }, id);
  for (let i = 0; i < 120; i++) {
    if (
      await ev(async (id) => {
        const { D } = await import('./js/stage.js');
        return !!D.s && D.rec.id === id && document.querySelector('.busy').hidden;
      }, id)
    )
      break;
    await w(250);
  }
  await w(400);
};
const busy = () =>
  pg
    .waitForFunction(() => document.querySelector('.busy').hidden && !document.querySelector('.job'), null, { timeout: 55000 })
    .catch(() => log('BUSY TIMEOUT'));
const P = async (o) => {
  const t = Date.now();
  await ev(async (o) => {
    const { D, refresh } = await import('./js/stage.js');
    const { complete } = await import('./js/params.js');
    D.rec.p = complete({ ...D.rec.p, ...o });
    await refresh();
  }, o);
  await busy();
  await w(700);
  log('p', JSON.stringify(o).slice(0, 60), Date.now() - t);
};
const imp = async (files) => {
  (await pg.setInputFiles) ? 0 : 0;
  const [fc] = await Promise.all([
    pg.waitForEvent('filechooser'),
    ev(async () => {
      const { pickFiles } = await import('./js/dialogs.js');
      pickFiles();
    }),
  ]);
  await fc.setFiles(files);
  await w(500);
  await pg.locator('dialog .pri').click();
  await w(800);
  await busy();
  return ev(async () => {
    const { lib } = await import('./js/store.js');
    return [...lib.photos.values()].filter((r) => !r.src).map((r) => [r.id, r.name, r.w, r.h, r.kind]);
  });
};
const mask = async (t) => {
  await ev(async (t) => {
    const { addComp, setTool } = await import('./js/panels.js');
    const { D } = await import('./js/stage.js');
    D.mask = null;
    setTool('masks');
    await addComp(t, t);
  }, t);
  await w(300);
  await busy();
  await w(900);
};
