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
      const img = async s => { const i = new Image(); i.src = s; await i.decode(); return i; },
        tex = [C.upload(null, await img('media/sintel.jpg')), C.upload(null, await img('media/flower.jpg'))],
        q = { w: 960, h: 540, fps: 30 },
        put = t => { const f = C.fbo(true); C.draw(C.srcProg(), f, { t, seq: [960, 540], size: [960, 540], scl: [1, 1], pos: [0, 0], anchor: [0, 0], crop: [0, 0, 0, 0] }); return f; },
        lum = o => { C.last = o; const d = C.read(16, 9).px; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / d.length; };
      for (const k of Object.keys(FX)) {
        for (const f of C.pool) f.used = false;
        try { if (!(lum(C.effect({ type: k, p: {} }, 0.3, put(tex[0]), q, {}, {})) > 1)) out.fx.push(k); } catch (e) { out.fx.push(k + ' ' + e.message); }
      }
      const warn = console.warn;
      console.warn = m => out.tr.push(String(m).slice(0, 120));
      for (let i = 0; i < A.trans.length; i += 12) {
        for (const f of C.pool) f.used = false;
        const a = put(tex[0]), b = put(tex[1]), n = A.trans[i].name;
        const e = [lum(a), lum(b)], u0 = lum(C.transition({ type: n }, a, b, 0, q)), u1 = lum(C.transition({ type: n }, a, b, 1, q));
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
    const snap = () => p.evaluate(() => [...document.querySelectorAll('#left .pvc canvas')].slice(0, 6).map(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 40) s = (s * 31 + d[i]) >>> 0; return s; }));
    await p.waitForTimeout(4000);
    const a = await snap();
    await p.waitForTimeout(900);
    const b = await snap();
    ok('transition previews move', a.length === 6 && a.filter((v, i) => v !== b[i]).length >= 4, a.filter((v, i) => v !== b[i]).length + ' of 6');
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
