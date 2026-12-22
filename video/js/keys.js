// Keyframe lanes for a clip, and a graph to shape how the picture moves between two keyframes.
import * as M from './model.js';
import { h, btn } from './ui.js';
import { FX } from './gl.js';
const { clamp } = M;

const NAMES = {
  dk: 'Ducking dB',
  x: 'Position X', y: 'Position Y', scale: 'Scale', sx: 'Width', sy: 'Height', rot: 'Rotation', op: 'Opacity', sp: 'Speed',
  cl: 'Crop left', cr: 'Crop right', ct: 'Crop top', cb: 'Crop bottom', round: 'Round corners',
  temp: 'Temperature', tint: 'Tint', exp: 'Exposure', con: 'Contrast', hi: 'Highlights', sh: 'Shadows', wh: 'Whites', bl: 'Blacks',
  sat: 'Saturation', vib: 'Vibrance', fade: 'Fade', sharp: 'Sharpen', clar: 'Clarity', lutAmt: 'Look amount', vig: 'Vignette', grain: 'Grain',
}; // prettier-ignore
const MASK = { x: 'X', y: 'Y', w: 'width', h: 'height', rot: 'rotation', feather: 'feather', expand: 'expand' };
export const CURVES = [
  ['Straight', 'linear', [0.33, 0.33, 0.67, 0.67]],
  ['Ease', 'ease', [0.65, 0, 0.35, 1]],
  ['Ease in', 'in', [0.32, 0, 0.67, 0]],
  ['Ease out', 'out', [0.33, 1, 0.68, 1]],
  ['Snappy', 'bez', [0.1, 0.9, 0.2, 1]],
  ['Overshoot', 'bez', [0.34, 1.5, 0.64, 1]],
  ['Wind up', 'bez', [0.36, 0, 0.66, -0.5]],
  ['Hold', 'hold', null],
];
const LO = -0.6,
  HI = 1.6;

export function mount(A, P, kit) {
  const old = P.views.clip;
  let pick = null; // the selected keyframe: { c: clip id, o: owner id or '', n: parameter, t: time }
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fit = cv => {
    const d = devicePixelRatio || 1,
      w = cv.clientWidth,
      t = cv.clientHeight;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(t * d)) {
      cv.width = Math.round(w * d);
      cv.height = Math.round(t * d);
    }
    const x = cv.getContext('2d');
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, w, t);
    return [x, w, t];
  };
  const lanesOf = c => {
    const out = [],
      add = (o, id, name) => {
        for (const n in o.k || {}) if (o.k[n]?.length) out.push({ id, n, label: name(n) });
      };
    add(c, '', n => NAMES[n] || n);
    for (const e of c.fx || [])
      add(e, e.id, n => (FX[e.type]?.[0] || e.type) + ': ' + (FX[e.type]?.[2].find(p => p[0] === n)?.[1] || n));
    (c.masks || []).forEach((m, i) => add(m, m.id, n => `Mask ${i + 1} ${MASK[n] || n}`));
    return out;
  };
  // Undo swaps every object, so the owner is always looked up fresh.
  const clip = () => A.vclip;
  const owner = id => {
    const c = clip();
    return !id ? c : [...(c?.fx || []), ...(c?.masks || [])].find(o => o.id === id);
  };
  const keysAt = l => owner(l.id)?.k?.[l.n] || [];
  const picked = () => {
    const c = clip();
    if (!pick || pick.c !== c?.id) return null;
    const ks = owner(pick.id)?.k?.[pick.n],
      i = ks?.findIndex(k => Math.abs(k.t - pick.t) < 1e-3) ?? -1;
    return i < 0 ? null : { ks, i, a: ks[i], b: ks[i + 1] };
  };
  const frame = t => Math.round(t * A.q.fps) / A.q.fps;
  // One undo step for a drag. Changing a speed keyframe also changes how long the clip runs.
  const grab = () => {
    const c = clip();
    return { view: A.view(), span: M.srcSpan(c, A.q.fps) };
  };
  const drop = (label, g) => {
    if (pick?.n === 'sp' && !pick.id) M.refitSpeed(A.q, clip(), g.span);
    A.commit(label, g.view);
  };
  const change = (label, fn) => {
    const g = grab();
    fn();
    drop(label, g);
  };

  function lane(l, all) {
    const cv = h('canvas', { class: 'kl', tabindex: 0, 'aria-label': l.label + ' keyframes' });
    const D = () => clip().d / A.q.fps,
      X = t => 9 + (clamp(t, 0, D()) / D()) * (cv.clientWidth - 18),
      T = x => clamp(((x - 9) / (cv.clientWidth - 18)) * D(), 0, D());
    const draw = () => {
      if (!clip() || !cv.isConnected) return;
      const [x, w, t] = fit(cv),
        ks = keysAt(l),
        p = picked();
      x.fillStyle = css('--bg');
      x.beginPath();
      x.roundRect(0, 0, w, t, 6);
      x.fill();
      x.strokeStyle = css('--line');
      x.beginPath();
      x.moveTo(X(0), t / 2);
      x.lineTo(X(D()), t / 2);
      x.stroke();
      const f = X(A.local(clip()));
      x.strokeStyle = css('--ink');
      x.beginPath();
      x.moveTo(f, 0);
      x.lineTo(f, t);
      x.stroke();
      for (const k of ks) {
        if (k.t < -1e-3 || k.t > D() + 1e-3) continue;
        x.save();
        x.translate(X(k.t), t / 2);
        x.rotate(Math.PI / 4);
        x.fillStyle = p?.a === k ? css('--accent') : css('--ink');
        x.strokeStyle = css('--bg');
        x.lineWidth = 2;
        x.beginPath();
        x.rect(-5, -5, 10, 10);
        x.stroke();
        x.fill();
        x.restore();
      }
    };
    let d = null;
    const near = x => {
      let b = null,
        m = matchMedia('(pointer:coarse)').matches ? 20 : 10;
      for (const k of keysAt(l)) if (Math.abs(X(k.t) - x) < m) ((m = Math.abs(X(k.t) - x)), (b = k));
      return b;
    };
    cv.onpointerdown = e => {
      if (e.button) return;
      const k = near(e.offsetX);
      cv.setPointerCapture(e.pointerId);
      if (!k) {
        d = { seek: true };
        return A.seek(clip().s + Math.round(T(e.offsetX) * A.q.fps));
      }
      pick = { c: clip().id, id: l.id, n: l.n, t: k.t };
      d = { x0: e.offsetX, t0: k.t, g: grab() };
      all();
    };
    cv.onpointermove = e => {
      if (!d) return;
      if (d.seek) return A.seek(clip().s + Math.round(T(e.offsetX) * A.q.fps));
      if (!d.on && Math.abs(e.offsetX - d.x0) < 4) return;
      d.on = true;
      const p = picked();
      if (!p) return;
      const s = 1 / A.q.fps,
        lo = p.i ? p.ks[p.i - 1].t + s : 0,
        hi = p.b ? p.b.t - s : D();
      p.a.t = pick.t = clamp(frame(d.t0 + T(e.offsetX) - T(d.x0)), lo, Math.max(lo, hi));
      A.live();
      all();
    };
    cv.onpointerup = cv.onpointercancel = () => {
      const z = d;
      d = null;
      if (z?.on) return drop('Move keyframe', z.g);
      if (z && !z.seek) {
        A.seek(clip().s + Math.round(pick.t * A.q.fps));
        P.right();
      }
    };
    cv.onkeydown = e => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      e.stopPropagation();
      remove();
    };
    return { cv, draw };
  }
  const remove = () => {
    const p = picked();
    if (!p) return;
    change('Remove keyframe', () => {
      const o = owner(pick.id);
      p.ks.splice(p.i, 1);
      if (!p.ks.length) {
        delete o.k[pick.n];
        (o.p ??= {})[pick.n] = p.a.v;
      }
    });
  };

  function graph(all) {
    const cv = h('canvas', { class: 'kg', 'aria-label': 'Easing graph. Drag the two handles.' });
    const pad = 14,
      X = u => pad + u * (cv.clientWidth - 2 * pad),
      Y = v => pad + ((HI - v) / (HI - LO)) * (cv.clientHeight - 2 * pad);
    const bez = k => k.b || CURVES.find(c => c[1] === k.e)?.[2] || CURVES[0][2];
    const draw = () => {
      if (!cv.isConnected) return;
      const p = picked();
      if (!p?.b) return;
      const [x, w, t] = fit(cv);
      x.fillStyle = css('--bg');
      x.beginPath();
      x.roundRect(0, 0, w, t, 6);
      x.fill();
      x.strokeStyle = css('--line');
      x.strokeRect(X(0), Y(1), X(1) - X(0), Y(0) - Y(1));
      const f = (A.local(clip()) - p.a.t) / (p.b.t - p.a.t);
      if (f >= 0 && f <= 1) {
        x.beginPath();
        x.moveTo(X(f), pad);
        x.lineTo(X(f), t - pad);
        x.stroke();
      }
      const E = M.easeFn(p.a);
      x.strokeStyle = css('--accent');
      x.lineWidth = 2;
      x.beginPath();
      for (let i = 0; i <= 80; i++) x.lineTo(X(i / 80), Y(E(i / 80)));
      if (p.a.e === 'hold') x.lineTo(X(1), Y(1));
      x.stroke();
      if (p.a.e === 'hold') return;
      const b = bez(p.a);
      x.strokeStyle = css('--dim');
      x.lineWidth = 1;
      for (const [x0, y0, hx, hy] of [
        [0, 0, b[0], b[1]],
        [1, 1, b[2], b[3]],
      ]) {
        x.beginPath();
        x.moveTo(X(x0), Y(y0));
        x.lineTo(X(hx), Y(hy));
        x.stroke();
        x.fillStyle = css('--ink');
        x.beginPath();
        x.arc(X(hx), Y(hy), 6, 0, 7);
        x.fill();
      }
    };
    let d = null;
    cv.onpointerdown = e => {
      const p = picked();
      if (!p?.b || p.a.e === 'hold') return;
      const b = [...bez(p.a)],
        r = i => Math.hypot(X(b[i]) - e.offsetX, Y(b[i + 1]) - e.offsetY);
      d = { i: r(0) <= r(2) ? 0 : 2, b, g: grab() };
      cv.setPointerCapture(e.pointerId);
      cv.onpointermove(e);
    };
    cv.onpointermove = e => {
      if (!d) return;
      const p = picked();
      d.b[d.i] = +clamp((e.offsetX - pad) / (cv.clientWidth - 2 * pad), 0, 1).toFixed(3);
      d.b[d.i + 1] = +clamp(HI - ((e.offsetY - pad) / (cv.clientHeight - 2 * pad)) * (HI - LO), LO, HI).toFixed(3);
      p.a.e = 'bez';
      p.a.b = [...d.b];
      A.live();
      all();
    };
    cv.onpointerup = cv.onpointercancel = () => {
      const z = d;
      d = null;
      if (z) drop('Shape movement', z.g);
    };
    return { cv, draw };
  }

  P.views.clip = b => {
    old(b);
    const c = A.vclip;
    if (!c || A.S.source) return;
    const L = lanesOf(c),
      draws = [],
      all = () => draws.forEach(f => f()),
      kids = [];
    for (const l of L) {
      const { cv, draw } = lane(l, all);
      draws.push(draw);
      kids.push(h('div', { class: 'kr' }, h('span', { title: l.label }, l.label), cv));
    }
    const p = picked();
    if (!L.length)
      kids.push(
        h(
          'p',
          { class: 'note' },
          'Nothing moves yet. Press the diamond beside any slider to set a keyframe, go to another time and change the value.',
        ),
      );
    else if (!p)
      kids.push(h('p', { class: 'note' }, 'Tap a keyframe to change its easing. Drag it to change when it happens.'));
    else {
      const lab = L.find(l => l.id === pick.id && l.n === pick.n)?.label,
        put = (k, [, e, bz]) => {
          k.e = e;
          if (e === 'bez') k.b = [...bz];
          else delete k.b;
        };
      const same = ([, e, bz]) => p.a.e === e && (e !== 'bez' || String(p.a.b) === String(bz));
      kids.push(
        h(
          'div',
          { class: 'kh' },
          h('b', null, lab),
          h('input', {
            type: 'number',
            step: 'any',
            value: +p.a.v.toFixed(3),
            'aria-label': 'Keyframe value',
            onchange: e => {
              const v = parseFloat(e.target.value);
              if (!isNaN(v)) change('Keyframe value', () => (picked().a.v = pick.n === 'sp' ? Math.max(0.05, v) : v));
            },
          }),
          btn('trash-2', 'Remove keyframe', remove),
        ),
      );
      if (p.b) {
        const g = graph(all);
        draws.push(g.draw);
        kids.push(
          h(
            'div',
            { class: 'chips wrap' },
            CURVES.map(k =>
              h(
                'button',
                { 'aria-pressed': String(same(k)), onclick: () => change('Easing', () => put(picked().a, k)) },
                k[0],
              ),
            ),
          ),
          g.cv,
          h(
            'button',
            {
              class: 'b',
              onclick: () =>
                change('Easing', () => {
                  const { ks, a } = picked();
                  for (const k of ks) {
                    k.e = a.e;
                    if (a.b) k.b = [...a.b];
                    else delete k.b;
                  }
                }),
            },
            'Use for every keyframe in this lane',
          ),
        );
      } else
        kids.push(h('p', { class: 'note' }, 'This is the last keyframe. Pick an earlier one to shape the movement.'));
    }
    const s = kit.section('keys', 'Keyframes', kids, null, true),
      at = b.querySelector('[data-k="c-motion"],[data-k="c-op"]');
    if (L.length && at) at.before(s);
    else b.append(s);
    kit.vals().push(all);
    requestAnimationFrame(all);
    s.addEventListener('toggle', all);
    new ResizeObserver(all).observe(s);
  };
}
