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
const falls = (a) => {
  let top = 0,
    n = 0;
  for (const v of a) {
    if (v < top - 0.8) n++;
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
await shot('light-old');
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
