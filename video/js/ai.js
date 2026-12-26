// Automatic tools. Everything here runs on the device; only the assistant panel talks to a model service.
import { modelFiles } from './base64.js';
import { MB, openMedia, pcm, RATE, shrink } from './media.js';
import { val, srcTime, srcSpan, clamp, seqEnd, end, track } from './model.js';
import { stabAt } from './gl.js';
import { mixdown, dsp } from './audio.js';
let W,
  n = 0;
const J = new Map();
export function transcribe(x, onp) {
  if (!W) {
    W = new Worker(new URL('./asr.worker.js', import.meta.url), { type: 'module' });
    W.onmessage = ({ data: d }) => {
      const j = J.get(d.id);
      if (!j) return;
      if (d.say) return j.p?.(d.say, d.f);
      J.delete(d.id);
      d.e ? j.no(new Error(d.e)) : j.ok(d.r);
    };
    W.onerror = e => {
      for (const j of J.values()) j.no(new Error(e.message || 'The speech model could not start.'));
      J.clear();
      W = null;
    };
  }
  return new Promise((ok, no) => {
    const id = ++n;
    J.set(id, { ok, no, p: onp });
    W.postMessage({ id, x }, [x.buffer]);
  });
}
const SINC = (() => {
  const T = 24,
    r = Array.from({ length: 2 * T + 1 }, (_, j) => {
      const t = j - T,
        f = 7600 / 48000;
      return (t ? Math.sin(2 * Math.PI * f * t) / (Math.PI * t) : 2 * f) * (0.54 + 0.46 * Math.cos((Math.PI * t) / T));
    }),
    s = r.reduce((a, b) => a + b);
  return r.map(v => v / s);
})();
export function to16k(ch) {
  const N = Math.floor(ch[0].length / 3),
    x = new Float32Array(N),
    T = 24,
    k = SINC;
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let j = 0; j <= 2 * T; j++) {
      const p = i * 3 + j - T;
      if (p >= 0 && p < ch[0].length) s += (ch[0][p] + ch[1][p]) * 0.5 * k[j];
    }
    x[i] = s;
  }
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 1e-4 && m < 0.5) for (let i = 0; i < N; i++) x[i] *= 0.7 / m;
  return x;
}
export async function transcribeSeq(p, q, onp) {
  q = structuredClone(q);
  for (const c of q.clips)
    if (track(q, c.tr).kind === 'audio') {
      for (const n of [
        'comp',
        'dn',
        'vi',
        'es',
        'hum',
        'hp',
        'lp',
        'eqL',
        'eqM',
        'eqH',
        'rev',
        'fadeIn',
        'fadeOut',
        'vol',
      ]) {
        delete c.p?.[n];
        delete c.k?.[n];
      }
      delete c.tin;
      delete c.tout;
    }
  // effects would only make the words harder to hear
  for (const o of [q.master, ...q.tracks, ...(q.buses || []), ...q.clips]) if (o) delete o.snd;
  const D = seqEnd(q) / q.fps,
    talk = q.clips.some(c => c.role === 'dialogue' && track(q, c.tr).kind === 'audio'),
    ch = await mixdown(p, q, 0, D, c => !talk || c.role === 'dialogue');
  const w = await transcribe(to16k(ch), onp);
  let first = true;
  for (let i = 0; i < w.length; i++) {
    const g = i ? w[i].s - w[i - 1].e : 9;
    if (first || g > 0.9) w[i].w = w[i].w[0].toUpperCase() + w[i].w.slice(1);
    if (/^i('|$)/.test(w[i].w)) w[i].w = 'I' + w[i].w.slice(1);
    first = false;
  }
  return w;
}
export const FILLER = new Set(['um', 'uh', 'uhm', 'umm', 'uhh', 'erm', 'er', 'hmm', 'mm', 'mhm', 'ah']);

async function* lumas(m, a, b, w, every) {
  const o = await openMedia(m);
  if (!o.v) throw new Error('This clip has no picture.');
  const h = Math.round((w * m.height) / m.width / 2) * 2,
    sink = new MB.CanvasSink(o.v, { width: w, height: h, fit: 'fill', poolSize: 2 });
  const go = every
    ? sink.canvasesAtTimestamps(
        (function* () {
          for (let t = a; t < b; t += every) yield t + o.base;
        })(),
      )
    : sink.canvases(a + o.base, b + o.base);
  for await (const f of go) {
    if (!f) continue;
    const d = f.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data,
      L = new Float32Array(w * h);
    for (let i = 0; i < L.length; i++) L[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    yield { t: f.timestamp - o.base, L, w, h, d, canvas: f.canvas };
  }
}
const yielder = () => {
  let t = performance.now();
  return async () => {
    if (performance.now() - t > 24) {
      await new Promise(r => setTimeout(r));
      t = performance.now();
    }
  };
};

// Cuts inside a clip, from histogram and pixel change against the recent average.
export async function sceneCuts(m, a, b, onp, sens = 50) {
  const out = [],
    tick = yielder();
  let P = null,
    H0 = null,
    hist = [];
  for await (const f of lumas(m, a, b, 64)) {
    const H = new Float32Array(48);
    for (let i = 0; i < f.d.length; i += 4) {
      H[f.d[i] >> 4]++;
      H[16 + (f.d[i + 1] >> 4)]++;
      H[32 + (f.d[i + 2] >> 4)]++;
    }
    if (P) {
      let d = 0,
        h = 0;
      for (let i = 0; i < P.length; i++) d += Math.abs(P[i] - f.L[i]);
      d /= P.length * 255;
      for (let i = 0; i < 48; i++) h += Math.abs(H[i] - H0[i]);
      h /= P.length * 6;
      const s = d * 0.6 + h * 0.4,
        av = hist.slice(-12).reduce((x, y) => x + y, 0) / Math.max(1, Math.min(12, hist.length));
      if (s > Math.max(0.17 - (sens / 100) * 0.16, av * 3.2) && (!out.length || f.t - out[out.length - 1] > 0.25))
        out.push(f.t);
      hist.push(s);
    }
    P = f.L;
    H0 = H;
    onp?.((f.t - a) / (b - a));
    await tick();
  }
  return out;
}

function match(A, B, w, h, x, y, r, R, dx0 = 0, dy0 = 0) {
  // block motion from A to B with sub-pixel fit
  let best = 1e18,
    bx = 0,
    by = 0;
  const S = (dx, dy) => {
    let s = 0;
    for (let j = -r; j < r; j += 1) {
      const ya = (y + j) * w,
        yb = (y + j + dy) * w;
      for (let i = -r; i < r; i += 1) s += Math.abs(A[ya + x + i] - B[yb + x + i + dx]);
    }
    return s;
  };
  const ok = (dx, dy) => x + dx - r >= 0 && x + dx + r < w && y + dy - r >= 0 && y + dy + r < h;
  for (let dy = -R; dy <= R; dy += 2)
    for (let dx = -R; dx <= R; dx += 2) {
      if (!ok(dx + dx0, dy + dy0)) continue;
      const s = S(dx + dx0, dy + dy0);
      if (s < best) {
        best = s;
        bx = dx + dx0;
        by = dy + dy0;
      }
    }
  const cx = bx,
    cy = by;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      if (ok(cx + dx, cy + dy)) {
        const s = S(cx + dx, cy + dy);
        if (s < best) {
          best = s;
          bx = cx + dx;
          by = cy + dy;
        }
      }
  const sub = (a, b, c) => {
    const d = a - 2 * b + c;
    return d > 1e-6 ? clamp((a - c) / (2 * d), -0.5, 0.5) : 0;
  };
  const fx = ok(bx - 1, by) && ok(bx + 1, by) ? sub(S(bx - 1, by), best, S(bx + 1, by)) : 0,
    fy = ok(bx, by - 1) && ok(bx, by + 1) ? sub(S(bx, by - 1), best, S(bx, by + 1)) : 0;
  return { dx: bx + fx, dy: by + fy, s: best / (4 * r * r) };
}
const med = a => {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1] || 0;
};
export async function stabilize(m, c, q, amount, onp) {
  const a = Math.max(0, c.in - 0.1),
    b = Math.min(m.duration, c.in + srcSpan(c, q.fps) + 0.1),
    tick = yielder();
  let P = null,
    x = 0,
    y = 0,
    r = 0,
    ts = [],
    X = [],
    Y = [],
    R = [],
    Wd = 224,
    Hh = 0;
  for await (const f of lumas(m, a, b, Wd)) {
    Hh = f.h;
    if (P) {
      const v = [],
        br = 9,
        SR = 12;
      for (let j = 1; j < 5; j++)
        for (let i = 1; i < 7; i++) {
          const cx = Math.round((Wd * i) / 7),
            cy = Math.round((Hh * j) / 5);
          let mn = 0,
            vr = 0;
          for (let k = -br; k < br; k += 2) for (let l = -br; l < br; l += 2) mn += P[(cy + k) * Wd + cx + l];
          mn /= 81;
          for (let k = -br; k < br; k += 2)
            for (let l = -br; l < br; l += 2) vr += (P[(cy + k) * Wd + cx + l] - mn) ** 2;
          if (vr / 81 < 25) continue;
          const z = match(P, f.L, Wd, Hh, cx, cy, br, SR);
          v.push([cx - Wd / 2, cy - Hh / 2, z.dx, z.dy]);
        }
      if (v.length > 3) {
        let dx = med(v.map(o => o[2])),
          dy = med(v.map(o => o[3])),
          th = 0;
        for (let it = 0; it < 3; it++) {
          const g = v.filter(o => Math.hypot(o[2] - dx + th * o[1], o[3] - dy - th * o[0]) < 1.6);
          if (g.length < 4) break;
          const M = k => g.reduce((s, o) => s + o[k], 0) / g.length,
            mx = M(0),
            my = M(1),
            ax = M(2),
            ay = M(3);
          let nu = 0,
            de = 0;
          for (const o of g) {
            nu += (o[0] - mx) * (o[3] - ay) - (o[1] - my) * (o[2] - ax);
            de += (o[0] - mx) ** 2 + (o[1] - my) ** 2;
          }
          th = de ? nu / de : 0;
          dx = ax + th * my;
          dy = ay - th * mx;
        }
        x += dx;
        y += dy;
        r += th;
      }
    }
    P = f.L;
    ts.push(f.t);
    X.push(x);
    Y.push(y);
    R.push(r);
    onp?.((f.t - a) / (b - a));
    await tick();
  }
  if (ts.length < 3) throw new Error('This clip is too short to stabilize.');
  const dt = (ts[ts.length - 1] - ts[0]) / (ts.length - 1),
    rate = 1 / dt,
    sg = Math.max(1, (amount / 100) * 1.6 * rate);
  const res = A => {
      const o = [];
      let j = 0;
      for (let i = 0; i < ts.length; i++) {
        const t = ts[0] + i * dt;
        while (j < ts.length - 2 && ts[j + 1] < t) j++;
        const u = clamp((t - ts[j]) / Math.max(1e-6, ts[j + 1] - ts[j]), 0, 1);
        o.push(A[j] * (1 - u) + A[j + 1] * u);
      }
      return o;
    },
    sm = A => {
      const K = Math.ceil(sg * 2.5),
        N = A.length,
        g = i =>
          i < 0 ? 2 * A[0] - A[Math.min(N - 1, -i)] : i >= N ? 2 * A[N - 1] - A[Math.max(0, 2 * N - 2 - i)] : A[i];
      return A.map((_, i) => {
        let s = 0,
          w = 0;
        for (let k = -K; k <= K; k++) {
          const e = Math.exp((-k * k) / (2 * sg * sg));
          s += g(i + k) * e;
          w += e;
        }
        return s / w;
      });
    };
  const [ux, uy, ur] = [X, Y, R].map(res),
    [sx, sy, sr] = [ux, uy, ur].map(sm),
    rd = v => +v.toFixed(5);
  const D = {
    t0: ts[0],
    rate,
    x: ux.map((v, i) => rd((sx[i] - v) / Wd)),
    y: uy.map((v, i) => rd((sy[i] - v) / Hh)),
    r: ur.map((v, i) => rd(((sr[i] - v) * 180) / Math.PI)),
  };
  let z = 1;
  const asp = Wd / Hh;
  for (let i = 0; i < D.x.length; i++) {
    const k = (Math.abs(D.r[i]) * Math.PI) / 180;
    z = Math.max(z, 1 + 2 * Math.abs(D.x[i]) + k / asp, 1 + 2 * Math.abs(D.y[i]) + k * asp);
  }
  return { on: true, amount, data: D, zoom: Math.min(1.6, z + 0.004) };
}

export function geo(q, m, c, lt) {
  const f = c.p?.fit | 0,
    s0 = f === 2 ? 1 : f === 1 ? Math.max(q.w / m.width, q.h / m.height) : Math.min(q.w / m.width, q.h / m.height),
    s = (s0 * val(c, 'scale', lt)) / 100;
  return { s, x: val(c, 'x', lt), y: val(c, 'y', lt) };
}
// Where a point of the clip lands in the frame at a moment, and back again. Includes turning, flips and the stabilizer.
function place(q, m, c, lt) {
  const g = geo(q, m, c, lt);
  let { s, x, y } = g,
    r = val(c, 'rot', lt);
  const sx = val(c, 'sx', lt) / 100,
    sy = val(c, 'sy', lt) / 100;
  if (c.stab?.on && c.stab.data) {
    const z = stabAt(c.stab, srcTime(c, lt * q.fps, q.fps));
    x += z.x * m.width * s;
    y += z.y * m.height * s;
    r += z.r;
    s *= z.z;
  }
  const a = (r * Math.PI) / 180,
    C = Math.cos(a),
    S = Math.sin(a),
    fx = s * sx * (c.p?.flipH ? -1 : 1),
    fy = s * sy * (c.p?.flipV ? -1 : 1);
  return {
    s,
    r,
    flip: fx * fy < 0 ? -1 : 1,
    out: (u, v) => {
      const X = (u - m.width / 2) * fx,
        Y = (v - m.height / 2) * fy;
      return [X * C - Y * S + x, X * S + Y * C + y];
    },
    in: (X, Y) => {
      X -= x;
      Y -= y;
      return [(X * C + Y * S) / fx + m.width / 2, (Y * C - X * S) / fy + m.height / 2];
    },
  };
}
// Follows an area through frames { t, L, w, h }. Many small patches vote, so it also finds turning and growing.
// Yields { t, x, y, s, a }: the centre, the size against the start and the turn in radians.
export async function* follow(frames, { x, y, hw, hh, rigid = true }) {
  const r = clamp(Math.round(Math.min(hw, hh) * 0.35), 5, 9);
  let G = { x, y, s: 1, a: 0 },
    ref = null,
    v = [0, 0],
    lost = 0;
  const learn = f => {
    const c = [],
      R = Math.max(hw, hh) * G.s,
      st = Math.max(3, (Math.min(hw, hh) * G.s) / 4);
    for (let j = -hh * G.s; j <= hh * G.s; j += st)
      for (let i = -hw * G.s; i <= hw * G.s; i += st) {
        const X = Math.round(G.x + i * Math.cos(G.a) - j * Math.sin(G.a)),
          Y = Math.round(G.y + i * Math.sin(G.a) + j * Math.cos(G.a));
        if (X - r < 1 || Y - r < 1 || X + r >= f.w - 1 || Y + r >= f.h - 1) continue;
        let xx = 0,
          yy = 0,
          xy = 0;
        for (let b = -r + 1; b < r - 1; b++)
          for (let a = -r + 1; a < r - 1; a++) {
            const o = (Y + b) * f.w + X + a,
              dx = f.L[o + 1] - f.L[o - 1],
              dy = f.L[o + f.w] - f.L[o - f.w];
            xx += dx * dx;
            yy += dy * dy;
            xy += dx * dy;
          }
        // corners can be followed both ways, plain edges cannot
        c.push([X, Y, (xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / (r * r)]);
      }
    c.sort((a, b) => b[2] - a[2]);
    const top = [];
    for (const p of c) {
      if (top.length > 13) break;
      if (top.length > 2 && p[2] < c[0][2] * 0.03) break;
      if (!top.some(o => Math.hypot(o[0] - p[0], o[1] - p[1]) < Math.min(r, R / 3))) top.push(p);
    }
    ref = { L: f.L, pts: top, G: { ...G }, S: [1, 0, 0, 0] }; // S: reference to now, X = p x - q y + tx, Y = q x + p y + ty
  };
  for await (const f of frames) {
    if (!ref) {
      learn(f);
      yield { t: f.t, ...G };
      continue;
    }
    const [p, k, tx, ty] = ref.S,
      hit = [];
    for (const [X, Y] of ref.pts) {
      const ex = p * X - k * Y + tx + v[0],
        ey = k * X + p * Y + ty + v[1],
        z = match(ref.L, f.L, f.w, f.h, X, Y, r, 12, Math.round(ex - X), Math.round(ey - Y));
      if (z.s < 40) hit.push([X, Y, X + z.dx, Y + z.dy, z.s]);
    }
    if (hit.length < Math.max(1, ref.pts.length * 0.35)) {
      v = [0, 0];
      if (++lost > 8) return;
      continue;
    }
    const free = rigid && hit.length > 3,
      off = S =>
        hit.map(o => Math.hypot(S[0] * o[0] - S[1] * o[1] + S[2] - o[2], S[1] * o[0] + S[0] * o[1] + S[3] - o[3]));
    const fit = g => {
      const M = i => g.reduce((s, o) => s + o[i], 0) / g.length,
        [mx, my, ax, ay] = [M(0), M(1), M(2), M(3)];
      let P = 0,
        Q = 0,
        d = 0;
      for (const o of g) {
        const a = o[0] - mx,
          b = o[1] - my,
          c = o[2] - ax,
          e = o[3] - ay;
        P += a * c + b * e;
        Q += a * e - b * c;
        d += a * a + b * b;
      }
      P = free && d > 1 ? P / d : p;
      Q = free && d > 1 ? Q / d : k;
      return [P, Q, ax - P * mx + Q * my, ay - Q * mx - P * my];
    };
    // start from the middle vote, then keep only the patches that agree with it
    const dx = med(hit.map(o => o[2] - (p * o[0] - k * o[1]))),
      dy = med(hit.map(o => o[3] - (k * o[0] + p * o[1])));
    let S = [p, k, dx, dy];
    for (let i = 0; i < 4; i++) {
      const e = off(S),
        lim = Math.max(1, med(e) * 2.2),
        g = hit.filter((_, n) => e[n] <= lim + (i ? 0 : 1.5));
      if (g.length < (free ? 4 : 1)) break;
      S = fit(g);
    }
    const sc = Math.hypot(S[0], S[1]);
    if (sc < 0.5 || sc > 2) {
      if (++lost > 8) return;
      continue;
    }
    lost = 0;
    const g0 = ref.G,
      old = [G.x, G.y];
    G = {
      x: S[0] * g0.x - S[1] * g0.y + S[2],
      y: S[1] * g0.x + S[0] * g0.y + S[3],
      s: g0.s * sc,
      a: g0.a + Math.atan2(S[1], S[0]),
    };
    v = [(G.x - old[0]) * 0.6, (G.y - old[1]) * 0.6];
    ref.S = S;
    if (G.x < -hw || G.y < -hh || G.x > f.w + hw || G.y > f.h + hh) return;
    yield { t: f.t, ...G };
    // look again once the area no longer resembles the frame it was learned from
    if (med(hit.map(o => o[4])) > 7 || Math.abs(sc - 1) > 0.05 || Math.abs(Math.atan2(S[1], S[0])) > 0.06) learn(f);
  }
}
export async function trackMask(q, m, c, mask, fromLt, onp, { back = false, rigid = true } = {}) {
  // writes position, size and rotation keys, forward or back in clip time, through any speed curve
  const Wd = 320,
    k = Wd / m.width,
    tick = yielder(),
    D = c.d / q.fps,
    at = Array.from({ length: c.d + 1 }, (_, f) => srcTime(c, f, q.fps)),
    up = at[c.d] >= at[0],
    toLt = t => {
      let lo = 0,
        hi = c.d;
      while (hi - lo > 1) {
        const n = (lo + hi) >> 1;
        if (at[n] <= t === up) lo = n;
        else hi = n;
      }
      return (lo + clamp((t - at[lo]) / (at[hi] - at[lo] || 1e-9), 0, 1)) / q.fps;
    };
  if (c.hold != null) throw new Error('A frozen frame has nothing to track.');
  const here = srcTime(c, fromLt * q.fps, q.fps),
    down = up === back,
    a = Math.max(0, down ? Math.min(at[0], at[c.d]) : here),
    b = Math.min(m.duration, down ? here + 1e-3 : Math.max(at[0], at[c.d]));
  if (b - a < 0.05)
    throw new Error(
      back ? 'There is nothing before this point to track.' : 'There is nothing after this point to track.',
    );
  async function* frames() {
    if (!down) {
      for await (const f of lumas(m, a, b, Wd)) {
        yield f;
        onp?.((f.t - a) / (b - a));
        await tick();
      }
      return;
    }
    // decoding only runs forward, so a backward track reads the stretch first and then walks it in reverse
    const all = [];
    for await (const f of lumas(m, a, b, Wd, b - a > 40 ? (b - a) / 1000 : undefined)) {
      all.push({ t: f.t, w: f.w, h: f.h, L: Uint8Array.from(f.L) });
      onp?.(((f.t - a) / (b - a)) * 0.6);
      await tick();
    }
    for (let i = all.length - 1; i >= 0; i--) {
      yield all[i];
      onp?.(1 - (i / all.length) * 0.4);
      await tick();
    }
  }
  const P0 = place(q, m, c, fromLt),
    w0 = val(mask, 'w', fromLt, 200),
    h0 = val(mask, 'h', fromLt, 200),
    r0 = val(mask, 'rot', fromLt, 0),
    [px, py] = P0.in(val(mask, 'x', fromLt, 0), val(mask, 'y', fromLt, 0)),
    keys = [];
  let last = null;
  for await (const o of follow(frames(), {
    x: px * k,
    y: py * k,
    hw: (w0 / 2 / P0.s) * k,
    hh: (h0 / 2 / P0.s) * k,
    rigid,
  })) {
    const lt = keys.length ? clamp(toLt(o.t), 0, D) : fromLt;
    if (last != null && Math.abs(lt - last) < 0.066) continue;
    last = lt;
    const P = place(q, m, c, lt),
      [X, Y] = P.out(o.x / k, o.y / k),
      z = (o.s * P.s) / P0.s;
    keys.push({ t: lt, x: X, y: Y, w: w0 * z, h: h0 * z, rot: r0 + P.r - P0.r + ((o.a * 180) / Math.PI) * P.flip });
  }
  if (keys.length < 2) throw new Error('Could not follow this area. Try a spot with more detail.');
  keys.sort((a, b) => a.t - b.t);
  mask.k ??= {};
  const lo = keys[0].t - 1e-3,
    hi = keys[keys.length - 1].t + 1e-3;
  for (const n of rigid ? ['x', 'y', 'w', 'h', 'rot'] : ['x', 'y']) {
    const keep = (mask.k[n] || []).filter(o => (back ? o.t > hi : o.t < lo));
    mask.k[n] = [...keep, ...keys.map(o => ({ t: o.t, v: +o[n].toFixed(2), e: 'linear' }))].sort((a, b) => a.t - b.t);
  }
  return {
    n: keys.length,
    to: back ? keys[0].t : keys[keys.length - 1].t,
    all: back ? keys[0].t < 0.15 : keys[keys.length - 1].t > D - 0.15,
  };
}

const script = src =>
  new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => no(new Error('Could not load ' + src));
    document.head.append(s);
  });
let person,
  face,
  busy = Promise.resolve();
const lock = f => {
  const r = busy.then(f, f);
  busy = r.catch(() => {});
  return r;
};
export async function personMask(src) {
  person ??= (async () => {
    if (!self.SelfieSegmentation) await script('ai/person/selfie_segmentation.js');
    const s = new SelfieSegmentation({ locateFile: await modelFiles('ai/person/') });
    s.setOptions({ modelSelection: 0 });
    let res;
    s.onResults(r => (res = r));
    await s.initialize();
    return async i => {
      await s.send({ image: i });
      return res.segmentationMask;
    };
  })();
  person.catch(() =>
    setTimeout(() => {
      person = null;
    }, 60000),
  );
  const f = await person;
  return lock(async () => {
    const w = src.displayWidth || src.width,
      h = src.displayHeight || src.height,
      k = 256 / Math.max(w, h),
      c = (personMask.c ??= document.createElement('canvas'));
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return f(c);
  });
}
export async function faces(canvas) {
  face ??= (async () => {
    if (!self.FaceDetection) await script('ai/face/face_detection.js');
    const s = new FaceDetection({ locateFile: await modelFiles('ai/face/') });
    s.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
    let res;
    s.onResults(r => (res = r));
    await s.initialize();
    return async i => {
      await s.send({ image: i });
      return res.detections.map(d => ({ x: d.boundingBox.xCenter, y: d.boundingBox.yCenter, w: d.boundingBox.width }));
    };
  })();
  face.catch(() => (face = null));
  const f = await face;
  return lock(() => f(canvas));
}
export async function reframe(m, c, q, w, h, onp) {
  // keys that keep faces, or failing that movement, inside a new frame shape
  const sp = c.p?.sp ?? 1,
    a = c.in,
    b = Math.min(m.duration || a + 0.1, a + srcSpan(c, q.fps)),
    pts = [],
    tick = yielder();
  if (m.kind === 'image') return { fit: 1 };
  let P = null,
    useFace = true;
  for await (const f of lumas(m, a, b, 256, Math.max(0.25, (b - a) / 120))) {
    let x = null,
      y = null;
    if (useFace)
      try {
        const d = await faces(f.canvas);
        if (d.length) {
          const s = d.reduce((n, o) => n + o.w, 0);
          x = d.reduce((n, o) => n + o.x * o.w, 0) / s;
          y = d.reduce((n, o) => n + o.y * o.w, 0) / s;
        }
      } catch (e) {
        console.warn(e);
        useFace = false;
      }
    if (x == null && P) {
      let s = 0,
        sx = 0,
        sy = 0;
      for (let i = 0; i < f.L.length; i += 2) {
        const d = Math.abs(f.L[i] - P[i]);
        if (d > 14) {
          s += d;
          sx += d * (i % f.w);
          sy += d * Math.floor(i / f.w);
        }
      }
      if (s > 2500) {
        x = sx / s / f.w;
        y = sy / s / f.h;
      }
    }
    P = f.L;
    pts.push([(f.t - a) / sp, x, y]);
    onp?.((f.t - a) / (b - a));
    await tick();
  }
  const known = pts.filter(p => p[1] != null);
  if (!known.length) return { fit: 1 };
  let lx = known[0][1],
    ly = known[0][2];
  const s = Math.max(w / m.width, h / m.height),
    mx = Math.max(0, (m.width * s - w) / 2),
    my = Math.max(0, (m.height * s - h) / 2);
  let raw = pts.map(p => {
    if (p[1] != null) {
      lx = p[1];
      ly = p[2];
    }
    return [p[0], lx, ly];
  });
  const N = 7;
  const smo = raw.map((p, i) => {
    let X = 0,
      Y = 0,
      n = 0;
    for (let k = -N; k <= N; k++) {
      const o = raw[clamp(i + k, 0, raw.length - 1)],
        e = Math.exp((-k * k) / 18);
      X += o[1] * e;
      Y += o[2] * e;
      n += e;
    }
    return [p[0], X / n, Y / n];
  });
  const kx = [],
    ky = [];
  let pv = null;
  smo.forEach((p, i) => {
    const X = clamp((0.5 - p[1]) * m.width * s, -mx, mx),
      Y = clamp((0.5 - p[2]) * m.height * s, -my, my);
    if (!pv || i === smo.length - 1 || Math.hypot(X - pv[0], Y - pv[1]) > w * 0.02) {
      kx.push({ t: Math.max(0, p[0]), v: Math.round(X), e: 'linear' });
      ky.push({ t: Math.max(0, p[0]), v: Math.round(Y), e: 'linear' });
      pv = [X, Y];
    }
  });
  return { fit: 1, kx: mx > 1 ? kx : null, ky: my > 1 ? ky : null, faces: known.length };
}

export function stats(px) {
  const n = px.length / 4,
    r = [0, 0, 0],
    L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) r[k] += px[i * 4 + k] / n;
    L[i] = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  }
  L.sort();
  const at = p => L[Math.min(n - 1, (n * p) | 0)] / 255;
  let sd = 0;
  const m = L.reduce((a, b) => a + b, 0) / n;
  for (const v of L) sd += (v - m) ** 2 / n;
  let sat = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]),
      b = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    sat += a ? (a - b) / a / n : 0;
  }
  return {
    r: r[0] / 255,
    g: r[1] / 255,
    b: r[2] / 255,
    mean: m / 255,
    sd: Math.sqrt(sd) / 255,
    lo: at(0.01),
    hi: at(0.99),
    mid: at(0.5),
    sat,
  };
}
const wb = (s, T = { r: 1, g: 1, b: 1 }) => {
  const e = 1e-3,
    R = s.r / T.r / (s.g / T.g + e),
    B = s.b / T.b / (s.g / T.g + e);
  return {
    temp: clamp(((B - R) / 0.56) * 60, -60, 60),
    tint: clamp(((((s.g / T.g) * 2) / (s.r / T.r + s.b / T.b + e) - 1) / 0.26) * 45, -40, 40),
  };
};
export function autoColor(px) {
  const s = stats(px),
    w = wb(s),
    ex = clamp(Math.log2((0.44 / Math.max(0.05, s.mid)) ** 2.2) * 0.5, -1.2, 1.4);
  return {
    temp: Math.round(w.temp * 0.7),
    tint: Math.round(w.tint * 0.7),
    exp: +ex.toFixed(2),
    con: Math.round(clamp((0.2 - s.sd) * 180, -10, 30)),
    hi: s.hi > 0.97 ? -35 : 0,
    sh: s.lo < 0.03 && s.mid < 0.35 ? 30 : 0,
    wh: s.hi < 0.85 ? Math.round((0.95 - s.hi) * 120) : 0,
    bl: s.lo > 0.08 ? -Math.round((s.lo - 0.02) * 180) : 0,
    vib: Math.round(clamp((0.35 - s.sat) * 90, 0, 25)),
  };
}

export async function silences(ch, th = -38, min = 0.45, pad = 0.12) {
  const h = 480,
    n = Math.floor(ch[0].length / h),
    out = [];
  let st = -1;
  for (let i = 0; i <= n; i++) {
    let e = 0;
    if (i < n) {
      for (let j = 0; j < h; j++) e += ch[0][i * h + j] ** 2 + ch[1][i * h + j] ** 2;
      e = 10 * Math.log10(e / (2 * h) + 1e-12);
    } else e = 0;
    if (e < th) {
      if (st < 0) st = i;
    } else if (st >= 0) {
      const a = (st * h) / RATE + (st ? pad : 0),
        b = (i * h) / RATE - (i < n ? pad : 0);
      if (b - a >= min - 2 * pad && ((i - st) * h) / RATE >= min) out.push([a, b]);
      st = -1;
    }
  }
  return out;
}
// Ducking. speechLevels measures the dialogue once; speechSpans and duckKeys are cheap, so settings can be tried live.
const HOP = 0.05;
export async function speechLevels(p, q) {
  const ch = await mixdown(p, q, 0, seqEnd(q) / q.fps, c => c.role === 'dialogue'),
    h = RATE * HOP,
    out = [];
  for (let i = 0; i + h <= ch[0].length; i += h) {
    let e = 0;
    for (let j = 0; j < h; j++) e += ch[0][i + j] ** 2 + ch[1][i + j] ** 2;
    out.push(10 * Math.log10(e / (2 * h) + 1e-12));
  }
  return out;
}
export function speechSpans(E, sens = 50, hold = 0.6) {
  const pk = E.reduce((a, b) => Math.max(a, b), -99);
  if (pk < -60) return [];
  const th = Math.max(-55, pk - 10 - sens * 0.28),
    out = [];
  E.forEach((e, i) => {
    if (e <= th) return;
    const l = out[out.length - 1],
      a = i * HOP;
    if (l && a - l[1] <= hold) l[1] = a + HOP;
    else out.push([a, a + HOP]);
  });
  return out.filter(s => s[1] - s[0] >= 0.1);
}
// keys for a clip that starts at s and lasts d seconds; spans too close for the music to come back are joined
export function duckKeys(spans, s, d, amt = -14, fade = 0.35) {
  const J = [];
  for (const [a, b] of spans) {
    const l = J[J.length - 1];
    if (l && a - fade <= l[1] + fade + 0.15) l[1] = b;
    else J.push([a, b]);
  }
  const f = [];
  for (const [a, b] of J) {
    const A = a - s,
      B = b - s + 0.1;
    if (B + fade <= 0 || A - fade >= d) continue;
    f.push(
      { t: A - fade, v: 0, e: 'ease' },
      { t: A, v: amt, e: 'linear' },
      { t: B, v: amt, e: 'ease' },
      { t: B + fade, v: 0, e: 'linear' },
    );
  }
  return f; // keys may lie outside the clip, so the curve stays right at its edges and when it is trimmed longer
}
export function duck(q, E, { amt = -14, sens = 50, fade = 0.35 } = {}) {
  const spans = speechSpans(E, sens);
  let n = 0;
  for (const c of duckable(q)) {
    const ks = duckKeys(spans, c.s / q.fps, c.d / q.fps, amt, fade);
    if (c.k) delete c.k.dk;
    if (ks.length) (c.k ??= {}).dk = ks;
    n += ks.length / 4;
  }
  return n;
}
export const duckable = q =>
  q.clips.filter(c => (c.role === 'music' || c.role === 'ambience') && track(q, c.tr).kind === 'audio');
export const loudness = async (p, q, a, b, only) => dsp('loud', { ch: await mixdown(p, q, a, b, only) });
// Loudness of one clip by itself: no track, master, ducking or fades, and 12 dB down so the limiter never touches it
function alone(q, c) {
  const x = structuredClone(c),
    t = { ...track(q, c.tr), vol: 0, pan: 0, mute: false, solo: false, comp: 0, eqL: 0, eqM: 0, eqH: 0, snd: null, out: null };
  delete x.off;
  delete x.tin;
  delete x.tout;
  if (x.k) delete x.k.dk;
  Object.assign((x.p ??= {}), { fadeIn: 0, fadeOut: 0 });
  shiftVol(x, -12);
  return { ...q, tracks: [t], clips: [x], master: { vol: 0 } };
}
export async function clipLoudness(p, q, c) {
  const r = await loudness(p, alone(q, c), c.s / q.fps, end(c) / q.fps);
  return r === -Infinity ? r : r.lufs + 12 + 0.9;
}
// What a clip is. Clear words mean a voice, and the speech model finds almost none in music. Of the rest, sound
// that came with a picture is background, a file of its own is music, and anything short is an effect.
export async function soundKind(p, q, c) {
  const a = c.s / q.fps,
    ch = await mixdown(p, alone(q, c), a, Math.min(end(c) / q.fps, a + 60)),
    r = await dsp('listen', { ch: ch.map(x => x.slice()) });
  if (!r.full) return null;
  const f = Math.round(r.at * RATE),
    part = ch.map(x => x.slice(f, f + 15 * RATE)),
    words = await transcribe(to16k(part)).catch(() => []);
  if (words.length / Math.max(2, part[0].length / RATE) > 0.6) return 'dialogue';
  if (c.role === 'music' || c.role === 'ambience' || c.role === 'sfx') return c.role;
  const shot = c.link && q.clips.some(x => x !== c && x.id !== c.id && x.link === c.link);
  return shot ? 'ambience' : c.d / q.fps < 5 ? 'sfx' : 'music';
}
export function shiftVol(c, by) {
  if (c.k?.vol?.length) for (const k of c.k.vol) k.v += by;
  else (c.p ??= {}).vol = (c.p.vol || 0) + by;
}
