// Runs the on-device models off the main thread. Nothing leaves the browser.
importScripts('../vendor/ort/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', location.href).href;
ort.env.logLevel = 'error';
const sessions = new Map();
async function load(name) {
  if (sessions.has(name)) {
    const s = sessions.get(name);
    sessions.delete(name);
    sessions.set(name, s);
    return s;
  }
  const r = await fetch(new URL(`../models/${name}.json`, location.href));
  if (!r.ok) throw new Error('Could not load the ' + name + ' model');
  const s = atob((await r.json()).data),
    u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  const p = await ort.InferenceSession.create(u, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  sessions.set(name, p);
  if (sessions.size > 3) {
    const k = sessions.keys().next().value,
      o = sessions.get(k);
    sessions.delete(k);
    await o.release();
  } // keep memory flat however many photos are masked
  return p;
}
let chain = Promise.resolve();
onmessage = (e) => {
  chain = chain.then(async () => {
    const { id, model, inputs, post } = e.data;
    try {
      const s = await load(model),
        f = {};
      s.inputNames.forEach((n, i) => (f[n] = new ort.Tensor('float32', inputs[i].data, inputs[i].dims)));
      const r = await s.run(f);
      let out = s.outputNames.map((n) => ({ data: r[n].data, dims: r[n].dims }));
      if (post === 'argmax') {
        // 150-class logits are large; reduce here
        const { data, dims } = out[0],
          K = dims[3],
          n = dims[1] * dims[2],
          cls = new Uint8Array(n),
          sky = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          let b = 0,
            v = -1e9,
            o = -1e9;
          for (let k = 0; k < K; k++) {
            const x = data[i * K + k];
            if (x > v) {
              v = x;
              b = k;
            }
            if (k !== 3 && x > o) o = x;
          }
          cls[i] = b;
          sky[i] = 1 / (1 + Math.exp(-(data[i * K + 3] - o) * 0.9));
        }
        out = [
          { data: cls, dims: [dims[1], dims[2]] },
          { data: sky, dims: [dims[1], dims[2]] },
        ];
      } else out = out.map((o) => ({ data: o.data.slice(), dims: o.dims }));
      postMessage(
        { id, out },
        out.map((o) => o.data.buffer),
      );
    } catch (err) {
      postMessage({ id, error: String(err.message || err) });
    }
  });
};
