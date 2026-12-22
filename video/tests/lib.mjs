// Shared by the browser tests. PW is any file path inside the folder that has playwright installed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(process.env.PW || import.meta.url)('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TYPES = {
  html: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  woff2: 'font/woff2',
  png: 'image/png',
  jpg: 'image/jpeg',
};
export async function start() {
  const server = http.createServer((q, r) => {
    const f = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0])));
    fs.readFile(f, (e, d) => {
      r.writeHead(e ? 404 : 200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream' });
      r.end(d);
    });
  });
  await new Promise(ok => server.listen(0, ok));
  const url = `http://localhost:${server.address().port}/video/index.html`;
  // Google Chrome, because the bundled Chromium has no H.264 decoder
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required',
      '--ignore-gpu-blocklist',
    ],
  });
  return { browser, url, close: () => (browser.close(), server.close()) };
}
export const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
export async function open(ctx, url) {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !m.location().url.includes('favicon') && page.errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.latentVideo?.ready, null, { timeout: 60000 });
  return page;
}
let failed = 0;
export const check = (ok, what) => {
  console.log((ok ? 'ok    ' : 'FAIL  ') + what);
  if (!ok) process.exitCode = ++failed ? 1 : 0;
};
