// Runs the removal model off the main thread. The page hands over the model file, so it can show progress and cancel.
importScripts('../vendor/ort/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', location.href).href;
ort.env.logLevel = 'error';
let ready;
const N = 512;
onmessage = async ({ data: { id, model, rgb, hole } }) => {
  try {
    if (model) {
      ready = ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      await ready;
      return postMessage({ id });
    }
    const s = await ready,
      n = N * N,
      x = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const keep = hole[i] ? 0 : 1;
      x[i] = keep - 0.5;
      for (let c = 0; c < 3; c++) x[n * (c + 1) + i] = keep * (rgb[i * 3 + c] / 127.5 - 1);
    }
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 4, N, N]) }),
      d = r[s.outputNames[0]].data,
      o = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = Math.min(255, Math.max(0, d[n * c + i] + 0.5));
    postMessage({ id, out: o }, [o.buffer]);
  } catch (e) {
    postMessage({ id, error: String(e.message || e) });
  }
};
