// Opens the editor in Chrome with Playwright. Needs `playwright` installed (globally is fine).
import { createRequire } from 'module';
import { execSync } from 'child_process';
const need = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = need('playwright');
export async function open({ w = 1440, h = 900, phone = false, port = 8123 } = {}) {
  const b = await chromium.launch({
      executablePath: process.env.CHROME || '/usr/bin/google-chrome',
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--autoplay-policy=no-user-gesture-required',
      ],
    }),
    x = await b.newContext({
      viewport: { width: w, height: h },
      isMobile: phone,
      hasTouch: phone,
      deviceScaleFactor: phone ? 2 : 1,
    }),
    p = await x.newPage(),
    errors = [];
  p.on('pageerror', e => errors.push(String(e.stack || e).slice(0, 500)));
  p.on('console', c => ['error', 'warning'].includes(c.type()) && errors.push(c.text().slice(0, 400)));
  await p.goto(`http://localhost:${port}/video/index.html`);
  await p.waitForFunction(() => window.latentVideo?.home && window.latentVideo.tl, null, { timeout: 90000 });
  await p.waitForTimeout(800);
  await p.evaluate(() => latentVideo.openWith(async () => latentVideo.open(await latentVideo.demo())));
  await p.waitForFunction(() => latentVideo.q.clips.length > 3, null, { timeout: 90000 });
  await p.waitForTimeout(2500);
  return { b, p, errors };
}
