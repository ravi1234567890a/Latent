// Settings > AI: the models that run on the person's own hardware.
import * as L from './local-ai.js';
import { h, tbtn, toast } from './util.js';

export function localPanel() {
  if (L.sandboxed())
    return [
      h('h3', 'Bigger models on your own hardware'),
      h(
        'p.warn',
        'This page hosted on Claude is not allowed to contact your computer or download models. Open the app from ordinary web hosting, or run it on your computer, to use them.',
      ),
    ];
  const out = [h('h3', 'In this browser (experimental)')];
  const browser = h('div');
  const drawBrowser = () => {
    const have = L.browserReady(),
      bar = h('p.hint');
    browser.replaceChildren(
      h(
        'p.hint',
        have
          ? `${L.BROWSER_MODEL.name} is set up. It helps with wording the built-in list does not know.`
          : `Download ${L.BROWSER_MODEL.name} (${L.BROWSER_MODEL.size}) to understand freer wording. It is kept by the browser and runs without a server. Use Wi-Fi; older phones may not have enough memory.`,
      ),
      have
        ? tbtn(
            'Remove the model',
            () => {
              L.forgetBrowser();
              drawBrowser();
            },
            '',
            'trash-2',
          )
        : tbtn(
            'Download model',
            async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              bar.textContent = 'Starting the download';
              try {
                await L.loadBrowser((x) => (bar.textContent = `Downloading ${Math.round(x * 100)}%`));
                drawBrowser();
              } catch (err) {
                bar.textContent = 'The model could not be set up: ' + err.message;
                b.disabled = false;
              }
            },
            '',
            'download',
          ),
      bar,
    );
  };
  drawBrowser();
  out.push(browser);

  const c = L.localCfg();
  const state = h('p.hint', { role: 'status' }),
    models = h('select', { 'aria-label': 'Model on your computer', onchange: () => L.setLocalCfg({ model: models.value }) });
  const fill = (list, sel) => models.replaceChildren(...list.map((m) => h('option', { value: m, selected: m === sel }, m)));
  fill(c.model ? [c.model] : [], c.model);
  const url = h('input', {
    type: 'url',
    value: c.url || '',
    placeholder: L.PRESET_URLS[0][1],
    'aria-label': 'Address of your model server',
  });
  const connect = async () => {
    const u = url.value.trim() || L.PRESET_URLS[0][1];
    url.value = u;
    if (!L.onThisDevice(u)) return (state.textContent = 'Use an address on your own computer or home network.');
    state.textContent = 'Looking';
    try {
      const list = await L.listModels(u);
      if (!list.length) throw new Error('The server is running but has no models yet.');
      const sel = list.includes(L.localCfg().model)
        ? L.localCfg().model
        : list.find((m) => /vl|vision|llava|gemma|moondream/i.test(m)) || list[0];
      fill(list, sel);
      L.setLocalCfg({ url: u, model: sel });
      state.textContent = `Connected. ${list.length} model${list.length > 1 ? 's' : ''} found. A model that can see pictures gives the best results.`;
    } catch (e) {
      state.textContent = e.message;
    }
  };
  const sd = h('input', { type: 'url', value: c.sdUrl || '', placeholder: L.SD_URL, 'aria-label': 'Address of your image server' });
  const sdState = h('p.hint', { role: 'status' });
  const connectSd = async () => {
    const u = sd.value.trim() || L.SD_URL;
    sd.value = u;
    if (!L.onThisDevice(u)) return (sdState.textContent = 'Use an address on your own computer or home network.');
    sdState.textContent = 'Looking';
    try {
      const list = await L.checkFill(u);
      L.setLocalCfg({ sdUrl: u });
      sdState.textContent = `Connected${list[0] ? ' to ' + list[0] : ''}. An inpainting model gives the cleanest fills.`;
    } catch (e) {
      sdState.textContent = e.message;
    }
  };
  out.push(
    h('h3', 'On your computer'),
    h('p.hint', 'A larger model for describing photo and video edits, through Ollama, LM Studio or llama.cpp.'),
    h('label.fl', 'Server address', url),
    h(
      'div.row',
      L.PRESET_URLS.map(([n, u]) =>
        tbtn(n, () => {
          url.value = u;
          connect();
        }),
      ),
    ),
    h(
      'div.row',
      tbtn('Connect', connect, '', 'check'),
      tbtn('Disconnect', () => {
        L.setLocalCfg({ url: '', model: '' });
        url.value = '';
        fill([]);
        state.textContent = 'Disconnected.';
      }),
    ),
    h('label.fl', 'Model', models),
    state,
    h('p.hint', `For Ollama, start it with OLLAMA_ORIGINS=${location.origin} unless this page is already on localhost.`),
    h('p.hint', 'Generative fill, through Stable Diffusion WebUI (AUTOMATIC1111 or Forge).'),
    h('label.fl', 'Image server address', sd),
    h(
      'div.row',
      tbtn('Connect image server', connectSd, '', 'check'),
      tbtn('Disconnect image server', () => {
        L.setLocalCfg({ sdUrl: '' });
        sd.value = '';
        sdState.textContent = 'Disconnected.';
      }),
    ),
    sdState,
    h('p.hint', `Start it with --api --cors-allow-origins=${location.origin}`),
  );
  return out;
}
