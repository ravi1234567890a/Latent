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
    // on the timeline
    const px = await p.evaluate(async () => {
      const A = latentVideo; A.addMedia(A.p.media[0], 'overwrite', 0); A.seek(40); await new Promise(r => setTimeout(r, 2500));
      const c = A.F.map.values().next().value; return { ts: c?.cur?.ts, fps: A.q.fps, f: A.S.f };
    });
    ok('ProRes on the timeline', px.ts > 1.2, px);
    ok('no page errors', !p.errs.length, p.errs);
  },
};
for (const [n, f] of Object.entries(tests)) if (!only || only === n) { console.log('--', n); await f().catch(e => ok(n, false, String(e.stack))); }
await b.close();
srv.close();
process.exit(bad ? 1 : 0);
