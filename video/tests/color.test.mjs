// Color tools: node video/tests/serve.mjs & node video/tests/color.test.mjs
import * as C from '../js/color.js';
import { open } from './browser.mjs';
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
// Scene light at code values 0.15, 0.25, 0.4, 0.6, 0.8 and 1, from colour-science 0.4
// prettier-ignore
const REF = {
  slog3: [0.0086283, 0.0347349, 0.1627641, 1.0367973, 6.3326649, 38.4209343],
  slog3g: [0.0086283, 0.0347349, 0.1627641, 1.0367973, 6.3326649, 38.4209343],
  slog2: [0.022355, 0.0827948, 0.2838991, 1.1017179, 3.9359515, 13.7582741],
  clog3: [0.011334, 0.0736084, 0.2822844, 1.1395235, 4.1432664, 14.6683014],
  clog2: [0.0074888, 0.0359337, 0.1831956, 1.2939755, 8.7802042, 59.2345017],
  clog: [0.0119381, 0.078512, 0.2695294, 0.9009351, 2.6455936, 7.4663184],
  vlog: [0.0044643, 0.0274307, 0.1423889, 1.008521, 6.8388558, 46.085528],
  flog: [0.0079117, 0.0316285, 0.1155323, 0.4872885, 1.9014966, 7.2813249],
  flog2: [0.0082823, 0.0393427, 0.1968833, 1.351679, 8.9008014, 58.250874],
  nlog: [0.0056571, 0.0534126, 0.2419978, 0.9659273, 3.7785235, 14.7808634],
  dlog: [0.0095758, 0.0393436, 0.1821277, 1.1502416, 6.9733983, 41.9993927],
  logc3: [0.0106549, 0.0415196, 0.1965507, 1.3176076, 8.5406785, 55.0795767],
  logc4: [0.0241641, 0.1253342, 0.7376749, 6.4815837, 55.2768996, 469.8],
  apple: [-8.94e-05, 0.0178425, 0.083076, 0.4594768, 2.36395, 12.0000021],
};
for (const k in C.LOGS) {
  const got = [0.15, 0.25, 0.4, 0.6, 0.8, 1].map(C.LOGS[k].f),
    off = Math.max(...got.map((v, i) => Math.abs(v - REF[k][i]) / Math.max(0.05, Math.abs(REF[k][i]))));
  ok(C.LOGS[k].name + ' matches the reference', off < 2e-4, off.toExponential(1));
  const m = C.LOGS[k].m;
  ok(C.LOGS[k].name + ' keeps white white', [0, 3, 6].every(i => Math.abs(m[i] + m[i + 1] + m[i + 2] - 1) < 5e-4));
}
const cube = (head, n, f) => {
  let s = head + '\n';
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) s += f([r, g, b].map(x => x / (n - 1))).map(x => x.toFixed(6)).join(' ') + '\n';
  return s;
};
const near = (a, b, e = 0.002) => a.every((v, i) => Math.abs(v - b[i]) < e),
  probe = [0.2, 0.55, 0.81],
  g = c => c.map(x => x * x),
  through = (t, c = probe) => C.lookAt(C.parseCube(t), c);
ok('17 point cube', near(through(cube('TITLE "x 1"\nLUT_3D_SIZE 17', 17, c => c)), probe));
ok('channels stay in order', near(through(cube('LUT_3D_SIZE 9', 9, ([r, g, b]) => [b, r, g])), [0.81, 0.2, 0.55]));
ok('65 point cube is reduced smoothly', near(through(cube('# c\r\nLUT_3D_SIZE 65', 65, g)), g(probe)));
ok(
  'input range is used',
  near(through(cube('LUT_3D_SIZE 5\nDOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 1 1 1', 5, c => c)), probe.map(x => (x + 1) / 2)),
);
let one = 'LUT_1D_SIZE 1024\n';
for (let i = 0; i < 1024; i++) one += `${(i / 1023) ** 2} ${i / 1023} ${1 - i / 1023}\n`;
ok('1D look', near(through(one), [0.04, 0.55, 0.19]));
ok(
  '1D shaper in front of a 3D look',
  near(through(one.replace('\n', '\nLUT_3D_SIZE 2\n') + cube('', 2, c => c).trim()), [0.04, 0.55, 0.19]),
);
for (const [n, t] of [
  ['cut short', cube('LUT_3D_SIZE 5', 5, c => c).slice(0, -30)],
  ['not a look', 'hello'],
]) {
  let e;
  try {
    C.parseCube(t);
  } catch (x) {
    e = x;
  }
  ok('refuses a file that is ' + n, !!e);
}
const sv = C.parseCube(cube('LUT_3D_SIZE 33', 33, g));
ok('a saved look reads back the same', near(C.lookAt(C.loadCube(JSON.parse(JSON.stringify(C.saveCube(sv)))), probe), C.lookAt(sv, probe), 1e-9));
ok('looks saved before this version still load', near(C.lookAt(C.loadCube({ n: 2, d: btoa(String.fromCharCode(...cube('', 2, c => c).trim().split(/\s+/).map(x => x * 255))) }), probe), probe));

const T = {
  async log({ p }) {
    // a flat gray card in every log curve must come out at the same middle gray, and exposure must be one real stop
    const r = await p.evaluate(async () => {
      const { Compositor } = await import('/video/js/gl.js'),
        { LOGS } = await import('/video/js/color.js'),
        G = new Compositor(document.createElement('canvas')),
        out = {};
      G.size(8, 8);
      const show = (rgb, c) => {
        for (const f of G.pool) f.used = false;
        const t = G.floatTex(1, 1, new Float32Array([...rgb, 1])),
          s = G.fbo(true, true);
        G.draw(G.prog('copyT', `#version 300 es\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; void main(){o=texture(t,uv);}`), s, { t });
        G.last = G.color(c, 0, s, 0);
        return [...G.read(2, 2).px.slice(0, 3)];
      };
      for (const id in LOGS) {
        const inv = x => {
          let a = 0,
            b = 1;
          for (let i = 0; i < 40; i++) LOGS[id].f((a + b) / 2) < x ? (a = (a + b) / 2) : (b = (a + b) / 2);
          return a;
        };
        const a = show([inv(0.18), inv(0.18), inv(0.18)], { log: { id } }),
          b = show([inv(0.09), inv(0.09), inv(0.09)], { log: { id }, p: { exp: 1 } });
        out[id] = [a, b];
      }
      out.off = show([0.4, 0.4, 0.4], { log: { id: 'slog3' }, colorOff: true, p: { exp: 3 } });
      out.none = show([0.4, 0.4, 0.4], { colorOff: true, p: { exp: 3 } });
      out.err = G.gl.getError();
      const id = await import('/video/js/color.js'),
        cube = ['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 0.5 0', '1 0.5 0', '0 0 1', '1 0 1', '0 0.5 1', '1 0.5 1'].join('\n'),
        l = id.parseCube(cube);
      G.setLut('x', l.n, l.d, l);
      out.lut = show([0.2, 0.6, 0.8], { lut: 'x' });
      out.curve = show([0.2, 0.6, 0.8], { curves: { m: [[0, 0], [0.5, 0.7], [1, 1]] } });
      return out;
    });
    const want = 255 * 0.18 ** (1 / 2.2);
    for (const k in C.LOGS)
      ok(k + ' shows middle gray', r[k].flat().every(v => Math.abs(v - want) <= 2), JSON.stringify(r[k]));
    ok('color off still converts log', Math.abs(r.off[0] - 113) < 6 && r.none[0] === 102, r.off + ' / ' + r.none);
    ok('a look is drawn exactly', near(r.lut, [51, 76.5, 204], 1.6), r.lut);
    ok('a curve is drawn', r.curve[0] > 60 && r.curve[2] > 215, r.curve);
    ok('no WebGL errors', !r.err, r.err);
  },
  async panel({ p }) {
    await p.evaluate(() => {
      const A = latentVideo;
      A.select([A.q.clips.find(c => c.type === 'av' && c.s === 0).id]);
      A.panels.show('color');
    });
    await p.locator('[data-k="c-basic"] select').first().selectOption('slog3');
    ok('the log menu sets the clip', (await p.evaluate(() => latentVideo.vclip.log?.id)) === 'slog3');
    await p.evaluate(() => {
      const t = 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1';
      latentVideo.panels.addCube('mine', t);
    });
    ok('an imported look is applied', (await p.evaluate(() => latentVideo.vclip.lut)) === 'my/mine');
    await p.evaluate(() => latentVideo.undo());
    await p.evaluate(() => latentVideo.undo());
    ok('undo takes both back', await p.evaluate(() => !latentVideo.vclip.log && !latentVideo.vclip.lut));
  },
};
const [only] = process.argv.slice(2),
  E = await open();
for (const k in T) if (!only || only === k) await T[k](E).catch(e => ok(k, false, e.stack));
const bad = E.errors.filter(e => !/GPU stall|404/.test(e));
ok('no page errors', !bad.length, bad.join('\n'));
await E.b.close();
process.exit(failed ? 1 : 0);
