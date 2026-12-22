// Removes things from a photo with an on-device model (MI-GAN), then puts back real texture from the rest of the photo.
import { clamp, job, toast } from './util.js';
import { dbGet, dbPut } from './store.js';
export const N = 512;
let ready = null, // the running model
  idle = 0,
  n = 0;
const wait = new Map();

async function fetchModel(j) {
  const r = await fetch(new URL('../models/erase.json', import.meta.url), { signal: j.signal });
  if (!r.ok) throw new Error('The removal model could not be downloaded');
  const total = 18815700, // the server may send it compressed, so its own length is no guide
    rd = r.body.getReader(),
    parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    j.set(Math.min(1, got / total), `Getting the removal model, ${Math.min(100, Math.round((got / total) * 100))}%`);
  }
  const s = atob(JSON.parse(await new Blob(parts).text()).data),
    u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
function stop(e) {
  ready?.then((w) => w.terminate()).catch(() => {});
  ready = null;
  for (const p of wait.values()) p[1](e || new Error('stopped'));
  wait.clear();
}
const send = (w, m, tr) =>
  new Promise((r, j) => {
    const id = ++n;
    wait.set(id, [r, j]);
    w.postMessage({ id, ...m }, tr);
  });
function start() {
  if (ready) return ready;
  const j = job('Getting the removal model');
  const p = (async () => {
    try {
      const model = await fetchModel(j);
      j.set(1, 'Starting the removal model');
      const w = new Worker(new URL('./erase-worker.js', import.meta.url));
      w.onmessage = ({ data: d }) => {
        const q = wait.get(d.id);
        wait.delete(d.id);
        d.error ? q?.[1](new Error(d.error)) : q?.[0](d.out);
      };
      w.onerror = (e) => {
        w.terminate();
        stop(new Error(e.message || 'out of memory'));
      };
      await send(w, { model }, [model.buffer]);
      return w;
    } finally {
      j.done();
    }
  })();
  ready = p;
  p.catch(() => ready === p && (ready = null));
  return p;
}
async function infer(rgb, hole) {
  const w = await start();
  clearTimeout(idle);
  try {
    return await send(w, { rgb, hole });
  } finally {
    idle = setTimeout(() => !wait.size && stop(), 60000); // give the memory back when nobody is removing anything
  }
}

// Squares that cover the hole. A compact hole gets one square with room around it. A long thin one (a wire, a path of
// footprints) gets several smaller ones, so each keeps its detail.
export function planTiles(hole, W, H) {
  let x0 = W,
    y0 = H,
    x1 = -1,
    y1 = -1,
    area = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (hole[y * W + x]) {
        area++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (!area) return [];
  const bw = x1 - x0 + 1,
    bh = y1 - y0 + 1,
    long = Math.max(bw, bh),
    whole = Math.max(N, long * 3),
    thick = area / long, // average thickness
    fine = Math.max(N, thick * 6);
  const sq = (cx, cy, S) => {
    const w = Math.min(W, Math.round(S)),
      h = Math.min(H, Math.round(S));
    return { x: clamp(Math.round(cx - w / 2), 0, W - w), y: clamp(Math.round(cy - h / 2), 0, H - h), w, h };
  };
  if (whole <= fine * 1.6) return [{ ...sq((x0 + x1) / 2, (y0 + y1) / 2, whole), fill: [x0, y0, x1 + 1, y1 + 1] }];
  let S = fine;
  for (;;) {
    const step = S * 0.5,
      nx = Math.ceil(bw / step),
      ny = Math.ceil(bh / step),
      out = [];
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const f = [x0 + (bw * i) / nx, y0 + (bh * j) / ny, x0 + (bw * (i + 1)) / nx, y0 + (bh * (j + 1)) / ny].map(Math.round);
        let any = false;
        for (let y = f[1]; y < f[3] && !any; y++)
          for (let x = f[0]; x < f[2]; x++)
            if (hole[y * W + x]) {
              any = true;
              break;
            }
        if (any) out.push({ ...sq((f[0] + f[2]) / 2, (f[1] + f[3]) / 2, S), fill: f });
      }
    if (out.length <= 10) return out;
    S *= 1.3;
  }
}

let told = false;
// The answers a person can step through. 'mix' starts from the model's picture and rebuilds it from patches of the photo,
// 'model' keeps the model's picture, 'patches' does without the model.
export const WAYS = ['mix', 'flip', 'patches', 'model'];
// data: RGBA of the area, hole: 1 where something is removed. Returns the filled RGBA.
export async function erase(work, { data, w, h, hole, way, key }) {
  const tiles = planTiles(hole, w, h),
    flip = way === 'flip';
  let left = hole,
    use = way !== 'patches';
  const odds = [];
  for (const [i, t] of tiles.entries()) {
    const k = `${key}:${flip ? 'f' : ''}${i}`,
      small = await work('eraseIn', { data, w, h, hole: left, t, flip });
    let out = null;
    if (use)
      try {
        out = (await dbGet('bitmaps', k).catch(() => null))?.erase;
        if (!out) {
          out = await infer(small.rgb, small.hole);
          dbPut('bitmaps', k, { erase: out }).catch(() => {});
        }
      } catch (e) {
        use = false;
        out = null;
        const stopped = e.name === 'AbortError';
        if (!stopped) {
          console.warn('erase', e.message);
          stop();
        }
        if (!told)
          toast(
            stopped ? 'Used the simpler method instead.' : 'The removal model could not run here, so the simpler method was used.',
            6000,
          );
        told = true;
      }
    const r = await work('eraseOut', { data, w, h, hole: left, t, flip, out, low: small.rgb, way: out ? (flip ? 'mix' : way) : 'patches' });
    data = r.data;
    left = r.left;
    odds.push(+r.odd.toFixed(3));
  }
  globalThis.latentOdds = odds;
  return data;
}
export { start as warmUp };
