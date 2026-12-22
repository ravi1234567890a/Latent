// Green screen helpers: take the key color from the picture, or find the screen by itself.
import { h, icon, toast, $ } from './ui.js';

const hsv = ([r, g, b]) => {
  const x = Math.max(r, g, b),
    d = x - Math.min(r, g, b);
  let u = 0;
  if (d) u = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [u * 60, x ? d / x : 0, x / 255];
};

export function mount(A, P) {
  let wait = null; // { c: clip id, e: effect id }
  // The clip on its own, as it looks just before this effect.
  const pixels = (c, e) => {
    const i = c.fx.findIndex(x => x.id === e.id),
      q = A.q,
      alone = { ...c, fx: c.fx.slice(0, i), masks: [], off: false, p: { ...c.p, op: 100, blend: 0 }, k: { ...c.k } };
    delete alone.tin;
    delete alone.tout;
    delete alone.k.op;
    const W = 192,
      H = Math.max(2, Math.round((W * q.h) / q.w));
    try {
      A.C.render({ ...q, clips: [alone], caps: { items: [] } }, A.S.f, A.env, W * 2, H * 2);
      return { W, H, px: A.C.read(W, H).px.slice() };
    } finally {
      A.request();
    }
  };
  const live = w => {
    const c = A.q.clips.find(c => c.id === w.c),
      e = c?.fx?.find(e => e.id === w.e);
    return e && [c, e];
  };
  const use = (w, rgb) => {
    const l = live(w);
    if (!l) return;
    const [u, s, v] = hsv(rgb);
    if (s < 0.12) return toast('That spot has too little color to key. Tap a more colorful part of the screen.');
    A.edit('Pick key color', () => {
      const e = l[1];
      for (const n of ['a', 'f', 'g']) if (e.k) delete e.k[n];
      Object.assign((e.p ??= {}), { a: Math.round(u), f: Math.round(s * 100), g: Math.round(v * 100) });
    });
  };
  const stop = () => {
    wait = null;
    $('#over').style.cursor = '';
  };
  addEventListener('keydown', e => e.key === 'Escape' && wait && (stop(), P.right()));
  $('#stage').addEventListener(
    'pointerdown',
    e => {
      if (!wait) return;
      e.stopPropagation();
      e.preventDefault();
      const w = wait,
        l = live(w),
        r = $('#over').getBoundingClientRect(),
        x = (e.clientX - r.left - A.box.x) / A.box.w,
        y = (e.clientY - r.top - A.box.y) / A.box.h;
      stop();
      if (!l || x < 0 || y < 0 || x > 1 || y > 1) return P.right();
      const { W, H, px } = pixels(...l),
        s = [0, 0, 0];
      let n = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const X = Math.round(x * W - 0.5) + i,
            Y = Math.round(y * H - 0.5) + j;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          for (let k = 0; k < 3; k++) s[k] += px[(Y * W + X) * 4 + k];
          n++;
        }
      use(
        w,
        s.map(v => v / n),
      );
      P.right();
    },
    true,
  );
  const auto = w => {
    const l = live(w);
    if (!l) return;
    const { W, H, px } = pixels(...l),
      bins = Array.from({ length: 36 }, () => [0, 0, 0, 0]);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4,
          c = [px[i], px[i + 1], px[i + 2]],
          [u, s, v] = hsv(c);
        // screens are green or blue, fairly plain, and reach the edge of the frame
        if (s < 0.25 || v < 0.15 || u < 70 || u > 260) continue;
        const k = x < W * 0.15 || x > W * 0.85 || y < H * 0.2 ? 3 : 1,
          b = bins[Math.floor(u / 10)];
        b[0] += k;
        for (let j = 0; j < 3; j++) b[j + 1] += c[j] * k;
      }
    const b = bins.reduce((m, o) => (o[0] > m[0] ? o : m));
    if (b[0] < W * H * 0.08) return toast('No green or blue screen found in this frame. Pick the color by hand.');
    use(
      w,
      b.slice(1).map(v => v / b[0]),
    );
  };
  P.fxTools = (c, e) => {
    if (e.type !== 'ckey') return null;
    const w = { c: c.id, e: e.id },
      on = wait?.e === e.id;
    return h(
      'div',
      { class: 'bar' },
      h(
        'button',
        {
          class: 'b' + (on ? ' on' : ''),
          onclick: () => {
            if (on) stop();
            else {
              wait = w;
              $('#over').style.cursor = 'crosshair';
              toast('Tap the screen color in the picture.');
            }
            P.right();
          },
        },
        icon('crosshair'),
        on ? 'Tap the picture' : 'Pick color',
      ),
      h('button', { class: 'b', onclick: () => auto(w) }, icon('wand-sparkles'), 'Find the screen'),
      h('span', {
        class: 'swatch',
        title: 'Key color',
        style: {
          background: `hwb(${e.p?.a ?? 120} ${((100 - (e.p?.f ?? 100)) * (e.p?.g ?? 100)) / 100}% ${100 - (e.p?.g ?? 100)}%)`,
        },
      }),
    );
  };
}
