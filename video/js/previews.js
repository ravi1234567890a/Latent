// Small moving previews for the transition and effect libraries, drawn by the same engine as the picture.
import { FX, Compositor } from './gl.js';
import { h, icon, toast, $ } from './ui.js';
import { nextClip, track } from './model.js';

const W = 208,
  H = 117,
  STILL = new Set(['person', 'ckey']); // these need a person or a green screen in the shot to show anything
const SRC = { scl: [1, 1], pos: [0, 0], anchor: [0, 0], rot: 0, crop: [0, 0, 0, 0], round_: 0, turn: 0, flipY: 0 };

export function mount(A, P) {
  keyer(A, P);
  const calm = matchMedia('(prefers-reduced-motion:reduce)'),
    seen = new Set(),
    items = new WeakMap(),
    bad = new Set();
  let C = null,
    pics = null,
    raf = 0,
    last = 0,
    next = 0,
    count = 0;

  const io = new IntersectionObserver(
    es => {
      for (const e of es) e.isIntersecting ? seen.add(e.target) : seen.delete(e.target);
      wake();
    },
    { rootMargin: '40px' },
  );
  const wake = () => {
    if (!raf && seen.size) raf = requestAnimationFrame(tick);
  };
  const load = src =>
    new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = no;
      i.src = src;
    });
  const cover = src => {
    const c = h('canvas', { width: W, height: H }),
      w = src.naturalWidth || src.width,
      t = src.naturalHeight || src.height,
      k = Math.max(W / w, H / t);
    c.getContext('2d').drawImage(src, (W - w * k) / 2, (H - t * k) / 2, w * k, t * k);
    return c;
  };
  const dark = c => {
    const d = c.getContext('2d').getImageData(0, 0, W, H).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 64) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 64) < 40;
  };
  // The first picture is the frame on screen. The second is the clip after it, or a sample shot.
  async function pictures() {
    let a = null,
      b = null;
    try {
      a = cover(A.C.canvas);
      if (dark(a)) a = null;
    } catch {}
    const q = A.q,
      c = q.clips.find(c => track(q, c.tr)?.kind === 'video' && c.type === 'av' && A.S.f >= c.s && A.S.f < c.s + c.d),
      n = c && nextClip(q, c),
      th = n?.type === 'av' && n.m !== c.m && A.media(n.m)?.thumb;
    if (typeof th === 'string') b = await load(th).then(cover, () => null);
    a ??= await load('media/sintel.jpg').then(cover);
    b ??= await load('media/flower.jpg').then(cover);
    return [a, b];
  }
  function start() {
    C = new Compositor(h('canvas'));
    C.setTransitions(A.trans);
    C.canvas.width = W;
    C.canvas.height = H;
    C.size(W, H);
    C.gl.disable(C.gl.BLEND);
    C.onrestore = () => {
      C.setTransitions(A.trans);
      pics = null;
    };
  }
  const put = (src, q) => {
    const f = C.fbo(true);
    C.draw(C.srcProg(), f, { ...SRC, t: src, seq: [q.w, q.h], size: [q.w, q.h] });
    return f;
  };
  function paint(el, now) {
    const { kind, name, off } = items.get(el),
      q = { w: 960, h: 540, fps: 30 },
      two = el.getContext('2d');
    for (const p of C.pool) p.used = false;
    const a = put(pics.t[0], q);
    let out;
    if (kind === 'trans') {
      const s = (now / 1000 + off) % 2.4,
        u = calm.matches ? 0.5 : Math.min(1, Math.max(0, (s - 0.4) / 1.4));
      out = C.transition({ type: name }, a, put(pics.t[1], q), u, q);
    } else out = C.effect({ type: name, p: {} }, calm.matches ? 0.5 : now / 1000, a, q, {}, {});
    C.draw(C.showProg(), null, { t: out.t }, W, H);
    two.drawImage(C.canvas, 0, 0);
    items.get(el).done = true;
  }
  let loading = false;
  function tick(now) {
    raf = 0;
    for (const e of seen) if (!e.isConnected) (seen.delete(e), io.unobserve(e));
    if (!seen.size) return;
    if (now - last < 66 || (A.S.playing && [...seen].every(e => items.get(e).done))) return again();
    last = now;
    if (!C) start();
    if (C.lost) return again();
    if (!pics) {
      if (!loading) {
        loading = true;
        pictures().then(
          p => {
            pics = { t: p.map(x => C.upload(null, x)) };
            loading = false;
          },
          () => setTimeout(() => (loading = false), 3000),
        );
      }
      return again();
    }
    // Round robin inside a small time budget, so opening the list never stalls the editor.
    const l = [...seen].filter(e => !bad.has(e) && !((A.S.playing || calm.matches) && items.get(e).done)),
      t0 = performance.now();
    for (let i = 0; i < l.length && performance.now() - t0 < 9; i++) {
      const el = l[next++ % l.length];
      try {
        paint(el, now);
      } catch (e) {
        console.warn(e.message);
        bad.add(el);
      }
    }
    if (calm.matches && l.every(e => items.get(e).done)) return;
    again();
  }
  const again = () => (raf = requestAnimationFrame(tick));

  P.preview = (kind, name) => {
    if (kind === 'fx' && (STILL.has(name) || !FX[name]))
      return h('span', { class: 'pv' }, icon(name === 'person' ? 'users' : 'scan-face'));
    const el = h('canvas', { width: W, height: H, 'aria-hidden': 'true' });
    items.set(el, { kind, name, off: (count++ % 7) * 0.34 });
    io.observe(el);
    return h('span', { class: 'pv' }, el);
  };
  // Opening a library again picks up the picture that is on screen now.
  P.freshPreviews = () => {
    if (pics && C && !C.lost) for (const t of pics.t) C.free(t);
    pics = null;
    wake();
  };
}

// ---- Green screen helpers: take the key color from the picture, or find the screen by itself.
const hsv = ([r, g, b]) => {
  const x = Math.max(r, g, b),
    d = x - Math.min(r, g, b);
  let u = 0;
  if (d) u = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [u * 60, x ? d / x : 0, x / 255];
};

function keyer(A, P) {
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
