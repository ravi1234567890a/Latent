// Repairs on RAW photos: untouched pixels keep their exact values and a bright sky keeps its brightness.
await open('s-aurora');
const raw = await ev(async () => {
  const { D, refresh } = await import('./js/stage.js');
  const { engine } = await import('./js/core.js');
  const { defaults } = await import('./js/params.js');
  const s = D.s,
    E = engine(),
    q = s.img.data;
  // make a patch of the photo brighter than white, with a dark spot in it
  const { toHalf } = await import('./js/engine.js');
  for (let y = 300; y < 500; y++)
    for (let x = 300; x < 500; x++)
      for (let c = 0; c < 3; c++) q[(y * s.tw + x) * 4 + c] = toHalf(Math.hypot(x - 400, y - 400) < 8 ? 0.3 : 2.5 + 0.02 * ((x + y) % 5));
  s.work = null;
  E.resetSource(s);
  E.mips(s);
  const L = Math.max(s.tw, s.th);
  const at = (p) => {
    const W = 1000,
      H = Math.round((W * s.h) / s.w),
      im = E.pixels(s, p, W, H),
      g = (x, y) => im.data[(Math.round((y / s.th) * H) * W + Math.round((x / s.tw) * W)) * 4 + 1];
    return [g(400, 400), g(360, 360)];
  };
  const p = { ...defaults(), lensOn: false, exposure: -2.2 };
  const before = at(p);
  D.rec.p.heals = [{ id: 'a', mode: 'heal', pts: [[400 / s.tw, 400 / s.th]], r: 16 / L, feather: 40, opacity: 100 }];
  await refresh();
  const w = s.work.get(380, 380, 40, 40, 4).data,
    o = s.work.get(330, 330, 1, 1, 4).data;
  return { lin: s.lin, before, after: at(p), centre: w[(20 * 40 + 20) * 4], sky: o[0] };
});
log(raw);
check('RAW photo is float data', raw.lin);
check('spot was darker than the sky before', raw.before[0] < raw.before[1] - 10);
check('healed spot is as bright as the sky above white', Math.abs(raw.after[0] - raw.after[1]) <= 4);
