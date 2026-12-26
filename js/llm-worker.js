// Runs the optional in-browser language model off the main thread.
// The library and the model are fetched only after the person asks for the download in Settings.
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
let loading = null;

function load(model, report) {
  return (loading ||= (async () => {
    const { pipeline } = await import(LIB);
    const files = new Map();
    const progress_callback = (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, [p.loaded, p.total]);
      let a = 0,
        b = 0;
      for (const [l, t] of files.values()) {
        a += l;
        b += t;
      }
      // Small files finish first and would read as done, so only count once the weights have started.
      if (b > 5e7) report(a / b);
    };
    const make = (device) => pipeline('text-generation', model, { device, dtype: 'q4', progress_callback });
    if (navigator.gpu && (await navigator.gpu.requestAdapter().catch(() => null)))
      try {
        return await make('webgpu');
      } catch (e) {
        console.warn('WebGPU failed, using the processor instead', e);
      }
    return make('wasm');
  })().catch((e) => {
    loading = null;
    throw e;
  }));
}

self.onmessage = async ({ data: { id, type, model, messages, maxTokens } }) => {
  try {
    const gen = await load(model, (progress) => self.postMessage({ id, progress }));
    let text = '';
    if (type === 'ask') {
      const out = await gen(messages, { max_new_tokens: maxTokens, do_sample: false });
      text = out[0].generated_text.at(-1).content;
    }
    self.postMessage({ id, text });
  } catch (e) {
    self.postMessage({ id, error: e?.message || String(e) });
  }
};
