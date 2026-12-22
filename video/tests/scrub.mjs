// On a machine without a graphics chip a drag back over 100 frames showed about 15 pictures before frames were kept.
// Dragging the playhead: pictures keep up, small copies match, and the exact frame shows at rest.
import { start, open, check, phone } from './lib.mjs';
const { browser, url, close } = await start();
const ctx = await browser.newContext(phone),
  p = await open(ctx, url);
const r = await p.evaluate(async () => {
  const A = latentVideo,
    M = await import('./js/model.js'),
    out = {};
  await A.openWith(async () => {
    await A.open(M.newProject('x'));
    A.addMedia(await A.loadSample(A.samples.video[0]));
  });
  const wait = ms => new Promise(r => setTimeout(r, ms)),
    idle = async () => {
      await wait(220);
      while (A.busy) await wait(5);
    },
    cur = () => [...A.F.map.values()][0],
    shown = () => (cur().alt || cur().cur).ts,
    pixels = () => {
      A.paint(A.S.f);
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 18;
      const x = c.getContext('2d');
      x.drawImage(A.C.canvas, 0, 0, 32, 18);
      return x.getImageData(0, 0, 32, 18).data;
    };
  const drag = async (a, b, s) => {
    const seen = new Set();
    for (let f = a; b > a ? f < b : f > b; f += s) {
      A.seek(f, true);
      await new Promise(r => requestAnimationFrame(r));
      seen.add(shown());
    }
    return seen.size;
  };
  A.seek(300);
  await idle();
  await wait(1500);
  out.back = await drag(300, 200, -1);
  await idle();
  out.rest = [Math.round(shown() * 30), A.S.f, !!cur().alt];
  // a kept copy against the exact frame
  const kept = [...A.scrub.cache.all].map(e => Math.round(e.ts * 30)).filter(f => Math.abs(f - A.S.f) > 3);
  A.seek(kept[0], true);
  await wait(60);
  while (A.busy) await wait(2);
  out.small = !!cur().alt;
  const a = pixels();
  await idle();
  const b = pixels(),
    off = (u, w) => u.reduce((n, v, i) => n + Math.abs(v - w[i]), 0) / u.length;
  out.diff = off(a, b);
  A.seek(190);
  await idle();
  out.other = off(a, pixels()); // a different frame, for comparison
  out.jump = await drag(700, 100, -8);
  await idle();
  out.rest2 = [Math.round(shown() * 30), A.S.f];
  out.kept = A.scrub.cache.all.size;
  A.play();
  await wait(1200);
  A.pause();
  await idle();
  out.rest3 = [Math.round(shown() * 30), A.S.f];
  return out;
});
console.log(JSON.stringify(r));
check(r.back > 22, `dragging back 100 frames shows ${r.back} pictures`);
check(r.rest[0] === r.rest[1] && !r.rest[2], 'the exact full-size frame shows at rest');
check(
  r.small && r.diff < 6 && r.diff < r.other / 2,
  `small copies match the frame (difference ${r.diff.toFixed(1)}, another frame ${r.other.toFixed(1)})`,
);
check(r.jump > 12 && r.rest2[0] === r.rest2[1], 'a fast drag keeps moving and ends on the exact frame');
check(r.kept <= 80, `kept frames are limited (${r.kept})`);
check(r.rest3[0] === r.rest3[1], 'pausing playback shows the exact frame');
check(!p.errors.length, 'no errors ' + p.errors.join(' | ').slice(0, 300));
await ctx.close();
close();
