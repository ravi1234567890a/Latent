// On-device speech to text (NeMo Conformer CTC small, English) with word times. Nothing leaves the browser.
import * as ort from '../ai/ort.wasm.min.mjs';
import { bytes } from './base64.js';
const base = new URL('../ai/', import.meta.url).href;
ort.env.wasm.wasmPaths = base;
ort.env.wasm.numThreads = 1;
let S, tok;
async function load(say) {
  if (S) return;
  // Stored as gzip in base64 text: the hosted page only serves known file types and has a size limit.
  const size = 25282106;
  let got = 0;
  const r = await fetch(base + 'speech.json');
  if (!r.ok) throw new Error('Could not load the speech model.');
  const count = new TransformStream({
    transform(v, c) {
      got += v.length;
      say('Loading speech model', Math.min(1, got / size));
      c.enqueue(v);
    },
  });
  const packed = bytes(await new Response(r.body.pipeThrough(count)).json()),
    open = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip')),
    model = new Uint8Array(await new Response(open).arrayBuffer());
  tok = [];
  for (const l of (await (await fetch(base + 'speech-tokens.txt')).text()).split('\n')) {
    const i = l.lastIndexOf(' ');
    if (i > 0) tok[+l.slice(i + 1)] = l.slice(0, i);
  }
  S = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}
const N = 512,
  WL = 400,
  HS = 160,
  MB = 80;
const win = Float32Array.from({ length: WL }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WL - 1))) ** 0.85);
const mel = f => 1127 * Math.log(1 + f / 700);
const bank = (() => {
  const lo = mel(20),
    hi = mel(8000),
    d = (hi - lo) / (MB + 1),
    r = [];
  for (let b = 0; b < MB; b++) {
    const l = lo + b * d,
      c = l + d,
      h = c + d,
      w = [];
    for (let k = 0; k < N / 2; k++) {
      const m = mel((k * 16000) / N);
      if (m > l && m < h) w.push([k, m <= c ? (m - l) / (c - l) : (h - m) / (h - c)]);
    }
    r.push(w);
  }
  return r;
})();
const cs = Float32Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N)),
  sn = Float32Array.from({ length: N }, (_, i) => -Math.sin((2 * Math.PI * i) / N));
function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      const t = re[i];
      re[i] = re[j];
      re[j] = t;
    }
  }
  for (let l = 2; l <= N; l <<= 1) {
    const h = l >> 1,
      s = N / l;
    for (let i = 0; i < N; i += l)
      for (let k = 0; k < h; k++) {
        const w = k * s,
          x = re[i + k + h] * cs[w] - im[i + k + h] * sn[w],
          y = re[i + k + h] * sn[w] + im[i + k + h] * cs[w];
        re[i + k + h] = re[i + k] - x;
        im[i + k + h] = im[i + k] - y;
        re[i + k] += x;
        im[i + k] += y;
      }
  }
}
function feats(x) {
  const T = Math.floor((x.length + HS / 2) / HS),
    F = new Float32Array(MB * T),
    re = new Float32Array(N),
    im = new Float32Array(N),
    L = x.length;
  for (let t = 0; t < T; t++) {
    const st = HS * t + HS / 2 - WL / 2;
    re.fill(0);
    im.fill(0);
    let m = 0;
    for (let i = 0; i < WL; i++) {
      let k = st + i;
      while (k < 0 || k >= L) k = k < 0 ? -k - 1 : 2 * L - 1 - k;
      re[i] = x[k] * 32768;
      m += re[i] / WL;
    }
    for (let i = 0; i < WL; i++) re[i] -= m;
    for (let i = WL - 1; i > 0; i--) re[i] -= 0.97 * re[i - 1];
    re[0] -= 0.97 * re[0];
    for (let i = 0; i < WL; i++) re[i] *= win[i];
    fft(re, im);
    for (let b = 0; b < MB; b++) {
      let e = 0;
      for (const [k, w] of bank[b]) e += w * (re[k] * re[k] + im[k] * im[k]);
      F[b * T + t] = Math.log(Math.max(e, 1.19e-7));
    }
  }
  for (let b = 0; b < MB; b++) {
    let m = 0,
      s = 0;
    for (let t = 0; t < T; t++) m += F[b * T + t] / T;
    for (let t = 0; t < T; t++) s += (F[b * T + t] - m) ** 2 / T;
    s = Math.sqrt(s) + 1e-5;
    for (let t = 0; t < T; t++) F[b * T + t] = (F[b * T + t] - m) / s;
  }
  return [F, T];
}
function chunks(x) {
  // cut at quiet points, at most 18 s a piece, skipping silence
  const h = 320,
    n = Math.floor(x.length / h),
    e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < h; j++) s += x[i * h + j] ** 2;
    e[i] = 10 * Math.log10(s / h + 1e-10);
  }
  const so = [...e].sort((a, b) => a - b),
    nf = so[(n * 0.1) | 0] ?? -90,
    pk = so[(n * 0.95) | 0] ?? -20,
    th = Math.max(-62, Math.min(nf + 9, pk - 14));
  const out = [];
  let st = -1,
    sil = 0;
  for (let i = 0; i <= n; i++) {
    const v = i < n && e[i] > th;
    if (v) {
      if (st < 0) st = Math.max(0, i - 10);
      sil = 0;
    } else if (st >= 0) sil++;
    if (st >= 0 && (i === n || sil > 25)) {
      out.push([st, Math.min(n, i - sil + 12)]);
      st = -1;
      sil = 0;
    } else if (st >= 0 && i - st > 900) {
      let b = i,
        m = 1e9;
      for (let k = i - 250; k < i; k++)
        if (e[k] < m) {
          m = e[k];
          b = k;
        }
      out.push([st, b]);
      st = b;
      sil = 0;
    }
  }
  const mg = [];
  for (const c of out) {
    const l = mg[mg.length - 1];
    if (l && c[0] - l[1] < 20 && c[1] - l[0] < 750) l[1] = c[1];
    else mg.push([...c]);
  }
  return mg.filter(c => c[1] - c[0] > 8).map(c => [c[0] * h, c[1] * h]);
}
onmessage = async ({ data: d }) => {
  const say = (m, f) => postMessage({ id: d.id, say: m, f });
  try {
    await load(say);
    const x = d.x,
      words = [],
      cs = chunks(x);
    let n = 0;
    for (let [a, b] of cs) {
      while (a < b - 8000 && Math.abs(x[a]) < 2e-5) a++;
      while (b > a + 8000 && Math.abs(x[b - 1]) < 2e-5) b--;
      const [F, T] = feats(x.subarray(a, b)),
        r = await S.run({
          [S.inputNames[0]]: new ort.Tensor('float32', F, [1, MB, T]),
          [S.inputNames[1]]: new ort.Tensor('int64', BigInt64Array.from([BigInt(T)]), [1]),
        }),
        o = r[S.outputNames[0]],
        [, t, V] = o.dims,
        L = o.data,
        dt = (b - a) / 16000 / t;
      let pv = -1,
        cur = null;
      for (let i = 0; i < t; i++) {
        let m = 0;
        for (let v = 1; v < V; v++) if (L[i * V + v] > L[i * V + m]) m = v;
        const at = a / 16000 + i * dt;
        if (m !== V - 1 && m !== pv) {
          let s = tok[m];
          if (s && s !== '<unk>') {
            if (s[0] === '▁' || !cur) {
              if (cur?.w) words.push(cur);
              cur = { w: s.replace('▁', ''), s: at, e: at + dt * 2, c: 0, n: 0 };
            } else cur.w += s;
            cur.e = at + dt * 2;
            cur.c += Math.exp(L[i * V + m]);
            cur.n++;
          }
        }
        pv = m;
      }
      if (cur?.w) words.push(cur);
      say('Transcribing', ++n / cs.length);
    }
    for (let i = 0; i < words.length; i++) {
      const w = words[i],
        z = words[i + 1];
      w.c = +(w.c / Math.max(1, w.n)).toFixed(2);
      delete w.n;
      w.s = Math.max(0, w.s - 0.04);
      if (z && z.s - w.e < 0.35) w.e = Math.max(w.e, Math.min(z.s - 0.04, w.e + 0.3));
    }
    postMessage({ id: d.id, r: words });
  } catch (e) {
    postMessage({ id: d.id, e: String(e.message || e) });
  }
};
