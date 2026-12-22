// Imports a camera RAW file given in RAW=<path> and checks that it opens upright, matched and not as a preview.
//   RAW=photo.nef node tests/run.mjs tests/raw.js
const [r] = await imp([process.env.RAW]);
await open(r[0]);
const v = await ev(async () => {
  const { D } = await import('./js/stage.js');
  return { w: D.rec.w, h: D.rec.h, tw: D.rec.tw, rv: D.rec.rv, note: D.s.note || '', linear: D.s.lin, exif: D.rec.exif };
});
log(v);
check('RAW data is decoded', v.linear && v.rv === 2 && !/preview/.test(v.note));
check('camera details are read', !!v.exif.model);
await shot('raw');
