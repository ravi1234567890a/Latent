// Builds data/presets.json from freely licensed Lightroom presets, using the app's own reader.
//   git clone --depth 1 https://github.com/peva3/EmulsionPresets  SRC/emulsion     (MIT)
//   git clone --depth 1 https://github.com/tobiashaas/Calotype    SRC/calotype     (presets/ is CC0)
//   git clone --depth 1 https://github.com/Questtion/Lightroom-Presets SRC/questtion (MIT)
//   node tools/build-presets.mjs SRC
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const load = () => {
  for (const b of [path.join(root, 'x.js'), '/opt/node-tools/node_modules/x.js'])
    try {
      return createRequire(b)('playwright-core');
    } catch {}
  throw new Error('playwright-core is missing. Run: npm i --no-save playwright-core');
};
const src = process.argv[2];
const GROUPS = {
  'Color-Negative': 'Color film',
  Slide: 'Slide film',
  'Black-White': 'Black & white',
  Creative: 'Cinematic',
  Genre: 'By subject',
  Seasonal: 'Seasons',
  Geographic: 'Places',
  Decade: 'Eras',
  'Alternative-Process': 'Old processes',
  Mobile: 'Social',
  Utility: 'Tools',
};
// Left out: presets named after living or recent artists, other companies' films, and tools that only reset or shift one slider.
const SKIP =
  /^(Exposure|Reset|Full Reset|WB |Lens Correction|McCurry|Wes Anderson|Wong Kar|Medina|LOTR|Eye Enhance|Color Recovery)|Tuned|\(Fuji Sim\)$/;
const jobs = [];
const add = (s, group, file, name) => jobs.push({ s, group, name, text: fs.readFileSync(file, 'utf8'), file: path.basename(file) });
const cal = path.join(src, 'calotype/presets');
for (const l of JSON.parse(fs.readFileSync(path.join(cal, 'looks.json'), 'utf8')))
  add('calotype', l.bw ? 'Black & white' : /wedding/i.test(l.file) ? 'By subject' : 'Everyday', path.join(cal, l.file), l.name);
for (const l of JSON.parse(fs.readFileSync(path.join(cal, 'retouch/retouch.json'), 'utf8')))
  add('calotype', 'Adaptive', path.join(cal, 'retouch', l.file), l.title);
for (const [f, n] of [
  ['Darken Background Mask', 'Darken background'],
  ['Skin Smoothing Mask TX-+100', 'Extra smooth skin'],
  ['Teeth Whitening Mask', 'Whiter teeth'],
])
  add('questtion', 'Adaptive', path.join(src, 'questtion/Presets', f + '.xmp'), n);
for (const [dir, group] of Object.entries(GROUPS)) {
  const d = path.join(src, 'emulsion/Presets', dir);
  for (const f of fs.readdirSync(d).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const n = f.replace(/\.xmp$/, '');
    if (f.endsWith('.xmp') && !SKIP.test(n)) add('emulsion', group, path.join(d, f), n.replace(/([a-z\d])-(?=[A-Z])/g, '$1 '));
  }
}
const { chromium } = load();
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const pg = await browser.newPage();
await pg.route('http://app.local/**', (r) => {
  const p = path.join(root, new URL(r.request().url()).pathname);
  return p.endsWith('x.html')
    ? r.fulfill({ contentType: 'text/html', body: '' })
    : r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(p) });
});
await pg.goto('http://app.local/x.html');
const out = await pg.evaluate(async (jobs) => {
  const { parsePreset } = await import('/js/preset-io.js');
  const { defaults, DEF } = await import('/js/params.js');
  const d = defaults(),
    same = (a, b) => JSON.stringify(a) === JSON.stringify(b),
    round = (x) => (Array.isArray(x) ? x.map(round) : typeof x === 'number' ? +x.toFixed(4) : x);
  return jobs.map((j) => {
    const q = parsePreset(j.text, j.file),
      p = {};
    for (const [k, v] of Object.entries(q.p)) if (k !== 'curves' && !/V$/.test(k) && v !== DEF[k] && v !== false) p[k] = round(v);
    if (q.p.curves) {
      const c = Object.fromEntries(
        Object.entries(q.p.curves)
          .filter(([k, v]) => !same(v, d.curves[k]))
          .map(([k, v]) => [k, round(v)]),
      );
      if (Object.keys(c).length) p.curves = c;
    }
    // Settings that do nothing without their main slider.
    for (const [main, rest] of [
      ['grain', ['grainSize', 'grainRough']],
      ['vig', ['vigMid', 'vigFeather', 'vigRound', 'vigHi']],
      ['sharp', ['sharpR', 'sharpD', 'sharpM']],
      ['nr', ['nrD']],
    ])
      if (!p[main]) for (const k of rest) delete p[k];
    if (!p.pSh && !p.pDa && !p.pLi && !p.pHi) for (const k of ['pS1', 'pS2', 'pS3']) delete p[k];
    for (const w of ['gs', 'gm', 'gh', 'gg']) if (!p[w + 'S']) delete p[w + 'H'];
    if (!['gs', 'gm', 'gh'].some((w) => p[w + 'S'] || p[w + 'L'])) (delete p.gBlend, delete p.gBal);
    return {
      s: j.s,
      g: j.group,
      n: j.name,
      ...(Object.keys(p).length ? { p } : {}),
      ...(q.masks
        ? {
            m: q.masks.map(({ name, comps, p }) => ({
              name,
              comps,
              p: Object.fromEntries(Object.entries(p).filter(([k]) => !/V$/.test(k))),
            })),
          }
        : {}),
      notes: q.notes,
    };
  });
}, jobs);
await browser.close();
const seen = new Set(),
  keep = [];
for (const { notes, ...o } of out) {
  if (notes) console.log('note', o.n, notes.join('; '));
  const k = JSON.stringify([o.p, o.m]);
  if (!(o.p || o.m) || seen.has(k)) {
    console.log(o.p || o.m ? 'duplicate' : 'empty', o.g, o.n);
    continue;
  }
  seen.add(k);
  keep.push(o);
}
const groups = {};
for (const { g, ...o } of keep) (groups[g] ||= []).push(o);
const data = {
  sources: {
    emulsion: { name: 'EmulsionPresets by peva3', url: 'https://github.com/peva3/EmulsionPresets', licence: 'MIT' },
    calotype: { name: 'Calotype by Tobias Haas and contributors', url: 'https://github.com/tobiashaas/Calotype', licence: 'CC0' },
    questtion: { name: 'Lightroom-Presets by Amalio Quinteros', url: 'https://github.com/Questtion/Lightroom-Presets', licence: 'MIT' },
  },
  groups,
};
fs.writeFileSync(path.join(root, 'data/presets.json'), JSON.stringify(data).replace(/(\{"s":)/g, '\n$1') + '\n');
console.log(keep.length, 'presets', Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])));
