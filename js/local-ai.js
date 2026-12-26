// AI that runs on the person's own hardware. Used by the photo and video sides, so it imports nothing.
// Two places a model can run:
//   computer: a server they run themselves. Ollama, LM Studio or llama.cpp for words (OpenAI-style API),
//             Stable Diffusion WebUI (AUTOMATIC1111 or Forge) for generative fill.
//   browser:  a small language model downloaded once and run inside this tab (see llm-worker.js).
// Nothing here ever contacts a paid service.

const KEY = 'latent-local-ai';
export const BROWSER_MODEL = { id: 'onnx-community/Qwen2.5-0.5B-Instruct', name: 'Qwen 2.5 0.5B', size: 'about 500 MB' };
export const PRESET_URLS = [
  ['Ollama', 'http://localhost:11434/v1'],
  ['LM Studio', 'http://localhost:1234/v1'],
  ['llama.cpp', 'http://localhost:8080/v1'],
];
export const SD_URL = 'http://127.0.0.1:7860';

export function localCfg() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}
export function setLocalCfg(patch) {
  const c = { ...localCfg(), ...patch };
  for (const k in c) if (!c[k]) delete c[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {}
  return c;
}
// The copy hosted on Claude cannot reach any other address, including this computer.
export function sandboxed() {
  try {
    return !!(window.claude?.use || (window.parent !== window && window.parent.claude?.use));
  } catch {
    return false;
  }
}

const base = (u) =>
  String(u || '')
    .trim()
    .replace(/\/+$/, '');
export const onThisDevice = (u) => {
  try {
    const h = new URL(u).hostname;
    return /^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h.endsWith('.local');
  } catch {
    return false;
  }
};

async function call(url, body, ms = 180000) {
  let r;
  try {
    r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    throw new Error(
      e.name === 'TimeoutError'
        ? 'Your local AI server took too long to answer.'
        : 'Could not reach your local AI server. Check that it is running and allows this page (see Settings > AI).',
    );
  }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) {
    const e = new Error(j?.error?.message || j?.detail || j?.error || `Your local AI server answered with error ${r.status}.`);
    e.status = r.status;
    throw e;
  }
  return j;
}

// ---------- words: a server on their computer ----------
export async function listModels(url) {
  const j = await call(base(url) + '/models', null, 8000);
  return (j.data || []).map((m) => m.id).filter(Boolean);
}
export const computerReady = () => !sandboxed() && !!(localCfg().url && localCfg().model);
// image: a data: URL, or nothing. Models that cannot see pictures are asked again without it.
export async function askComputer(prompt, image) {
  const c = localCfg(),
    send = (content) =>
      call(base(c.url) + '/chat/completions', {
        model: c.model,
        messages: [{ role: 'user', content }],
        temperature: 0.2,
        max_tokens: 2000,
        stream: false,
      });
  let j,
    saw = !!image;
  try {
    j = await send(
      image
        ? [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: image } },
          ]
        : prompt,
    );
  } catch (e) {
    if (!image || !(e.status >= 400)) throw e;
    j = await send(prompt);
    saw = false;
  }
  // Reasoning models put their thinking first.
  const text = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  return { text, saw };
}

// ---------- generative fill: Stable Diffusion WebUI on their computer ----------
export const fillReady = () => !sandboxed() && !!localCfg().sdUrl;
export async function checkFill(url) {
  const j = await call(base(url) + '/sdapi/v1/sd-models', null, 8000);
  return (j || []).map((m) => m.model_name || m.title);
}
// image and mask: data: URLs of the same size. White in the mask is what gets replaced. Returns PNG base64.
export async function localFill({ image, mask, prompt, size }) {
  const j = await call(
    base(localCfg().sdUrl) + '/sdapi/v1/img2img',
    {
      init_images: [image],
      mask,
      prompt: prompt || 'clean empty background, seamless continuation of the surroundings, photograph',
      negative_prompt: 'text, watermark, frame, border, blurry, deformed' + (prompt ? '' : ', person, object'),
      denoising_strength: prompt ? 0.95 : 0.8,
      inpainting_fill: 1,
      inpaint_full_res: false,
      mask_blur: 6,
      steps: 30,
      cfg_scale: 7,
      width: size,
      height: size,
    },
    600000,
  );
  const out = j.images?.[0];
  if (!out) throw new Error('Your image server returned no picture.');
  return out.replace(/^data:[^,]*,/, '');
}

// ---------- words: a small model inside the browser ----------
export const browserReady = () => !sandboxed() && localCfg().browser === BROWSER_MODEL.id;
let worker = null,
  seq = 0;
const waiting = new Map();
function start() {
  if (worker) return worker;
  worker = new Worker(new URL('./llm-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id);
    if (!w) return;
    if (data.progress != null) return w.progress?.(data.progress);
    waiting.delete(data.id);
    data.error ? w.no(new Error(data.error)) : w.ok(data.text);
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.no(new Error(e.message || 'The model could not start in this browser.'));
    waiting.clear();
    worker.terminate();
    worker = null;
  };
  return worker;
}
const ask = (msg, progress) =>
  new Promise((ok, no) => {
    const id = ++seq;
    waiting.set(id, { ok, no, progress });
    start().postMessage({ id, model: BROWSER_MODEL.id, ...msg });
  });
// Downloads the model (kept by the browser afterwards). progress gets 0..1.
export async function loadBrowser(progress) {
  await ask({ type: 'load' }, progress);
  setLocalCfg({ browser: BROWSER_MODEL.id });
}
export const askBrowser = (messages, maxTokens = 300, progress) => ask({ type: 'ask', messages, maxTokens }, progress);
export function forgetBrowser() {
  worker?.terminate();
  worker = null;
  waiting.clear();
  setLocalCfg({ browser: '' });
  globalThis.caches?.delete('transformers-cache').catch(() => {});
}

// The first complete {...} in a model's answer, or null.
export function readJSON(text) {
  const t = String(text || ''),
    a = t.indexOf('{');
  if (a < 0) return null;
  for (let b = t.lastIndexOf('}'); b > a; b = t.lastIndexOf('}', b - 1)) {
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {}
  }
  return null;
}
