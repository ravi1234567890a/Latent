// Runs a test script against this copy of the app in headless Chrome, or in Safari's engine.
//   node tests/run.mjs tests/smoke.js [width] [height]
//   ENGINE=webkit node tests/run.mjs tests/smoke.js [width] [height]
// The script gets: pg (Playwright page), shot(name), w(ms), log(...), check(name, ok) and the helpers in pre.js.
// Screenshots and downloads go to tests/out/.
import { createRequire } from 'module';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Skip, webkitPage } from './webkit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const load = () => {
  for (const base of [path.join(root, 'x.js'), '/opt/node-tools/node_modules/x.js']) {
    try {
      return createRequire(base)('playwright-core');
    } catch {}
  }
  throw new Error('playwright-core is missing. Run: npm i --no-save playwright-core');
};
const safari = process.env.ENGINE === 'webkit';
const [, , script, W = '1200', H = '760'] = process.argv;
const out = path.join(here, 'out');
fs.mkdirSync(out, { recursive: true });

const TYPES = {
  html: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
  jpg: 'image/jpeg',
  woff2: 'font/woff2',
};
const server = http.createServer((q, r) => {
  const frame = q.url.match(/^\/__frame\?(\d+)x(\d+)$/); // a phone-sized window for webkit.mjs
  if (frame) {
    r.writeHead(200, { 'content-type': 'text/html' });
    return r.end(
      `<!doctype html><body style="margin:0"><iframe src="/index.html" allow="fullscreen" style="border:0;display:block;width:${frame[1]}px;height:${frame[2]}px"></iframe>`,
    );
  }
  const file = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(r);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

let failed = 0;
const log = (...a) => console.log(...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
const check = (name, ok) => {
  if (!ok) failed++;
  log(ok ? 'PASS' : 'FAIL', name);
};
async function chromePage() {
  const browser = await load().chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const cx = await browser.newContext({ viewport: { width: +W, height: +H }, hasTouch: +W < 900, acceptDownloads: true });
  const pg = await cx.newPage();
  pg.setDefaultTimeout(9000);
  pg.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && log('console:', m.text().slice(0, 400)));
  pg.on('pageerror', (e) => check('no page error: ' + (e.stack || e.message).slice(0, 600), false));
  pg.on('download', async (d) => {
    const p = path.join(out, path.basename(d.suggestedFilename()));
    await d.saveAs(p);
    log('download', p, fs.statSync(p).size);
  });
  return { page: pg, errors() {}, close: () => browser.close() };
}
const session = safari
  ? await webkitPage({ width: +W, height: +H, onerror: (e) => check('no page error: ' + e.slice(0, 600), false) })
  : await chromePage();
const pg = session.page;
try {
  const shot = (n) =>
    pg.screenshot({ path: path.join(out, n + (safari ? '-webkit.png' : '.jpg')), ...(safari ? {} : { type: 'jpeg', quality: 80 }) });
  const w = (ms) => pg.waitForTimeout(ms);
  await pg.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await pg.waitForFunction('window.latentReady', null, { timeout: 25000 });
  const code = fs.readFileSync(path.join(here, 'pre.js'), 'utf8') + '\n' + fs.readFileSync(script, 'utf8');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  try {
    await new AsyncFunction('pg', 'shot', 'w', 'log', 'check', 'require', code)(pg, shot, w, log, check, createRequire(import.meta.url));
  } catch (e) {
    if (e instanceof Skip) log('SKIP the rest needs Chrome:', e.message);
    else {
      check('script finished: ' + e.message.slice(0, 500), false);
      await shot('failure').catch(() => {});
    }
  }
  await session.errors();
} finally {
  await session.close();
  server.close();
}
process.exit(failed ? 1 : 0);
