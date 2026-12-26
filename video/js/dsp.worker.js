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
// Pitch: the clip is stretched to a new length, then read back at a changing speed, so its timing stays the same.
// r(i) is the pitch ratio of frame i, 100 frames a second.
function repitch(ch, r) {
  const n = ch[0].length,
    F = Math.ceil((n / RATE) * 100) + 2,
    u = new Float64Array(F); // stretched seconds at each frame
  for (let i = 1; i < F; i++) u[i] = u[i - 1] + (r[Math.min(i - 1, r.length - 1)] || 1) / 100;
  const len = Math.ceil(u[F - 1] * RATE),
    rate = 100,
    t = [];
  for (let k = 0, i = 0; k <= (len / RATE) * rate + 2; k++) {
    const w = k / rate;
    while (i < F - 2 && u[i + 1] < w) i++;
    t.push((i + (w - u[i]) / (u[i + 1] - u[i] || 1)) / 100);
  }
  const s = stretch(ch, { rate, t }, len);
  return s.map(x => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = (i / RATE) * 100,
        f = Math.floor(p),
        q = (u[f] + (u[f + 1] - u[f]) * (p - f)) * RATE,
        j = Math.floor(q),
        a = q - j,
        y0 = x[j - 1] || 0,
        y1 = x[j] || 0,
        y2 = x[j + 1] || 0,
        y3 = x[j + 2] || 0;
      o[i] = y1 + 0.5 * a * (y2 - y0 + a * (2 * y0 - 5 * y1 + 4 * y2 - y3 + a * (3 * (y1 - y2) + y3 - y0)));
    }
    return o;
  });
}
// the pitch of a voice, 100 times a second, 0 where there is none (YIN)
function pitchOf(ch) {
  const D = 4,
    R = RATE / D,
    n = Math.floor(ch[0].length / D),
    x = new Float32Array(n),
    lp = ch.map(c => biquad(c, 'low', 1400, 0.7));
  for (let i = 0; i < n; i++) x[i] = (lp[0][i * D] + lp[1][i * D]) / 2;
  const W = Math.round(R * 0.025),
    lo = Math.round(R / 700),
    hi = Math.round(R / 70),
    d = new Float32Array(hi + 1),
    out = [];
  for (let k = 0; k * R < n * 100; k++) {
    const s = Math.round((k * R) / 100) - Math.round((W + hi) / 2);
    let e = 0;
    for (let i = 0; i < W; i++) e += (x[s + i] || 0) ** 2;
    if (s < 0 || s + W + hi >= n || e / W < 1e-6) {
      out.push(0);
      continue;
    }
    let run = 0,
      f = 0;
    for (let t = 1; t <= hi; t++) {
      let v = 0;
      for (let i = 0; i < W; i++) {
        const q = x[s + i] - x[s + i + t];
        v += q * q;
      }
      run += v;
      d[t] = (v * t) / (run || 1);
    }
    for (let t = lo; t < hi; t++)
      if (d[t] < 0.18) {
        while (t + 1 < hi && d[t + 1] < d[t]) t++;
        const a = d[t - 1],
          b = d[t],
          c = d[t + 1],
          z = a - 2 * b + c;
        f = R / (t + (z ? (a - c) / (2 * z) : 0));
        break;
      }
    out.push(f);
  }
  return out;
}
const SCALES = { chrom: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
// pulls a sung line toward the notes of a scale
function correct(ch, amt, key, scale) {
  const f = pitchOf(ch),
    S = SCALES[scale] || SCALES.chrom,
    r = new Float32Array(f.length).fill(1),
    ease = 0.04 + 0.5 * amt ** 3;
  let at = 0;
  for (let i = 0; i < f.length; i++) {
    let want = 0;
    if (f[i]) {
      const m = 69 + 12 * Math.log2(f[i] / 440);
      let best = 99;
      for (let n = Math.floor(m) - 2; n <= Math.ceil(m) + 2; n++)
        if (S.includes((((n - key) % 12) + 12) % 12) && Math.abs(n - m) < Math.abs(best)) best = n - m;
      if (Math.abs(best) < 3) want = best * amt;
    }
    at += (want - at) * (f[i] ? ease : 0.1);
    r[i] = 2 ** (at / 12);
  }
  return repitch(ch, r);
}
// Splits music by shape: drums are upright lines in a spectrogram, held notes are flat ones, bass is the low part of
// the held notes, and a lead voice sits in the middle of the stereo picture. g = gains { v, d, b, o }
function remix(ch, g) {
  const N = 4096,
    H = 1024,
    B = N / 2 + 1,
    len = ch[0].length,
    F = Math.ceil(len / H) + 4,
    win = new Float32Array(N),
    out = ch.map(() => new Float32Array(len)),
    M = 8, // half the length of the median filters
    ring = [],
    med = new Float32Array(2 * M + 1);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const median = (get, n) => {
    for (let i = 0; i < n; i++) {
      const v = get(i);
      let j = i;
      while (j > 0 && med[j - 1] > v) {
        med[j] = med[j - 1];
        j--;
      }
      med[j] = v;
    }
    return med[n >> 1];
  };
  const load = f => {
    const re = new Float32Array(N),
      im = new Float32Array(N); // left in the real part, right in the imaginary part
    for (let i = 0; i < N; i++) {
      const k = f * H + i - N / 2;
      if (k >= 0 && k < len) {
        re[i] = ch[0][k] * win[i];
        im[i] = ch[1][k] * win[i];
      }
    }
    fft(re, im);
    const mag = new Float32Array(B),
      mid = new Float32Array(B);
    for (let k = 0; k < B; k++) {
      const j = (N - k) % N,
        lr = (re[k] + re[j]) / 2,
        li = (im[k] - im[j]) / 2,
        rr = (im[k] + im[j]) / 2,
        ri = (re[j] - re[k]) / 2,
        a = Math.hypot(lr, li),
        b = Math.hypot(rr, ri);
      mag[k] = a + b;
      // 1 where both sides carry the same thing
      mid[k] = Math.max(0, 1 - (Math.hypot(lr - rr, li - ri) / (Math.hypot(lr + rr, li + ri) + 1e-9)) * 1.6);
    }
    return { re, im, mag, mid };
  };
  const hz = RATE / N,
    row = new Float32Array(B);
  for (let f = 0; f < F + M; f++) {
    ring.push(load(f));
    if (ring.length > 2 * M + 1) ring.shift();
    const c = f - M;
    if (c < 0) continue;
    const at = Math.min(M, c),
      X = ring[ring.length - 1 - M] || ring[at];
    for (let k = 0; k < B; k++) {
      const a = Math.max(0, k - M),
        z = Math.min(B, k + M + 1),
        h = median(i => ring[i].mag[k], ring.length),
        p = median(i => X.mag[a + i], z - a),
        per = (p * p) / (p * p + h * h + 1e-12),
        F0 = k * hz,
        low = F0 < 110 ? 1 : F0 < 260 ? (260 - F0) / 150 : 0,
        band = F0 < 140 ? 0 : F0 < 260 ? (F0 - 140) / 120 : F0 > 9000 ? Math.max(0, 1 - (F0 - 9000) / 4000) : 1,
        held = 1 - per,
        bass = held * low,
        voc = (held - bass) * band * X.mid[k] ** 2;
      row[k] = per * g.d + bass * g.b + voc * g.v + (held - bass - voc) * g.o;
    }
    for (let k = 0; k < B; k++) {
      const s = (row[Math.max(0, k - 1)] + 2 * row[k] + row[Math.min(B - 1, k + 1)]) / 4,
        j = (N - k) % N;
      X.re[k] *= s;
      X.im[k] *= s;
      if (j !== k) {
        X.re[j] *= s;
        X.im[j] *= s;
      }
    }
    const re = X.re.slice(),
      im = X.im.slice();
    fft(re, im, true);
    for (let i = 0; i < N; i++) {
      const k = c * H + i - N / 2;
      if (k < 0 || k >= len) continue;
      out[0][k] += (re[i] * win[i]) / 1.5;
      out[1][k] += (im[i] * win[i]) / 1.5;
    }
  }
  return out;
}
// how much of a clip is filled with sound, and where the 15 seconds are that sound most like speech
async function listen(ch) {
  const { x, mem, buf } = await loadRn(),
    N = 480,
    W = 1500,
    st = x.f(0),
    p = [0];
  let loudN = 0,
    n = 0,
    best = 0,
    at = 0;
  for (let i = 0; i + N <= ch[0].length; i += N, n++) {
    const m = new Float32Array(mem.buffer, buf, N);
    let s = 0;
    for (let j = 0; j < N; j++) {
      const v = (ch[0][i + j] + ch[1][i + j]) / 2;
      m[j] = v * 32768;
      s += v * v;
    }
    const q = x.j(st, buf, buf),
      on = s / N > 1e-6;
    loudN += on;
    p.push(p[n] + (on ? q : 0));
    const k = Math.max(0, n + 1 - W);
    if (p[n + 1] - p[k] > best) {
      best = p[n + 1] - p[k];
      at = k;
    }
  }
  x.h(st);
  return { at: at / 100, full: n ? loudN / n : 0 };
}
globalThis.onmessage = async ({ data: d }) => {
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
      if (d.sep)
        // voice and everything else, each at its own level
        ch = await isolate(ch, 1)
          .then(v => v.map((y, c) => y.map((s, i) => s * d.sep[0] + (ch[c][i] - s) * d.sep[1])))
          .catch(() => {
            noVoice = true;
            return ch;
          });
      if (d.stems) ch = remix(ch, d.stems);
      if (d.es) ch = deess(ch, d.es);
      if (d.tune) ch = correct(ch, d.tune, d.key || 0, d.scale);
      if (d.pit) ch = repitch(ch, [2 ** (d.pit / 12)]);
      if (d.reverse) ch.forEach(c => c.reverse());
      r = d.map ? stretch(ch, d.map, d.n) : ch;
      t = r.map(c => c.buffer);
    } else if (d.op === 'loud') r = loud(d.ch);
    else if (d.op === 'xcorr') r = xcorr(d.a, d.b);
    else if (d.op === 'listen') r = await listen(d.ch);
    else if (d.op === 'align') r = align(d.a, d.b, d.max);
    postMessage({ id: d.id, r, noVoice }, t);
  } catch (e) {
    postMessage({ id: d.id, e: String(e.stack || e) });
  }
};

// ---------------------------------------------------------------- sound studio
// The same file runs as an audio worklet, where it plays the effect chains of clips, tracks, buses and the mix.
// Every effect has set(p) and run(l, r, n), and works on the block in place. `gr` is how much it turns down, in dB.
const LG = 20 / Math.LN10,
  toDb = v => LG * Math.log(v + 1e-9),
  toAmp = d => Math.exp(d / LG),
  slew = ms => 1 - Math.exp(-1 / ((ms / 1000) * RATE));
class Band {
  constructor() {
    this.b0 = 1;
    this.b1 = this.b2 = this.a1 = this.a2 = 0;
    this.z = new Float64Array(4);
  }
  // Audio EQ Cookbook; type: lc hc ls hs pk no
  tune(type, f, g = 0, q = 0.707) {
    const w = (2 * Math.PI * Math.min(f, RATE * 0.49)) / RATE,
      c = Math.cos(w),
      al = Math.sin(w) / (2 * q),
      A = 10 ** (g / 40),
      s = 2 * Math.sqrt(A) * al;
    const [b0, b1, b2, a0, a1, a2] = {
      lc: () => [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + al, -2 * c, 1 - al],
      hc: () => [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al],
      no: () => [1, -2 * c, 1, 1 + al, -2 * c, 1 - al],
      pk: () => [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A],
      ls: () => [
        A * (A + 1 - (A - 1) * c + s),
        2 * A * (A - 1 - (A + 1) * c),
        A * (A + 1 - (A - 1) * c - s),
        A + 1 + (A - 1) * c + s,
        -2 * (A - 1 + (A + 1) * c),
        A + 1 + (A - 1) * c - s,
      ],
      hs: () => [
        A * (A + 1 + (A - 1) * c + s),
        -2 * A * (A - 1 + (A + 1) * c),
        A * (A + 1 + (A - 1) * c - s),
        A + 1 - (A - 1) * c + s,
        2 * (A - 1 - (A + 1) * c),
        A + 1 - (A - 1) * c - s,
      ],
    }[type]();
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  one(x, c) {
    const z = this.z,
      y = this.b0 * x + z[c];
    z[c] = this.b1 * x - this.a1 * y + z[c + 2];
    z[c + 2] = this.b2 * x - this.a2 * y;
    return y;
  }
}
const FX = {
  eq: class {
    constructor() {
      this.b = [...'1234567'].map(() => new Band());
      this.on = [];
    }
    set(p) {
      const T = ['lc', 'ls', 'pk', 'pk', 'pk', 'hs', 'hc'];
      this.on = this.b.filter((b, i) => {
        const k = i + 1,
          cut = i === 0 || i === 6;
        if (cut ? !p['c' + k] : !p['g' + k]) return false;
        b.tune(T[i], p['f' + k], p['g' + k], cut || T[i] !== 'pk' ? 0.707 : p['q' + k]);
        return true;
      });
      this.out = toAmp(p.out);
    }
    run(l, r, n) {
      for (const b of this.on)
        for (let i = 0; i < n; i++) {
          l[i] = b.one(l[i], 0);
          r[i] = b.one(r[i], 1);
        }
      if (this.out !== 1)
        for (let i = 0; i < n; i++) {
          l[i] *= this.out;
          r[i] *= this.out;
        }
    }
  },
  comp: class {
    constructor() {
      this.e = 0;
    }
    set(p) {
      Object.assign(this, { th: p.th, k: 1 - 1 / p.ratio, w: p.knee, m: toAmp(p.gain), mix: p.mix / 100 });
      this.a = slew(p.att);
      this.r = slew(p.rel);
    }
    run(l, r, n) {
      let g0 = 0;
      for (let i = 0; i < n; i++) {
        const o = toDb(Math.max(Math.abs(l[i]), Math.abs(r[i]))) - this.th,
          W = this.w,
          x = 2 * o <= -W ? 0 : 2 * o < W ? ((o + W / 2) ** 2 / (2 * W)) * this.k : o * this.k;
        this.e += (x - this.e) * (x > this.e ? this.a : this.r);
        const g = toAmp(-this.e) * this.m * this.mix + 1 - this.mix;
        l[i] *= g;
        r[i] *= g;
        if (this.e > g0) g0 = this.e;
      }
      this.gr = g0;
    }
  },
  gate: class {
    constructor() {
      this.g = 0;
      this.e = 0;
      this.h = 0;
    }
    set(p) {
      Object.assign(this, { th: toAmp(p.th), low: toAmp(-p.range), hold: (p.hold / 1000) * RATE });
      this.a = slew(p.att);
      this.r = slew(p.rel);
      this.f = slew(12);
    }
    run(l, r, n) {
      for (let i = 0; i < n; i++) {
        const x = Math.max(Math.abs(l[i]), Math.abs(r[i]));
        this.e = x > this.e ? x : this.e + (x - this.e) * this.f;
        if (this.e > this.th) this.h = this.hold;
        else if (this.h > 0) this.h--;
        const w = this.h > 0 || this.e > this.th ? 1 : this.low;
        this.g += (w - this.g) * (w > this.g ? this.a : this.r);
        l[i] *= this.g;
        r[i] *= this.g;
      }
      this.gr = -toDb(this.g);
    }
  },
  // only the band where S sounds live, and only while it stands out over the rest of the voice
  ess: class {
    constructor() {
      this.lo = [new Band(), new Band()];
      this.hi = [new Band(), new Band()];
      this.eh = this.ea = 0;
      this.g = 1;
      this.at = slew(0.5);
      this.re = slew(45);
      this.gs = slew(0.8);
    }
    set(p) {
      for (const b of this.lo) b.tune('hc', p.freq);
      for (const b of this.hi) b.tune('lc', p.freq);
      this.max = toAmp(-p.range);
      this.th = 0.62 - (p.amt / 100) * 0.5;
      this.hear = p.hear;
    }
    run(l, r, n) {
      let g0 = 1;
      for (let i = 0; i < n; i++) {
        const ll = this.lo[1].one(this.lo[0].one(l[i], 0), 0),
          lr = this.lo[1].one(this.lo[0].one(r[i], 1), 1),
          hl = this.hi[1].one(this.hi[0].one(l[i], 0), 0),
          hr = this.hi[1].one(this.hi[0].one(r[i], 1), 1),
          H = Math.max(Math.abs(hl), Math.abs(hr)),
          T = Math.max(Math.abs(l[i]), Math.abs(r[i]), H);
        this.eh += (H - this.eh) * (H > this.eh ? this.at : this.re);
        this.ea += (T - this.ea) * (T > this.ea ? this.at : this.re);
        const q = this.eh / (this.ea + 1e-5),
          w = q > this.th && this.eh > 0.001 ? Math.max(this.max, (this.th / q) ** 2) : 1;
        this.g += (w - this.g) * (w < this.g ? this.gs : this.re * 1.5);
        const g = this.g;
        if (g < g0) g0 = g;
        l[i] = this.hear ? hl * (1 - g) : ll + hl * g;
        r[i] = this.hear ? hr * (1 - g) : lr + hr * g;
      }
      this.gr = -toDb(g0);
    }
  },
  // looks 2 ms ahead, and at the curve between samples, so peaks never get past the ceiling
  lim: class {
    constructor() {
      this.N = 96;
      this.b = [new Float32Array(96), new Float32Array(96)];
      this.w = new Float32Array(96).fill(1);
      this.i = 0;
      this.e = 1;
      this.sum = 96;
      this.box = new Float32Array(96).fill(1);
      this.h = [new Float32Array(4), new Float32Array(4)];
    }
    set(p) {
      this.d = toAmp(p.gain);
      this.c = toAmp(p.ceil - 0.1);
      this.r = slew(p.rel);
    }
    run(l, r, n) {
      let g0 = 1;
      const N = this.N;
      for (let i = 0; i < n; i++) {
        let pk = 0;
        for (const [c, x] of [l, r].entries()) {
          const h = this.h[c],
            v = x[i] * this.d;
          h[0] = h[1];
          h[1] = h[2];
          h[2] = h[3];
          h[3] = v;
          pk = Math.max(pk, Math.abs(v), Math.abs(-0.127 * h[0] + 0.627 * h[1] + 0.627 * h[2] - 0.127 * h[3]));
          const o = this.b[c][this.i];
          this.b[c][this.i] = v;
          x[i] = o;
        }
        // the lowest gain wanted over the window, smoothed over the same window
        this.w[this.i] = pk > this.c ? this.c / pk : 1;
        let m = 1;
        if (pk > this.c || this.low < 1) for (let k = 0; k < N; k++) if (this.w[k] < m) m = this.w[k];
        this.low = m;
        this.e = m < this.e ? m : this.e + (m - this.e) * this.r;
        this.sum += this.e - this.box[this.i];
        this.box[this.i] = this.e;
        this.i = (this.i + 1) % N;
        const g = Math.min(1, this.sum / N);
        l[i] *= g;
        r[i] *= g;
        if (g < g0) g0 = g;
      }
      this.gr = -toDb(g0);
    }
  },
  verb: class {
    constructor() {
      this.d = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797].map(n => ({ n, b: new Float32Array(n * 2), i: 0, z: 0 }));
      this.ap = [347, 113, 37, 59, 401, 139, 41, 67].map(n => ({ b: new Float32Array(n), i: 0 }));
      this.pre = [new Float32Array(RATE / 4), new Float32Array(RATE / 4)];
      this.pi = 0;
      this.lc = new Band();
      this.v = new Float64Array(8);
    }
    set(p) {
      const k = 0.6 + (p.size / 100) * 1.4;
      for (const d of this.d) {
        d.L = Math.min(d.b.length - 1, Math.round(d.n * k));
        d.g = 10 ** ((-3 * d.L) / (p.decay * RATE));
      }
      this.damp = 0.05 + (p.damp / 100) * 0.75;
      this.p = Math.min(this.pre[0].length - 1, Math.round((p.pre / 1000) * RATE));
      this.mix = p.mix / 100;
      this.lc.tune('lc', p.low);
    }
    run(l, r, n) {
      const { v, d, ap } = this,
        P = this.pre[0].length;
      for (let i = 0; i < n; i++) {
        const a = [l[i], r[i]];
        for (let c = 0; c < 2; c++) {
          this.pre[c][this.pi] = this.lc.one(a[c], c);
          let x = this.pre[c][(this.pi - this.p + P) % P];
          for (let k = c * 4; k < c * 4 + 4; k++) {
            const q = ap[k],
              o = q.b[q.i],
              y = x + o * 0.6;
            q.b[q.i] = y;
            q.i = (q.i + 1) % q.b.length;
            x = o - y * 0.6;
          }
          a[c] = x;
        }
        this.pi = (this.pi + 1) % P;
        let s = 0;
        for (let k = 0; k < 8; k++) {
          const q = d[k],
            o = q.b[(q.i - q.L + q.b.length) % q.b.length];
          q.z += (o - q.z) * (1 - this.damp);
          v[k] = q.z * q.g;
          s += v[k];
        }
        s /= 4; // a Householder mix: every line feeds every other, nothing is lost
        for (let k = 0; k < 8; k++) {
          const q = d[k];
          q.b[q.i] = v[k] - s + a[k & 1] * 0.35;
          q.i = (q.i + 1) % q.b.length;
        }
        const wl = v[0] + v[2] - v[4] + v[6],
          wr = v[1] - v[3] + v[5] + v[7];
        l[i] = l[i] * (1 - this.mix * 0.5) + wl * this.mix;
        r[i] = r[i] * (1 - this.mix * 0.5) + wr * this.mix;
      }
    }
  },
  delay: class {
    constructor() {
      this.b = [new Float32Array(RATE * 2 + 1), new Float32Array(RATE * 2 + 1)];
      this.i = 0;
      this.z = [0, 0];
      this.t = 0;
    }
    set(p) {
      this.T = Math.max(1, Math.min(RATE * 2, (p.time / 1000) * RATE));
      this.t ||= this.T;
      this.fb = p.fb / 100;
      this.k = 1 - Math.exp((-2 * Math.PI * p.tone) / RATE);
      this.mix = p.mix / 100;
      this.pp = p.ping;
    }
    run(l, r, n) {
      const [A, B] = this.b,
        N = A.length;
      for (let i = 0; i < n; i++) {
        this.t += (this.T - this.t) * 0.0004;
        const q = (this.i - this.t + N) % N,
          j = Math.floor(q),
          f = q - j,
          x = A[j] * (1 - f) + A[(j + 1) % N] * f,
          y = B[j] * (1 - f) + B[(j + 1) % N] * f;
        this.z[0] += (x - this.z[0]) * this.k;
        this.z[1] += (y - this.z[1]) * this.k;
        const [u, w] = this.z;
        if (this.pp) {
          A[this.i] = (l[i] + r[i]) / 2 + w * this.fb;
          B[this.i] = u * this.fb;
        } else {
          A[this.i] = l[i] + u * this.fb;
          B[this.i] = r[i] + w * this.fb;
        }
        this.i = (this.i + 1) % N;
        l[i] += (this.pp ? u : u) * this.mix;
        r[i] += (this.pp ? w / (this.fb || 1) : w) * this.mix;
      }
    }
  },
  wide: class {
    constructor() {
      this.s = new Band();
    }
    set(p) {
      this.w = p.width / 100;
      this.mono = p.mono;
      if (p.mono > 20) this.s.tune('lc', p.mono);
    }
    run(l, r, n) {
      for (let i = 0; i < n; i++) {
        const m = (l[i] + r[i]) / 2;
        let s = ((l[i] - r[i]) / 2) * this.w;
        if (this.mono > 20) s = this.s.one(s, 0);
        l[i] = m + s;
        r[i] = m - s;
      }
    }
  },
  warm: class {
    constructor() {
      this.dc = new Band().tune('lc', 12);
    }
    set(p) {
      this.d = toAmp((p.drive / 100) * 24);
      this.n = this.d / Math.tanh(this.d * 0.5) / 2 / this.d;
      this.mix = p.mix / 100;
    }
    run(l, r, n) {
      for (const [c, x] of [l, r].entries())
        for (let i = 0; i < n; i++) {
          const v = x[i],
            y = this.dc.one(Math.tanh((v + 0.06 * v * v) * this.d) * this.n, c);
          x[i] = v * (1 - this.mix) + y * this.mix;
        }
    }
  },
};
class Chain {
  constructor() {
    this.l = [];
  }
  set(list) {
    const old = new Map(this.l.map(x => [x.id, x]));
    this.l = list.map(({ id, type, p }) => {
      const o = old.get(id);
      const e = o?.type === type ? o : { id, type, fx: new FX[type]() };
      e.fx.set(p);
      return e;
    });
  }
  run(l, r, n) {
    for (const e of this.l) e.fx.run(l, r, n);
    for (let i = 0; i < n; i++) if (!(Math.abs(l[i]) < 64) || !(Math.abs(r[i]) < 64)) l[i] = r[i] = 0;
  }
}
// Loudness by ITU-R BS.1770: momentary (0.4 s), short-term (3 s), integrated with gating, range, and true peak
class Loud {
  constructor() {
    this.k = [new Band(), new Band()];
    Object.assign(this.k[0], { b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 });
    Object.assign(this.k[1], { b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 });
    this.reset();
  }
  reset() {
    this.s = [];
    this.m = [];
    this.e = this.n = this.tp = this.lr = this.ll = this.rr = 0;
    this.h = [new Float32Array(12), new Float32Array(12)];
  }
  // returns a reading every 0.1 s
  run(l, r, n) {
    let out = null;
    for (let i = 0; i < n; i++) {
      for (const [c, x] of [l, r].entries()) {
        const v = x[i],
          y = this.k[1].one(this.k[0].one(v, c), c),
          h = this.h[c];
        this.e += y * y;
        h.copyWithin(0, 1);
        h[11] = v;
        if (Math.abs(v) > this.tp) this.tp = Math.abs(v);
        if (Math.abs(v) + Math.abs(h[10]) > this.tp)
          for (let f = 0; f < 3; f++) {
            let q = 0;
            for (let k = 0; k < 12; k++) q += h[k] * SINC[f][k];
            if (Math.abs(q) > this.tp) this.tp = Math.abs(q);
          }
      }
      this.lr += l[i] * r[i];
      this.ll += l[i] * l[i];
      this.rr += r[i] * r[i];
      if (++this.n < RATE / 10) continue;
      this.s.push(this.e / this.n);
      if (this.s.length > 30) this.s.shift();
      const L = v => -0.691 + 10 * Math.log10(v + 1e-12),
        avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1),
        M = avg(this.s.slice(-4));
      if (this.s.length >= 4 && L(M) > -70) this.m.push(M);
      const rel = L(avg(this.m)) - 10,
        g = this.m.filter(v => L(v) > rel),
        q = g.map(L).sort((a, b) => a - b);
      out = {
        m: L(M),
        s: L(avg(this.s)),
        i: this.m.length ? L(avg(g)) : -Infinity,
        range: q.length > 20 ? q[Math.floor(q.length * 0.95)] - q[Math.floor(q.length * 0.1)] : 0,
        tp: toDb(this.tp),
        cor: this.lr / Math.sqrt(this.ll * this.rr || 1),
      };
      this.lr = this.ll = this.rr = this.e = this.n = 0;
    }
    return out;
  }
}
const SINC = [0.25, 0.5, 0.75].map(f =>
  Array.from({ length: 12 }, (_, k) => {
    const t = k - 5 - f;
    return (Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / 6.5));
  }),
);
if (typeof registerProcessor === 'function') {
  registerProcessor(
    'latent-chain',
    class extends AudioWorkletProcessor {
      constructor({ processorOptions: o }) {
        super();
        this.c = new Chain();
        this.c.set(o.list);
        this.live = o.live;
        this.t = this.quiet = 0;
        this.port.onmessage = e => (e.data === 'end' ? (this.dead = true) : this.c.set(e.data));
      }
      process([x], [y]) {
        if (this.dead) return false;
        const n = y[0].length;
        if (x.length) {
          y[0].set(x[0]);
          y[1].set(x[1] || x[0]);
          this.quiet = 0;
        } else if ((this.quiet += n) > RATE * 12) return true; // tails are over
        this.c.run(y[0], y[1], n);
        if (this.live && (this.t += n) > RATE / 20) {
          this.t = 0;
          this.port.postMessage(this.c.l.map(e => [e.id, e.fx.gr || 0]));
        }
        return true;
      }
    },
  );
  registerProcessor(
    'latent-loud',
    class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.l = new Loud();
        this.port.onmessage = e => (e.data === 'end' ? (this.dead = true) : this.l.reset());
      }
      process([x]) {
        if (this.dead) return false;
        if (!x.length) return true;
        const r = this.l.run(x[0], x[1] || x[0], x[0].length);
        if (r) this.port.postMessage(r);
        return true;
      }
    },
  );
}
