// The sound studio's effects, straight in Node: node video/tests/studio-dsp.mjs
import fs from 'fs';
import vm from 'vm';
const src = fs.readFileSync(new URL('../js/dsp.worker.js', import.meta.url), 'utf8'),
  W = vm.runInNewContext(src + ';({FX,Chain,Loud,loud,repitch,pitchOf,correct,remix})', { Float32Array, Float64Array, Math, console }),
  R = 48000;
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
const make = (s, f) => Float32Array.from({ length: Math.round(s * R) }, (_, i) => f(i / R)),
  sin = (f, a = 0.5) => t => a * Math.sin(2 * Math.PI * f * t),
  db = v => 20 * Math.log10(v + 1e-12),
  rms = (x, a = 0, b = x.length) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a)),
  peak = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const run = (type, p, x, y = x) => {
  const l = x.slice(),
    r = y.slice(),
    c = new W.Chain();
  c.set([{ id: 'a', type, p }]);
  for (let i = 0; i < l.length; i += 128) {
    const n = Math.min(128, l.length - i);
    c.run(l.subarray(i, i + n), r.subarray(i, i + n), n);
  }
  return [l, r, c.l[0].fx];
};
const { SND } = await import('../js/model.js'),
  def = t => Object.fromEntries(SND[t].p.map(a => [a[0], a[5]]));
const change = (type, p, x) => db(rms(run(type, { ...def(type), ...p }, x)[0], R / 2) / rms(x, R / 2));
{
  const e = change('eq', { f4: 1000, g4: 12, q4: 1 }, make(1, sin(1000, 0.1)));
  ok('EQ lifts its band', Math.abs(e - 12) < 0.1, e.toFixed(2));
  ok('and leaves the rest', Math.abs(change('eq', { f4: 1000, g4: 12, q4: 2 }, make(1, sin(60, 0.1)))) < 0.2);
  const c = change('eq', { c1: 1, f1: 200 }, make(1, sin(50, 0.1)));
  ok('low cut', c < -22, c.toFixed(1));
}
{
  const p = { th: -20, ratio: 4, knee: 0, att: 1, rel: 50, gain: 0, mix: 100 },
    hot = change('comp', p, make(1, sin(1000, 0.5)));
  ok('compressor turns down by the ratio', Math.abs(hot + 10.5) < 1.2, hot.toFixed(2));
  ok('and leaves quiet sound alone', Math.abs(change('comp', p, make(1, sin(1000, 0.05)))) < 0.05);
}
{
  const g = change('gate', { th: -40, range: 40, att: 1, rel: 20, hold: 10 }, make(1, sin(300, 0.002)));
  ok('gate closes on quiet sound', g < -38, g.toFixed(1));
  ok('gate opens for loud sound', Math.abs(change('gate', { th: -40 }, make(1, sin(300, 0.3)))) < 0.05);
}
{
  const s = change('ess', { amt: 70, range: 12 }, make(1, sin(8000, 0.3))),
    v = change('ess', { amt: 70, range: 12 }, make(1, sin(300, 0.3)));
  ok('de-esser turns down an S', s < -8, s.toFixed(1));
  ok('and leaves the voice', Math.abs(v) < 0.1, v.toFixed(3));
  const [l] = run('ess', { ...def('ess'), amt: 0 }, make(1, t => sin(300, 0.2)(t) + sin(4000, 0.05)(t)));
  ok('its bands add back up', Math.abs(db(rms(l, R / 2) / rms(make(1, t => sin(300, 0.2)(t) + sin(4000, 0.05)(t)), R / 2))) < 0.2);
}
{
  const x = make(1, t => (Math.sin(t * 40) > 0 ? sin(11990, 1.6)(t) + sin(90, 0.6)(t) : 0.1)),
    [l, r] = run('lim', { ...def('lim'), gain: 6, ceil: -1 }, x),
    tp = W.loud([l, r]).peak;
  ok('limiter holds the ceiling', db(peak(l)) <= -0.99, db(peak(l)).toFixed(2));
  ok('between samples too', tp < -0.6, tp.toFixed(2));
  const [q] = run('lim', { ...def('lim'), gain: 0 }, make(1, sin(500, 0.4)));
  ok('and leaves quiet sound alone', Math.abs(db(peak(q.subarray(R / 2)) / 0.4)) < 0.05);
}
{
  const x = make(4, t => (t < 0.002 ? 0.8 : 0)),
    [l, r] = run('verb', { ...def('verb'), decay: 2, mix: 100, pre: 0 }, x),
    at = s => db(rms(l, Math.round(s * R), Math.round((s + 0.2) * R)));
  ok('reverb fades at the chosen rate', Math.abs(at(0.4) - at(1.4) - 30) < 9, (at(0.4) - at(1.4)).toFixed(1) + ' dB a second');
  ok('left and right differ', rms(l.map((v, i) => v - r[i])) > rms(l) * 0.5);
}
{
  const x = make(1, t => (t < 0.001 ? 1 : 0)),
    [l] = run('delay', { ...def('delay'), time: 250, fb: 50, mix: 100, ping: 0, tone: 18000 }, x),
    e = a => peak(l.subarray(Math.round(a * R) - 100, Math.round(a * R) + 200));
  ok('echo lands on time and halves', e(0.25) > 0.8 && Math.abs(e(0.5) / e(0.25) - 0.5) < 0.1, [e(0.25), e(0.5)].map(v => v.toFixed(2)));
}
{
  const [l, r] = run('wide', { width: 0, mono: 0 }, make(0.2, sin(300)), make(0.2, sin(500)));
  ok('width 0 is mono', l.every((v, i) => Math.abs(v - r[i]) < 1e-6));
}
{
  const x = make(6, t => sin(997, 0.1)(t)),
    L = new W.Loud();
  let last;
  for (let i = 0; i + 128 <= x.length; i += 128) last = L.run(x.subarray(i, i + 128), x.subarray(i, i + 128), 128) || last;
  const w = W.loud([x, x]);
  ok('live loudness agrees with the full measurement', Math.abs(last.i - w.lufs) < 0.1 && Math.abs(last.m - w.lufs) < 0.1, `${last.i.toFixed(2)} ${w.lufs.toFixed(2)}`);
  ok('a -20 dB tone reads -20 LUFS', Math.abs(last.i + 20) < 0.3);
  ok('live true peak', Math.abs(last.tp + 20) < 0.2, last.tp.toFixed(2));
}
const saw = f => t => {
  let s = 0;
  for (let k = 1; k < 9; k++) s += Math.sin(2 * Math.PI * f * k * t) / k;
  return s * 0.2;
};
const mid = a => {
  const f = a.filter(Boolean).sort((x, y) => x - y);
  return f[f.length >> 1];
};
{
  const x = make(2, saw(200)),
    f = mid(W.pitchOf([x, x]));
  ok('pitch is found', Math.abs(f - 200) < 0.5, f.toFixed(2));
  const u = W.repitch([x, x], [2 ** (5 / 12)]),
    g = mid(W.pitchOf(u));
  ok('pitch goes up five semitones, length stays', Math.abs(12 * Math.log2(g / 200) - 5) < 0.06 && u[0].length === x.length, g.toFixed(1));
  const y = make(2, saw(446)),
    c = mid(W.pitchOf(W.correct([y, y], 1, 9, 'major')));
  ok('a flat or sharp note is pulled to the scale', Math.abs(1200 * Math.log2(c / 440)) < 6, c.toFixed(1));
}
{
  const N = 3,
    drum = make(N, t => ((t % 0.5) < 0.03 ? (Math.random() - 0.5) * Math.exp(-(t % 0.5) * 120) : 0)),
    bass = make(N, sin(70, 0.25)),
    voc = make(N, sin(880, 0.15)),
    side = make(N, sin(1500, 0.12)),
    L = drum.map((v, i) => v + bass[i] + voc[i] + side[i]),
    Rr = drum.map((v, i) => v + bass[i] + voc[i] - side[i]);
  const tone = (x, f) => {
      let a = 0,
        b = 0;
      for (let i = R; i < 2 * R; i++) (a += x[i] * Math.cos((2 * Math.PI * f * i) / R)), (b += x[i] * Math.sin((2 * Math.PI * f * i) / R));
      return Math.hypot(a, b);
    },
    same = W.remix([L, Rr], { v: 1, d: 1, b: 1, o: 1 }),
    nov = W.remix([L, Rr], { v: 0, d: 1, b: 1, o: 1 }),
    nob = W.remix([L, Rr], { v: 1, d: 1, b: 0, o: 1 }),
    cut = (o, f) => db(tone(o[0], f) / tone(L, f));
  ok('all parts at full level give the music back', db(rms(same[0].map((v, i) => v - L[i]), R / 4, 2 * R) / rms(L)) < -60);
  ok('voice out: the middle goes, bass and sides stay', cut(nov, 880) < -15 && cut(nov, 70) > -1 && cut(nov, 1500) > -2, [880, 70, 1500].map(f => cut(nov, f).toFixed(1)));
  ok('bass out', cut(nob, 70) < -15 && cut(nob, 880) > -1, cut(nob, 70).toFixed(1));
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
