// Film grain and vignette: old edits keep their look, grain is the same at every size, and the vignette center and styles work.
const phoneSize = pg.viewportSize().width < 900;
await open('s-lake-meadow');

const old = await ev(async () => {
  const { complete, defaults, merge, pick, mixRecipe, effective } = await import('./js/params.js');
  const { stampPreset } = await import('./js/light-tone.js');
  const v1 = complete({ grain: 40 });
  return {
    old: v1.grainV,
    blank: complete({}).grainV,
    kept: complete({ grain: 40, grainV: 2 }).grainV,
    synced: merge(defaults(), pick(v1, ['effects'])).grainV,
    user: stampPreset({ grain: 20 }).grainV,
    builtin: stampPreset({ grain: 20 }, true).grainV,
    mixed: mixRecipe(v1, { grain: 20, grainV: 2 }, 0.5).grainV,
    off: effective({ ...defaults(), grain: 50, vigX: 50, off: { effects: true } }),
  };
});
check('old photos keep the earlier grain', old.old === 1 && old.synced === 1 && old.user === 1, JSON.stringify(old).slice(0, 120));
check('new photos and presets get the new grain', old.blank === 2 && old.kept === 2 && old.builtin === 2 && old.mixed === 2);
check('the section switch turns both off', old.off.grain === 0 && old.off.vigX === 0);

const g = await ev(async () => {
  const { engine } = await import('./js/core.js'),
    { D } = await import('./js/stage.js'),
    { complete } = await import('./js/params.js'),
    E = engine(),
    s = D.s,
    flat = [
      [0, 0.5],
      [1, 0.5],
    ];
  const gray = (o) => complete({ curves: { l: flat, r: flat, g: flat, b: flat }, saturation: -100, grain: 50, grainV: 2, ...o }),
    [w, h] = E.size(s, gray()),
    px = (p, scale, x, y, W, H) => {
      const d = E.pixels(s, p, W, H, { view: [x / w, y / h, W / (w * scale), H / (h * scale)] }).data;
      return { W, H, d: new Uint8ClampedArray(d) };
    },
    spread = (a) => {
      const m = a.reduce((x, y) => x + y, 0) / a.length;
      return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
    },
    red = (q) => [...q.d].filter((_, i) => i % 4 === 0),
    shrunk = (q, n) => {
      const o = [];
      for (let y = 0; y < q.H; y += n)
        for (let x = 0; x < q.W; x += n) {
          let t = 0;
          for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) t += q.d[((y + j) * q.W + x + i) * 4];
          o.push(t / n / n);
        }
      return o;
    };
  const full = px(gray(), 1, 100, 100, 800, 800),
    quarter = px(gray(), 0.25, 100, 100, 200, 200),
    left = px(gray(), 1, 100, 100, 400, 200),
    right = px(gray(), 1, 300, 100, 400, 200),
    again = px(gray(), 1, 100, 100, 400, 200),
    colour = px(gray({ grainColor: 100 }), 1, 100, 100, 200, 200),
    hw = { ...gray(), crop: { x: 0.6, y: 0.6, w: 0.5, h: 0.5, a: 0 } };
  let seam = 0,
    same = 0,
    tint = 0,
    neutral = 0;
  for (let y = 0; y < 200; y++)
    for (let x = 0; x < 200; x++) seam = Math.max(seam, Math.abs(left.d[(y * 400 + x + 200) * 4] - right.d[(y * 400 + x) * 4]));
  left.d.forEach((v, i) => (same += v !== again.d[i]));
  for (let i = 0; i < colour.d.length; i += 4) tint += Math.abs(colour.d[i] - colour.d[i + 2]);
  for (let i = 0; i < full.d.length; i += 4) neutral = Math.max(neutral, Math.abs(full.d[i] - full.d[i + 2]));
  // Cropping must not move the grain: the same spot of the photo, seen through a crop.
  const cr = E.pixels(s, hw, 200, 200, { view: [0, 0, 200 / (w * 0.5), 200 / (h * 0.5)] }).data,
    un = px(gray(), 1, Math.round(w * 0.35), Math.round(h * 0.35), 200, 200).d;
  let moved = 0;
  for (let i = 0; i < un.length; i += 4) moved += Math.abs(un[i] - cr[i]) / 40000;
  const v1 = spread(red(px({ ...gray(), grainV: 1 }, 1, 100, 100, 800, 800)));
  return {
    full: spread(red(full)),
    quarter: spread(red(quarter)),
    expect: spread(shrunk(full, 4)),
    v1,
    seam,
    same,
    tint: tint / 40000,
    neutral,
    moved,
  };
});
const info = JSON.stringify(g, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v));
check('new grain is as strong as before at full size', Math.abs(g.full / g.v1 - 1) < 0.2, info);
check('small views show the grain a shrunk photo would', Math.abs(g.quarter / g.expect - 1) < 0.25);
check('grain is steady and joins across export tiles', g.same === 0 && g.seam <= 2);
check('cropping does not move the grain', g.moved < 2.5);
check('color grain only when asked', g.neutral <= 1 && g.tint > 4);

const v = await ev(async () => {
  const { engine } = await import('./js/core.js'),
    { D } = await import('./js/stage.js'),
    { complete, setVigCenter } = await import('./js/params.js'),
    E = engine(),
    light = (o) => {
      const d = E.pixels(D.s, complete(o), 60, 40).data,
        at = (x, y) => d[(y * 60 + x) * 4] + d[(y * 60 + x) * 4 + 1] + d[(y * 60 + x) * 4 + 2];
      return { d: [...d], tl: at(1, 1), tr: at(58, 1), bl: at(1, 38), br: at(58, 38) };
    };
  const none = light({}),
    base = light({ vig: -70 }),
    named = light({ vig: -70, vigStyle: 'light' }),
    corner = light({ vig: -70, vigX: -90, vigY: -90 }),
    centre = {};
  setVigCenter(centre, 0.05, 0.95);
  const chroma = (q) => {
    let t = 0;
    for (let i = 0; i < 240; i += 4) t += Math.max(q.d[i], q.d[i + 1], q.d[i + 2]) - Math.min(q.d[i], q.d[i + 1], q.d[i + 2]);
    return t;
  };
  return {
    same: base.d.every((x, i) => x === named.d[i]),
    keepsNear: corner.tl / none.tl,
    darkensFar: corner.br / none.br,
    paint: light({ vig: -100, vigStyle: 'paint', vigMid: 0 }).tl,
    rich: [chroma(base), chroma(light({ vig: -70, vigStyle: 'color' }))],
    centre,
  };
});
check('the first vignette style is the one photos already use', v.same);
check(
  'the vignette center moves',
  v.keepsNear > 0.95 && v.darkensFar < 0.6 && v.centre.vigX === -100 && v.centre.vigY === 100,
  JSON.stringify(v),
);
check('paint covers with black, rich color keeps color', v.paint < 20 && v.rich[1] > v.rich[0] * 1.1);

const x = await ev(async () => {
  const { parsePreset, toXMP } = await import('./js/preset-io.js'),
    { complete } = await import('./js/params.js'),
    p = { vig: -30, vigStyle: 'paint', grain: 25 },
    text = toXMP(complete(p), 'Test').replace(/\s+/g, ' ');
  return { style: /PostCropVignetteStyle="3"/.test(text), p: parsePreset(text, 'Test.xmp').p };
});
check('Lightroom files carry the vignette style', x.style && x.p.vigStyle === 'paint' && x.p.grainV === 2, JSON.stringify(x));

// The panel
await ev(async () => {
  const { D } = await import('./js/stage.js'),
    m = await import('./js/panels.js');
  Object.assign(D.rec.p, { grain: 30, grainV: 1 });
  m.setTool('edit');
  D.sec = 'effects';
  m.build();
});
if (!phoneSize) await pg.getByRole('button', { name: 'Effects', exact: true }).first().click();
await pg.waitForTimeout(400);
const press = (t) =>
  ev((t) => [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === t)?.click(), t);
const now = () => ev(async () => JSON.parse(JSON.stringify((await import('./js/stage.js')).D.rec.p)));
await press('Update grain');
check('the panel can update old grain', (await now()).grainV === 2);
await press('Paint');
let p = await now();
check('choosing a style turns the vignette on', p.vigStyle === 'paint' && p.vig < 0);
await press('Tap to center');
const box = await pg.locator('#stage canvas, canvas').first().boundingBox();
await pg.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.45);
await pg.waitForTimeout(300);
p = await now();
check('tapping the photo moves the center', p.vigX < -10, `${p.vigX} ${p.vigY}`);
await shot('vignette' + (phoneSize ? '-phone' : ''));
check('nothing is wider than the page', await ev(() => document.documentElement.scrollWidth <= innerWidth));
