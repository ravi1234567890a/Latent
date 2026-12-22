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
  ok(
    C.LOGS[k].name + ' keeps white white',
    [0, 3, 6].every(i => Math.abs(m[i] + m[i + 1] + m[i + 2] - 1) < 5e-4),
  );
}
const cube = (head, n, f) => {
  let s = head + '\n';
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++)
        s +=
          f([r, g, b].map(x => x / (n - 1)))
            .map(x => x.toFixed(6))
            .join(' ') + '\n';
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
  near(
    through(cube('LUT_3D_SIZE 5\nDOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 1 1 1', 5, c => c)),
    probe.map(x => (x + 1) / 2),
  ),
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
ok(
  'a saved look reads back the same',
  near(C.lookAt(C.loadCube(JSON.parse(JSON.stringify(C.saveCube(sv)))), probe), C.lookAt(sv, probe), 1e-9),
);
ok(
  'looks saved before this version still load',
  near(
    C.lookAt(
      C.loadCube({
        n: 2,
        d: btoa(
          String.fromCharCode(
            ...cube('', 2, c => c)
              .trim()
              .split(/\s+/)
              .map(x => x * 255),
          ),
        ),
      }),
      probe,
    ),
    probe,
  ),
);

const bump = C.huePoint('hh', null, 0.02, 0.9)[0],
  hf = C.hueFn('hh', bump);
ok(
  'a hue point near red wraps around the wheel',
  Math.abs(hf(0.02) - 0.9) < 1e-6 && hf(0.99) > 0.55 && Math.abs(hf(0) - hf(1)) < 1e-6,
);
ok('a hue point leaves far hues alone', Math.abs(hf(0.5) - 0.5) < 1e-6);

const cv = C.safeCurve([0.1, 0.12, 0.5, 0.9], [0.4, 0.1, 0.3, 0.95]);
ok(
  'match curves only go up',
  cv.every((q, i) => !i || (q[0] > cv[i - 1][0] && q[1] >= cv[i - 1][1])),
  JSON.stringify(cv),
);

const T = {
  async match({ p }) {
    // spoil a copy of a shot, then match it back to the original
    const r = await p.evaluate(async () => {
      const A = latentVideo,
        { measure, apart, fitMatch, drawScope, clipped } = await import('/video/js/color.js'),
        vs = A.q.clips
          .filter(c => c.type === 'av' && c.tr === A.q.clips.find(x => x.s === 0 && x.type === 'av').tr)
          .sort((a, b) => a.s - b.s),
        c = vs[0],
        shot = o => (
          A.C.render({ ...A.q, clips: [o], caps: { items: [] } }, 0, A.env, 320, 180),
          A.C.read(320, 180).px.slice()
        ),
        plain = { ...c, p: {}, k: {}, lut: null, curves: null, tin: null },
        ref = measure(shot(plain)),
        out = {};
      for (const [n, bad] of Object.entries({
        cast: { p: { temp: 45, tint: -20, exp: -0.8 } },
        flat: { p: { con: -50, exp: 0.4 } },
        look: { lut: c.lut || Object.keys(A.cubes)[0], p: { temp: -30 } },
      })) {
        const x = { ...plain, ...bad },
          f = await fitMatch(x, ref, async o => shot(o));
        out[n] = [f.start, apart(measure(shot({ ...x, curves: f.curves, p: { ...x.p, sat: f.sat } })), ref)];
      }
      const k = document.createElement('canvas');
      k.width = 560;
      k.height = 295;
      const t = performance.now();
      for (const m of ['wave', 'rgb', 'parade', 'vector', 'hist']) drawScope(k, A.C.read(480, 270), m);
      out.ms = (performance.now() - t) / 5;
      out.clip = clipped(new Uint8Array([0, 0, 0, 255, 255, 9, 9, 255, 90, 90, 90, 255, 90, 90, 90, 255]));
      A.select([vs[1].id]);
      A.panels.show('color');
      return out;
    });
    for (const n of ['cast', 'flat', 'look'])
      ok(
        `matching undoes a ${n}`,
        r[n][1] < r[n][0] * 0.35 && r[n][1] < 0.03,
        r[n].map(v => v.toFixed(3)).join(' to '),
      );
    ok('clipping is counted', r.clip.join() === '25,25', r.clip);
    ok('a scope draws quickly', r.ms < 80, r.ms.toFixed(0) + ' ms');
    await p.getByRole('button', { name: 'Match', exact: true }).click();
    await p.getByText('Match to the shot before').click();
    await p.waitForFunction(() => latentVideo.vclip.curves?.r, null, { timeout: 30000 });
    const w = await p.evaluate(async () => ({ c: latentVideo.vclip.curves, sat: latentVideo.vclip.p.sat }));
    ok('the Match button sets curves', w.c.g.length > 2 && w.sat > 0, JSON.stringify(w).slice(0, 160));
    await p.evaluate(() => latentVideo.undo());
    ok('one undo takes the match back', await p.evaluate(() => !latentVideo.vclip.curves?.r));
  },
  async ranges({ p }) {
    const r = await p.evaluate(async () => {
      const { Compositor } = await import('/video/js/gl.js'),
        { rangeFor, huePoint } = await import('/video/js/color.js'),
        G = new Compositor(document.createElement('canvas'));
      G.deep = true;
      G.size(90, 30);
      // three patches: skin, sky and gray
      const cols = [
          [0.8, 0.55, 0.42],
          [0.35, 0.55, 0.85],
          [0.5, 0.5, 0.5],
        ],
        d = new Float32Array(90 * 4);
      for (let i = 0; i < 90; i++) d.set([...cols[Math.floor(i / 30)], 1], i * 4);
      const t = G.floatTex(90, 1, d);
      const show = c => {
        for (const f of G.pool) f.used = false;
        const s = G.fbo(true, true);
        G.draw(
          G.prog(
            'copyT',
            `#version 300 es\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; void main(){o=texture(t,uv);}`,
          ),
          s,
          { t },
        );
        const o = G.color(c, 0, s, 0),
          used = G.pool.filter(f => f.used).length;
        G.last = o;
        const px = G.read(90, 30).px;
        return { v: [15, 45, 75].map(x => [...px.slice((15 * 90 + x) * 4, (15 * 90 + x) * 4 + 3)]), used };
      };
      const sky = { id: 'a', p: { ...rangeFor(cols[1]), sat: 0, blur: 0 } },
        out = { none: show({}), sky: show({ ranges: [sky] }) };
      out.inv = show({ ranges: [{ ...sky, inv: true }] });
      out.vig = show({ p: { vig: -60, grain: 30 }, ranges: [sky, { ...sky, id: 'b' }] });
      out.off = show({ colorOff: true, ranges: [sky] });
      out.hue = show({ huec: { hs: huePoint('hs', null, 0.6, 0)[0] } });
      out.skin = show({ ranges: [{ id: 'c', p: { ...rangeFor(cols[0]), exp: 1, blur: 0 } }] });
      G.matte = () => 'a';
      out.matte = show({ ranges: [sky] });
      out.err = G.gl.getError();
      return out;
    });
    const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1),
      gray = a => Math.max(...a) - Math.min(...a) <= 2,
      [skin, sky, mid] = r.none.v;
    ok(
      'a sky range changes only the sky',
      gray(r.sky.v[1]) && same(r.sky.v[0], skin) && same(r.sky.v[2], mid),
      JSON.stringify(r.sky.v),
    );
    ok('inverted, it changes the rest', gray(r.inv.v[0]) && same(r.inv.v[1], sky), JSON.stringify(r.inv.v));
    ok(
      'a skin range brightens only skin',
      r.skin.v[0][0] > skin[0] + 25 && same(r.skin.v[1], sky),
      JSON.stringify(r.skin.v),
    );
    ok('color off turns ranges off', same(r.off.v[1], sky));
    ok(
      'a hue curve takes the color out of blue only',
      gray(r.hue.v[1]) && same(r.hue.v[0], skin),
      JSON.stringify(r.hue.v),
    );
    ok('the selection view dims the rest', r.matte.v[0][0] < 90 && gray(r.matte.v[0]), JSON.stringify(r.matte.v));
    ok(
      'no picture buffer is left behind',
      [r.none, r.sky, r.vig, r.off].every((x, i) => x.used === [1, 2, 2, 1][i]),
      [r.none, r.sky, r.vig, r.off].map(x => x.used),
    );
    ok('no WebGL errors in ranges', !r.err, r.err);
  },
  async pick({ p }) {
    await p.evaluate(() => {
      const A = latentVideo;
      A.select([A.q.clips.find(c => c.type === 'av' && c.s === 0).id]);
      A.panels.show('color', 'hsl');
    });
    await p.getByRole('button', { name: 'Pick a color to change' }).click();
    const b = await p.evaluate(() => {
      const r = document.querySelector('#over').getBoundingClientRect(),
        b = latentVideo.box;
      return [r.left + b.x + b.w * 0.25, r.top + b.y + b.h * 0.2];
    });
    await p.mouse.click(...b);
    const r = await p.evaluate(() => latentVideo.vclip.ranges?.[0]?.p);
    ok('tapping the picture makes a range', r && r.hw > 0, JSON.stringify(r));
    await p.evaluate(() => {
      const c = latentVideo.vclip;
      latentVideo.panels.kit.setParam(c.ranges[0], 'sat', 0, 0);
    });
    await p.getByRole('button', { name: 'Show selection' }).click();
    ok('the selection view is on', await p.evaluate(() => latentVideo.C.matte?.() === latentVideo.vclip.ranges[0].id));
    await p.evaluate(() => latentVideo.panels.show('clip'));
    ok('and goes away with the panel', await p.evaluate(() => !latentVideo.C.matte?.()));
    await p.evaluate(() => latentVideo.panels.show('color', 'curves'));
    const cv = await p.locator('canvas[aria-label="Hue curve"]');
    await cv.scrollIntoViewIfNeeded();
    const q = await cv.boundingBox();
    await p.mouse.move(q.x + q.width * 0.6, q.y + q.height * 0.5);
    await p.mouse.down();
    await p.mouse.move(q.x + q.width * 0.6, q.y + q.height * 0.2, { steps: 3 });
    await p.mouse.up();
    const l = await p.evaluate(() => latentVideo.vclip.huec?.hh);
    ok('dragging on the hue curve makes a bump', l?.length === 3 && l[1][1] > 0.75, JSON.stringify(l));
    const s = await p.evaluate(() => {
      const A = latentVideo,
        c = A.vclip;
      c.ranges[0].k = {
        sat: [
          { t: 0, v: 0, e: 'linear' },
          { t: 2, v: 100, e: 'linear' },
        ],
      };
      A.S.f = c.s + 15;
      A.split();
      const o = A.q.clips.filter(x => x.ranges);
      return [o.length, o[1].ranges[0].k.sat[0].t, o[0].ranges[0].id !== o[1].ranges[0].id];
    });
    ok(
      'splitting keeps range keyframes in place',
      s[0] === 2 && Math.abs(s[1] + 0.5) < 0.02 && s[2],
      JSON.stringify(s),
    );
  },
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
        G.draw(
          G.prog(
            'copyT',
            `#version 300 es\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; void main(){o=texture(t,uv);}`,
          ),
          s,
          { t },
        );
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
        cube = ['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 0.5 0', '1 0.5 0', '0 0 1', '1 0 1', '0 0.5 1', '1 0.5 1'].join(
          '\n',
        ),
        l = id.parseCube(cube);
      G.setLut('x', l.n, l.d, l);
      out.lut = show([0.2, 0.6, 0.8], { lut: 'x' });
      out.curve = show([0.2, 0.6, 0.8], {
        curves: {
          m: [
            [0, 0],
            [0.5, 0.7],
            [1, 1],
          ],
        },
      });
      return out;
    });
    const want = 255 * 0.18 ** (1 / 2.2);
    for (const k in C.LOGS)
      ok(
        k + ' shows middle gray',
        r[k].flat().every(v => Math.abs(v - want) <= 2),
        JSON.stringify(r[k]),
      );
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
const F = await open({ w: 390, h: 844, phone: true }),
  seen = async n => F.p.locator('#right').getByRole('button', { name: n, exact: true }).isVisible();
await F.p.evaluate(() => {
  const A = latentVideo;
  A.select([A.q.clips.find(c => c.type === 'av' && c.s === 0).id]);
  A.panels.ph.open('adjust');
});
ok('the phone has Auto, Match and Scopes', (await seen('Auto')) && (await seen('Match')) && (await seen('Scopes')));
await F.p.getByRole('button', { name: 'Scopes', exact: true }).tap();
await F.p.waitForTimeout(400);
ok(
  'the phone draws a scope',
  await F.p.evaluate(() => {
    const c = document.querySelector('#right #scope');
    return (
      !!c &&
      c
        .getContext('2d')
        .getImageData(0, 0, c.width, c.height)
        .data.some((v, i) => i % 4 < 3 && v > 120)
    );
  }),
);
if (process.env.SHOT) await F.p.screenshot({ path: process.env.SHOT });
E.errors.push(...F.errors);
await F.b.close();
const bad = E.errors.filter(e => !/GPU stall|404/.test(e));
ok('no page errors', !bad.length, bad.join('\n'));
await E.b.close();
process.exit(failed ? 1 : 0);
