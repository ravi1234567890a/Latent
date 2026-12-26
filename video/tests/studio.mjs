// The sound studio in the browser: node video/tests/serve.mjs & node video/tests/studio.mjs
import { open } from './browser.mjs';
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
const real = errors => errors.filter(e => !/ReadPixels|404|gl_context/.test(e));
const scene = async () => {
  const A = latentVideo,
    M = await import('./js/model.js'),
    q = A.q;
  Object.assign(window, { M, AU: await import('./js/audio.js'), AI: await import('./js/ai.js') });
  window.db = (x, a = 0, b = 1e9) => {
    let s = 0,
      n = 0;
    for (let i = Math.round(a * 48000); i < Math.min(x.length, b * 48000); i++, n++) s += x[i] ** 2;
    return 10 * Math.log10(s / n + 1e-12);
  };
  const find = i => [...A.samples.video, ...A.samples.music].find(s => s.id.includes(i)),
    v = await A.loadSample(find('friday')),
    m = await A.loadSample(find('ramen'));
  q.clips = [];
  q.caps.items = [];
  A.S.tv = M.videoTracks(q)[0].id;
  A.S.ta = M.audioTracks(q)[0].id;
  A.S.f = 0;
  A.addMedia(v, 'overwrite', 0);
  A.addMedia(m, 'overwrite', 0, M.audioTracks(q)[1].id, { out: v.duration });
  for (const c of q.clips) c.role = 'dialogue'; // what a new recording starts as
  A.commit('scene', A.view());
  window.T = M.audioTracks(q);
  window.on = k => A.q.clips.find(c => c.tr === M.audioTracks(A.q)[k].id);
  return v.duration;
};
{
  const { b, p, errors } = await open(),
    D = await p.evaluate(scene),
    ev = f => p.evaluate(f);
  // ---- rendering
  const r = await ev(async () => {
    const A = latentVideo,
      q = A.q,
      D = 8,
      mu = on(1),
      only = c => c === mu,
      mix = () => AU.mixdown(A.p, A.q, 0, D, only),
      E = (type, p) => ({ id: type, type, p }),
      out = {},
      t1 = M.audioTracks(q)[1],
      base = await mix();
    out.base = db(base[0]);
    t1.snd = [E('eq', { c1: 1, f1: 900 })];
    out.eq = db((await mix())[0]) - out.base;
    t1.sndOff = true;
    out.off = db((await mix())[0]) - out.base;
    delete t1.sndOff;
    t1.snd = [];
    q.buses = [{ id: 'bus1', name: 'Bus 1', vol: -12, pan: 0, snd: [] }];
    t1.out = 'bus1';
    out.bus = db((await mix())[0]) - out.base;
    q.buses[0].mute = true;
    out.mute = db((await mix())[0]);
    delete t1.out;
    q.buses = [];
    q.master.snd = [E('lim', { gain: 12, ceil: -6 })];
    const L = await mix();
    out.peak = 20 * Math.log10(L[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    q.master.snd = [];
    mu.snd = [E('wide', { width: 0, mono: 20 })];
    const W = await mix();
    out.mono = db(W[0].map((v, i) => v - W[1][i]));
    mu.snd = [];
    // long export pieces must join without a jump: an echo started before a border still rings after it
    mu.p = { ...mu.p, stV: -40, stD: 0, stB: 0, stO: 0 };
    const t = performance.now(),
      N = await mix();
    out.stems = db(N[0]) - out.base;
    out.took = (performance.now() - t) / 1000;
    mu.p = { pit: 12 };
    out.pit = db((await mix())[0]) - out.base;
    mu.p = {};
    const talk = on(0),
      sp = c => AU.mixdown(A.p, A.q, 0, Math.min(D, talk.d / q.fps), x => x === talk),
      dry = await sp();
    talk.p = { sepB: -40 };
    out.sep = db((await sp())[0]) - db(dry[0]);
    talk.p = { sepV: 0, sepB: 0 };
    talk.p = {};
    out.kind = [await AI.soundKind(A.p, q, talk), await AI.soundKind(A.p, q, Object.assign(structuredClone(mu)))];
    return out;
  });
  ok('an equalizer on a track is heard', r.eq < -3, r.eq.toFixed(1));
  ok('and can be compared away', Math.abs(r.off) < 0.1);
  ok('a track plays through its bus', Math.abs(r.bus + 12) < 0.2, r.bus.toFixed(2));
  ok('a muted bus is silent', r.mute < -90);
  ok('a limiter on the mix holds its ceiling', r.peak < -5.9, r.peak.toFixed(2));
  ok('width 0 gives mono', r.mono < -80, r.mono.toFixed(0));
  ok('music without vocals still plays', r.stems > -15 && r.stems < 0.5, `${r.stems.toFixed(1)} dB, ${r.took.toFixed(1)} s`);
  ok('pitch keeps the level', Math.abs(r.pit) < 5, r.pit.toFixed(1));
  ok('background can go on its own', r.sep < 0 && r.sep > -20, r.sep.toFixed(1));
  ok('speech and music are told apart', r.kind.join() === 'dialogue,music', r.kind.join());

  // ---- the page
  await p.locator('#spaces').getByRole('tab', { name: 'Audio', exact: true }).click();
  await p.waitForTimeout(500);
  const ch = p.locator('#left .ch');
  ok('the console has a strip for each track and the mix', (await ch.count()) === 4);
  await ch.nth(0).getByRole('button', { name: 'A1', exact: true }).click();
  const add = async n => {
    await p.locator('#right').getByRole('button', { name: 'Add effect' }).click();
    await p.locator('.menu').getByText(n, { exact: true }).click();
    await p.waitForTimeout(150);
  };
  await add('Limiter');
  await add('De-esser');
  await add('Equalizer');
  ok(
    'effects are added in front of the limiter',
    (await ev(() => T[0].snd?.map(e => e.type).join() ?? M.audioTracks(latentVideo.q)[0].snd.map(e => e.type).join())) === 'ess,eq,lim',
  );
  const g = await p.locator('.eqg').boundingBox();
  await p.mouse.move(g.x + g.width * 0.625, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(g.x + g.width * 0.7, g.y + g.height * 0.2, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const eq = await ev(() => M.audioTracks(latentVideo.q)[0].snd[1].p);
  ok('dragging a point in the graph moves its band', eq.g4 > 8 && eq.f4 > 2000, JSON.stringify(eq));
  await p.keyboard.press('Control+z');
  ok('and is one undo step', await ev(() => !M.audioTracks(latentVideo.q)[0].snd[1].p.g4));
  await ch.nth(1).locator('select').selectOption('new');
  await p.waitForTimeout(200);
  ok('sending a track to a new bus adds a strip', (await ch.count()) === 5 && (await ev(() => M.audioTracks(latentVideo.q)[1].out === latentVideo.q.buses[0].id)));
  await ev(() => latentVideo.play());
  await p.waitForTimeout(3500);
  const m = await ev(() => {
    const A = latentVideo,
      L = A.au.levels(),
      o = { l: L.loud, bus: L.tracks[A.q.buses[0].id], ui: document.querySelector('.lufs [data-l=i]').textContent };
    A.stop?.() ?? A.pause?.();
    return o;
  });
  ok('meters follow the sound', m.l?.i > -60 && m.bus && parseFloat(m.ui) < 0, JSON.stringify(m));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/studio.png' });

  // ---- the assistant
  await ev(() => (latentVideo.S.playing ? latentVideo.play() : 0));
  await p.getByRole('button', { name: 'Balance the mix' }).first().click();
  await p.locator('.dlg').getByRole('button', { name: 'Balance', exact: true }).click();
  await p.getByText('The mix is balanced').waitFor({ timeout: 120000 });
  const a = await ev(async () => {
    const A = latentVideo;
    return {
      roles: [on(0).role, on(1).role],
      fx: on(0).snd?.map(e => e.type).join(),
      duck: on(1).k?.dk?.length || 0,
      lufs: (await AI.loudness(A.p, A.q, 0, M.seqEnd(A.q) / A.q.fps)).lufs,
      text: document.querySelector('.dlg').textContent,
    };
  });
  ok('the assistant sorts, cleans and ducks', a.roles.join() === 'dialogue,music' && a.fx === 'eq,ess,comp' && a.duck > 0, JSON.stringify(a));
  ok('and reaches the loudness', Math.abs(a.lufs + 14) < 1, a.lufs.toFixed(1));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/balanced.png' });
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+z');
  ok('one undo takes it all back', await ev(() => on(1).role === 'dialogue' && !on(0).snd));
  ok('no errors', !real(errors).length, real(errors).join('\n'));
  await b.close();
}
{
  const { b, p, errors } = await open({ w: 390, h: 844, phone: true });
  await p.locator('#nav').getByRole('button', { name: 'Studio' }).tap();
  await p.waitForTimeout(500);
  await p.locator('#right').getByRole('button', { name: 'Chains' }).tap();
  await p.locator('.menu').getByText('Finish the mix').tap();
  await p.waitForTimeout(300);
  ok('phone: a ready-made chain on the mix', (await p.locator('.fxc').count()) === 3);
  await p.locator('.fxn').first().tap();
  await p.waitForTimeout(400);
  ok('phone: the graph opens', await p.locator('.eqg').isVisible());
  ok('phone: nothing is wider than the screen', await p.evaluate(() => document.documentElement.scrollWidth <= 390 && document.querySelector('#right .body').scrollWidth <= 390));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/studio-phone.png' });
  await p.evaluate(() => latentVideo.panels.ph.open('mix'));
  await p.waitForTimeout(400);
  ok('phone: the mixer shows its strips', (await p.locator('#right .ch').count()) === 4);
  ok('no errors on the phone', !real(errors).length, real(errors).join('\n'));
  await b.close();
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
