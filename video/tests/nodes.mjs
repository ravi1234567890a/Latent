// Grade nodes: node video/tests/serve.mjs & node video/tests/nodes.mjs
import * as N from '../js/nodes.js';
import { open } from './browser.mjs';
let failed = 0;
const ok = (name, v, more = '') => {
  if (!v) failed++;
  console.log((v ? 'ok   ' : 'FAIL ') + name + (more === '' ? '' : '  ' + more));
};
const kinds = c =>
  N.stepsOf(c)
    .map(s => s.kind + s.of.length)
    .join(' ');
{
  const c = { p: { exp: 10, op: 50 }, masks: [{ id: 'm', to: 'color' }] };
  let i = N.addNode(c, 0, 'serial');
  ok('a serial node starts a new step', i === 1 && kinds(c) === 'one1 one1', kinds(c));
  i = N.addNode(c, i, 'par');
  ok('a parallel node joins the step', i === 2 && kinds(c) === 'one1 par2', kinds(c));
  N.nodeView(c, 2).p.con = 30;
  ok('a view writes to its own node', c.nodes[1].p.con === 30 && c.p.con === undefined);
  N.addNode(c, 0, 'before');
  ok(
    'a node in front takes the first place',
    kinds(c) === 'one1 one1 par2' && c.nodes[0].p.exp === 10 && !c.p.exp,
    kinds(c),
  );
  ok('opacity stays on the clip, the window moves', c.p.op === 50 && c.masks[0].to === c.nodes[0].id);
  const d = { p: { op: 20 }, masks: [{ id: 'w', to: 'clip' }] };
  N.putGrade(d, N.takeGrade(c));
  ok('a grade can be put on another clip', kinds(d) === kinds(c) && d.p.op === 20 && d.masks.length === 2);
  N.removeNode(c, 2);
  ok('removing the first of a pair leaves one step', kinds(c) === 'one1 one1 one1', kinds(c));
}

const { b, p, errors } = await open();
const r = await p.evaluate(async () => {
  const A = window.latentVideo,
    N = await import('/video/js/nodes.js'),
    c = A.q.clips.find(c => c.type === 'color') || A.addSpecial('color', { x: { color: '#806040' } }, 0);
  A.q.clips = [c];
  c.s = 0;
  const get = (set, x = 80, y = 45) => {
    for (const k of ['nodes', 'key', 'nodeOff', 'masks', 'curves']) delete c[k];
    c.p = {};
    set?.(c);
    A.C.render(A.q, 10, A.env, 160, 90);
    return [...A.C.read(160, 90).px.slice((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  const add = (kind, p, o) => c => {
    const i = N.addNode(c, c.nodes?.length || 0, kind);
    Object.assign(c.nodes[i - 1], { p }, o);
  };
  const both =
    (...f) =>
    c =>
      f.forEach(g => g(c));
  const out = {
    plain: get(),
    empty: get(add('serial', {})),
    one: get(c => (c.p = { exp: 0.6 })),
    node: get(add('serial', { exp: 0.6 })),
    half: get(add('serial', { exp: 0.6, nmix: 50 })),
    off: get(add('serial', { exp: 0.6 }, { off: true })),
    serial: get(both(add('serial', { exp: 0.4 }), add('serial', { exp: 0.4 }))),
    par: get(both(add('serial', { exp: 0.4 }), add('par', { exp: 0.4 }))),
    lay: get(both(add('serial', { exp: 0.4 }), add('lay', { sat: 0 }))),
    layMix: get(both(add('serial', { exp: 0.4 }), add('lay', { exp: 0.4 }, { blend: 1 }))),
    offset: get(c => (c.p = { ol: 30 })),
    hue: get(c => (c.p = { hue: 180 })),
    keyIn: get(add('serial', { exp: 0.8 }, { key: { p: { h: 30, hw: 30, hs: 10 } } })),
    keyOut: get(add('serial', { exp: 0.8 }, { key: { p: { h: 210, hw: 30, hs: 10 } } })),
  };
  const win = c => {
    add('serial', { exp: 0.8 })(c);
    c.masks = [
      { id: 'w', shape: 'ellipse', pts: [], to: c.nodes[0].id, p: { x: 0, y: 0, w: 400, h: 400, feather: 4 } },
    ];
  };
  out.winIn = get(win);
  out.winOut = get(win, 4, 4);
  return out;
});
const near = (a, b, e = 2) => a.every((v, i) => Math.abs(v - b[i]) <= e),
  s = k => JSON.stringify(r[k]),
  sum = k => r[k].reduce((a, b) => a + b);
ok('an empty node changes nothing', near(r.plain, r.empty, 1), s('plain') + s('empty'));
ok('a node grades like the clip does', near(r.one, r.node, 1), s('one') + s('node'));
ok(
  'strength 50 is half way',
  near(
    r.half,
    r.plain.map((v, i) => (v + r.one[i]) / 2),
    2,
  ),
  s('half'),
);
ok('a node that is off changes nothing', near(r.off, r.plain, 1));
ok('serial nodes add up', sum('serial') > sum('par') - 3 && sum('par') > sum('one') - 60, s('serial') + s('par'));
ok('a layer covers the one below', Math.max(...r.lay) - Math.min(...r.lay) < 4, s('lay'));
ok('a layer can multiply', sum('layMix') < sum('plain'), s('layMix'));
ok('offset lifts everything', sum('offset') > sum('plain'), s('offset'));
ok('hue shift turns the color', r.hue[2] > r.hue[0], s('hue'));
ok('a key limits a node', sum('keyIn') > sum('plain') + 40 && near(r.keyOut, r.plain, 2), s('keyIn') + s('keyOut'));
ok('a window limits a node', sum('winIn') > sum('plain') + 40 && near(r.winOut, r.plain, 2), s('winIn') + s('winOut'));
ok('no errors', !errors.some(e => !/ReadPixels|404/.test(e)), errors.filter(e => !/ReadPixels|404/.test(e)).join(' '));
await b.close();
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
