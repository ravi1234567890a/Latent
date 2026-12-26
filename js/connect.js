// Optional connections: cloud sync, shared albums, describing an edit, and generative fill with the user's own key.
import { app, engine, commit, renderCanvas, prepare, batch, refreshThumb } from './core.js';
import { D, refresh, setBusy, draw } from './stage.js';
import { lib, on, emit, dbPut, dbGet, saveKV, fileBlob } from './store.js';
import { SLIDER, complete, defaults, maskDefaults } from './params.js';
import { build } from './panels.js';
import { refreshLib } from './library.js';
import { emptyState, h, btn, tbtn, toast, dialog, job, clone, uid, canvas, toBlob, clamp, debounce, confirmDlg } from './util.js';
import { describeLocal } from './describe-local.js';
import { localPanel } from './local-panel.js';
import * as Local from './local-ai.js';

const use = (n, ms = 20000) =>
  window.claude?.use
    ? Promise.race([window.claude.use(n), new Promise((r) => setTimeout(() => r(null), ms))]).catch(() => null)
    : Promise.resolve(null);
export const hosted = () => !!window.claude?.use;

// ---------- cloud sync: private to the signed-in person ----------
let cl = null,
  pulling = false;
const st = { state: 'off', msg: '' };
const say = (s, m = '') => {
  st.state = s;
  st.msg = m;
  emit('cloud', st);
};
async function conn() {
  if (cl) return cl;
  const [db, assets, user] = await Promise.all([use('db'), use('assets'), use('user')]);
  const id = await user?.id?.();
  if (!db || !id) return null;
  return (cl = {
    db,
    assets,
    id,
    photos: db.collection(`data/users/${id}/lists/photos`),
    meta: db.collection(`data/users/${id}/lists/meta`),
  });
}
const KEEP = [
  'id',
  'name',
  'title',
  'caption',
  'file',
  'kind',
  'w',
  'h',
  'size',
  'added',
  'taken',
  'exif',
  'rating',
  'flag',
  'label',
  'keywords',
  'copyright',
  'artist',
  'gps',
  'folder',
  'stack',
  'cover',
  'copy',
  'tags',
  'colors',
  'sharp',
  'sat',
  'phash',
  'matched',
  'rv',
  'touched',
  'src',
  'thumb',
  'attr',
  'cloud',
  'cloudThumb',
  'cloudPreview',
  'mod',
  'p',
];
const slim = (r) => {
  const o = {};
  for (const k of KEEP) if (r[k] !== undefined) o[k] = r[k];
  if (r.faces) o.faces = r.faces.map(({ emb, ...f }) => ({ ...f, has: !!emb }));
  return JSON.parse(JSON.stringify(o));
};
async function upload(c, r) {
  if (r.src || !c.assets) return;
  if (!r.cloud) {
    const b = await fileBlob(r);
    const direct = /^image\/(jpeg|png|webp|gif)$/.test(b.type) && b.size < 30e6;
    const u = await c.assets.upload(direct ? b : await toBlob(await renderCanvas(r, 3200, { p: defaults() }), 'image/jpeg', 0.92));
    r.cloud = u.id;
    r.cloudPreview = !direct;
    for (const x of lib.photos.values())
      if (x.file === r.file) {
        x.cloud = u.id;
        x.cloudPreview = !direct;
      }
  }
  const t = await dbGet('thumbs', r.id);
  if (t && r.cloudTv !== r.tv) {
    const u = await c.assets.upload(new Blob([t], { type: 'image/jpeg' }));
    if (r.cloudThumb) c.assets.delete(r.cloudThumb.split('/').pop()).catch(() => {});
    r.cloudThumb = '/_blob/' + u.id;
    r.cloudTv = r.tv;
  }
}
const pushed = new Map();
async function push(r) {
  const c = await conn();
  if (!c) return;
  await upload(c, r);
  await c.photos.doc(r.id).set(slim(r));
  pushed.set(r.id, r.mod);
  await dbPut('photos', r.id, clone(r));
}
async function pull() {
  const c = await conn();
  if (!c) return say('unavailable', 'Cloud sync works when you open the app signed in to Claude.');
  say('busy', 'Checking');
  const snap = await c.photos.get();
  const seen = new Set();
  let got = 0;
  pulling = true;
  for (const d of snap.docs) {
    const x = clone(d.data()),
      l = lib.photos.get(d.id);
    seen.add(d.id);
    if (x.del) {
      if (l && (l.mod || 0) < x.mod) lib.photos.delete(d.id);
      continue;
    }
    pushed.set(d.id, x.mod);
    if (!l || (l.mod || 0) < (x.mod || 0)) {
      const f = l?.faces;
      const rec = { ...x, p: complete(x.p), faces: f || x.faces?.map((q) => ({ ...q })) };
      if (l) {
        Object.assign(l, rec);
        refreshThumb(l);
      } else {
        lib.photos.set(d.id, rec);
        got++;
      }
      await dbPut('photos', d.id, clone(lib.photos.get(d.id)));
      if (app.cur?.id === d.id) emit('recipe', l);
    }
  }
  const m = await c.meta.doc('catalog').get();
  if (m.exists) {
    const v = clone(m.data());
    if ((v.mod || 0) > (lib.settings.catMod || 0)) {
      for (const k of ['albums', 'presets', 'folders'])
        if (v[k]) {
          lib[k] = v[k];
          saveKV(k);
        }
      if (v.labels) lib.settings.labels = v.labels;
      lib.settings.catMod = v.mod;
      saveKV('settings');
    }
  }
  pulling = false;
  if (got) refreshLib();
  return seen;
}
export async function syncNow(first) {
  try {
    const seen = await pull();
    if (!seen) return false;
    const todo = [...lib.photos.values()].filter((r) => !(r.src && r.mod === 1) && pushed.get(r.id) !== r.mod);
    if (todo.length) {
      say('busy', `Uploading ${todo.length}`);
      if (first || todo.length > 5) await batch('Uploading', todo, push);
      else for (const r of todo) await push(r);
    }
    await pushMeta();
    say('on', 'Synced ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    return true;
  } catch (e) {
    pulling = false;
    say('error', e.message || String(e));
    return false;
  }
}
async function pushMeta() {
  const c = await conn();
  if (!c || (!lib.settings.metaDirty && lib.settings.catMod)) return;
  const mod = Date.now();
  await c.meta
    .doc('catalog')
    .set(JSON.parse(JSON.stringify({ albums: lib.albums, presets: lib.presets, folders: lib.folders, labels: lib.settings.labels, mod })));
  lib.settings.catMod = mod;
  lib.settings.metaDirty = false;
  saveKV('settings');
}
const soon = debounce(() => {
  if (lib.settings.sync) syncNow();
}, 6000);
on((t, d) => {
  if (!lib.settings.sync || pulling) return;
  if (t === 'saved' || t === 'list') soon();
  if (t === 'removed')
    conn().then(async (c) => {
      for (const id of d)
        await c?.photos
          .doc(id)
          .set({ del: true, mod: Date.now() })
          .catch(() => {});
    });
});
export const markMeta = () => {
  lib.settings.metaDirty = true;
  if (lib.settings.sync) soon();
};
export function startSync() {
  if (lib.settings.sync) syncNow();
}
export function cloudPanel() {
  const msg = h('p.hint'),
    b = h('div.row');
  const f = () => {
    msg.textContent = lib.settings.sync ? st.msg || 'On' : 'Off. Your photos stay in this browser only.';
    b.replaceChildren(
      ...[
        lib.settings.sync
          ? tbtn('Sync now', () => syncNow(), '', 'refresh-cw')
          : tbtn(
              'Turn on',
              async () => {
                if (!hosted()) return toast('Cloud sync needs the hosted version of the app.');
                lib.settings.sync = true;
                lib.settings.metaDirty = true;
                saveKV('settings');
                f();
                if (!(await syncNow(true))) {
                  if (st.state === 'unavailable') {
                    lib.settings.sync = false;
                    saveKV('settings');
                  }
                }
                f();
              },
              '.pri',
              'cloud-upload',
            ),
        lib.settings.sync &&
          tbtn('Turn off', () => {
            lib.settings.sync = false;
            saveKV('settings');
            say('off');
            f();
          }),
      ].filter(Boolean),
    );
  };
  f();
  const off = on((t) => {
    if (!msg.isConnected) return off();
    if (t === 'cloud') f();
  });
  return [
    h(
      'p',
      'Keeps photos, edits, albums and presets the same on every device where you open this app. JPEG, PNG and WebP originals up to 30 MB are stored as they are. RAW, HEIC and TIFF files are stored as large JPEG previews, so keep those originals yourself.',
    ),
    msg,
    b,
  ];
}

// ---------- shared albums ----------
export async function shareAlbum(a) {
  const c = await conn();
  if (!c?.assets) return toast('Sharing albums needs the hosted version of the app, opened by its owner.');
  const rs = a.ids.map((i) => lib.photos.get(i)).filter(Boolean);
  if (!rs.length) return toast('This album is empty.');
  if (
    !(await confirmDlg(
      `Share "${a.name}"?`,
      `${rs.length} photo${rs.length > 1 ? 's' : ''} will be visible to everyone who can open this app. Right now that is only you, until you share the app itself.`,
      'Share',
    ))
  )
    return;
  const items = [];
  const each = async (r) => {
    const x = await renderCanvas(r, 2048),
      u = await c.assets.upload(await toBlob(x, 'image/jpeg', 0.88));
    items.push({ id: u.id, w: x.width, h: x.height, title: r.title || '' });
  };
  await batch('Sharing', rs, each, async (res) => {
    if (res.stopped || !items.length) return;
    await c.db.collection('albums').doc(a.id).set({ name: a.name, items, at: Date.now() });
    toast('Shared. Use Share at the top of the page to send people the link.', 7000);
  });
}
export async function sharedView(root) {
  const back = btn('arrow-left', 'Back to library', () => emit('view', 'library')),
    b = h('div.shal', h('p.hint.loading', 'Loading'));
  root.replaceChildren(h('div.vh', back, h('b', 'Shared albums')), b);
  const c = await conn();
  if (!c) {
    b.replaceChildren(emptyState('share', 'Sharing needs the hosted app', 'Shared albums appear here in the hosted version of the app.'));
    return;
  }
  try {
    const s = await c.db.collection('albums').get();
    b.replaceChildren(
      ...(s.docs.length
        ? s.docs.map((d) => {
            const v = d.data();
            return h(
              'section',
              h(
                'div.hd',
                h('h3', v.name),
                btn('trash-2', 'Stop sharing', async () => {
                  if (!(await confirmDlg('Stop sharing?', `"${v.name}" will no longer be visible to others.`, 'Stop'))) return;
                  for (const i of v.items) await c.assets?.delete(i.id).catch(() => {});
                  await c.db.collection('albums').doc(d.id).delete();
                  sharedView(root);
                }),
              ),
              h(
                'div.shg',
                v.items.map((i) =>
                  h(
                    'a',
                    { href: '/_blob/' + i.id, target: '_blank', rel: 'noopener', style: { '--r': i.w / i.h } },
                    h('img', { src: '/_blob/' + i.id, alt: i.title, loading: 'lazy' }),
                  ),
                ),
              ),
            );
          })
        : [emptyState('share', 'Nothing shared yet', "Open an album's menu and choose Share album.")]),
    );
  } catch (e) {
    b.replaceChildren(emptyState('triangle-alert', 'Shared albums could not load', e.message, tbtn('Try again', () => sharedView(root))));
  }
}

// ---------- keys ----------
export const AIK = () => {
  try {
    return JSON.parse(localStorage.getItem('latent-ai') || '{}');
  } catch {
    return {};
  }
};
const setK = (o) => localStorage.setItem('latent-ai', JSON.stringify(o));
const PROV = {
  google: {
    n: 'Google Gemini',
    text: 'gemini-3.1-flash-image',
    image: 'gemini-3.1-flash-image',
    does: 'Describes edits and does generative fill.',
  },
  openai: {
    n: 'OpenAI',
    text: '',
    image: 'gpt-image-2.5-sunburst',
    does: 'Does generative fill. Describing edits needs a text model name.',
  },
  anthropic: { n: 'Anthropic Claude', text: 'claude-opus-5-6', image: '', does: 'Describes edits. It does not make images.' },
};
export function keyPanel() {
  const k = AIK(),
    box = h('div');
  const f = () => {
    const p = PROV[k.p];
    box.replaceChildren(
      ...[
        h(
          'label.fl',
          'Provider',
          h(
            'select',
            {
              onchange: (e) => {
                k.p = e.target.value;
                k.text = PROV[k.p]?.text;
                k.image = PROV[k.p]?.image;
                setK(k);
                f();
              },
            },
            h('option', { value: '' }, 'None'),
            Object.entries(PROV).map(([i, q]) => h('option', { value: i, selected: k.p === i }, q.n)),
          ),
        ),
        p && h('p.hint', p.does),
        p &&
          h(
            'label.fl',
            'API key',
            h('input', {
              type: 'password',
              value: k.key || '',
              autocomplete: 'off',
              onchange: (e) => {
                k.key = e.target.value.trim();
                setK(k);
              },
            }),
          ),
        p &&
          h(
            'label.fl',
            'Text model',
            h('input', {
              type: 'text',
              value: k.text || '',
              onchange: (e) => {
                k.text = e.target.value.trim();
                setK(k);
              },
            }),
          ),
        p &&
          p.image &&
          h(
            'label.fl',
            'Image model',
            h('input', {
              type: 'text',
              value: k.image || '',
              onchange: (e) => {
                k.image = e.target.value.trim();
                setK(k);
              },
            }),
          ),
        p &&
          tbtn(
            'Forget key',
            () => {
              localStorage.removeItem('latent-ai');
              for (const x in k) delete k[x];
              f();
            },
            '',
            'trash-2',
          ),
      ].filter(Boolean),
    );
  };
  f();
  return [
    h(
      'p',
      'Masks, removal, denoise, lens blur, enlarging, captions and describing an edit all run on your own device for free. Nothing below is needed for them.',
    ),
    ...localPanel(),
    h('h3', 'Paid AI, only as a fallback'),
    h('p.hint', 'Your key is used only when nothing on your device or computer can do the job. It stays in this browser and goes only to the provider you pick.'),
    hosted() && h('p.warn', 'This hosted page cannot contact outside services, so a key only works in a copy of the app on ordinary web hosting.'),
    box,
  ];
}
const b64 = (b) =>
  new Promise((r) => {
    const f = new FileReader();
    f.onload = () => r(f.result.split(',')[1]);
    f.readAsDataURL(b);
  });
async function api(url, headers, body) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers, body });
  } catch {
    throw new Error(
      hosted()
        ? 'This hosted page cannot contact outside AI services. The key works in a copy on ordinary web hosting.'
        : 'Could not reach the AI service. Check your connection.',
    );
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `The AI service answered with error ${r.status}.`);
  return j;
}
async function askKey(prompt, img) {
  const k = AIK(),
    d = await b64(img);
  if (!k.key || !k.text) throw new Error('Add an API key and a text model in Settings.');
  if (k.p === 'google') {
    const j = await api(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(k.text)}:generateContent`,
      { 'content-type': 'application/json', 'x-goog-api-key': k.key },
      JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: d } }] }] }),
    );
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  }
  if (k.p === 'openai') {
    const j = await api(
      'https://api.openai.com/v1/responses',
      { 'content-type': 'application/json', authorization: 'Bearer ' + k.key },
      JSON.stringify({
        model: k.text,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_text', text: prompt },
              { type: 'input_image', image_url: 'data:image/jpeg;base64,' + d },
            ],
          },
        ],
      }),
    );
    return (j.output || [])
      .flatMap((o) => o.content || [])
      .map((c) => c.text || '')
      .join('');
  }
  const j = await api(
    'https://api.anthropic.com/v1/messages',
    {
      'content-type': 'application/json',
      'x-api-key': k.key,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    JSON.stringify({
      model: k.text,
      max_tokens: 16000,
      fallbacks: 'default',
      output_config: { effort: 'low' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    }),
  );
  if (j.stop_reason === 'refusal') throw new Error('The model declined this request.');
  return (j.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('');
}

// ---------- describe an edit ----------
const dataURL = async (b) => `data:${b.type};base64,${await b64(b)}`;
// A half-gigabyte model cannot handle forty sliders, so it picks from a short list in steps of -2..2.
const SMALL = {
  exposure: 0.4, contrast: 18, highlights: 25, shadows: 25, temp: 18, tint: 10, saturation: 15, vibrance: 18,
  clarity: 12, dehaze: 12, grain: 18, vig: 18,
};
const smallPrompt = (q) => [
  {
    role: 'system',
    content: `You turn a photo editing request into JSON. Keys you may use: ${Object.keys(SMALL).join(', ')}. Each value is -2, -1, 1 or 2. exposure is brightness. temp is warmth (negative is bluer). vig negative darkens the corners. Answer with JSON only.`,
  },
  { role: 'user', content: 'a cold winter morning' },
  { role: 'assistant', content: '{"temp":-2,"exposure":1,"contrast":-1}' },
  { role: 'user', content: 'like an old horror film' },
  { role: 'assistant', content: '{"saturation":-2,"contrast":2,"grain":2,"vig":-2,"exposure":-1}' },
  { role: 'user', content: q },
];
function fromSmall(text, p) {
  const o = Local.readJSON(text),
    set = {};
  for (const [k, v] of Object.entries(o || {}))
    if (SMALL[k] && SLIDER[k] && isFinite(v) && +v)
      set[k] = clamp((p[k] ?? SLIDER[k].def) + clamp(+v, -2, 2) * SMALL[k], SLIDER[k].min, SLIDER[k].max);
  return Object.keys(set).length ? { say: 'Adjusted to match.', set, areas: [] } : null;
}
const KEYS = () =>
  Object.values(SLIDER)
    .filter((s) => !/^(gX|gY|gProj|dist|lvig|caR|caB|cSh|cR|cG|cB|bw)/.test(s.key))
    .map((s) => `${s.key} (${s.label}) ${s.min}..${s.max}`)
    .join('; ');
const AREAS = [
  'subject',
  'background',
  'sky',
  'water',
  'plants',
  'mountain',
  'building',
  'ground',
  'person',
  'face',
  'hair',
  'eyes',
  'teeth',
  'lips',
  'clothes',
];
export function assistant() {
  const rec = D.rec;
  if (!rec) return;
  const log = h('div.chat'),
    t = h('textarea', {
      rows: 2,
      placeholder: 'Make it feel like early morning, and lift her face a little',
      'aria-label': 'Describe the edit',
    });
  const EX = [
    'Make it look like golden hour',
    'Moody and cinematic, keep skin natural',
    'Fix the exposure and make the sky more dramatic',
    'Give it a clean, bright magazine look',
  ];
  const add = (c, m) => {
    const e = h('div.msg.' + c, m);
    log.append(e);
    log.scrollTop = 1e9;
    return e;
  };
  const send = async (q) => {
    if (!q.trim()) return;
    t.value = '';
    add('me', q);
    const w = add('ai', 'Looking at the photo');
    const base = clone(rec.p);
    try {
      const photo = async () => toBlob(await renderCanvas(rec, 1024), 'image/jpeg', 0.85);
      const cur = Object.fromEntries(
        Object.keys(SLIDER)
          .filter((k) => rec.p[k] !== SLIDER[k].def)
          .map((k) => [k, rec.p[k]]),
      );
      const prompt = `You are a photo editor adjusting a photo with sliders. The photo as it looks now is attached.\nRequest: ${JSON.stringify(q)}\nSliders (key, name, range; 0 is neutral unless noted): ${KEYS()}.\nhue0-7, sat0-7, lum0-7 are red, orange, yellow, green, aqua, blue, purple, magenta. gsH/gsS, gmH/gmS, ghH/ghS are shadow, midtone and highlight tint hue in degrees and strength.\nCurrent non-neutral values: ${JSON.stringify(cur)}\nLocal areas you may adjust separately: ${AREAS.join(', ')}.\nReply with only JSON: {"say": one or two plain sentences on what you changed, "set": {key: final value}, "areas": [{"area": name, "set": {key: value}}]}. Give final values, not differences. Prefer restraint. Use "areas" only when the request or photo needs it. If the request is not possible with sliders, explain in "say" and leave "set" empty.`;
      let j = null,
        by = '';
      const local = () => describeLocal(q, rec.p, D.rec === rec ? D.s : null);
      const understood = (x) => x && (Object.keys(x.set || {}).length || x.areas?.length);
      // 1. A model on their own computer, which can look at the photo.
      if (Local.computerReady()) {
        w.textContent = 'Asking the model on your computer';
        try {
          const url = await dataURL(await photo()),
            r = await Local.askComputer(prompt, url);
          j = Local.readJSON(r.text);
          if (understood(j)) by = r.saw ? 'Done on your computer.' : 'Done on your computer, without seeing the photo.';
          else j = null;
        } catch (e) {
          add('ai', e.message + ' Using the built-in words instead.');
          log.append(w);
        }
      }
      // 2. The built-in word list: instant and predictable.
      let rules = null;
      if (!j) {
        rules = local();
        if (understood(rules)) j = rules;
      }
      // 3. The small model in the browser, for wording the list does not know.
      if (!j && Local.browserReady()) {
        w.textContent = 'Thinking on this device';
        try {
          j = fromSmall(await Local.askBrowser(smallPrompt(q), 200), rec.p);
          if (j) by = 'Worked out by the model in your browser.';
        } catch (e) {
          console.warn(e);
        }
      }
      // 4. Paid AI, only when nothing on the device understood: their key, or their Claude account on the hosted page.
      if (!j) {
        const k = AIK();
        let out = null;
        if (k.key && k.text && !hosted()) {
          w.textContent = 'Asking your AI provider';
          out = await askKey(prompt, await photo());
          by = 'Done with your API key, because nothing on this device understood the request.';
        } else {
          const smp = await use('sample', 8000);
          if (smp) {
            const lim = await smp.limits?.().catch(() => null);
            out = await smp(prompt, { ...(lim?.images ? { images: [await photo()] } : {}), cache: false })
              .then((r) => r.text)
              .catch((e) => {
                if (e.code === 'not_granted') return null;
                throw e;
              });
            if (out) by = 'Done with your Claude account, because nothing on this device understood the request.';
          }
        }
        if (out) {
          j = Local.readJSON(out);
          if (!j) throw new SyntaxError('unreadable');
        }
      }
      if (!j) j = rules;
      const put = (o, set) => {
        for (const [key, v] of Object.entries(set || {}))
          if (SLIDER[key] && isFinite(v)) o[key] = clamp(+v, SLIDER[key].min, SLIDER[key].max);
      };
      const p = clone(rec.p);
      if (j === rules && j.raw) Object.assign(p, j.raw);
      put(p, j.set);
      if (!Object.keys(j.set || {}).length && !j.areas?.length) {
        w.textContent = String(j.say);
        return;
      }
      for (const a of (j.areas || []).slice(0, 5)) {
        if (!AREAS.includes(a.area)) continue;
        const m = {
          id: uid(),
          name: a.area[0].toUpperCase() + a.area.slice(1),
          on: true,
          opacity: 100,
          invert: a.area === 'background',
          blend: 'normal',
          feather: 0,
          edge: 0,
          comps: [{ type: a.area === 'background' ? 'subject' : a.area, op: 'add' }],
          p: maskDefaults(),
        };
        put(m.p, a.set);
        p.masks.push(m);
      }
      rec.p = complete(p);
      if (D.rec === rec) {
        build();
        await refresh();
      }
      await commit(rec, 'Described edit');
      w.replaceChildren(
        h('span', String(j.say || 'Done.') + (by ? ' ' + by : '')),
        tbtn(
          'Undo this',
          async () => {
            rec.p = base;
            await commit(rec, 'Undo described edit');
          },
          '',
          'undo-2',
        ),
      );
    } catch (e) {
      w.textContent =
        e.code === 'not_granted'
          ? 'You chose not to let the app ask Claude. You can still use every slider and preset.'
          : e instanceof SyntaxError
            ? 'The answer could not be read. Try saying it another way.'
            : e.message;
    }
  };
  t.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send(t.value);
    }
  };
  add('ai', 'Say what you want in your own words. Every change lands on the normal sliders, so you can adjust it after.');
  const d = dialog('Describe an edit', [
    log,
    h(
      'div.chips.scroll',
      EX.map((x) => h('button', { onclick: () => send(x) }, x)),
    ),
    h(
      'div.askb',
      t,
      btn('send', 'Send', () => send(t.value), '.pri'),
    ),
  ]);
  d.classList.add('side');
  t.focus();
}

// ---------- generative fill ----------
export async function generative({ pts, r }) {
  const k = AIK(),
    P = PROV[k.p],
    mine = Local.fillReady(),
    paid = !!(k.key && P?.image && !hosted());
  if (!mine && !paid)
    return dialog(
      'Generative fill needs an image model',
      [
        h(
          'p',
          'Making new picture content needs a large model. Run Stable Diffusion WebUI on your own computer for free, or add your own Google or OpenAI key, both in Settings.',
        ),
        hosted() && h('p.warn', 'This hosted page cannot contact either one, so it only works in a copy of the app on ordinary web hosting.'),
        h('p', 'Remove works right now, on this device, and rebuilds the area from the rest of the photo.'),
      ],
      [
        {
          label: 'Use Remove instead',
          primary: true,
          fn: async () => {
            D.rec.p.heals.push({ id: uid(), mode: 'remove', pts, r, feather: 40, opacity: 100 });
            setBusy('Removing');
            await refresh();
            setBusy('');
            commit(D.rec, 'Remove');
            build();
          },
        },
        { label: 'Settings', fn: () => emit('settings', 'ai') },
      ],
    );
  const t = h('input', {
    type: 'text',
    placeholder: 'What should be there? Leave empty to just remove',
    'aria-label': 'What should be there',
  });
  dialog('Generative fill', [t, h('p.hint', mine ? 'Runs on your computer.' : `Sends this part of the photo to ${P.n} using your key.`)], [
    { label: 'Cancel' },
    {
      label: 'Generate',
      primary: true,
      fn: () => {
        run(t.value.trim());
      },
    },
  ]);
  t.focus();
  async function run(what, usePaid = !mine) {
    const rec = D.rec,
      s = D.s,
      E = engine(),
      L = Math.max(s.w, s.h),
      j = job('Generating');
    try {
      await prepare(s, rec.p);
      const xs = pts.map((p) => p[0] * s.w),
        ys = pts.map((p) => p[1] * s.h),
        R = r * L,
        cx = (Math.min(...xs) + Math.max(...xs)) / 2,
        cy = (Math.min(...ys) + Math.max(...ys)) / 2,
        S = Math.min(Math.min(s.w, s.h), Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.6 + R * 4, 1e9),
        x0 = clamp(cx - S / 2, 0, s.w - S),
        y0 = clamp(cy - S / 2, 0, s.h - S),
        N = 1024,
        im = E.pixels(s, { ...defaults(), lensOn: false }, N, N, { view: [x0 / s.w, y0 / s.h, S / s.w, S / s.h] }),
        c = canvas(N, N),
        x = c.getContext('2d');
      x.putImageData(im, 0, 0);
      const stroke = (y, st, w) => {
        y.strokeStyle = st;
        y.lineCap = y.lineJoin = 'round';
        y.lineWidth = w;
        y.beginPath();
        pts.forEach((_, i) =>
          i ? y.lineTo(((xs[i] - x0) / S) * N, ((ys[i] - y0) / S) * N) : y.moveTo(((xs[i] - x0) / S) * N, ((ys[i] - y0) / S) * N),
        );
        if (pts.length === 1) y.lineTo(((xs[0] - x0) / S) * N + 0.1, ((ys[0] - y0) / S) * N);
        y.stroke();
      };
      const w = (R / S) * N * 2;
      let out;
      const want = what ? `Fill it with: ${what}.` : 'Remove what is there and continue the background naturally.';
      if (!usePaid) {
        const m = canvas(N, N),
          y = m.getContext('2d');
        y.fillStyle = '#000';
        y.fillRect(0, 0, N, N);
        stroke(y, '#fff', w * 1.1);
        out = await Local.localFill({ image: c.toDataURL('image/png'), mask: m.toDataURL('image/png'), prompt: what, size: N });
      } else if (k.p === 'openai') {
        const m = canvas(N, N),
          y = m.getContext('2d');
        y.fillRect(0, 0, N, N);
        y.globalCompositeOperation = 'destination-out';
        stroke(y, '#000', w * 1.1);
        const fd = new FormData();
        fd.append('model', k.image);
        fd.append('image', await toBlob(c, 'image/png'), 'image.png');
        fd.append('mask', await toBlob(m, 'image/png'), 'mask.png');
        fd.append(
          'prompt',
          `Edit only the transparent area of the mask. ${want} Match the light, grain and perspective. Keep everything else the same.`,
        );
        fd.append('size', '1024x1024');
        const q = await api('https://api.openai.com/v1/images/edits', { authorization: 'Bearer ' + k.key }, fd);
        out = q.data?.[0]?.b64_json;
      } else {
        stroke(x, '#ff00ff', w * 1.1);
        const q = await api(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(k.image)}:generateContent`,
          { 'content-type': 'application/json', 'x-goog-api-key': k.key },
          JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `The solid magenta area of this photo must be replaced. ${want} Match the light, grain and perspective. Return the whole photo at the same framing with everything else unchanged and no magenta left.`,
                  },
                  { inline_data: { mime_type: 'image/png', data: await b64(await toBlob(c, 'image/png')) } },
                ],
              },
            ],
          }),
        );
        const p = (q.candidates?.[0]?.content?.parts || []).find((z) => z.inline_data || z.inlineData);
        out = (p?.inline_data || p?.inlineData)?.data;
      }
      if (!out) throw new Error('The service returned no image. Try a different description.');
      const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(out), (q) => q.charCodeAt(0))])),
        o = canvas(N, N),
        z = o.getContext('2d', { willReadFrequently: true });
      z.filter = `blur(${Math.max(2, w * 0.06)}px)`;
      stroke(z, '#fff', w * 1.15);
      z.filter = 'none';
      z.globalCompositeOperation = 'source-in';
      z.drawImage(bm, 0, 0, N, N);
      const key = `${rec.file}:patch:${uid()}`;
      await dbPut('bitmaps', key, { data: z.getImageData(0, 0, N, N).data, w: N, h: N });
      rec.p.heals.push({ id: uid(), mode: 'patch', label: 'Generated', key, box: [x0 / s.w, y0 / s.h, S / s.w, S / s.h], opacity: 100 });
      await refresh();
      await commit(rec, 'Generative fill');
      build();
      draw();
    } catch (e) {
      // Never send the photo to a paid service without being asked.
      if (!usePaid && paid) {
        j.done();
        if (await confirmDlg('Use your API key instead?', `${e.message} You can send this part of the photo to ${P.n}.`, 'Send it'))
          run(what, true);
        return;
      }
      toast(e.message, 7000);
    }
    j.done();
  }
}
