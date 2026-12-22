// Opens camera RAW files: decoder, color, and a starting point that matches the camera's own preview.
import { canvas, clamp } from './util.js';
import { toHalf, encS, decS } from './engine.js';
import * as K from './raw-color.js';

function connect() {
  const w = new Worker(new URL('./raw-worker.js', import.meta.url), { type: 'module' }),
    wait = new Map();
  let n = 0;
  const stop = (e) => {
    for (const { no } of wait.values()) no(e);
    wait.clear();
  };
  w.onmessage = ({ data }) => {
    const q = wait.get(data.id);
    wait.delete(data.id);
    if (q) data.error ? q.no(new Error(data.error)) : q.ok(data.out);
  };
  w.onerror = (e) => stop(new Error(e.message || 'The RAW decoder stopped.'));
  return {
    call: (fn, a, t = []) => new Promise((ok, no) => (wait.set(++n, { ok, no }), w.postMessage({ id: n, fn, a }, t))),
    close: () => (w.terminate(), stop(new Error('closed'))),
  };
}
const open = async (blob) => {
  const w = connect(),
    bytes = new Uint8Array(await blob.arrayBuffer()),
    prof = bytes[0] === bytes[1] && (bytes[0] === 0x49 || bytes[0] === 0x4d) ? K.readProfile(bytes) : null;
  try {
    return { w, prof, ...(await w.call('open', { bytes }, [bytes.buffer])) };
  } catch (e) {
    w.close();
    throw e;
  }
};
// The embedded preview, turned upright. Cameras store it the way the sensor saw it.
async function upright(jpeg, info) {
  if (!jpeg) return null;
  const b = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), { imageOrientation: 'none' }).catch(() => null);
  if (!b) return null;
  const f = info.h && info.w && b.width > b.height === info.w > info.h ? info.flip : 0,
    c = f & 4 ? canvas(b.height, b.width) : canvas(b.width, b.height),
    x = c.getContext('2d', { willReadFrequently: true });
  if (f === 3) x.setTransform(-1, 0, 0, -1, c.width, c.height);
  else if (f === 5) x.setTransform(0, -1, 1, 0, 0, c.height);
  else if (f === 6) x.setTransform(0, 1, -1, 0, c.width, 0);
  x.drawImage(b, 0, 0);
  b.close();
  return c;
}
// Import asks for the details and then the thumbnail of the same file, so the last answer is kept.
let last = null;
function peek(blob) {
  if (last?.blob !== blob)
    last = {
      blob,
      p: open(blob).then(async (r) => {
        r.w.close();
        return { info: r.info, thumb: await upright(r.thumb, r.info) };
      }),
    };
  return last.p;
}
export async function rawThumb(blob) {
  try {
    return (await peek(blob)).thumb;
  } catch {
    return null;
  }
}
export async function rawExif(blob) {
  const { info: i } = await peek(blob),
    ok = (v) => (v > 0 && isFinite(v) ? v : undefined);
  return { make: i.make || undefined, model: i.model || undefined, lens: i.lens || i.lensMaker || undefined, fl: ok(+i.focal.toFixed(1)), f: ok(+i.aperture.toFixed(1)), t: ok(i.shutter), iso: ok(Math.round(i.iso)), taken: i.time > 0 ? i.time * 1000 : undefined, gps: i.gps?.some((v) => v) ? i.gps : undefined, artist: i.artist || undefined };
}

// The part of the decoded picture the camera itself shows, leaving out spare pixels at the edges.
function frame(info, dev, th, half) {
  const k = half ? 2 : 1,
    W = dev.w,
    H = dev.h,
    [l, t, cw, ch] = info.inset,
    all = [0, 0, W, H];
  if (info.fujiRotated || Math.abs(W * k - info.w) > 2) return all;
  const cut = (x, y, w, h) => {
    const r = [Math.ceil(x / k), Math.ceil(y / k), Math.floor(w / k), Math.floor(h / k)];
    return r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= W && r[1] + r[3] <= H ? r : null;
  };
  if (cw > info.w * 0.9 && ch > info.h * 0.9 && l < 65535 && t < 65535) {
    const r = cut(l - info.left, t - info.top, cw, ch);
    if (r) return r;
  }
  if (th) {
    const [tw, tt] = info.flip & 4 ? [th.height, th.width] : [th.width, th.height],
      dx = info.w - tw,
      dy = info.h - tt;
    if (dx >= 0 && dy >= 0 && dx < 100 && dy < 100 && dx + dy) return cut(dx >> 1, dy >> 1, tw, tt) || all;
  }
  return all;
}
// The preview as small linear values, Display P3 when wide and sRGB otherwise, cut to the same shape as the photo.
const ADOBE = [1.39836, -0.39836, 0, 0, 1, 0, 0, -0.04293, 1.04293];
function readPreview(th, w, h, adobe, wide) {
  let c = th;
  while (c.width > w * 4) {
    const d = canvas(c.width >> 1, c.height >> 1),
      x = d.getContext('2d');
    x.drawImage(c, 0, 0, d.width, d.height);
    c = d;
  }
  const d = canvas(w, h),
    x = d.getContext('2d', { willReadFrequently: true }),
    a = w / h,
    b = c.width / c.height,
    sw = b > a ? c.height * a : c.width,
    sh = b > a ? c.height : c.width / a;
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, (c.width - sw) / 2, (c.height - sh) / 2, sw, sh, 0, 0, w, h);
  const p = x.getImageData(0, 0, w, h).data,
    m = wide ? (adobe ? K.mul(K.SRGB_P3, ADOBE) : K.SRGB_P3) : adobe ? ADOBE : null,
    o = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < p.length; i += 4, j += 3) {
    const v = [p[i], p[i + 1], p[i + 2]].map((q) => (adobe ? (q / 255) ** 2.19921875 : decS(q / 255)));
    for (let k = 0; k < 3; k++) o[j + k] = m ? clamp(m[k * 3] * v[0] + m[k * 3 + 1] * v[1] + m[k * 3 + 2] * v[2]) : v[k];
  }
  return o;
}
const chroma = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 3) s += (encS(Math.max(a[i], a[i + 1], a[i + 2], 0)) - encS(Math.max(Math.min(a[i], a[i + 1], a[i + 2]), 0))) / (a.length / 3);
  return s;
};

// Photos are developed in Display P3. The ones edited while this app developed them in sRGB (rv 2) stay in sRGB.
async function develop(r, name, max, wide) {
  const { w, info, prof } = r,
    space = wide ? K.PRO_P3 : K.PRO_SRGB,
    long = Math.max(info.w, info.h),
    half = long > max && info.filters > 0,
    th = await upright(r.thumb, info),
    [dev, cam] = await Promise.all([w.call('develop', { half, quality: 3 }), K.bundledProfile(info)]),
    { m, hs, kelvin } = K.cameraMatrix(info, prof || cam),
    crop = frame(info, dev, th, half),
    turn = dev.flip & 4,
    [fw, fh] = turn ? [crop[3], crop[2]] : [crop[2], crop[3]],
    s = 144 / Math.max(fw, fh),
    nw = Math.max(8, Math.round(fw * s)),
    nh = Math.max(8, Math.round(fh * s)),
    grab = (m1) => w.call('sample', { crop, w: nw, h: nh, m: [...m1, ...space], hs });
  let m1 = m,
    fit = null,
    smp = await grab(m1),
    start = K.plainStart(smp, info.baseline);
  if (prof?.tone?.length >= 8 && prof.tone.length > 4) start.curve = toneCurve(prof.tone);
  if (th && Math.min(th.width, th.height) >= 100) {
    const p = readPreview(th, nw, nh, info.colorSpace === 2, wide),
      same = K.agreement(smp, p);
    let gain = K.fitGain(smp, p),
      W = K.headroomOf(smp, gain),
      curve = K.fitCurve(smp, p, gain, W);
    if (same > 0.9 && dev.colors === 3 && !(chroma(p) < 0.012 && chroma(smp) > 0.03)) {
      // First the overall tint, applied before highlights are rebuilt so white stays white, then the color rendering.
      const cast = K.fitColor(smp, p, gain, W, curve, true),
        back = K.inv(K.mul(space, [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]));
      if (back) {
        const e = [0, 1, 2].map((i) => clamp(back[i * 3] * cast[0] + back[i * 3 + 1] * cast[1] + back[i * 3 + 2] * cast[2], 0.5, 2));
        m1 = m.map((v, i) => (i % 4 < 3 ? v * e[i % 4] : v));
        smp = await grab(m1);
        gain = K.fitGain(smp, p);
        W = K.headroomOf(smp, gain);
      }
      for (let i = 0; i < 3; i++) {
        curve = K.fitCurve(smp, p, gain, W, fit);
        fit = K.fitColor(smp, p, gain, W, curve) || fit;
      }
      curve = K.fitCurve(smp, p, gain, W, fit);
    }
    start = { gain, curve };
  }
  const g = start.gain,
    m2 = (fit ? K.mul(fit, space) : space).map((v) => v * g),
    img = await w.call('render', { crop, m: [...m1, ...m2], hs }),
    k = half ? 2 : 1,
    note = dev.errors ? `Part of ${name} is damaged, so some of the picture may be missing.` : undefined;
  return { img, w: img.w * k, h: img.h * k, headroom: K.headroomOf(smp, g), curve: start.curve, raw: true, rv: wide ? 3 : 2, wide, kelvin, profile: prof ? 'file' : cam ? 'camera' : 'matrix', note };
}
// A DNG profile's tone curve is linear in and out, ours is in display steps.
function toneCurve(t) {
  const pts = [[0, 0]];
  for (const x of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85]) {
    const v = decS(x);
    let i = 2;
    while (i < t.length - 2 && t[i] < v) i += 2;
    const y = t[i - 1] + ((t[i + 1] - t[i - 1]) * (v - t[i - 2])) / Math.max(t[i] - t[i - 2], 1e-6);
    pts.push([x, +clamp(encS(clamp(y)), pts.at(-1)[1] + 0.002, 0.99).toFixed(3)]);
  }
  return [...pts, [1, 1]];
}

// Photos edited in the first version were developed differently. This keeps them exactly as they were.
async function legacy(r, half) {
  const { data: u, w, h, ch } = await r.w.call('legacy', { half }),
    ys = [],
    st = Math.max(1, Math.floor((w * h) / 60000)),
    G = Math.min(1, ch - 1),
    B = Math.min(2, ch - 1);
  for (let i = 0; i < w * h; i += st) ys.push((0.2126 * u[i * ch] + 0.7152 * u[i * ch + G] + 0.0722 * u[i * ch + B]) / 65535);
  ys.sort((a, b) => a - b);
  const q = (t) => ys[Math.min(ys.length - 1, (t * ys.length) | 0)];
  let gain = clamp(0.92 / Math.max(q(0.995), 0.02), 1, 8);
  const th = r.thumb && (await createImageBitmap(new Blob([r.thumb], { type: 'image/jpeg' }), { imageOrientation: 'none' }).catch(() => null));
  if (th) {
    const c = canvas(256, (256 * th.height) / th.width),
      x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(th, 0, 0, c.width, c.height);
    const t = x.getImageData(0, 0, c.width, c.height).data,
      ts = [];
    for (let i = 0; i < t.length; i += 4) ts.push(0.2126 * decS(t[i] / 255) + 0.7152 * decS(t[i + 1] / 255) + 0.0722 * decS(t[i + 2] / 255));
    ts.sort((a, b) => a - b);
    const tq = (z) => ts[Math.min(ts.length - 1, (z * ts.length) | 0)];
    gain = clamp([0.5, 0.7, 0.85].map((z) => tq(z) / Math.max(q(z), 1e-4)).sort((a, b) => a - b)[1], 0.8, 8);
  }
  const o = new Uint16Array(w * h * 4),
    lut = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) lut[i] = toHalf((i / 65535) * gain);
  for (let i = 0, k = 0; k < o.length; i += ch, k += 4) {
    o[k] = lut[u[i]];
    o[k + 1] = lut[u[i + G]];
    o[k + 2] = lut[u[i + B]];
    o[k + 3] = 0x3c00;
  }
  const full = half ? 2 : 1;
  return { img: { data: o, w, h }, w: w * full, h: h * full, headroom: Math.max(1, gain), raw: true };
}

export async function decodeRaw(blob, name, max, old, phone) {
  let r;
  try {
    r = await open(blob);
  } catch {
    throw new Error(`${name} is damaged, or uses a RAW format this app cannot read.`);
  }
  try {
    return old === 1 ? await legacy(r, phone) : await develop(r, name, max, !old);
  } catch (e) {
    console.warn('raw', name, e.message);
    const c = await upright(r.thumb, r.info);
    if (!c) throw new Error(`${name} uses a kind of RAW compression this app cannot read yet.`);
    const b = await createImageBitmap(c);
    return { img: b, w: b.width, h: b.height, note: `This camera's RAW data could not be decoded, so the embedded preview of ${name} is open instead.` };
  } finally {
    r.w.close();
  }
}
