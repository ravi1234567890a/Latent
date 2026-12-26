// Describe an edit with no key and no Claude: words are turned into slider moves on the device.
const r = await ev(async () => {
  const { describeLocal } = await import('./js/describe-local.js');
  const { complete } = await import('./js/params.js');
  const p = complete({});
  const say = (q, base = p) => describeLocal(q, base);
  return {
    warm: say('make it warmer'),
    little: say('make it a little warmer'),
    cool: say('less warm please'),
    dark: say('darker'),
    sky: say('make the sky more dramatic'),
    two: say('warmer, and brighten her face'),
    golden: say('Make it look like golden hour'),
    stack: say('warmer', complete({ temp: 90 })),
    none: say('add a dragon'),
  };
});
log(r);
check('warmer raises temperature', r.warm.set.temp > 0);
check('a little warmer is half as much', Math.abs(r.little.set.temp - r.warm.set.temp / 2) < 0.01);
check('less warm cools', r.cool.set.temp < 0);
check('darker lowers exposure', r.dark.set.exposure < 0);
check('the sky gets its own mask', r.sky.areas.length === 1 && r.sky.areas[0].area === 'sky' && r.sky.areas[0].set.highlights < 0);
check('whole photo and face are kept apart', r.two.set.temp > 0 && r.two.areas[0]?.area === 'face' && r.two.areas[0].set.exposure > 0);
check('golden hour sets a warm highlight tint', r.golden.set.temp > 0 && r.golden.set.ghH === 40);
check('values stay inside the slider range', r.stack.set.temp === 100);
check('unknown words change nothing', !Object.keys(r.none.set).length && !r.none.areas.length);

// The dialog end to end, as someone without a key would use it.
const id = await ev(async () => {
  const { lib } = await import('./js/store.js');
  return [...lib.photos.values()].find((x) => x.src && /yosemite-valley/.test(x.src)).id;
});
await open(id);
await ev(async () => {
  const { assistant } = await import('./js/connect.js');
  assistant();
});
await w(400);
await pg.locator('dialog textarea').fill('Fix the exposure and make the sky more dramatic');
await pg.locator('dialog textarea').press('Enter');
await pg.waitForFunction(() => /this device/.test(document.querySelector('dialog .msg.ai:last-child')?.textContent || ''), null, {
  timeout: 30000,
});
await busy();
const after = await ev(async () => {
  const { D } = await import('./js/stage.js');
  return {
    exp: D.rec.p.exposure,
    masks: D.rec.p.masks.map((m) => m.name),
    msg: document.querySelector('dialog .msg.ai:last-child').textContent,
  };
});
log(after);
check('the described edit lands on the photo', after.masks.includes('Sky'));
check('the reply says it ran on the device', /automatic light/i.test(after.msg));
await shot('describe-local');
