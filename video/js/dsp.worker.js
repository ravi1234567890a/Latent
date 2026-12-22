// Sound processing away from the main thread: time-stretch that keeps pitch, reverse, noise reduction, loudness, sync.
const RATE = 48000;
function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let l = 2; l <= n; l <<= 1) {
    const a = ((2 * Math.PI) / l) * (inv ? 1 : -1),
      wr = Math.cos(a),
      wi = Math.sin(a),
      h = l >> 1;
    for (let i = 0; i < n; i += l) {
      let r = 1,
        m = 0;
      for (let k = i; k < i + h; k++) {
        const x = re[k + h] * r - im[k + h] * m,
          y = re[k + h] * m + im[k + h] * r;
        re[k + h] = re[k] - x;
        im[k + h] = im[k] - y;
        re[k] += x;
        im[k] += y;
        const t = r * wr - m * wi;
        m = r * wi + m * wr;
        r = t;
      }
    }
  }
  if (inv)
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
}
// WSOLA driven by a map from output time to source time, so ramps work as well as fixed speeds
function stretch(ch, map, n) {
  const W = 1536,
    H = W / 2,
    S = 480,
    win = new Float32Array(W);
  for (let i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W);
  const N = ch[0].length,
    out = ch.map(() => new Float32Array(n + W)),
    mono = new Float32Array(N);
  for (let i = 0; i < N; i++) mono[i] = (ch[0][i] + ch[1][i]) * 0.5;
  const at = o => {
    const p = (o / RATE) * map.rate,
      i = Math.min(map.t.length - 2, Math.floor(p));
    return (map.t[i] + (map.t[i + 1] - map.t[i]) * (p - i)) * RATE;
  };
  let prev = -1;
  for (let o = 0; o < n; o += H) {
    let p = Math.round(at(o));
    if (prev >= 0) {
      const want = prev + H;
      if (Math.abs(p - want) > 2) {
        let best = -1e9,
          bp = p;
        const go = (a, z, st) => {
          for (let d = a; d <= z; d += st) {
            const q = p + d;
            if (q < 0 || q + H >= N) continue;
            let s = 0,
              e = 1e-6;
            for (let i = 0; i < H; i += 6) {
              const x = mono[q + i],
                y = want + i < N ? mono[want + i] : 0;
              s += x * y;
              e += x * x;
            }
            s /= Math.sqrt(e);
            if (s > best) {
              best = s;
              bp = q;
            }
          }
        };
        go(-S, S, 8);
        const c = bp - p;
        go(c - 7, c + 7, 1);
        p = bp;
      } else p = want;
    }
    for (let c = 0; c < ch.length; c++) {
      const x = ch[c],
        y = out[c];
      for (let i = 0; i < W; i++) {
        const k = p + i;
        if (k >= 0 && k < N) y[o + i] += x[k] * win[i] * (o === 0 && i < H ? 1 / Math.max(win[i], 1e-3) : 1);
      }
    }
    prev = p;
  }
  return out.map(o => o.slice(0, n));
}
function denoise(ch, amt) {
  // spectral gate using the quietest frames as the noise print
  const N = 1024,
    H = 256,
    len = ch[0].length,
    win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = Math.sin((Math.PI * (i + 0.5)) / N);
  const F = Math.floor(len / H) + 1,
    B = N / 2 + 1;
  return ch.map(x => {
    const out = new Float32Array(len),
      en = new Float32Array(F),
      re = new Float32Array(N),
      im = new Float32Array(N);
    const load = f => {
      for (let i = 0; i < N; i++) {
        const k = f * H + i - N / 2;
        re[i] = k >= 0 && k < len ? x[k] * win[i] : 0;
        im[i] = 0;
      }
    };
    for (let f = 0; f < F; f++) {
      let e = 0;
      for (let i = 0; i < H; i++) {
        const v = x[f * H + i] || 0;
        e += v * v;
      }
      en[f] = e;
    }
    const nz = [...en]
        .map((e, i) => [e, i])
        .filter(a => a[0] > 1e-9)
        .sort((a, b) => a[0] - b[0])
        .slice(0, Math.max(6, Math.min(400, (F * 0.1) | 0)))
        .map(a => a[1]),
      P = new Float32Array(B);
    if (!nz.length) return x.slice();
    for (const f of nz) {
      load(f);
      fft(re, im);
      for (let k = 0; k < B; k++) P[k] += Math.hypot(re[k], im[k]) / nz.length;
    }
    const g0 = new Float32Array(B).fill(1),
      floor = 10 ** (-(amt * 30) / 20),
      th = 1 + amt * 2.2;
    for (let f = 0; f < F; f++) {
      load(f);
      fft(re, im);
      const g = new Float32Array(B);
      for (let k = 0; k < B; k++) {
        const m = Math.hypot(re[k], im[k]);
        g[k] = Math.max(floor, Math.min(1, 1 - ((P[k] * th) / (m + 1e-9)) ** 2));
      }
      for (let k = 0; k < B; k++) {
        const s = (g[Math.max(0, k - 1)] + g[k] * 2 + g[Math.min(B - 1, k + 1)]) / 4;
        g0[k] = s > g0[k] ? s * 0.7 + g0[k] * 0.3 : s * 0.25 + g0[k] * 0.75;
        re[k] *= g0[k];
        im[k] *= g0[k];
        if (k && k < N / 2) {
          re[N - k] = re[k];
          im[N - k] = -im[k];
        }
      }
      fft(re, im, true);
      for (let i = 0; i < N; i++) {
        const k = f * H + i - N / 2;
        if (k >= 0 && k < len) out[k] += re[i] * win[i] * 0.5;
      }
    }
    return out;
  });
}
function loud(ch) {
  // integrated loudness, ITU-R BS.1770
  const bq = (x, b0, b1, b2, a1, a2) => {
    const y = new Float32Array(x.length);
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x[i];
      y2 = y1;
      y1 = v;
      y[i] = v;
    }
    return y;
  };
  const k = ch.map(x =>
      bq(
        bq(x, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585),
        1,
        -2,
        1,
        -1.99004745483398,
        0.99007225036621,
      ),
    ),
    W = RATE * 0.4,
    S = RATE * 0.1,
    z = [];
  for (let i = 0; i + W <= k[0].length; i += S) {
    let s = 0;
    for (const x of k) {
      let e = 0;
      for (let j = 0; j < W; j++) e += x[i + j] ** 2;
      s += e / W;
    }
    z.push(s);
  }
  const L = v => -0.691 + 10 * Math.log10(v),
    m = a => a.reduce((x, y) => x + y, 0) / a.length;
  let g = z.filter(v => v > 0 && L(v) > -70);
  if (!g.length) return -Infinity;
  const r = L(m(g)) - 10;
  g = g.filter(v => L(v) > r);
  let pk = 0;
  for (const x of ch) for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i]));
  // between the samples too: four times oversampled around everything close to the peak
  const near = pk * 0.7;
  for (const x of ch)
    for (let i = 8; i < x.length - 9; i++)
      if (Math.abs(x[i]) >= near)
        for (const f of [0.25, 0.5, 0.75]) {
          let s = 0;
          for (let j = -7; j <= 8; j++) {
            const t = f - j;
            s += (x[i + j] * Math.sin(Math.PI * t) * (0.5 + 0.5 * Math.cos((Math.PI * t) / 8.5))) / (Math.PI * t);
          }
          pk = Math.max(pk, Math.abs(s));
        }
  return { lufs: L(m(g)), peak: 20 * Math.log10(pk || 1e-9) };
}
function xcorr(a, b) {
  // offset (in peaks) that best lines b up with a
  const n = 1 << Math.ceil(Math.log2(a.length + b.length)),
    f = x => {
      const r = new Float32Array(n),
        i = new Float32Array(n);
      let m = 0;
      for (const v of x) m += v / x.length;
      for (let k = 1; k < x.length; k++) r[k] = Math.max(0, x[k] - x[k - 1]) + (x[k] - m) * 0.3;
      fft(r, i);
      return [r, i];
    };
  const [ar, ai] = f(a),
    [br, bi] = f(b),
    r = new Float32Array(n),
    i = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    r[k] = ar[k] * br[k] + ai[k] * bi[k];
    i[k] = ai[k] * br[k] - ar[k] * bi[k];
  }
  fft(r, i, true);
  let B = 0,
    s = 0;
  for (let k = 0; k < n; k++) {
    s += Math.abs(r[k]) / n;
    if (r[k] > r[B]) B = k;
  }
  return { offset: B > n / 2 ? B - n : B, score: r[B] / (s || 1) };
}
// Voice isolation with RNNoise, a small network trained to keep speech and drop everything else.
let rn;
const loadRn = () =>
  (rn ??= (async () => {
    const r = await fetch(new URL('../lib/rnnoise.wasm', self.location.href));
    if (!r.ok) throw new Error('The voice model could not be loaded.');
    let mem;
    const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), {
      a: {
        a: size => {
          try {
            mem.grow(Math.ceil((size - mem.buffer.byteLength) / 65536));
            return 1;
          } catch {
            return 0;
          }
        },
        b: (to, from, n) => new Uint8Array(mem.buffer).copyWithin(to, from, from + n),
      },
    });
    const x = instance.exports; // c memory, d start-up, f create, g malloc, h destroy, j process one 480-sample frame
    mem = x.c;
    x.d();
    return { x, mem, buf: x.g(480 * 4) };
  })().catch(e => {
    rn = null;
    throw e;
  }));
async function isolate(ch, amt) {
  const { x, mem, buf } = await loadRn(),
    N = 480,
    run = src => {
      const len = src.length,
        out = new Float32Array(len),
        st = x.f(0),
        frame = (at, keep) => {
          const m = new Float32Array(mem.buffer, buf, N);
          for (let i = 0; i < N; i++) m[i] = (src[at + i] || 0) * 32768;
          x.j(st, buf, buf);
          if (!keep) return;
          const o = new Float32Array(mem.buffer, buf, N);
          // the network answers one frame late
          for (let i = 0; i < N; i++) {
            const k = at - N + i;
            if (k >= 0 && k < len) out[k] = (o[i] / 32768) * amt + src[k] * (1 - amt);
          }
        };
      for (let i = 0; i < 60 && i * N < len; i++) frame(i * N); // let it learn the room first
      for (let at = 0; at < len + N; at += N) frame(at, true);
      x.h(st);
      return out;
    };
  const same = ch.length > 1 && ch[0].every((v, i) => v === ch[1][i]),
    a = run(ch[0]);
  return [a, same ? a.slice() : run(ch[1])];
}
// one second-order filter over a whole channel, coefficients as in the Audio EQ Cookbook
function biquad(x, type, f, Q) {
  const w = (2 * Math.PI * f) / RATE,
    c = Math.cos(w),
    al = Math.sin(w) / (2 * Q),
    a0 = 1 + al,
    b =
      type === 'notch'
        ? [1, -2 * c, 1]
        : type === 'low'
          ? [(1 - c) / 2, 1 - c, (1 - c) / 2]
          : [(1 + c) / 2, -1 - c, (1 + c) / 2],
    [b0, b1, b2] = b.map(v => v / a0),
    a1 = (-2 * c) / a0,
    a2 = (1 - al) / a0,
    y = new Float32Array(x.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
// strength of a tone against its neighbours, for telling 50 Hz mains hum from 60 Hz
function tone(x, f) {
  const n = Math.min(x.length, RATE * 8),
    g = f => {
      let c = 0,
        s = 0;
      const w = (2 * Math.PI * f) / RATE;
      for (let i = 0; i < n; i += 4) {
        const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
        c += x[i] * h * Math.cos(w * i);
        s += x[i] * h * Math.sin(w * i);
      }
      return Math.hypot(c, s);
    };
  return g(f) / (g(f - 4) + g(f + 4) + 1e-9);
}
function hum(ch, base) {
  if (base === 'auto') {
    const s = f => tone(ch[0], f) + tone(ch[0], f * 2) + tone(ch[0], f * 3),
      a = s(50),
      b = s(60);
    if (Math.max(a, b) < 6) return ch;
    base = a > b ? 50 : 60;
  }
  return ch.map(x => {
    for (let k = 1; k <= 10; k++) x = biquad(x, 'notch', base * k, k < 4 ? 12 : 25);
    return x;
  });
}
// turns down only the hiss band, and only while it stands out over the rest of the voice
function deess(ch, amt) {
  // a Linkwitz-Riley split, whose two halves add back up to an even response
  const split = t => ch.map(x => biquad(biquad(x, t, 5200, Math.SQRT1_2), t, 5200, Math.SQRT1_2)),
    hi = split('high'),
    lo = split('low'),
    att = 1 - Math.exp(-1 / (RATE * 0.001)),
    rel = 1 - Math.exp(-1 / (RATE * 0.06)),
    max = 10 ** (-(amt * 16) / 20),
    th = 0.5 - amt * 0.35,
    out = ch.map(x => new Float32Array(x.length));
  let eh = 0,
    ea = 0;
  for (let i = 0; i < ch[0].length; i++) {
    const h = Math.max(Math.abs(hi[0][i]), Math.abs(hi[1][i])),
      a = Math.max(Math.abs(ch[0][i]), Math.abs(ch[1][i]));
    eh += (h - eh) * (h > eh ? att : rel);
    ea += (a - ea) * (a > ea ? att : rel);
    const r = eh / (ea + 1e-5),
      g = r > th ? Math.max(max, th / r) : 1;
    for (let c = 0; c < ch.length; c++) out[c][i] = lo[c][i] + hi[c][i] * g;
  }
  return out;
}
// lag of b against a in samples, within +-max, from the phase of the cross-spectrum so different microphones still match
function align(a, b, max) {
  const n = 1 << Math.ceil(Math.log2(a.length + max)),
    f = x => {
      const r = new Float32Array(n),
        i = new Float32Array(n);
      r.set(x);
      fft(r, i);
      return [r, i];
    },
    [ar, ai] = f(a),
    [br, bi] = f(b),
    lo = Math.round((120 / RATE) * n),
    hi = Math.round((6000 / RATE) * n);
  for (let k = 0; k < n; k++) {
    const h = Math.min(k, n - k),
      x = ar[k] * br[k] + ai[k] * bi[k],
      y = ai[k] * br[k] - ar[k] * bi[k],
      m = h < lo || h > hi ? 0 : 1 / (Math.hypot(x, y) ** 0.8 + 1e-12);
    ar[k] = x * m;
    ai[k] = y * m;
  }
  fft(ar, ai, true);
  let B = 0,
    s = 0;
  for (let l = -max; l <= max; l++) {
    const v = ar[(l + n) % n];
    s += v * v;
    if (v > ar[(B + n) % n]) B = l;
  }
  return { lag: B, score: ar[(B + n) % n] / Math.sqrt(s / (2 * max + 1) || 1) };
}
onmessage = async ({ data: d }) => {
  try {
    let r,
      t = [],
      noVoice = false;
    if (d.op === 'clip') {
      let ch = d.ch;
      if (d.hum) ch = hum(ch, d.hum);
      if (d.dn) ch = denoise(ch, d.dn);
      if (d.vi)
        ch = await isolate(ch, d.vi).catch(() => {
          noVoice = true; // better the untreated sound than silence
          return ch;
        });
      if (d.es) ch = deess(ch, d.es);
      if (d.reverse) ch.forEach(c => c.reverse());
      r = d.map ? stretch(ch, d.map, d.n) : ch;
      t = r.map(c => c.buffer);
    } else if (d.op === 'loud') r = loud(d.ch);
    else if (d.op === 'xcorr') r = xcorr(d.a, d.b);
    else if (d.op === 'align') r = align(d.a, d.b, d.max);
    postMessage({ id: d.id, r, noVoice }, t);
  } catch (e) {
    postMessage({ id: d.id, e: String(e.stack || e) });
  }
};
