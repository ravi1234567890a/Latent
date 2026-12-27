// Light and curve controls: tone math, saved-edit compatibility and the panel.
const ramp = (recipes) =>
  ev(async (recipes) => {
    const { Engine } = await import('./js/engine.js');
    const { complete, effective } = await import('./js/params.js');
    const E = new Engine(),
      c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const x = c.getContext('2d');
    for (let i = 0; i < 1024; i++) {
      const v = ((i / 1023) * 255) | 0;
      x.fillStyle = `rgb(${v},${v},${v})`;
      x.fillRect(i, 0, 1, 256);
    }
    const s = E.addSource('ramp', c, 1024, 256);
    return recipes.map((r) => {
      const d = E.pixels(s, effective(complete(r)), 1024, 256).data,
        o = [];
      for (let i = 0; i < 1024; i++) {
        let v = 0;
        for (let y = 120; y < 136; y++) v += d[(y * 1024 + i) * 4 + 1] / 16;
        o.push(v);
      }
      return o;
    });
  }, recipes);
// Counts places where a brighter input tone comes out darker than a darker one.
// The ramp is 8-bit, so each input tone covers about four pixels. Highlights and Shadows work on the
// large-scale light, which rises smoothly across those flat steps, so the output dips a fraction of a
// level inside a step (local contrast, not a reversal). That dip reached 0.75 of a level against the
// old per-pixel limit of 0.8, close enough to fail on other graphics hardware. Comparing each tone's
// average skips the dip and still catches a real reversal.
const falls = (a) => {
  const sum = new Float64Array(256),
    cnt = new Float64Array(256);
  a.forEach((v, i) => {
    const t = ((i / 1023) * 255) | 0;
    sum[t] += v;
    cnt[t]++;
  });
  let top = 0,
    n = 0;
  for (let t = 0; t < 256; t++) {
    if (!cnt[t]) continue;
    const v = sum[t] / cnt[t];
    if (v < top - 0.3) n++;
    top = Math.max(top, v);
  }
  return n;
};
const at = (a) => [0, 85, 170, 255, 510, 765, 1023].map((i) => Math.round(a[i]));

// New edits: every slider, and hard combinations, keep tones in order.
const V = { lightV: 2, curveV: 2 };
const hard = [
  ...['contrast', 'highlights', 'shadows', 'whites', 'blacks', 'pHi', 'pLi', 'pDa', 'pSh'].flatMap((k) => [{ [k]: 100 }, { [k]: -100 }]),
  { shadows: 100, highlights: -100 },
  { exposure: 2, highlights: -100 },
  { shadows: 100, highlights: -100, whites: -100, blacks: 100, contrast: -100 },
  { pSh: 100, pDa: -100, pLi: 100, pHi: -100 },
  { pSh: -100, pDa: 100, pLi: -100, pHi: 100, pS1: 40, pS2: 50, pS3: 60 },
];
const out = await ramp(hard.map((r) => ({ ...r, ...V })));
const bad = hard.filter((_, i) => falls(out[i]));
check('no light or curve slider reverses tones ' + JSON.stringify(bad), !bad.length);
const [sh1, sh100, con] = await ramp([
  { shadows: 1, ...V },
  { shadows: 100, ...V },
  { contrast: -100, ...V },
]);
check('lifting shadows keeps white white', sh1[1023] > 253 && sh100[1023] > 253);
check('low contrast has no step beside black', con[8] - con[0] < 12);

// Edits saved before versions existed render as they always did. The numbers were read from the first release.
const saved = [
  [{ shadows: 100 }, [0, 39, 69, 90, 129, 189, 243]],
  [{ highlights: -100 }, [0, 21, 42, 63, 122, 144, 174]],
  [{ contrast: -100 }, [60, 91, 96, 102, 118, 134, 150]],
  [{ blacks: 100 }, [13, 59, 69, 82, 132, 191, 255]],
  [{ pSh: 100, pHi: -100 }, [0, 44, 80, 81, 127, 176, 255]],
];
const was = await ramp(saved.map((s) => s[0]));
saved.forEach(([r, want], i) => {
  const got = at(was[i]);
  check(
    `old edit ${JSON.stringify(r)} is unchanged ${got}`,
    got.every((v, j) => Math.abs(v - want[j]) <= 1),
  );
});

// Versions travel with copy and paste, presets and history.
const v = await ev(async () => {
  const { complete, pick, merge, defaults } = await import('./js/params.js');
  const { presetRecipe } = await import('./js/panels.js');
  const { isOldLight, updateLight } = await import('./js/light-tone.js');
  const o = complete({ shadows: 40 }),
    n = defaults(),
    pasted = complete(merge(n, pick(o, ['light']))),
    up = complete({ shadows: 40, masks: [{ p: { contrast: 10 } }] });
  const flagged = isOldLight(up);
  updateLight(up);
  return {
    old: o.lightV,
    exposureOnly: complete({ exposure: 1 }).lightV,
    empty: complete({}).lightV,
    pasted: pasted.lightV,
    colorOnly: complete(merge(n, pick(o, ['color']))).lightV,
    mine: presetRecipe(n, { p: { contrast: 20 } }).lightV,
    half: presetRecipe(n, { p: { contrast: 20 } }, 0.5).lightV,
    builtin: presetRecipe(n, { p: { contrast: 20 }, builtin: true }).lightV,
    keeps: presetRecipe(o, { p: { vibrance: 20 }, builtin: true }).lightV,
    flagged,
    updated: isOldLight(up),
  };
});
check('light versions travel correctly ' + JSON.stringify(v), JSON.stringify(Object.values(v)) === '[1,2,2,1,2,1,1,2,1,true,false]');

await open('s-grand-canyon');
await P({ shadows: 60, highlights: -60, lightV: 1 });
await ev(async () => (await import('./js/panels.js')).setTool('edit'));
await w(300);
const upd = pg.getByRole('button', { name: 'Update light controls' });
check('older edits offer an update', await upd.isVisible());
await shot('light-old-' + pg.viewportSize().width);
await upd.click();
await w(500);
check('update moves the photo to the new controls', !(await upd.isVisible()));

const splitCurve = await ev(async () => {
  const { regionCurve } = await import('./js/light-tone.js');
  return [
    [50, 50, 75],
    [85, 10, 15],
  ].every(([pS1, pS2, pS3]) => {
    const f = regionCurve({ pDa: 60, pLi: -60, pS1, pS2, pS3 });
    let last = -1;
    for (let i = 0; i <= 100; i++) {
      const y = f(i / 100);
      if (!(y >= last)) return false;
      last = y;
    }
    return true;
  });
});
check('curve split points that meet or cross still give a valid curve', splitCurve);

// Auto looks at the result and fixes a badly exposed photo in either direction.
const auto = await ev(async () => {
  const { engine } = await import('./js/core.js');
  const { defaults, effective } = await import('./js/params.js');
  const { autoLight, AUTO_KEYS } = await import('./js/light-auto.js');
  const E = engine(),
    b = await createImageBitmap(await (await fetch('photos/canazei-ridges.jpg')).blob(), { resizeWidth: 600 }),
    res = {};
  const mean = (s, p) => {
    const d = E.pixels(s, effective(p), 60, 40).data;
    let t = 0;
    for (let i = 0; i < d.length; i += 4) t += d[i + 1];
    return t / (d.length / 4);
  };
  for (const [n, k] of [
    ['dark', 0.3],
    ['fine', 1],
    ['light', 1.5],
  ]) {
    const c = document.createElement('canvas');
    c.width = b.width;
    c.height = b.height;
    const x = c.getContext('2d');
    x.drawImage(b, 0, 0);
    const im = x.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < im.data.length; i++) if (i % 4 < 3) im.data[i] *= k;
    x.putImageData(im, 0, 0);
    const s = E.addSource('auto-' + n, c, c.width, c.height),
      p = { ...defaults(), shadows: 33 };
    const one = autoLight(s, p, 'exposure');
    res[n] = [mean(s, defaults()), mean(s, { ...p, ...autoLight(s, p) }), Object.keys(one).join(), one.exposure];
    E.dropSource('auto-' + n);
  }
  return { res, n: AUTO_KEYS.length };
});
log('auto', auto.res);
check('auto brightens a dark photo', auto.res.dark[1] > auto.res.dark[0] + 35);
check('auto darkens a bright photo', auto.res.light[1] < auto.res.light[0] - 8);
check('auto leaves a good photo close', Math.abs(auto.res.fine[1] - auto.res.fine[0]) < 25);
check('auto can set one slider alone', auto.res.dark[2] === 'exposure' && auto.res.dark[3] > 0.5);

// The curve editor
const rec = () => ev(async () => structuredClone((await import('./js/stage.js')).D.rec.p));
await ev(async () => {
  const { D } = await import('./js/stage.js');
  const { setTool } = await import('./js/panels.js');
  D.sec = 'curve';
  setTool('edit');
});
await w(300);
const canvas = pg.locator('canvas.curve');
if (!(await canvas.isVisible())) await pg.getByText('Curve', { exact: true }).first().click();
await canvas.scrollIntoViewIfNeeded();
await w(300);
let box = await canvas.boundingBox();
const tap = async (x, y) => pg.mouse.click(box.x + box.width * x, box.y + box.height * (1 - y));
await tap(0.5, 0.52);
await w(300);
let c = (await rec()).curves.l;
check('a tap near the line adds a point on the line ' + JSON.stringify(c), c.length === 3 && Math.abs(c[1][0] - c[1][1]) < 0.01);
await canvas.press('Shift+ArrowUp');
const nudged = (await rec()).curves.l[1];
check('arrow keys nudge the point', Math.abs(nudged[1] - c[1][1] - 10 / 255) < 0.002);
await pg.getByLabel('Output', { exact: true }).fill('200');
await pg.getByLabel('Output', { exact: true }).press('Enter');
await w(200);
check('typing an output value moves the point', Math.abs((await rec()).curves.l[1][1] - 200 / 255) < 0.002);
await shot('light-curve-' + pg.viewportSize().width);
await pg.getByRole('button', { name: 'Delete point' }).click();
check('delete point works', (await rec()).curves.l.length === 2);
const handle = pg.getByRole('slider', { name: 'Shadows to darks' });
await handle.scrollIntoViewIfNeeded();
const hb = await handle.boundingBox();
await pg.mouse.move(hb.x + 22, hb.y + 22);
await pg.mouse.down();
await pg.mouse.move(hb.x + 22 + box.width, hb.y + 22, { steps: 4 });
await pg.mouse.up();
const sp = await rec();
check('split handles stop at their neighbor ' + [sp.pS1, sp.pS2], sp.pS1 === sp.pS2 - 5);

// Dragging on the photo starts from the line and edits the chosen channel.
await ev(async () => (await import('./js/stage.js')).startPick({ type: 'curve', chan: 'g' }));
const st = await pg.locator('.stage').boundingBox();
await pg.mouse.move(st.x + st.width / 2, st.y + st.height / 2);
await pg.mouse.down();
const start = (await rec()).curves.g;
await pg.mouse.move(st.x + st.width / 2, st.y + st.height / 2 - 40, { steps: 3 });
await pg.mouse.up();
const end = (await rec()).curves.g;
check(
  'drag on photo starts on the line',
  start.length === 3 && Math.abs(start[1][0] - start[1][1]) < 0.01 && end[1][1] > start[1][1] + 0.1,
);
await ev(async () => (await import('./js/stage.js')).endPick());

// Alt shows clipping only while the slider moves.
await ev(async () => {
  const { D } = await import('./js/stage.js');
  D.sec = 'light';
  (await import('./js/panels.js')).setTool('edit');
});
await w(200);
const peek = await ev(async () => {
  const { D } = await import('./js/stage.js');
  const r = document.querySelector('[data-k=whites] input[type=range]'),
    o = [];
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
  r.value = 60;
  r.dispatchEvent(new Event('input'));
  o.push(D.peek);
  dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
  o.push(D.peek);
  return o;
});
check('alt shows highlight clipping while dragging ' + peek, peek[0] === 6 && peek[1] === 0);
await shot('light-panel-' + pg.viewportSize().width);
