// Presets: the library, applying and swapping, previews, saving, and Lightroom files in and out.
const phoneSize = pg.viewportSize().width < 900;
const tool = (cat) =>
  ev(async (cat) => {
    const { D } = await import('./js/stage.js');
    if (cat) D.pcat = cat;
    (await import('./js/panels.js')).setTool('presets');
    (await import('./js/panels.js')).build();
  }, cat);
const drawn = async (n, ms = 20000) => {
  await pg.waitForFunction((n) => document.querySelectorAll('.pr.ok').length >= n, n, { timeout: ms }).catch(() => {});
  return ev(() => document.querySelectorAll('.pr.ok').length);
};
const recipe = () => ev(async () => JSON.parse(JSON.stringify((await import('./js/stage.js')).D.rec.p)));
const apply = async (name) => {
  await ev(async (name) => {
    const m = await import('./js/presets.js');
    await m.applyPreset(m.allPresets().find((p) => p.name === name));
  }, name);
  await busy();
  return recipe();
};

await open('s-lake-meadow');
await tool('Everyday');
check(
  'built-in presets are there and credited',
  await ev(async () => {
    const { BUILTIN } = await import('./js/recipes.js');
    const { sources } = await (await fetch('data/presets.json')).json();
    return (
      BUILTIN.length > 380 && new Set(BUILTIN.map((p) => p.id)).size === BUILTIN.length && BUILTIN.every((p) => sources[p.src]?.licence)
    );
  }),
);
check('previews are drawn', (await drawn(4)) >= 4);
await shot('presets' + (phoneSize ? '-phone' : ''));

const start = await recipe();
const a = await apply('Golden Evening');
check('a preset applies', a.ghH === 45 && a.vig === -6);
await P({ exposure: 0.4 });
const b = await apply('Clean & Natural');
check('the next preset replaces the last one', b.ghS === 0 && b.vig === 0 && b.clarity === 8);
check('edits made by hand stay', b.exposure === 0.4);
const c = await apply('Dramatic sky');
check('adaptive presets stack on top', c.clarity === 8 && c.masks.length === 1);
const d = await apply('Dramatic sky');
check('tapping an adaptive preset again removes it', d.masks.length === 0 && d.clarity === 8);
const e = await apply('Clean & Natural');
check('tapping a preset again removes it', JSON.stringify({ ...e, exposure: 0 }) === JSON.stringify(start));

await apply('Golden Evening');
const range = pg.locator('.sl[data-k=t] input[type=range]');
await range.fill('50');
await range.dispatchEvent('change');
await w(400);
check('strength scales the preset', (await recipe()).ghS === 9);
await range.fill('0');
await range.dispatchEvent('change');
await w(400);
check('strength 0 is the original', JSON.stringify({ ...(await recipe()), exposure: 0 }) === JSON.stringify(start));

// Trying a preset on the big photo without applying it.
await P({ exposure: 0 });
const before = await recipe();
const tile = pg.locator('.pr .pv').nth(3);
const box = await tile.boundingBox();
if (phoneSize) await tile.dispatchEvent('pointerdown', { pointerType: 'touch' });
else await pg.mouse.move(box.x + 30, box.y + 30);
await w(900);
const trying = () => ev(async () => !!(await import('./js/stage.js')).D.preview);
check('hover or hold shows the preset on the photo', await trying());
await shot('presets-try' + (phoneSize ? '-phone' : ''));
if (phoneSize) await tile.dispatchEvent('pointerup', { pointerType: 'touch' });
else await pg.mouse.move(5, 300);
await w(300);
check('letting go puts the photo back', !(await trying()) && JSON.stringify(await recipe()) === JSON.stringify(before));

if (phoneSize) await pg.locator('[aria-label="Search presets"]').first().click();
await pg.locator('.pfind input').fill('portra 400');
await w(700);
const names = await ev(() => [...document.querySelectorAll('.pr .pv')].map((x) => x.getAttribute('aria-label')));
check('search finds presets and looks', names.length > 8 && names.every((n) => /portra/i.test(n)));
await shot('presets-search' + (phoneSize ? '-phone' : ''));
await pg.locator('.pfind input').fill('');

// Files.
const file = await ev(async () => {
  const { readPresets, exportPresets, allPresets } = await import('./js/presets.js');
  const { lib } = await import('./js/store.js');
  const { parsePreset, toXMP } = await import('./js/recipes.js');
  const { complete } = await import('./js/params.js');
  const F = (name, text) => new File([text], name);
  const r = {};
  const head =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"';
  const tail = '</rdf:Description></rdf:RDF></x:xmpmeta>';
  const sky = `<crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li><rdf:Description crs:What="Correction" crs:CorrectionAmount="1" crs:CorrectionActive="true" crs:CorrectionName="Sky" crs:LocalExposure2012="-0.25" crs:LocalDehaze="0.2"><crs:CorrectionMasks><rdf:Seq><rdf:li crs:What="Mask/Image" crs:MaskSubType="2" crs:MaskBlendMode="0" crs:MaskInverted="false" crs:MaskValue="1"/><rdf:li crs:What="Mask/Image" crs:MaskSubType="1" crs:MaskBlendMode="1" crs:MaskInverted="false" crs:MaskValue="0"/></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li></rdf:Seq></crs:MaskGroupBasedCorrections>`;
  const look =
    '<crs:Look><rdf:Description crs:Name="Adobe Color"><crs:Parameters><rdf:Description crs:Contrast2012="77"/></crs:Parameters></rdf:Description></crs:Look>';
  const p = parsePreset(
    `${head} crs:Contrast2012="+12" crs:ColorGradeShadowHue="210" crs:Temperature="6500" crs:Tint="+4"><crs:Name><rdf:Alt><rdf:li>My sky</rdf:li></rdf:Alt></crs:Name><crs:Group><rdf:Alt><rdf:li>Trips</rdf:li></rdf:Alt></crs:Group>${look}${sky}${tail}`,
    'x.xmp',
  );
  r.name = p.name === 'My sky' && p.group === 'Trips' && p.p.contrast === 12 && p.p.gsH === 210 && p.p.temp > 10;
  r.masks =
    p.masks.length === 1 &&
    p.masks[0].p.exposure === -1 &&
    p.masks[0].p.dehaze === 20 &&
    p.masks[0].comps[0].type === 'sky' &&
    p.masks[0].comps[1].op === 'sub';
  // The same masks must survive as plain Lightroom data, without our own copy of the settings.
  const plain = toXMP(complete(p.p), p.name, p).replace(/lat:preset="[^"]*"/, '');
  const q = parsePreset(plain, 'x.xmp');
  r.back = JSON.stringify(q.masks) === JSON.stringify(p.masks) && q.p.contrast === 12;
  r.old = parsePreset(`${head} crs:Exposure="0.5" crs:FillLight="20" crs:Contrast="35">${tail}`, 'old.xmp').p.shadows === 20;
  const dng = new Uint8Array(9000);
  dng.set(new TextEncoder().encode(`${head} crs:HasSettings="True" crs:Vibrance="+30" crs:Temperature="4000">${tail}`), 5000);
  const n0 = lib.presets.length;
  let s = await readPresets([
    new File([dng], 'Beach.dng'),
    F('broken.xmp', '<x'),
    F('old.lrtemplate', 's = { title = "Old one", value = { settings = { Contrast2012 = 9, }, }, }'),
  ]);
  r.dng =
    s.presets === 2 &&
    s.bad.length === 1 &&
    lib.presets[n0].name === 'Beach' &&
    lib.presets[n0].p.vibrance === 30 &&
    lib.presets[n0].p.temp === undefined;
  // Out as a zip and back in.
  const mine = [
    {
      id: 't1',
      name: 'Mine / one',
      group: 'Test set',
      p: { exposure: 0.3, bloom: 20, look: 'u-test1', lookAmt: 60 },
      masks: [{ name: 'Face', comps: [{ type: 'face' }], p: { texture: -30 }, feather: 6, opacity: 80 }],
      adaptive: true,
    },
    allPresets().find((x) => x.name === 'Kodak Portra 400'),
  ];
  lib.luts.push({ id: 'u-test1', name: 'Test look', data: Array.from({ length: 32 ** 3 * 3 }, (_, i) => i % 256) });
  let blob;
  const make = URL.createObjectURL;
  URL.createObjectURL = (b) => ((blob = b), make.call(URL, b));
  await exportPresets(mine, 'Set');
  URL.createObjectURL = make;
  const lut = lib.luts.pop();
  s = await readPresets([new File([blob], 'Set.zip')]);
  const got = lib.presets.find((x) => x.name === 'Mine / one');
  r.zip =
    s.presets === 2 &&
    s.looks === 1 &&
    got.group === 'Test set' &&
    JSON.stringify([got.p, got.masks]) === JSON.stringify([mine[0].p, mine[0].masks]);
  r.lut = JSON.stringify(lib.luts.at(-1).data) === JSON.stringify(lut.data) && lib.luts.at(-1).id === 'u-test1';
  s = await readPresets([new File([blob], 'Set.zip')]);
  r.again = s.presets === 0 && s.same === 3;
  return r;
});
for (const [k, v] of Object.entries(file)) check('files: ' + k, v);
await tool('Test set');
await drawn(1);
await pg.locator('.pr .pm').first().click();
await w(200);
await shot('presets-mine' + (phoneSize ? '-phone' : ''));
await pg.keyboard.press('Escape');
await tool('Adaptive');
await w(phoneSize ? 100 : 6000);
await shot('presets-adaptive' + (phoneSize ? '-phone' : ''));
check(
  'nothing is wider than the panel',
  await ev(() => {
    const p = document.querySelector('.pb');
    return p.scrollWidth <= p.clientWidth + 1;
  }),
);
