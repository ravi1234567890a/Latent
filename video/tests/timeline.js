// node tests/run.mjs video/tests/timeline.js [width] [height]   Drives the desktop timeline with the mouse.
{
  await pg.goto(new URL('/video/index.html', pg.url()).href);
  await pg.getByText('Open the finished demo').click();
  await pg.waitForFunction('window.latentVideo?.q?.clips.length', null, { timeout: 30000 });
  await w(2500);
  const ev = (f, a) => pg.evaluate(f, a);
  const reset = () =>
    ev(() => {
      const A = latentVideo,
        q = A.q,
        m = A.p.media.find(m => m.kind === 'video' && m.duration > 6) || A.p.media.find(m => m.kind === 'video');
      q.markers = [];
      q.caps.items = [];
      q.tracks.forEach(t => (delete t.lock, delete t.nosync));
      const V = q.tracks.filter(t => t.kind === 'video'),
        Z = q.tracks.filter(t => t.kind === 'audio');
      const c = (id, t, s, link) => ({ id, tr: t.id, s, d: 60, type: 'av', m: m.id, in: 1.5, name: id, link, p: {} });
      q.clips = [c('v1', V[0], 0, 'x'), c('a1', Z[0], 0, 'x'), c('v2', V[0], 60, 'y'), c('a2', Z[0], 60, 'y')];
      A.S.sel.clear();
      A.S.snap = false;
      A.S.tool = 'select';
      A.edit('Test', () => (q.name = 'T' + Math.random()));
      A.tl.fit();
    });
  const at = (id, frac) =>
    ev(
      ([id, frac]) => {
        const T = latentVideo.tl,
          c = latentVideo.q.clips.find(c => c.id === id),
          r = T.rows().find(r => r.t.id === c.tr),
          b = T.cv.getBoundingClientRect(),
          a = T.X(c.s),
          z = T.X(c.s + c.d);
        return [
          b.x + (frac === 'end' ? z - 3 : frac === 'start' ? a + 3 : a + (z - a) * frac),
          b.y + r.y + r.h / 2,
          T.ppf,
        ];
      },
      [id, frac],
    );
  const drag = async (id, where, frames, key) => {
    const [x, y, p] = await at(id, where);
    if (key) await pg.keyboard.down(key);
    await pg.mouse.move(x, y);
    await pg.mouse.down();
    await pg.mouse.move(x + (frames * p) / 2, y, { steps: 3 });
    await pg.mouse.move(x + frames * p, y, { steps: 3 });
    await pg.mouse.up();
    if (key) await pg.keyboard.up(key);
    await w(150);
  };
  const get = id => ev(id => latentVideo.q.clips.find(c => c.id === id), id);
  const tool = t => ev(t => (latentVideo.S.tool = t), t);

  if (pg.viewportSize().width > 800) {
    await reset();
    await drag('v1', 'end', -20, 'Control');
    let v1 = await get('v1'),
      v2 = await get('v2'),
      a2 = await get('a2');
    check('ripple trim by mouse', v1.d === 40 && v2.s === 40 && a2.s === 40);
    await ev(() => latentVideo.undo());
    check('undo brings it back', (await get('v2')).s === 60 && (await get('v1')).d === 60);
    await tool('roll');
    await drag('v2', 'start', 12);
    v1 = await get('v1');
    v2 = await get('v2');
    check('rolling edit', v1.d === 72 && v2.s === 72 && (await get('a1')).d === 72);
    await reset();
    await tool('slip');
    await drag('v2', 0.5, 9);
    check(
      'slip',
      Math.abs((await get('v2')).in - 1.5 + 9 / (await ev(() => latentVideo.q.fps))) < 0.01 &&
        (await get('a2')).in === (await get('v2')).in,
    );
    await reset();
    await ev(() => {
      const A = latentVideo;
      A.edit('Lock', () => (A.q.tracks.find(t => t.kind === 'audio').lock = true));
    });
    await drag('v2', 'end', -10);
    check('linked sound on a locked track stays', (await get('v2')).d === 50 && (await get('a2')).d === 60);
    await reset();
    await ev(() => latentVideo.edit('Unsync', () => (latentVideo.q.clips.find(c => c.id === 'a2').s += 8)));
    await w(200);
    await shot('timeline-out-of-sync');
    const [x, y] = await at('a2', 0.5);
    await pg.mouse.click(x, y, { button: 'right' });
    await pg.getByText('Move into sync').click();
    check('clip menu moves sound back in sync', (await get('a2')).s === 60);

    // trim mode
    await reset();
    await ev(() => latentVideo.seek(62));
    await pg.keyboard.press('Shift+T');
    await w(1200);
    check(
      'trim mode opens with two pictures',
      await ev(
        () => !document.querySelector('#twoup').hidden && document.querySelectorAll('#twoup canvas')[1].width === 480,
      ),
    );
    await pg.keyboard.press(']');
    await pg.keyboard.press('Shift+]');
    check(
      'trim by keys rolls the cut',
      (await get('v1')).d === 66 && (await get('v2')).s === 66 && (await get('a2')).s === 66,
    );
    await pg.getByLabel('Frames to trim').fill('-10');
    await pg.keyboard.press('Enter');
    check('trim by a typed number', (await get('v2')).s === 56);
    await w(900);
    await shot('timeline-trim-mode');
    await pg.keyboard.press('Escape');
    await pg
      .getByLabel('Close trim')
      .click({ timeout: 800 })
      .catch(() => {});
    check('trim mode closes', await ev(() => document.querySelector('#twoup').hidden));
    await ev(() => latentVideo.seek(80));
    await ev(() => document.activeElement.blur());
    await pg.keyboard.press('e');
    check('extend edit moves the cut to the playhead', (await get('v2')).s === 80);
    await reset();
    for (const id of ['v1', 'v2']) {
      const [x, y] = await at(id, 'end');
      await pg.keyboard.down('Shift');
      await pg.mouse.click(x, y);
      await pg.keyboard.up('Shift');
    }
    await pg.locator('#twoup').getByText('Ripple').click();
    await pg.getByLabel('Trim back five frames').click();
    check(
      'two edits trim together',
      (await get('v1')).d === 55 &&
        (await get('v2')).d === 55 &&
        (await get('v2')).s === 55 &&
        (await get('a2')).d === 55,
    );
    await ev(() => latentVideo.clearEdits());
    await reset();
    await ev(() => {
      const A = latentVideo,
        q = A.q;
      A.edit('Music', () =>
        q.clips.push({
          ...structuredClone(q.clips[1]),
          id: 'mu',
          link: null,
          tr: q.tracks.filter(t => t.kind === 'audio')[1].id,
          d: 120,
        }),
      );
      A.seek(40);
    });
    await pg.keyboard.press('w');
    check(
      'trim to playhead closes the gap and leaves music whole',
      (await get('v1')).d === 40 && (await get('v2')).s === 40 && (await get('mu')).d === 120,
    );

    // markers
    await reset();
    await ev(() => latentVideo.seek(30));
    await pg.keyboard.press('m');
    const box = await ev(() => {
      const T = latentVideo.tl,
        b = T.cv.getBoundingClientRect();
      return [b.x + T.X(30), b.y + 20, T.ppf];
    });
    await pg.mouse.move(box[0], box[1]);
    await pg.mouse.down();
    await pg.mouse.move(box[0] + 15 * box[2], box[1], { steps: 4 });
    await pg.mouse.up();
    check('drag a marker', (await ev(() => latentVideo.q.markers[0].f)) === 45);
    await pg.keyboard.press('Alt+m');
    await pg.getByLabel('Edit marker').click();
    await pg.locator('.dlg').getByLabel('Name').fill('Verse');
    await pg.locator('.dlg').getByLabel('Length').fill('20');
    await pg.locator('.dlg').getByText('Save').click();
    check(
      'marker name and length',
      await ev(() => latentVideo.q.markers[0].name === 'Verse' && latentVideo.q.markers[0].d === 20),
    );
    await pg.keyboard.press('Alt+m');
    await w(200);
    await shot('timeline-markers');
    await pg.keyboard.press('Escape');

    // angles
    await ev(() => {
      const A = latentVideo,
        q = A.q,
        V = q.tracks.filter(t => t.kind === 'video'),
        v = q.clips.find(c => c.id === 'v1');
      A.edit('Cams', () => {
        q.markers = [];
        q.clips = [0, 1, 2].map(i => ({
          ...structuredClone(v),
          id: 'k' + i,
          link: null,
          tr: V[i].id,
          d: 120,
          in: i * 5,
        }));
      });
      A.seek(50);
    });
    await pg.keyboard.press('Shift+0');
    await w(2500);
    await pg.keyboard.press('2');
    check(
      'number key cuts to a camera',
      await ev(
        () => latentVideo.q.clips.length === 6 && latentVideo.q.clips.filter(c => !c.off && c.s === 50).length === 1,
      ),
    );
    await ev(() => latentVideo.seek(20));
    await pg.getByLabel('Camera 1,').click();
    check(
      'click changes only this shot',
      await ev(() => {
        const l = latentVideo.q.clips
          .filter(c => !c.off)
          .map(c => c.s)
          .sort((a, b) => a - b);
        return l.join() === '0,50';
      }),
    );
    await w(1500);
    await shot('timeline-angles');
  }
}
