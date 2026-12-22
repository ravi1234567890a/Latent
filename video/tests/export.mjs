// Real exports in Chrome. Run: node video/tests/export.mjs [out folder] [files|1280|390]   (needs playwright-core or playwright, ffprobe)
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  out = process.argv[2] || '/tmp/export-test',
  req = createRequire(import.meta.url);
let chromium;
for (const n of ['playwright-core', 'playwright', '/opt/node22/lib/node_modules/playwright'])
  try {
    ({ chromium } = req(n));
    break;
  } catch {}
fs.mkdirSync(out, { recursive: true });
const T = {
  html: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  png: 'image/png',
  jpg: 'image/jpeg',
};
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': T[f.split('.').pop()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
let bad = 0;
const ok = (n, v, x = '') => (v || bad++, console.log(v ? 'PASS' : 'FAIL', n, x));
const open = async (w, h) => {
  const pg = await (
    await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800, isMobile: w < 800 })
  ).newPage();
  pg.on('pageerror', e => ok('page error ' + e.message, false));
  await pg.goto(`http://127.0.0.1:${srv.address().port}/video/index.html`);
  await pg.waitForFunction('window.latentVideo?.ready', null, { timeout: 60000 });
  await pg.evaluate(async () => {
    const A = window.latentVideo;
    await A.open(await A.demo());
  });
  await pg.waitForTimeout(1500);
  return pg;
};
const pull = async (pg, name) => {
  const s = await pg.evaluate(async () => {
    const f = new FileReader();
    f.readAsDataURL(window.R);
    await new Promise(r => (f.onload = r));
    return f.result.split(',')[1];
  });
  fs.writeFileSync(path.join(out, name), Buffer.from(s, 'base64'));
  return path.join(out, name);
};
const probe = f =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const exp = (pg, o) =>
  pg.evaluate(async o => {
    const X = await import('./js/export.js'),
      A = window.latentVideo;
    if (o.caps) A.q.caps = { on: true, style: {}, items: [{ id: 'c', s: 0, e: 9, text: 'Caption stays in view' }] };
    if (o.seqFps) A.q.fps = o.seqFps;
    const t = performance.now();
    let gap = 0,
      last = t;
    const iv = setInterval(() => ((gap = Math.max(gap, performance.now() - last)), (last = performance.now())), 10);
    window.R = await X.exportSeq(A.p, A.q, o, { setup: A.setup, burn: true });
    clearInterval(iv);
    return { size: R.size, disk: !!R.drop, ms: Math.round(performance.now() - t), gap: Math.round(gap) };
  }, o);

const part = process.argv[3];
if (!part || part === 'files') {
  const pg = await open(1280, 800);
  const cases = [
    ['match.mp4', { format: 'mp4', w: 1280, h: 720, mbps: 6, from: 20, to: 65 }],
    [
      'reel-fill.mp4',
      { format: 'mp4', w: 540, h: 960, mbps: 3, from: 20, to: 50, mode: 'fill', px: 0.5, safe: true, caps: true },
    ],
    [
      'reel-blur.mp4',
      { format: 'mp4', w: 540, h: 960, mbps: 3, from: 20, to: 50, mode: 'blur', safe: true, caps: true },
    ],
    ['sixty.mov', { format: 'mov', w: 640, h: 360, mbps: 2, from: 0, to: 30, fps: 59.94 }],
    ['web.webm', { format: 'webm', w: 640, h: 360, mbps: 2, from: 0, to: 30, fps: 24 }],
    ['sound.wav', { format: 'wav', from: 0, to: 90 }],
    ['sound.mp3', { format: 'mp3', from: 0, to: 90 }],
    ['small.gif', { format: 'gif', w: 540, h: 960, mode: 'bars', from: 0, to: 20 }],
  ];
  for (const [n, o] of cases) {
    try {
      const r = await exp(pg, o),
        f = await pull(pg, n),
        i = probe(f),
        v = i.streams.find(s => s.codec_type === 'video'),
        want = (o.to - o.from) / 30;
      ok(
        n,
        Math.abs(+i.format.duration - want) < 0.12 &&
          (!o.w || o.format === 'gif' || (v.width === o.w && v.height === o.h)),
        JSON.stringify({
          ...r,
          dur: i.format.duration,
          v: v && [
            v.codec_name,
            v.profile,
            v.width,
            v.height,
            v.avg_frame_rate,
            v.nb_frames,
            v.color_space,
            v.color_range,
          ],
          a: i.streams.find(s => s.codec_type === 'audio')?.codec_name,
        }),
      );
      if (/mp4|mov/.test(n)) {
        const d = fs.readFileSync(f);
        ok(n + ' index first', d.indexOf('moov') < d.indexOf('mdat'));
      }
      if (v && o.w % 8 === 0 && o.format !== 'gif')
        ok(n + ' standard video range', v.color_range === 'tv', v.color_range);
      execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-']);
      if (v)
        execFileSync('ffmpeg', [
          '-v',
          'error',
          '-y',
          '-ss',
          '0.5',
          '-i',
          f,
          '-frames:v',
          '1',
          path.join(out, n + '.jpg'),
        ]);
    } catch (e) {
      ok(n, false, e.message.slice(0, 400));
    }
  }
  ok(
    'cancel cleans up',
    await pg.evaluate(async () => {
      const X = await import('./js/export.js'),
        A = window.latentVideo,
        ac = new AbortController(),
        dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('latent-exports'),
        n = async () => {
          let i = 0;
          for await (const _ of dir.keys()) i++;
          return i;
        },
        n0 = await n();
      setTimeout(() => ac.abort(), 300);
      const e = await X.exportSeq(
        A.p,
        A.q,
        { format: 'mp4', w: 640, h: 360, mbps: 2 },
        { signal: ac.signal, setup: A.setup },
      ).catch(e => e.name);
      return e === 'AbortError' && (await new Promise(r => setTimeout(r, 300)), await n()) === n0;
    }),
  );
  ok(
    'a lost graphics chip is recovered',
    await pg.evaluate(async () => {
      const X = await import('./js/export.js'),
        A = window.latentVideo,
        get = HTMLCanvasElement.prototype.getContext;
      let gl;
      HTMLCanvasElement.prototype.getContext = function (t, ...a) {
        const r = get.call(this, t, ...a);
        if (t === 'webgl2') gl = r;
        return r;
      };
      let hit = 0;
      try {
        const b = await X.exportSeq(
          A.p,
          A.q,
          { format: 'mp4', w: 640, h: 360, mbps: 2, from: 0, to: 30 },
          {
            setup: A.setup,
            onProgress: f => {
              if (f > 0.3 && !hit++) gl.getExtension('WEBGL_lose_context').loseContext();
            },
          },
        );
        return hit > 0 && b.size > 1000;
      } catch (e) {
        return false;
      } finally {
        HTMLCanvasElement.prototype.getContext = get;
      }
    }),
  );
  for (const k of ['XML', 'OTIO', 'EDL']) {
    const t = await pg.evaluate(async k => {
      const X = await import('./js/interchange.js'),
        A = window.latentVideo,
        r = X['to' + k](A.p, A.q);
      return r;
    }, k);
    fs.writeFileSync(path.join(out, 'cut.' + k.toLowerCase()), t.text);
    console.log(k, t.notes.join(', '));
  }
  await pg.context().close();
}

for (const [w, h] of [
  [1280, 800],
  [390, 844],
]) {
  if (part && part !== String(w)) continue;
  const p = await open(w, h);
  await p.evaluate(() => (window.latentVideo.seek(60), window.latentVideo.exportDialog()));
  await p.waitForTimeout(3000);
  await p.getByRole('button', { name: /TikTok/ }).click();
  await p.waitForTimeout(3000);
  await p.screenshot({ path: `${out}/dialog-${w}.jpg`, type: 'jpeg' });
  ok(
    `dialog fits ${w}`,
    await p.evaluate(() => {
      const d = document.querySelector('.xd');
      return d.scrollWidth <= d.clientWidth + 1;
    }),
  );
  await p.evaluate(() => {
    const A = window.latentVideo;
    A.q.clips = A.q.clips.filter(c => c.s < 20);
    for (const c of A.q.clips) c.d = Math.min(c.d, 20 - c.s);
  });
  await p.locator('.xd .close, .xd [aria-label=Close]').first().click();
  await p.evaluate(() => window.latentVideo.exportDialog());
  await p.waitForTimeout(1500);
  await p.getByRole('button', { name: /Small draft/ }).click();
  await p.waitForTimeout(1000);
  await p.getByRole('button', { name: 'Add to queue' }).click();
  await p.getByRole('button', { name: /^Square/ }).click();
  await p.waitForTimeout(1000);
  await p.getByRole('button', { name: 'Export', exact: true }).last().click();
  await p
    .waitForFunction(
      () => window.latentVideo.exports.length === 2 && window.latentVideo.exports.every(j => j.state === 'done'),
      null,
      { timeout: 180000 },
    )
    .catch(() => {});
  ok(
    `queue finishes ${w}`,
    true === (await p.evaluate(() => window.latentVideo.exports.every(j => j.state === 'done'))),
    JSON.stringify(await p.evaluate(() => window.latentVideo.exports.map(j => [j.file, j.state, j.blob?.size, j.err]))),
  );
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}/queue-${w}.jpg`, type: 'jpeg' });
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 15000 }).catch(() => null),
    p.getByRole('button', { name: 'Save', exact: true }).first().click(),
  ]);
  ok(`save ${w}`, !!dl, dl?.suggestedFilename());
  await p.context().close();
}
await b.close();
srv.close();
console.log(bad ? bad + ' failed' : 'All passed');
process.exit(bad ? 1 : 0);
