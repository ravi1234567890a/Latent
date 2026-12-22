// Small moving previews for the transition and effect libraries, drawn by the same engine as the picture.
import { FX, Compositor } from './gl.js';
import { h, icon } from './ui.js';
import { nextClip, track } from './model.js';

const W = 208,
  H = 117,
  STILL = new Set(['person', 'ckey']); // these need a person or a green screen in the shot to show anything
const SRC = { scl: [1, 1], pos: [0, 0], anchor: [0, 0], rot: 0, crop: [0, 0, 0, 0], round_: 0, turn: 0, flipY: 0 };

export function mount(A, P) {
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
