// Sound tests. Needs Playwright with Chromium: node video/tests/sound.mjs  (run from the repository root)
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
let pw;
try {
  pw = req('playwright');
} catch {
  pw = req('/opt/node22/lib/node_modules/playwright');
}
const root = path.resolve(import.meta.dirname, '../..'),
  T = {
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
const srv = http
  .createServer((q, r) => {
    let p = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0])));
    if (p.endsWith('/')) p += 'index.html';
    fs.readFile(p, (e, d) => {
      r.writeHead(e ? 404 : 200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' });
      r.end(d);
    });
  })
  .listen(0);
const exe = process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const b = await pw.chromium.launch({
  executablePath: exe,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ],
});
let bad = 0;
const ok = (n, v, x = '') => {
  if (!v) bad++;
  console.log(v ? 'ok  ' : 'FAIL', n, x);
};
export async function open(w = 1280, h = 800, mobile = false) {
  const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile }),
    p = await c.newPage();
  if (process.env.DEBUG) p.on('console', m => console.log('  >', m.text()));
  p.on('pageerror', e => ok('no page error', false, e.message));
  await p.goto(`http://localhost:${srv.address().port}/video/index.html`);
  await p.waitForFunction(() => window.latentVideo?.tl && window.latentVideo.demo);
  await p.evaluate(async () => {
    const A = latentVideo;
    await A.open(await A.demo());
    document.querySelector('#home')?.remove();
    window.M = await import('./js/model.js');
    window.AU = await import('./js/audio.js');
    window.AI = await import('./js/ai.js');
    window.MD = await import('./js/media.js');
    window.rms = (x, a, b) => {
      let s = 0;
      for (let i = Math.floor(a * 48000); i < b * 48000; i++) s += x[i] ** 2;
      return 10 * Math.log10(s / ((b - a) * 48000) + 1e-12);
    };
    // a film with speech on A1 and music on A2
    window.scene = async () => {
      const q = A.q;
      q.clips = [];
      q.caps.items = [];
      const find = i => [...A.samples.video, ...A.samples.music].find(s => s.id.includes(i));
      const v = await A.loadSample(find('friday')),
        m = await A.loadSample(find('ramen'));
      A.S.tv = M.videoTracks(q)[0].id;
      A.S.ta = M.audioTracks(q)[0].id;
      A.S.f = 0;
      A.addMedia(v, 'overwrite', 0);
      A.addMedia(m, 'overwrite', 0, M.audioTracks(q)[1].id, { out: v.duration });
      for (const c of q.clips) c.role = c.m === m.id ? 'music' : 'dialogue';
      A.commit('scene', A.view());
      return { v, m };
    };
  });
  return p;
}

const only = process.argv[2],
  tests = {};
tests.duck = async () => {
  const p = await open();
  const r = await p.evaluate(async () => {
    const A = latentVideo,
      { m, v } = await scene(),
      q = A.q,
      mu = q.clips.find(c => c.m === m.id);
    mu.k = { vol: [{ t: 0, v: -3, e: 'linear' }] };
    const E = await AI.speechLevels(A.p, q),
      n = AI.duck(q, E, { amt: -18 }),
      ks = mu.k.dk,
      mix = await AU.mixdown(A.p, q, 0, v.duration, c => c === mu),
      spans = AI.speechSpans(E, 50);
    const ordered = ks.every((k, i) => !i || k.t >= ks[i - 1].t);
    delete mu.k.dk;
    const flat = await AU.mixdown(A.p, q, 0, v.duration, c => c === mu),
      s = spans.find(s => s[1] - s[0] > 0.5),
      dip = rms(mix[0], s[0] + 0.05, s[1] - 0.05) - rms(flat[0], s[0] + 0.05, s[1] - 0.05);
    return { n, ordered, kept: mu.k.vol.length, dip, spans: spans.length, dur: v.duration };
  });
  ok('ducking finds speech', r.n > 0, JSON.stringify(r));
  ok('ducking keys are in order', r.ordered);
  ok('ducking keeps volume keyframes', r.kept === 1);
  ok('music drops by the chosen amount', Math.abs(r.dip + 18) < 1, r.dip.toFixed(1));
  const j = await p.evaluate(() => {
    const k = AI.duckKeys(
      [
        [1, 2],
        [2.5, 3],
        [6, 7],
      ],
      0,
      10,
      -12,
      0.35,
    );
    return k.map(x => [+x.t.toFixed(2), x.v]);
  });
  ok('close speech is joined', j.length === 8, JSON.stringify(j));
  const ready = await p.evaluate(async () => {
    const m = latentVideo.p.media.at(-1);
    for (let i = 0; i < 120 && !MD.getPeaks(m)?.ready; i++) await new Promise(r => setTimeout(r, 50));
    return MD.getPeaks(m)?.ready;
  });
  ok('waveform is ready within 6 s', ready);
  await p.evaluate(() => latentVideo.panels.duck());
  await p.waitForSelector('.duckrow');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/duck.png' });
  await p.click('.dlg .go');
  ok(
    'one undo step',
    await p.evaluate(() => {
      const A = latentVideo;
      const has = () => A.q.clips.some(c => c.k?.dk?.length);
      const a = has();
      A.undo();
      return a && !has();
    }),
  );
};
tests.sync = async () => {
  const p = await open();
  for (const [name, off] of [
    ['late', 1.234],
    ['early', -2.017],
  ]) {
    const r = await p.evaluate(async off => {
      const A = latentVideo,
        { v, m } = await scene(),
        q = A.q,
        F = q.fps;
      q.clips = q.clips.filter(c => c.m === v.id);
      const a = q.clips.find(c => M.track(q, c.tr).kind === 'audio');
      // a second recording of the same scene, started at another moment, with its own tone and noise
      const x = await MD.pcm(v, 0, v.duration),
        n = x[0].length,
        d = Math.round(Math.abs(off) * 48000);
      const y = new Float32Array(off > 0 ? n - d : n + d);
      let lp = 0;
      for (let i = 0; i < y.length; i++) {
        const s = x[0][off > 0 ? i + d : i - d] || 0;
        lp += (s - lp) * 0.25;
        y[i] = lp * 0.5 + (Math.random() - 0.5) * 0.02;
      }
      const w = new DataView(new ArrayBuffer(44 + y.length * 2)),
        S = (o, s) => [...s].forEach((c, i) => w.setUint8(o + i, c.charCodeAt(0)));
      S(0, 'RIFF');
      w.setUint32(4, 36 + y.length * 2, true);
      S(8, 'WAVEfmt ');
      w.setUint32(16, 16, true);
      w.setUint16(20, 1, true);
      w.setUint16(22, 1, true);
      w.setUint32(24, 48000, true);
      w.setUint32(28, 96000, true);
      w.setUint16(32, 2, true);
      w.setUint16(34, 16, true);
      S(36, 'data');
      w.setUint32(40, y.length * 2, true);
      y.forEach((s, i) => w.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
      const [r] = await A.importFiles([new File([w.buffer], 'recorder.wav', { type: 'audio/wav' })]);
      r.kind = 'audio';
      A.addMedia(r, 'overwrite', 400);
      const c = q.clips.find(c => c.m === r.id);
      A.S.sel = new Set([a.id, c.id]);
      await A.syncClips();
      // where the same instant sits on the timeline for each clip
      const ta = a.s / F - a.in,
        tc = c.s / F - c.in - off;
      return { err: (tc - ta) * 1000, s: [a.s, c.s], toast: document.querySelector('#toasts').lastChild?.textContent };
    }, off);
    ok('sync ' + name + ' recording within 1 ms', Math.abs(r.err) < 1, JSON.stringify(r));
  }
  const r = await p.evaluate(async () => {
    const A = latentVideo,
      { v, m } = await scene(),
      q = A.q;
    const cs = q.clips.filter(c => M.track(q, c.tr).kind === 'audio');
    cs[1].s = 200;
    A.S.sel = new Set(cs.map(c => c.id));
    await A.syncClips();
    return { s: cs[1].s, toast: document.querySelector('#toasts').lastChild?.textContent };
  });
  ok('unrelated sounds are left alone', r.s === 200, JSON.stringify(r));
};
tests.record = async () => {
  for (const mobile of [false, true]) {
    const p = await open(mobile ? 390 : 1280, 844, mobile);
    const r = await p.evaluate(async mobile => {
      const A = latentVideo,
        { v } = await scene(),
        q = A.q;
      q.clips = q.clips.filter(c => c.m === v.id);
      A.commit('x', A.view());
      A.seek(45);
      const n = q.clips.length,
        wait = s => new Promise(r => setTimeout(r, s * 1000));
      // a positive ms means the take sits earlier: it should be the speaker delay plus 10 ms for the microphone
      // the "microphone" hears the edit itself, so the take must line up with it
      let dst;
      navigator.mediaDevices.getUserMedia = async () => dst.stream;
      A.au.ctx = new AudioContext({ sampleRate: 48000 });
      dst = A.au.ctx.createMediaStreamDestination();
      const hum = A.au.ctx.createConstantSource();
      hum.offset.value = 1e-6;
      hum.connect(dst);
      hum.start();
      const start = A.au.start.bind(A.au);
      A.au.start = async (...a) => {
        const r = await start(...a);
        if (dst && r) A.au.mix.master.connect(dst);
        return r;
      };
      A.panels.record();
      await wait(1);
      window.hudw = document.querySelector('.rechud').getBoundingClientRect().toJSON();
      const old = A.clk;
      for (let i = 0; i < 150 && !(A.S.playing && A.clk !== old && A.au.running); i++) await wait(0.1);
      await wait(2.6);
      const hushed = A.au.mix?.out.gain.value;
      A.panels.record();
      for (let i = 0; i < 60 && q.clips.length === n; i++) await wait(0.1);
      const c = A.q.clips.find(c => /^Voiceover/.test(c.name));
      if (!c)
        return {
          fail: document.querySelector('#toasts').textContent,
          names: A.p.media.map(m => m.name),
          hud: !!document.querySelector('.rechud'),
          rec: A.S.recording,
          hushed,
        };
      const x = await AU.mixdown(A.p, A.q, 1.8, 3.6, k => k.id === c.id),
        y = await AU.mixdown(A.p, A.q, 1.8, 3.6, k => k.id !== c.id);
      const al = await AU.dsp('align', { a: y[0], b: x[0], max: 9600 });
      return {
        ms: al.lag / 48,
        score: al.score,
        s: c.s,
        in: c.in,
        d: c.d,
        role: c.role,
        hushed,
        left: !!document.querySelector('.rechud'),
        rec: A.S.recording,
        sel: A.S.sel.has(c.id),
        out: (A.au.ctx.outputLatency || 0) * 1000,
        hudw,
      };
    }, mobile);
    ok(
      'voiceover lands in time, ' + (mobile ? 'phone' : 'desktop'),
      r.score > 7 && Math.abs(r.ms - r.out - 10) < 12,
      JSON.stringify(r),
    );
    ok(
      'take starts at the playhead and is tidy',
      r.s === 45 && !r.left && !r.rec && r.role === 'dialogue' && r.hushed === 0,
    );
    await p.context().close();
  }
};
tests.clean = async () => {
  const p = await open();
  const r = await p.evaluate(async () => {
    const A = latentVideo,
      { v } = await scene(),
      dry = await MD.pcm(v, 0, v.duration),
      n = dry[0].length,
      D = n / 48000,
      pad = 96000,
      run = (ch, o) => AU.dsp('clip', { ch: ch.map(c => c.slice()), n, ...o }),
      out = {};
    // speech with steady noise that carries on for two seconds after it
    const noisy = [0, 1].map(() => new Float32Array(n + pad));
    for (let i = 0; i < n + pad; i++) noisy[0][i] = noisy[1][i] = (dry[0][i] || 0) + (Math.random() - 0.5) * 0.06;
    const t0 = performance.now(),
      iso = await run(noisy, { vi: 1 });
    out.ms = Math.round(performance.now() - t0);
    const tail = x => rms(x[0], D + 0.6, D + 1.9) - rms(noisy[0], D + 0.6, D + 1.9);
    out.tail = tail(iso);
    out.speech = rms(iso[0], 0.5, D - 0.5) - rms(dry[0], 0.5, D - 0.5);
    out.lag = (await AU.dsp('align', { a: noisy[0].slice(0, n), b: iso[0].slice(0, n), max: 2400 })).lag;
    out.half = tail(await run(noisy, { vi: 0.5 }));
    for (const f of [50, 60]) {
      const h = [0, 1].map(() => new Float32Array(n));
      for (let i = 0; i < n; i++) {
        const z = [1, 2, 3, 5].reduce((s, k) => s + (Math.sin((2 * Math.PI * f * k * i) / 48000) * 0.05) / k, 0);
        for (const c of [0, 1]) h[c][i] = dry[c][i] + z;
      }
      const y = await run(h, { hum: 'auto' }),
        z = await run(dry, { hum: f });
      out['hum' + f] = rms(
        y[0].map((x, i) => x - z[0][i]),
        1,
        D - 1,
      );
      out.was = rms(
        h[0].map((x, i) => x - dry[0][i]),
        1,
        D - 1,
      );
    }
    const none = await run(dry, { hum: 'auto' });
    out.untouched = none[0].reduce((m, x, i) => Math.max(m, Math.abs(x - dry[0][i])), 0);
    // a burst of hiss inside a low tone
    const s = [0, 1].map(() => new Float32Array(n));
    for (let i = 0; i < n; i++)
      s[0][i] = s[1][i] = i > 96000 && i < 110000 ? (Math.random() - 0.5) * 0.4 : Math.sin(i * 0.03) * 0.2;
    const e = await run(s, { es: 0.8 });
    out.ess = rms(e[0], 2.05, 2.25) - rms(s[0], 2.05, 2.25);
    out.tone = rms(e[0], 0.5, 1.5) - rms(s[0], 0.5, 1.5);
    const c = A.q.clips.find(c => c.role === 'dialogue' && M.track(A.q, c.tr).kind === 'audio');
    c.p = { vi: 100 };
    out.mix = rms((await AU.mixdown(A.p, A.q, 0, 3, k => k === c))[0], 0.5, 2.5);
    return out;
  });
  console.log(JSON.stringify(r));
  ok('noise without speech is gone', r.tail < -25);
  ok('speech keeps its level', Math.abs(r.speech) < 4);
  ok('no delay added', Math.abs(r.lag) < 5);
  ok('half strength is about 6 dB', Math.abs(r.half + 6) < 1);
  ok('50 and 60 Hz hum found and removed', r.hum50 < r.was - 20 && r.hum60 < r.was - 20);
  ok('sound without hum is not changed', r.untouched === 0);
  ok('S sounds soften, tone stays', r.ess < -4 && Math.abs(r.tone) < 0.5);
  ok('works in the mix', r.mix > -60);
};
tests.phone = async () => {
  const p = await open(390, 844, true);
  const r = await p.evaluate(async () => {
    const A = latentVideo;
    await scene();
    A.select([A.q.clips.find(c => c.role === 'dialogue' && M.track(A.q, c.tr).kind === 'audio').id]);
    A.panels.ph.open('clean');
    await new Promise(r => setTimeout(r, 600));
    return { text: document.querySelector('#right').innerText, over: document.documentElement.scrollWidth };
  });
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/clean.png' });
  ok('clean-up sheet opens at 390 px', /Voice isolation/.test(r.text) && /hum/i.test(r.text) && r.over <= 390, r.over);
};
tests.mixer = async () => {
  const p = await open();
  const r = await p.evaluate(async () => {
    const A = latentVideo,
      { v, m } = await scene(),
      q = A.q,
      D = v.duration,
      out = {},
      a = q.clips.find(c => c.role === 'dialogue' && M.track(q, c.tr).kind === 'audio'),
      mu = q.clips.find(c => c.m === m.id),
      mix = f => AU.mixdown(A.p, q, 0, D, f),
      T = M.track(q, mu.tr);
    // clip loudness ignores track, master and ducking, and keeps the shape of volume keyframes
    const l0 = await AI.clipLoudness(A.p, q, a);
    M.track(q, a.tr).vol = -20;
    q.master.vol = 6;
    a.k = { vol: [{ t: 0, v: 0, e: 'linear' }], dk: [{ t: 0, v: -30, e: 'linear' }] };
    out.same = (await AI.clipLoudness(A.p, q, a)) - l0;
    AI.shiftVol(a, -16 - l0);
    delete a.k.dk;
    out.hit = await AI.clipLoudness(A.p, q, a);
    M.track(q, a.tr).vol = q.master.vol = 0;
    // whole mix to a target
    const r0 = await AI.loudness(A.p, q, 0, D);
    await A.panels.mixTo(-14, r0.lufs);
    out.mix = (await AI.loudness(A.p, q, 0, D)).lufs;
    q.master.vol = -20;
    // track tone and evening out
    const flat = await mix(c => c === mu),
      hf = x =>
        rms(
          x[0].map((s, i) => s - (x[0][i - 1] || 0)),
          1,
          D - 1,
        );
    T.eqH = 12;
    out.treble = hf(await mix(c => c === mu)) - hf(flat);
    T.eqH = 0;
    T.comp = 80;
    out.comp = rms((await mix(c => c === mu))[0], 1, D - 1) - rms(flat[0], 1, D - 1);
    T.comp = 0;
    // fades and keyframes on a nested sequence are heard
    M.nest(A.p, q, new Set([mu.id]));
    const n = q.clips.find(c => c.type === 'seq' && M.track(q, c.tr).kind === 'audio');
    const n0 = await mix(c => 1);
    q.clips = q.clips.filter(c => c === n);
    const n1 = await mix();
    n.k = {
      vol: [
        { t: 0, v: 0, e: 'linear' },
        { t: D, v: -40, e: 'linear' },
      ],
    };
    const n2 = await mix();
    out.nest = rms(n2[0], D * 0.75 - 0.05, D * 0.75 + 0.05) - rms(n1[0], D * 0.75 - 0.05, D * 0.75 + 0.05);
    // true peak: a full-scale sine sampled 45 degrees off its crest reads 3 dB low without oversampling
    const s = [0, 1].map(() =>
      Float32Array.from({ length: 48000 }, (_, i) => Math.sin((Math.PI / 2) * i + Math.PI / 4)),
    );
    out.tp = (await AU.dsp('loud', { ch: s })).peak;
    return out;
  });
  console.log(JSON.stringify(r));
  ok('clip loudness ignores the rest of the mix', Math.abs(r.same) < 0.2);
  ok('matching hits the target with keyframes', Math.abs(r.hit + 16) < 0.3);
  ok('mix reaches -14 LUFS', Math.abs(r.mix + 14) < 0.5);
  ok('track treble works', r.treble > 6);
  ok('track evening out works', Math.abs(r.comp) > 0.5);
  ok('nested volume keyframes are heard', Math.abs(r.nest + 30) < 1);
  ok('true peak is found between samples', Math.abs(r.tp) < 0.3);
};
tests.strips = async () => {
  for (const mobile of [false, true]) {
    const p = await open(mobile ? 390 : 1280, 844, mobile);
    const r = await p.evaluate(async mobile => {
      const A = latentVideo;
      await scene();
      mobile ? A.panels.ph.open('mix') : A.panels.show('sound');
      const w = s => new Promise(r => setTimeout(r, s * 1000));
      await w(0.4);
      document.querySelectorAll('.ch .nm')[1].click();
      await w(0.3);
      const e = [...document.querySelectorAll('#right [aria-label="Bass dB"]')].pop();
      e.value = 900;
      e.oninput();
      e.onchange();
      const t = M.audioTracks(A.q)[1],
        bass = t.eqL;
      document.querySelector('#right .nm[aria-pressed=true]').scrollIntoView();
      await A.play();
      await w(2);
      const pk = [...document.querySelectorAll('[data-pk]')].map(o => o.textContent);
      return { bass, pk, wide: document.documentElement.scrollWidth, live: A.au.mix?.bus.get(t.id)?.eq[0].gain.value };
    }, mobile);
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + (mobile ? '/mixm.png' : '/mixd.png') });
    ok(
      'mixer strips, ' + (mobile ? 'phone' : 'desktop'),
      r.bass > 0 && r.live === r.bass && parseFloat(r.pk[1]) > -60 && parseFloat(r.pk.at(-1)) > -60,
      JSON.stringify(r),
    );
    await p.context().close();
  }
};
for (const [n, f] of Object.entries(tests))
  if (!only || only === n) {
    console.log('--', n);
    await f().catch(e => ok(n, false, e.message));
  }
await b.close();
srv.close();
process.exit(bad ? 1 : 0);
