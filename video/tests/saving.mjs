// Autosave, recovery, undo after a reload, versions, two tabs, clean-up.
import { start, open, check, phone } from './lib.mjs';
const { browser, url, close } = await start();
const demo = p =>
  p.evaluate(async () => {
    const A = latentVideo;
    await A.openWith(async () => A.open(await A.demo()));
  });
const mark = (p, f) =>
  p.evaluate(f => {
    const A = latentVideo;
    A.edit('Mark ' + f, () => A.q.markers.push({ id: 'k' + f, f, name: '' }));
  }, f);
const marks = p => p.evaluate(() => latentVideo.q.markers.map(m => m.f));
for (const [name, opt] of [
  ['desktop', { viewport: { width: 1440, height: 900 } }],
  ['phone', phone],
]) {
  console.log(name);
  const ctx = await browser.newContext(opt);
  let p = await open(ctx, url);
  await demo(p);
  await p.evaluate(() => latentVideo.flush());
  await p.waitForTimeout(1200);
  await mark(p, 7);
  await p.reload(); // straight after the edit, before autosave has run
  await p.waitForFunction(() => window.latentVideo?.ready);
  check((await marks(p)).includes(7), 'an edit made just before a reload is kept');
  await p.waitForTimeout(1500);
  await mark(p, 11);
  await p.evaluate(() => {
    latentVideo.seek(40);
  });
  await mark(p, 12);
  await p.reload();
  await p.waitForFunction(() => window.latentVideo?.ready);
  check((await marks(p)).includes(12), 'and the next one');
  check((await p.evaluate(() => latentVideo.S.f)) === 40, 'the playhead comes back');
  await p.evaluate(() => latentVideo.undo());
  let k = await marks(p);
  check(!k.includes(12) && k.includes(7), 'undo works after a reload');
  await p.evaluate(() => latentVideo.undo(1));
  check((await marks(p)).includes(12), 'redo works after a reload');
  // leave for another project straight after an edit
  await mark(p, 13);
  const id = await p.evaluate(async () => {
    const A = latentVideo,
      id = A.p.id;
    await A.demo().then(q => A.open(q));
    await A.flush();
    return id;
  });
  const saved = await p.evaluate(
    async id => (await (await import('./js/media.js')).store.get('projects', id)).json,
    id,
  );
  check(saved.includes('"k13"'), 'switching project saves the last edit');
  // versions
  await p.evaluate(async id => {
    const S = (await import('./js/media.js')).store;
    await latentVideo.open(JSON.parse((await S.get('projects', id)).json));
  }, id);
  const n = await p.evaluate(async id => {
    const S = (await import('./js/media.js')).store,
      A = latentVideo;
    const v = await S.range('versions', id + '@', id + '@\uffff');
    const o = { ...v[0], id: id + '@1', t: Date.now() - 1e6 };
    const j = JSON.parse(o.json);
    j.seqs[0].markers = [];
    o.json = JSON.stringify(j);
    await A.restoreVersion(o);
    await A.flush();
    return v.length;
  }, id);
  check(n > 0 && (await marks(p)).length === 0, `versions are kept (${n}) and one can be restored`);
  await p.evaluate(() => latentVideo.undo());
  check((await marks(p)).includes(13), 'going back to a version can be undone');
  await p.evaluate(() => latentVideo.versions());
  await p.waitForSelector('.dlg .li');
  await p.screenshot({ path: `/tmp/versions-${name}.png` });
  await p.keyboard.press('Escape');
  // two tabs
  await p.evaluate(() => latentVideo.flush());
  const p2 = await open(ctx, url);
  await mark(p2, 21);
  await p2.evaluate(() => latentVideo.flush());
  await mark(p, 22);
  await p.evaluate(() => latentVideo.flush());
  const kept = await p.evaluate(
    async id =>
      (await (await import('./js/media.js')).store.range('versions', id + '@', id + '@\uffff'))
        .filter(v => v.name === 'Changes from another tab')
        .map(v => v.json),
    id,
  );
  check(kept.length === 1 && kept[0].includes('"k21"'), 'work from a second tab is kept as a version');
  await p2.close();
  // delete, then restart
  await p.evaluate(async id => {
    const S = (await import('./js/media.js')).store,
      r = await S.get('projects', id),
      j = JSON.parse(r.json);
    j.media.push({ id: 'mine1', name: 'x', src: { type: 'file' } });
    r.json = JSON.stringify(j);
    await S.put('files', { id: 'mine1', blob: new Blob(['x']) });
    await S.put('files', { id: 'other', blob: new Blob(['x']) });
    await latentVideo.demo().then(q => latentVideo.open(q));
    await latentVideo.trash(r);
  }, id);
  await p.reload();
  await p.waitForFunction(() => window.latentVideo?.ready);
  await p.waitForTimeout(500);
  const left = await p.evaluate(async id => {
    const S = (await import('./js/media.js')).store;
    return {
      v: (await S.range('versions', id + '@', id + '@\uffff')).length,
      f: await S.keys('files'),
      h: !!(await S.get('versions', 'hist:' + id)),
    };
  }, id);
  check(
    left.v === 0 && !left.h && !left.f.includes('mine1') && left.f.includes('other'),
    'deleting a project frees its versions and files only ' + JSON.stringify(left),
  );
  // damaged project
  await mark(p, 5);
  await p.evaluate(() => latentVideo.flush());
  await p.evaluate(async () => {
    const S = (await import('./js/media.js')).store,
      r = await S.get('projects', latentVideo.p.id);
    r.json = r.json.slice(0, 99);
    await S.put('projects', r);
  });
  await p.reload();
  await p.waitForFunction(() => window.latentVideo?.ready);
  check((await marks(p)).includes(5), 'a damaged project opens from its newest version');
  check(!p.errors.length, 'no errors ' + p.errors.join(' | ').slice(0, 300));
  await ctx.close();
}
close();
