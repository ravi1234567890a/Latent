// Browser checks for effects, transitions and keyframes: node video/tests/serve.mjs & node video/tests/effects.test.mjs
import { open } from './browser.mjs';
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
const [only] = process.argv.slice(2);
const T = {
  async library({ p }) {
    // every effect and a spread of transitions must compile and draw something that is not empty
    const r = await p.evaluate(async () => {
      const A = latentVideo,
        { Compositor, FX } = await import('/video/js/gl.js'),
        C = new Compositor(document.createElement('canvas')),
        out = { fx: [], tr: [] };
      C.setTransitions(A.trans);
      C.size(96, 54);
      const img = async s => {
          const i = new Image();
          i.src = s;
          await i.decode();
          return i;
        },
        tex = [C.upload(null, await img('media/sintel.jpg')), C.upload(null, await img('media/flower.jpg'))],
        q = { w: 960, h: 540, fps: 30 },
        put = t => {
          const f = C.fbo(true);
          C.draw(C.srcProg(), f, {
            t,
            seq: [960, 540],
            size: [960, 540],
            scl: [1, 1],
            pos: [0, 0],
            anchor: [0, 0],
            crop: [0, 0, 0, 0],
          });
          return f;
        },
        lum = o => {
          C.last = o;
          const d = C.read(16, 9).px;
          let s = 0;
          for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
          return s / d.length;
        };
      for (const k of Object.keys(FX)) {
        for (const f of C.pool) f.used = false;
        try {
          if (!(lum(C.effect({ type: k, p: {} }, 0.3, put(tex[0]), q, {}, {})) > 1)) out.fx.push(k);
        } catch (e) {
          out.fx.push(k + ' ' + e.message);
        }
      }
      const warn = console.warn;
      console.warn = m => out.tr.push(String(m).slice(0, 120));
      for (let i = 0; i < A.trans.length; i += 12) {
        for (const f of C.pool) f.used = false;
        const a = put(tex[0]),
          b = put(tex[1]),
          n = A.trans[i].name;
        const e = [lum(a), lum(b)],
          u0 = lum(C.transition({ type: n }, a, b, 0, q)),
          u1 = lum(C.transition({ type: n }, a, b, 1, q));
        if (Math.abs(u0 - e[0]) > 6 || Math.abs(u1 - e[1]) > 6) out.tr.push(n + ' does not start or end on the clip');
      }
      console.warn = warn;
      return out;
    });
    ok('every effect draws', !r.fx.length, r.fx.join(', '));
    ok('sampled transitions compile and meet both clips', !r.tr.length, r.tr.join(', '));
  },
  async previews({ p }) {
    await p.evaluate(() => latentVideo.panels.show('trans'));
    const snap = () =>
      p.evaluate(() =>
        [...document.querySelectorAll('#left .pvc canvas')].slice(0, 6).map(c => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 40) s = (s * 31 + d[i]) >>> 0;
          return s;
        }),
      );
    await p.waitForTimeout(4000);
    const a = await snap();
    await p.waitForTimeout(900);
    const b = await snap();
    ok(
      'transition previews move',
      a.length === 6 && a.filter((v, i) => v !== b[i]).length >= 4,
      a.filter((v, i) => v !== b[i]).length + ' of 6',
    );
  },
  async keyframes({ p }) {
    const r = await p.evaluate(async () => {
      const A = latentVideo,
        M = await import('/video/js/model.js'),
        c = A.q.clips.find(c => c.type === 'av' && M.track(A.q, c.tr).kind === 'video'),
        out = {};
      A.select([c.id]);
      A.edit(
        't',
        () =>
          (c.k = {
            scale: [
              { t: 0, v: 100, e: 'linear' },
              { t: 1, v: 200, e: 'linear' },
              { t: 2, v: 100, e: 'linear' },
            ],
          }),
      );
      A.panels.show('clip');
      out.line = M.evalKeys(
        [
          { t: 0, v: 0, e: 'bez', b: [0.33, 0.33, 0.67, 0.67] },
          { t: 1, v: 1 },
        ],
        0.3,
      );
      out.over = Math.max(
        ...[...Array(50)].map((_, i) =>
          M.evalKeys(
            [
              { t: 0, v: 0, e: 'bez', b: [0.34, 1.5, 0.64, 1] },
              { t: 1, v: 1 },
            ],
            i / 50,
          ),
        ),
      );
      return out;
    });
    ok('a straight custom curve is straight', Math.abs(r.line - 0.3) < 1e-3, r.line);
    ok('a custom curve can overshoot', r.over > 1.03, r.over.toFixed(3));
    await p.waitForTimeout(600);
    const keys = () => p.evaluate(() => latentVideo.vclip.k),
      box = await p.locator('.kl').first().boundingBox(),
      at = async t => {
        const D = await p.evaluate(() => latentVideo.vclip.d / latentVideo.q.fps);
        return box.x + 9 + (t / D) * (box.width - 18);
      };
    await p.mouse.click(await at(0), box.y + 14);
    await p.waitForTimeout(500);
    const g = await p.locator('.kg').boundingBox();
    ok('tapping a keyframe opens the graph', !!g);
    await p.mouse.move(g.x + 14 + 0.33 * (g.width - 28), g.y + 14 + ((1.6 - 0.33) / 2.2) * (g.height - 28));
    await p.mouse.down();
    await p.mouse.move(g.x + 14 + 0.6 * (g.width - 28), g.y + 14 + ((1.6 - 0) / 2.2) * (g.height - 28), { steps: 4 });
    await p.mouse.up();
    let k = (await keys()).scale[0];
    ok(
      'dragging a handle shapes the curve',
      k.e === 'bez' && Math.abs(k.b[0] - 0.6) < 0.03 && Math.abs(k.b[1]) < 0.05,
      JSON.stringify(k),
    );
    await p.evaluate(() => latentVideo.undo());
    k = (await keys()).scale[0];
    ok('undo puts the easing back', k.e === 'linear' && !k.b);
    await p.waitForTimeout(300);
    const b2 = await p.locator('.kl').first().boundingBox();
    await p.mouse.move(await at(1), b2.y + 14);
    await p.mouse.down();
    await p.mouse.move(await at(1.5), b2.y + 14, { steps: 4 });
    await p.mouse.up();
    k = (await keys()).scale[1];
    ok('dragging a keyframe moves it in time', Math.abs(k.t - 1.5) < 0.06, k.t);
    const s = await p.evaluate(async () => {
      const A = latentVideo,
        M = await import('/video/js/model.js'),
        f = A.q.fps,
        c0 = A.vclip,
        span = M.srcSpan(c0, f);
      A.ramp('Hero');
      const c = A.vclip,
        d = c.d;
      c.k.sp[0].v = 0.5;
      M.refitSpeed(A.q, c, span);
      const o = A.q.clips.find(o => o !== c && o.link === c.link);
      return { span, now: M.srcSpan(c, f), longer: c.d > d, pair: !o || o.d === c.d };
    });
    ok(
      'editing the speed curve keeps the same footage',
      Math.abs(s.span - s.now) < 0.1 && s.longer && s.pair,
      JSON.stringify(s),
    );
  },
  async greenscreen({ p }) {
    const r = await p.evaluate(async () => {
      const A = latentVideo,
        q = A.q,
        // a dull, uneven green screen with a skin-colored disc in front of it
        cv = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }),
        x = cv.getContext('2d'),
        g = x.createLinearGradient(0, 0, 640, 0);
      g.addColorStop(0, 'rgb(52,128,66)');
      g.addColorStop(1, 'rgb(70,158,84)');
      x.fillStyle = g;
      x.fillRect(0, 0, 640, 360);
      x.fillStyle = 'rgb(205,150,120)';
      x.beginPath();
      x.arc(320, 180, 90, 0, 7);
      x.fill();
      window.tex = A.C.upload(null, cv);
      const c = q.clips.find(c => c.type === 'av' && c.s === 0),
        old = A.env.frame;
      A.env.frame = o => (o.id === c.id ? { tex: window.tex, w: 640, h: 360 } : old(o));
      A.edit('t', () => {
        c.fx = [{ id: 'k1', type: 'ckey', p: {} }];
        c.p = {};
        c.lut = null;
        c.k = {};
        delete c.curves;
      });
      A.select([c.id]);
      A.panels.show('clip', 'fx');
      return c.id;
    });
    await p.waitForTimeout(600);
    const matte = () =>
      p.evaluate(id => {
        const A = latentVideo,
          c = A.q.clips.find(c => c.id === id),
          fx = structuredClone(c.fx);
        fx[0].p.e = 1;
        A.C.render({ ...A.q, clips: [{ ...c, fx }], caps: { items: [] } }, 0, A.env, 640, 360);
        const d = A.C.read(64, 36).px,
          at = (x, y) => d[(y * 64 + x) * 4];
        A.request();
        return { left: at(3, 18), right: at(60, 18), subject: at(32, 18), p: c.fx[0].p };
      }, r);
    const m0 = await matte();
    await p.getByRole('button', { name: 'Find the screen' }).click();
    await p.waitForTimeout(400);
    const m1 = await matte();
    ok(
      'finding the screen keys a dull green',
      m1.left < 4 && m1.right < 4 && m1.subject > 250,
      JSON.stringify([m0, m1]),
    );
    await p.evaluate(() => latentVideo.undo());
    await p.waitForTimeout(400);
    await p.getByRole('button', { name: 'Pick color' }).click();
    const s = await p.locator('#view').boundingBox();
    await p.mouse.click(s.x + s.width * 0.1, s.y + s.height / 2);
    await p.waitForTimeout(400);
    const m2 = await matte();
    ok(
      'picking the color from the picture keys it',
      m2.p.a > 110 && m2.p.a < 150 && m2.left < 4 && m2.right < 4 && m2.subject > 250,
      JSON.stringify(m2),
    );
    ok('the clip stays selected after picking', (await p.evaluate(() => latentVideo.vclip?.id)) === r);
    await p.screenshot({ path: '/tmp/key.png' });
  },
  async engine({ p }) {
    const r = await p.evaluate(async () => {
      const { Compositor, BLENDS, BLEND_MENU } = await import('/video/js/gl.js'),
        out = {},
        solid = (r, g, b) => {
          const c = document.createElement('canvas');
          c.width = 64;
          c.height = 36;
          const x = c.getContext('2d');
          x.fillStyle = `rgb(${r},${g},${b})`;
          x.fillRect(0, 0, 64, 36);
          return c;
        },
        track = (id, clips) => ({
          t: { id, kind: 'video' },
          clips: clips.map(c => ({ tr: id, s: 0, d: 90, type: 'av', in: 0, p: {}, ...c })),
        }),
        seq = (...T) => ({
          w: 640,
          h: 360,
          fps: 30,
          tracks: T.map(t => t.t),
          clips: T.flatMap(t => t.clips),
          caps: { items: [] },
        }),
        C = new Compositor(document.createElement('canvas'));
      C.deep = true;
      out.half = C.half;
      const pics = { a: C.upload(null, solid(100, 150, 200)), b: C.upload(null, solid(200, 90, 60)) },
        env = { frame: c => ({ tex: pics[c.id], w: 640, h: 360 }) },
        px = (q, f, x = 32, y = 18) => {
          C.render(q, f, env, 640, 360);
          const d = C.read(64, 36).px,
            i = (y * 64 + x) * 4;
          return [d[i], d[i + 1], d[i + 2]];
        };
      out.menu = BLEND_MENU.length === BLENDS.length && new Set(BLEND_MENU).size === BLENDS.length;
      out.exact = px(seq(track('v', [{ id: 'a' }])), 0);
      const mode = i => px(seq(track('v', [{ id: 'a' }]), track('w', [{ id: 'b', p: { blend: i } }])), 0);
      out.modes = Object.fromEntries(BLENDS.map((n, i) => [n, mode(i)]));
      // motion blur
      const move = mb =>
        seq(
          track('v', [
            {
              id: 'a',
              p: { scale: 20, mb },
              k: {
                x: [
                  { t: 0, v: -300, e: 'linear' },
                  { t: 1, v: 300, e: 'linear' },
                ],
              },
            },
          ]),
        );
      const row = q => {
        C.render(q, 15, env, 640, 360);
        const d = C.read(640, 360).px;
        return Array.from({ length: 640 }, (_, x) => d[(180 * 640 + x) * 4 + 2]);
      };
      const edge = a => a.filter(v => v > 8 && v < 190).length,
        sum = a => a.reduce((x, y) => x + y, 0);
      const s = row(move(0)),
        m = row(move(100));
      out.blur = [edge(s), edge(m), sum(m) / sum(s), Math.max(...m)];
      // a still clip with motion blur on is untouched
      out.still = px(seq(track('v', [{ id: 'a', p: { mb: 100 } }])), 5);
      // banding: a dark ramp pushed through strong effects keeps more distinct levels than 8 bit steps would
      const ramp = document.createElement('canvas');
      ramp.width = 640;
      ramp.height = 360;
      const x = ramp.getContext('2d'),
        g = x.createLinearGradient(0, 0, 640, 0);
      g.addColorStop(0, '#000');
      g.addColorStop(1, '#fff');
      x.fillStyle = g;
      x.fillRect(0, 0, 640, 360);
      pics.a = C.upload(null, ramp);
      const levels = deep => {
        C.deep = deep;
        const q = seq(track('v', [{ id: 'a', p: { exp: -4 } }]), {
          t: { id: 'z', kind: 'video' },
          clips: [{ id: 'z', tr: 'z', s: 0, d: 90, type: 'adjust', p: { exp: 4 } }],
        });
        return new Set(row(q)).size;
      };
      out.levels = [levels(false), levels(true)];
      return out;
    });
    ok('16 bit working color is available', r.half);
    ok('plain pictures stay exact', String(r.exact) === '100,150,200', r.exact);
    ok('every blend mode is in the menu', r.menu);
    const near = (n, w) =>
      ok(
        'blend ' + n,
        r.modes[n].every((v, i) => Math.abs(v - w[i]) <= 2),
        r.modes[n],
      );
    near('Multiply', [78, 53, 47]);
    near('Linear burn', [45, 0, 5]);
    near('Exclusion', [143, 134, 166]);
    near('Linear light', [245, 75, 65]);
    near('Pin light', [145, 150, 120]);
    near('Darker color', [200, 90, 60]);
    near('Dissolve', [200, 90, 60]);
    ok(
      'hue keeps the brightness below',
      Math.abs(0.2126 * r.modes.Hue[0] + 0.7152 * r.modes.Hue[1] + 0.0722 * r.modes.Hue[2] - 143) < 3,
      r.modes.Hue,
    );
    ok(
      'motion blur softens a moving edge and keeps its light',
      r.blur[0] < 6 && r.blur[1] > 25 && Math.abs(r.blur[2] - 1) < 0.02,
      r.blur.join(', '),
    );
    ok('motion blur leaves a still clip alone', String(r.still) === '100,150,200', r.still);
    ok('stacked color keeps smooth gradients', r.levels[1] > r.levels[0] * 1.5, r.levels.join(' to '));
  },
  async tracking({ p }) {
    const r = await p.evaluate(async () => {
      const { follow } = await import('/video/js/ai.js'),
        { Compositor } = await import('/video/js/gl.js'),
        img = new Image();
      img.src = 'media/flower.jpg';
      await img.decode();
      const W = 320,
        H = 180,
        cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const x = cv.getContext('2d', { willReadFrequently: true });
      // a photo that slides, turns and grows by a known amount
      const pose = i => ({ x: 110 + i * 1.3, y: 80 + 12 * Math.sin(i / 9), a: i * 0.006, s: 1 + i * 0.006 });
      const shot = i => {
        const o = pose(i);
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = '#556';
        x.fillRect(0, 0, W, H);
        x.setTransform(o.s * Math.cos(o.a), o.s * Math.sin(o.a), -o.s * Math.sin(o.a), o.s * Math.cos(o.a), o.x, o.y);
        x.drawImage(img, -60, -40, 120, 80);
        const d = x.getImageData(0, 0, W, H).data,
          L = new Float32Array(W * H);
        for (let k = 0; k < L.length; k++) L[k] = d[k * 4] * 0.3 + d[k * 4 + 1] * 0.59 + d[k * 4 + 2] * 0.11;
        return { t: i, L, w: W, h: H };
      };
      const run = async order => {
        const s = pose(order[0]);
        let e = 0,
          n = 0,
          l = null;
        for await (const o of follow(
          (async function* () {
            for (const i of order) yield shot(i);
          })(),
          { x: s.x, y: s.y, hw: 40, hh: 28 },
        )) {
          const q = pose(o.t);
          e = Math.max(e, Math.hypot(o.x - q.x, o.y - q.y));
          n++;
          l = [(o.s * s.s) / q.s, o.a + s.a - q.a];
        }
        return { e, n, l };
      };
      const F = Array.from({ length: 70 }, (_, i) => i),
        out = { fwd: await run(F), back: await run([...F].reverse()) };
      // a drawn mask turns with its rotation, and smoothing rounds its corners
      const C = new Compositor(document.createElement('canvas'));
      const on = (mask, X, Y) => {
        C.render(
          {
            w: 640,
            h: 360,
            fps: 30,
            tracks: [{ id: 'v', kind: 'video' }],
            clips: [{ id: 'a', tr: 'v', s: 0, d: 9, type: 'color', color: '#ffffff', in: 0, p: {}, masks: [mask] }],
            caps: { items: [] },
          },
          0,
          {},
          640,
          360,
        );
        return C.read(640, 360).px[((180 + Y) * 640 + 320 + X) * 4];
      };
      const box = {
        id: 'm',
        shape: 'path',
        pts: [
          [-150, -20],
          [150, -20],
          [150, 20],
          [-150, 20],
        ],
        w0: 300,
        h0: 40,
        p: { x: 0, y: 0, w: 300, h: 40, feather: 0 },
      };
      out.flat = [on(box, 120, 0), on(box, 0, 120)];
      const up = { ...box, p: { ...box.p, rot: 90 } };
      out.up = [on(up, 120, 0), on(up, 0, 120)];
      const sq = {
        id: 'm',
        shape: 'path',
        pts: [
          [-100, -100],
          [100, -100],
          [100, 100],
          [-100, 100],
        ],
        w0: 200,
        h0: 200,
        p: { x: 0, y: 0, w: 200, h: 200, feather: 0 },
      };
      out.curve = [on(sq, 0, 112), on({ ...sq, smooth: true }, 0, 112), on({ ...sq, smooth: true }, 0, 0)];
      return out;
    });
    for (const k of ['fwd', 'back'])
      ok(
        'tracking ' + k + ' follows place, size and turn',
        r[k].n > 66 && r[k].e < 2 && Math.abs(r[k].l[0] - 1) < 0.03 && Math.abs(r[k].l[1]) < 0.03,
        JSON.stringify(r[k]),
      );
    ok('drawn masks rotate', String(r.flat) === '255,0' && String(r.up) === '0,255', [r.flat, r.up].join(' / '));
    ok('smooth masks curve through their points', String(r.curve) === '0,255,255', r.curve);
    // the real path: a clip from the demo, tracked through a speed ramp and backward
    const t = await p.evaluate(async () => {
      const A = latentVideo,
        AI = await import('/video/js/ai.js'),
        out = [];
      const c = A.q.clips.find(c => c.type === 'av' && A.media(c.m)?.kind === 'video' && c.s > 0 && c.d < 120);
      const mk = () => ({ id: 'm', shape: 'ellipse', p: { x: 0, y: 0, w: 500, h: 400 } });
      const s = structuredClone(c);
      s.k = {
        sp: [
          { t: 0, v: 0.6, e: 'ease' },
          { t: s.d / A.q.fps, v: 1.2, e: 'linear' },
        ],
      };
      for (const [cl, from, back] of [
        [s, 0, false],
        [{ ...c, reverse: true }, 0, false],
        [c, c.d / A.q.fps - 0.2, true],
      ]) {
        const m = mk();
        try {
          const r = await AI.trackMask(A.q, A.media(c.m), cl, m, from, null, { back });
          out.push(
            r.n > 3 &&
              ['x', 'y', 'w', 'h', 'rot'].every(n =>
                m.k[n].every((k, i, l) => isFinite(k.v) && (!i || k.t > l[i - 1].t)),
              ),
          );
        } catch (e) {
          out.push(e.message);
        }
      }
      return out;
    });
    ok(
      'tracking works through a speed curve, reversed and backward',
      t.every(v => v === true),
      t.join(', '),
    );
  },
  async slowmotion({ p }) {
    const r = await p.evaluate(async () => {
      const { Compositor } = await import('/video/js/gl.js'),
        X = await import('/video/js/export.js'),
        A = latentVideo,
        img = new Image(),
        out = {},
        C = new Compositor(document.createElement('canvas'));
      C.deep = true;
      img.src = 'media/flower.jpg';
      await img.decode();
      // a photo panning by 46 of 1280 pixels between two frames: the middle must look like the photo at 23
      const shot = dx => {
        const c = document.createElement('canvas');
        c.width = 1280;
        c.height = 720;
        c.getContext('2d').drawImage(img, -100 + dx, -60, 1480, 840);
        return c;
      };
      const a = C.upload(null, shot(0)),
        b = C.upload(null, shot(46)),
        truth = C.upload(null, shot(23)),
        other = C.upload(
          null,
          await (async () => {
            const i = new Image();
            i.src = 'media/sintel.jpg';
            await i.decode();
            const c = document.createElement('canvas');
            c.width = 1280;
            c.height = 720;
            const x = c.getContext('2d');
            x.filter = 'brightness(.25)';
            x.drawImage(i, 0, 0, 1280, 720);
            return c;
          })(),
        );
      const px = fr => {
        C.render(
          {
            w: 1280,
            h: 720,
            fps: 30,
            tracks: [{ id: 'v', kind: 'video' }],
            clips: [{ id: 'a', tr: 'v', s: 0, d: 9, type: 'av', in: 0, p: { ip: fr.ip } }],
            caps: { items: [] },
          },
          0,
          { frame: () => ({ w: 1280, h: 720, ...fr }) },
          1280,
          720,
        );
        return C.read(640, 360).px.slice();
      };
      const diff = (m, n) => {
        let s = 0,
          k = 0;
        for (let y = 30; y < 330; y++)
          for (let x = 40; x < 600; x++)
            for (let c = 0; c < 3; c++) {
              s += Math.abs(m[(y * 640 + x) * 4 + c] - n[(y * 640 + x) * 4 + c]);
              k++;
            }
        return +(s / k).toFixed(2);
      };
      const T = px({ tex: truth }),
        A0 = px({ tex: a });
      out.err = [
        diff(A0, T),
        diff(px({ ip: 1, tex: a, next: b, mix: 0.5 }), T),
        diff(px({ ip: 2, tex: a, next: b, mix: 0.5 }), T),
      ];
      const pair = {};
      out.cut = [diff(px({ ip: 2, tex: a, next: other, mix: 0.5, pair }), A0), pair.cut];
      // the real path: a slowed demo clip shows a different picture on every frame, in export too
      const c = A.q.clips.find(c => c.type === 'av' && A.media(c.m)?.kind === 'video' && c.s > 0 && c.d < 120);
      const same = async ip => {
        const q = structuredClone({ ...A.q, clips: [{ ...c, s: 0, d: 60, k: {}, fx: [], tin: null, tout: null, p: { sp: 0.25, ip } }], caps: { items: [] } }),
          h = [];
        for (let f = 20; f < 26; f++) {
          const i = await createImageBitmap(await X.still(A.p, q, f, A.setup, 320, 180)),
            o = new OffscreenCanvas(320, 180).getContext('2d');
          o.drawImage(i, 0, 0);
          h.push(
            o.getImageData(0, 0, 320, 180).data.join().length +
              ':' +
              o.getImageData(0, 0, 320, 180).data.reduce((s, v) => (s * 31 + v) >>> 0, 0),
          );
        }
        return new Set(h).size;
      };
      out.frames = [await same(0), await same(1), await same(2)];
      return out;
    });
    ok('optical flow lands close to the true in-between frame', r.err[2] < r.err[1] * 0.4, r.err.join(' / '));
    ok('a cut inside the clip is not blended', r.cut[0] < 1 && r.cut[1] === true, r.cut);
    ok('slowed clips get new in-between frames', r.frames[0] < 4 && r.frames[1] === 6 && r.frames[2] === 6, r.frames);
  },
};
await Promise.all(
  Object.entries(T)
    .filter(([k]) => !only || k === only)
    .map(async ([k, f]) => {
      const x = await open();
      try {
        await f(x);
      } catch (e) {
        ok(k, false, String(e.stack || e).slice(0, 600));
      }
      const bad = x.errors.filter(e => !/GPU stall|404|willReadFrequently/.test(e));
      ok(k + ': no page errors', !bad.length, bad.slice(0, 3).join(' | '));
      await x.b.close();
    }),
);
process.exit(failed ? 1 : 0);
