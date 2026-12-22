// Import and source media tests. Needs puppeteer-core, Chrome and a folder of clips made with ffmpeg:
//   node video/tests/media.mjs <clips folder>
import P from 'puppeteer-core';
import http from 'http';
import fs from 'fs';
import path from 'path';
const root = path.resolve(import.meta.dirname, '../..'),
  clips = path.resolve(process.argv[2]),
  only = process.argv[3];
const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', mp4: 'video/mp4', mp3: 'audio/mpeg', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg' };
const srv = http
  .createServer((q, r) => {
    const f = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0])));
    fs.readFile(f, (e, d) => {
      r.writeHead(e ? 404 : 200, { 'content-type': T[f.split('.').pop()] || 'application/octet-stream' });
      r.end(d);
    });
  })
  .listen(0);
const url = `http://127.0.0.1:${srv.address().port}/video/index.html`;
let bad = 0;
const ok = (n, c, x) => {
  if (!c) bad++;
  console.log(c ? 'PASS' : 'FAIL', n, x === undefined ? '' : JSON.stringify(x));
};
const wait = n => new Promise(r => setTimeout(r, n));
const b = await P.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist'],
  protocolTimeout: 300000,
});
export const open = async (w = 1440, hh = 900, phone = false) => {
  const c = await b.createBrowserContext(),
    p = await c.newPage();
  await p.setViewport({ width: w, height: hh, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  p.errs = [];
  p.on('pageerror', e => p.errs.push(String(e.stack).slice(0, 300)));
  await p.goto(url);
  await p.waitForFunction('window.latentVideo?.ready');
  await p.evaluate(async () => {
    const A = latentVideo;
    await A.openWith(async () => A.open((await import('./js/model.js')).newProject('Test')));
  });
  p.add = async (...names) => {
    const i = await p.$('#file');
    await p.evaluate(() => {
      const f = document.querySelector('#file');
      f.accept = '';
      f.value = '';
      window.got = null;
      f.onchange = async () => (window.got = (await latentVideo.importFiles([...f.files])).map(m => m.id));
    });
    await i.uploadFile(...names.map(n => path.join(clips, n)));
    await p.waitForFunction('window.got', { timeout: 60000 });
    return p.evaluate(() => got.map(i => { const { thumb, ...m } = latentVideo.media(i); return m; }));
  };
  p.toasts = () => p.$$eval('#toasts > div', e => e.map(x => x.textContent));
  return p;
};
const tests = {
  async formats() {
    const p = await open();
    // [file, size, has sound]
    for (const [f, w, sound] of [['prores.mov', 960, true], ['prores4444.mov', 960, true], ['cam.ts', 960, true], ['cam.mkv', 960, false], ['rot.mov', 540, true]]) {
      const [m] = await p.add(f);
      if (!m) { ok(f, false, await p.toasts()); continue; }
      const r = await p.evaluate(async id => {
        const A = latentVideo, MD = await import('./js/media.js'), m = A.media(id), o = await MD.openMedia(m);
        const s = await o.vs.getSample(1), c = new OffscreenCanvas(32, 18), x = c.getContext('2d');
        const t = s.timestamp; s.draw(x, 0, 0, 32, 18); s.close();
        const d = x.getImageData(0, 0, 32, 18).data; let v = 0; for (let i = 0; i < d.length; i += 4) v += d[i] + d[i + 1] + d[i + 2];
        const [l] = await MD.pcm(m, 1, 0.5);
        return { t, light: v / (d.length / 4) / 3, loud: Math.max(...l) };
      }, m.id);
      ok(f, m.width === w && Math.abs(m.duration - 4) < 0.15 && m.hasAudio === sound && r.t > 0.9 && r.t <= 1.001 && r.light > 15 && (sound ? r.loud > 0.05 : r.loud === 0), { d: m.duration, base: m.base, w: m.width, codec: m.codec, ...r });
    }
    ok('silent import is explained', (await p.toasts()).some(t => /AC3 sound/.test(t)));
    const h = await p.add('hevc.mov');
    ok('HEVC plays or is explained', h.length === 1 || (await p.toasts()).some(t => /HEVC/.test(t)), await p.toasts());
    await wait(1000);
    ok('steady clips are not called uneven', await p.evaluate(() => latentVideo.p.media.every(m => !m.vfr)));
    // on the timeline
    const px = await p.evaluate(async () => {
      const A = latentVideo; A.addMedia(A.p.media[0], 'overwrite', 0); A.seek(40); await new Promise(r => setTimeout(r, 2500));
      const c = A.F.map.values().next().value; return { ts: c?.cur?.ts, fps: A.q.fps, f: A.S.f };
    });
    ok('ProRes on the timeline', px.ts > 1.2, px);
    ok('no page errors', !p.errs.length, p.errs);
  },

  async viewer() {
    const p = await open();
    const [a, r] = await p.add('vfr.mp4', 'prores.mov');
    await p.evaluate(() => latentVideo.panels.update());
    await p.click(`.own .card`);
    await p.waitForFunction(() => document.querySelector('#src video')?.videoWidth);
    const box = await p.evaluate(() => [document.querySelector('#src').offsetWidth, document.querySelector('#mon').offsetWidth]);
    ok('viewer sits beside the edit', box[0] > 200 && box[1] > 200, box);
    const seek = t => p.evaluate(async t => { const v = document.querySelector('#src video'); v.currentTime = t; await new Promise(r => (v.onseeked = r)); }, t);
    const bar = await p.$eval('#src .sbar', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
    const at = (t, D = 20) => bar[0] + 12 + (t / D) * (bar[2] - 24);
    await p.mouse.click(at(5), bar[1] + 20); await p.keyboard.press('i');
    await p.mouse.click(at(8), bar[1] + 20); await p.keyboard.press('o');
    const mk = () => p.evaluate(i => { const m = latentVideo.media(i); return [m.mi, m.mo]; }, a.id);
    let m = await mk();
    ok('I and O mark the clip', Math.abs(m[0] - 5) < 0.15 && Math.abs(m[1] - 8) < 0.2, m);
    ok('the edit has no marks', await p.evaluate(() => latentVideo.S.in == null && latentVideo.S.out == null));
    await p.mouse.move(at(m[1]) + 5, bar[1] + 20); await p.mouse.down(); await p.mouse.move(at(10) + 5, bar[1] + 20, { steps: 4 }); await p.mouse.up();
    m = await mk(); ok('drag the out handle', Math.abs(m[1] - 10) < 0.2, m);
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/viewer.png' });
    await p.keyboard.press(','); await wait(300);
    let c = await p.evaluate(() => latentVideo.q.clips.map(c => [c.in, c.d, latentVideo.q.fps, latentVideo.q.tracks.find(t => t.id === c.tr).kind]));
    ok('insert uses the chosen part', c.length === 2 && Math.abs(c[0][0] - m[0]) < 1e-3 && Math.abs(c[0][1] / c[0][2] - (m[1] - m[0])) < 0.05, c);
    await p.keyboard.press('Escape'); ok('closes', await p.evaluate(() => !document.querySelector('#app').classList.contains('src')));
    await p.click('.own .card'); await wait(500);
    ok('marks are kept after closing', JSON.stringify(await mk()) === JSON.stringify(m));
    await p.evaluate(() => { const A = latentVideo; A.S.in = 30; A.S.out = 60; A.takeSource('overwrite', { audio: false }); }); await wait(200);
    ok('three-point overwrite fills the range', await p.evaluate(() => latentVideo.q.clips.some(c => c.s === 30 && c.d === 30)));
    await p.evaluate(i => latentVideo.subclip(latentVideo.media(i)), a.id); await wait(600);
    const sub = await p.evaluate(async () => { const A = latentVideo, m = A.p.media.at(-1), MD = await import('./js/media.js'); const b = await MD.getBlob(m); return [m.name, m.mi, m.mo, b.size, A.p.media[0].mi]; });
    ok('subclip', sub[0] === 'vfr part 1' && sub[1] === m[0] && sub[3] > 1000 && sub[4] == null, sub);
    await p.evaluate(i => latentVideo.openSource(latentVideo.media(i)), r.id);
    await p.waitForFunction(() => { const c = document.querySelector('#src .pv canvas'); if (!c) return false; const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data; return d[3] > 0; }, { timeout: 15000 });
    await p.keyboard.press('Space'); await wait(1500);
    const tc = await p.$eval('#src .mono', e => e.textContent); await p.keyboard.press('Space');
    ok('ProRes plays in the viewer', tc > '00:00:00;20', tc);
    await wait(1500);
    // pictures, waveforms and the frame rate check run one after another in the background
    const later = (f, ...a) => p.waitForFunction(f, { timeout: 40000 }, ...a).then(() => true, () => false);
    ok('cards get pictures', await later(() => { const e = [...document.querySelectorAll('.own .card .im')]; return e.length === 3 && e.every(x => x.style.backgroundImage); }));
    ok(
      'program controls fit',
      await p.$eval('#transport', t => {
        const r = [...t.children]
          .filter(e => e.offsetWidth && !e.classList.contains('sp'))
          .map(e => e.getBoundingClientRect());
        return r.every((x, i) => !i || x.left >= r[i - 1].right - 1) && r.at(-1).right <= t.getBoundingClientRect().right;
      }),
    );
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/viewer2.png' });
 ok('late frame rate change is found', await later(i => latentVideo.media(i).vfr === true, a.id));
    ok('no page errors', !p.errs.length, p.errs);
  },
  async phone() {
    const p = await open(390, 664, true);
    const [a] = await p.add('vfr.mp4');
    await p.evaluate(i => latentVideo.openSource(latentVideo.media(i)), a.id);
    await p.waitForFunction(() => document.querySelector('.srcsheet video')?.videoWidth); await wait(500);
    const r = await p.$eval('.srcsheet .sbar', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width]; });
    const X = t => r[0] + 12 + (t / 20) * (r[2] - 24);
    const drag = async (x0, x1) => { await p.touchscreen.touchStart(x0, r[1] + 30); for (let i = 1; i < 6; i++) await p.touchscreen.touchMove(x0 + ((x1 - x0) * i) / 5, r[1] + 30); await p.touchscreen.touchEnd(); };
    await drag(X(0), X(4)); await drag(X(20), X(9)); await wait(200);
    const m = await p.evaluate(i => [latentVideo.media(i).mi, latentVideo.media(i).mo], a.id);
    ok('touch handles', Math.abs(m[0] - 4) < 0.7 && Math.abs(m[1] - 9) < 0.7, m);
    ok('fits 390 px', await p.evaluate(() => document.documentElement.scrollWidth <= 390 && [...document.querySelectorAll('.srcsheet button')].every(b => { const r = b.getBoundingClientRect(); return r.right <= 390 && r.bottom <= innerHeight; })));
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/phone.png' });
    await p.evaluate(() => [...document.querySelectorAll('.srcsheet .go')].at(-1).click()); await wait(500);
    const c = await p.evaluate(() => latentVideo.q.clips.map(c => [c.in, c.d / latentVideo.q.fps]));
    ok('adds only the chosen part', c.length === 2 && c[0][0] === m[0] && Math.abs(c[0][1] - (m[1] - m[0])) < 0.05, c);
    await p.evaluate(i => latentVideo.panels.take(latentVideo.media(i)), a.id); ok('tap to add still works', await p.evaluate(() => latentVideo.q.clips.length === 4));
    await p.evaluate(() => { latentVideo.panels.show('media'); }); await wait(500);
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/phonemedia.png' });
    ok('no page errors', !p.errs.length, p.errs);
  },
  async relink() {
    const p = await open();
    const [a] = await p.add('vfr.mp4');
    const lose = () => p.evaluate(async () => { const A = latentVideo, MD = await import('./js/media.js'); if (!A.q.clips.length) A.addMedia(A.p.media[0]); MD.missing.add(A.p.media[0].id); A.panels.update(); });
    const off = () => p.evaluate(() => latentVideo.offline().length);
    await lose(); ok('missing file is offered', await p.$eval('.offbar', e => e.textContent) === 'Find 1 missing file');
    // the same name on a different clip must not be taken
    fs.mkdirSync(path.join(clips, 'x'), { recursive: true }); fs.copyFileSync(path.join(clips, 'cam.mkv'), path.join(clips, 'x/vfr.mp4')); fs.copyFileSync(path.join(clips, 'vfr.mp4'), path.join(clips, 'x/renamed.mp4'));
    const n = await p.add('x/vfr.mp4'); ok('a different file with the same name is not swapped in', n.length === 1 && (await off()) === 1);
    await p.click('.offbar'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/relink.png' });
    const [fc] = await Promise.all([p.waitForFileChooser(), p.click('.dlg .end .go')]); await fc.accept([path.join(clips, 'x/renamed.mp4')]);
    await p.waitForFunction(() => !latentVideo.offline().length && !document.querySelector('.dlg'), { timeout: 20000 });
    ok('a renamed original is matched', await p.evaluate(i => latentVideo.media(i).name === 'vfr.mp4' && !document.querySelector('.dlg'), a.id));
    await lose(); const back = await p.add('vfr.mp4'); ok('importing it again also works', back.length === 0 && (await off()) === 0);
    ok('no page errors', !p.errs.length, p.errs);
  },
  async proxy() {
    const p = await open();
    const ms = await p.add('prores.mov', 'cam.ts', 'vfr.mp4');
    ok('heavy clips get an offer', (await p.toasts()).some(t => /heavy/.test(t)), await p.toasts());
    await p.evaluate(ids => { latentVideo.panels.update(); latentVideo.proxies.add(ids.map(i => latentVideo.media(i))); }, ms.map(m => m.id));
    await wait(700); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/proxy.png' });
    await p.waitForFunction(() => !latentVideo.proxies.now, { timeout: 240000 });
    for (const m of ms) {
      const r = await p.evaluate(async i => { const MD = await import('./js/media.js'), m = latentVideo.media(i); if (!m.proxy) return null; const o = await MD.openMedia(m, true), g = await MD.openMedia(m), s = await o.vs.getSample(2), z = await g.vs.getSample(2); const r = [o.v.displayWidth, o.v.displayHeight, s.timestamp, z.timestamp, !!o.a, await o.v.computeDuration(), (await MD.store.get('files', i + '#p')).blob.size]; s.close(); z.close(); return r; }, m.id);
      ok('light copy of ' + m.name, r && Math.min(r[0], r[1]) === 540 && Math.abs(r[2] - r[3]) < 0.02 && Math.abs(r[5] - m.duration) < 0.1, r);
    }
    ok('no page errors', !p.errs.length, [p.errs, await p.toasts()]);
  },
};
for (const [n, f] of Object.entries(tests)) if (!only || only === n) { console.log('--', n); await f().catch(e => ok(n, false, String(e.stack))); }
await b.close();
srv.close();
process.exit(bad ? 1 : 0);
