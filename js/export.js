// Rendering and file writing: JPEG, HDR JPEG, PNG, WebP, 16-bit TIFF, linear DNG, Radiance HDR and originals.
import { upscale as enlarge } from './detail-enlarge.js';
import { engine, withPhoto, prepare } from './core.js';
import { effective, defaults } from './params.js';
import { canvas, clamp, toBlob, loadScript, toast, fmtShutter } from './util.js';
import { encodeHdr } from './decode.js';
import { fileBlob } from './store.js';
import { toXMP } from './recipes.js';
const tick = () => new Promise((r) => setTimeout(r));
const hosted = () => !!window.claude?.use;

export async function save(filename, blob) {
  if (hosted()) {
    const d = await Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(() => r(undefined), 15000))]).catch(
      () => null,
    );
    if (d) {
      try {
        await d.save({ filename, data: blob });
        return true;
      } catch (e) {
        if (/declin|cancel|denied|reject/i.test(e.code + ' ' + e.message)) toast('Not saved.');
        else toast(`Could not save ${filename}: ${e.message}`, 6000);
        return false;
      }
    }
    toast('Saving files is not available in this view. Open the app from your own Claude account and try again.', 7000);
    return false;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
const DIRECT = /\.(gif|png|jpe?g|webp|tiff?|json|zip|html|pdf|txt)$/i;
export async function zip(files) {
  await loadScript(new URL('../vendor/fflate.js', import.meta.url).href);
  const o = {};
  for (const [n, b] of files) {
    let k = n,
      i = 2;
    while (o[k]) k = n.replace(/(\.\w+)$/, `-${i++}$1`);
    o[k] = [new Uint8Array(await b.arrayBuffer()), { level: /\.(jpe?g|png|webp|zip)$/i.test(n) ? 0 : 6 }];
  }
  return new Blob([await new Promise((r, j) => fflate.zip(o, (e, d) => (e ? j(e) : r(d))))], { type: 'application/zip' });
}
export async function saveAll(files, name = 'Latent export') {
  if (!files.length) return false;
  if (files.length === 1 && DIRECT.test(files[0][0])) return save(files[0][0], files[0][1]);
  return save((files.length === 1 ? files[0][0].replace(/\.\w+$/, '') : name) + '.zip', await zip(files));
}

// ---------- color spaces ----------
// The engine hands over linear sRGB; wide colors have negative numbers there. `m` takes linear sRGB to the linear space, `enc` is its tone curve, `icc` its profile
// (Compact ICC Profiles by Clinton Ingram, CC0).
const srgbEnc = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
export const SPACES = {
  srgb: {
    name: 'sRGB (works everywhere)',
    enc: srgbEnc,
    icc: 'AAAC4GxjbXMCEAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5kk7I0qQ6wIoqY/Zqvo2eJmwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABfY3BydAAAAQwAAAAMd3RwdAAAARgAAAAUclhZWgAAASwAAAAUZ1hZWgAAAUAAAAAUYlhZWgAAAVQAAAAUclRSQwAAAWgAAAF4Z1RSQwAAAWgAAAF4YlRSQwAAAWgAAAF4ZGVzYwAAAAAAAAAFc1JHQgAAAAAAAAAAAAAAAHRleHQAAAAAQ0MwAFhZWiAAAAAAAADzVAABAAAAARbJWFlaIAAAAAAAAG+gAAA48gAAA49YWVogAAAAAAAAYpYAALeJAAAY2lhZWiAAAAAAAAAkoAAAD4UAALbEY3VydgAAAAAAAAC2AAAAHAA4AFQAcACMAKgAxADhAQABIgFGAW0BlQHBAfACIAJVAosCxAMBAz8DggPGBA4EWQSnBPkFTAWkBf4GXAa+ByEHigf0CGMI1QlJCcMKPwq/C0ILyQxUDOENdA4JDqIPQA/gEIURLRHaEooTPhP2FLIVcRY2Fv0XyhiZGW4aRhsiHAMc5x3QHr0friCkIZ4inCOfJKUlsSbAJ9Uo7SoKKyssUS18Lqov3jEWMlIzlDTZNiQ3czjGOiA7fDzfPkU/sEEhQpZEEEWPRxJIm0ooS7tNUU7uUI9SNVPgVZBXRVkAWr5chF5MYBth72PHZaZniWlxa19tUW9KcUZzSnVRd155cXuIfaZ/yIHwhB6GUIiJisWNCY9RkZ+T85ZLmKubDp14n+eiW6TWp1ap26xnrvexj7Qqtsy5dLwhvtXBjcRMxxDJ2syrz3/SXNU92CTbEt4E4P7j/OcB6gztHPA081D2c/mb/Mr//w==',
  },
  p3: {
    name: 'Display P3 (phones and Macs)',
    enc: srgbEnc,
    m: [0.8224956, 0.1774827, 2.17e-5, 0.0331161, 0.9668642, 1.97e-5, 0.0170643, 0.0723986, 0.9105371],
    icc: 'AAAC4GxjbXMCEAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5k8TAK1tEV8njRS0Fofi+vjwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABeY3BydAAAAQwAAAAMd3RwdAAAARgAAAAUclhZWgAAASwAAAAUZ1hZWgAAAUAAAAAUYlhZWgAAAVQAAAAUclRSQwAAAWgAAAF4Z1RSQwAAAWgAAAF4YlRSQwAAAWgAAAF4ZGVzYwAAAAAAAAAEc1AzAAAAAAAAAAAAAAAAAHRleHQAAAAAQ0MwAFhZWiAAAAAAAADzUQABAAAAARbMWFlaIAAAAAAAAIPfAAA9v////7tYWVogAAAAAAAASr8AALE3AAAKuVhZWiAAAAAAAAAoOAAAEQoAAMi5Y3VydgAAAAAAAAC2AAAAHAA4AFQAcACMAKgAxADhAQABIgFGAW0BlQHBAfACIAJVAosCxAMBAz8DggPGBA4EWQSnBPkFTAWkBf4GXAa+ByEHigf0CGMI1QlJCcMKPwq/C0ILyQxUDOENdA4JDqIPQA/gEIURLRHaEooTPhP2FLIVcRY2Fv0XyhiZGW4aRhsiHAMc5x3QHr0friCkIZ4inCOfJKUlsSbAJ9Uo7SoKKyssUS18Lqov3jEWMlIzlDTZNiQ3czjGOiA7fDzfPkU/sEEhQpZEEEWPRxJIm0ooS7tNUU7uUI9SNVPgVZBXRVkAWr5chF5MYBth72PHZaZniWlxa19tUW9KcUZzSnVRd155cXuIfaZ/yIHwhB6GUIiJisWNCY9RkZ+T85ZLmKubDp14n+eiW6TWp1ap26xnrvexj7Qqtsy5dLwhvtXBjcRMxxDJ2syrz3/SXNU92CTbEt4E4P7j/OcB6gztHPA081D2c/mb/Mr//w==',
  },
  adobe: {
    name: 'Adobe RGB (print labs)',
    enc: (x) => x ** (256 / 563),
    m: [0.715146, 0.2848187, 3.54e-5, -7.33e-5, 1.000079, -5.6e-6, -2.53e-5, 0.0411767, 0.9588486],
    icc: 'AAABdkFEQkUCEAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5kXsIZ29tUzMjeAr7E6+G1DAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABfY3BydAAAAQwAAAAMd3RwdAAAARgAAAAUclhZWgAAASwAAAAUZ1hZWgAAAUAAAAAUYlhZWgAAAVQAAAAUclRSQwAAAWgAAAAOZ1RSQwAAAWgAAAAOYlRSQwAAAWgAAAAOZGVzYwAAAAAAAAAFQTk4QwAAAAAAAAAAAAAAAHRleHQAAAAAQ0MwAFhZWiAAAAAAAADzUQABAAAAARbMWFlaIAAAAAAAAJwYAABPpQAABPxYWVogAAAAAAAANI0AAKAsAAAPlVhZWiAAAAAAAAAmMQAAEC8AAL6cY3VydgAAAAAAAAABAjM=',
  },
  prophoto: {
    name: 'ProPhoto RGB (16-bit editing)',
    enc: (x) => (x < 1 / 512 ? x * 16 : x ** (1 / 1.8)),
    m: [0.5292883, 0.3301288, 0.1405829, 0.0983005, 0.8735181, 0.0281814, 0.0168498, 0.1176679, 0.8654823],
    icc: 'AAAC9GxjbXMCEAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5kTd3KqY6SQgII3pzIY3rPSQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABfY3BydAAAAQwAAAAMd3RwdAAAARgAAAAUclhZWgAAASwAAAAUZ1hZWgAAAUAAAAAUYlhZWgAAAVQAAAAUclRSQwAAAWgAAAGMZ1RSQwAAAWgAAAGMYlRSQwAAAWgAAAGMZGVzYwAAAAAAAAAFdVJPTQAAAAAAAAAAAAAAAHRleHQAAAAAQ0MwAFhZWiAAAAAAAAD23AABAAAAANM6WFlaIAAAAAAAAMw3AABJvgAAAABYWVogAAAAAAAAIpoAALY9AAAAAVhZWiAAAAAAAAAIBQAAAAUAANMsY3VydgAAAAAAAADAAAAAFQArAEAAVgBrAIEAqgDYAQwBQwGAAcICBwJRAqAC8wNKA6UEBARoBNAFOwWrBh8GlgcRB5EIEwiaCSUJswpFCtsLdAwSDLINVg3/DqoPWRAMEMIRexI5EvkTvRSEFVAWHRbvF8UYnBl5GlgbOhwgHQkd9R7lH9ggziHIIsUjxCTIJc4m1yfkKPQqBysdLDctUy5zL5YwvDHlMxE0QDVzNqg34DkcOls7nDzhPik/c0DBQhJDZUS9RhZHc0jTSjZLm00ETm9P3lFQUsRUO1W2VzNYs1o2W7xdRV7RYF9h8WOFZR1mtmhUafNrlm08buRwj3I+c+51ondZeRJ6znyNfk+AE4Hbg6WFcodCiRSK6YzCjpyQepJalD6WI5gMmfeb5Z3Wn8mhwKO5pbSns6m0q7itvq/IsdOz4rX0uAe6Hrw3vlTAcsKUxLjG3skIyzTNYs+U0cjT/tY42HPastzz3zfhfePH5hLoYOqy7QXvW/G09A/2bfjO+zD9l///',
  },
};
export const iccOf = (k) => Uint8Array.from(atob(SPACES[k].icc), (c) => c.charCodeAt(0));
// Tone curve as a table over sqrt(x), where every curve here is smooth enough to read between entries.
const curves = {};
const curveOf = (k) => (curves[k] ||= Float32Array.from({ length: 8194 }, (_, i) => SPACES[k].enc((i / 8192) ** 2)));
const look = (t, x) => {
  const v = Math.sqrt(x < 0 ? 0 : x > 1 ? 1 : x) * 8192,
    i = v | 0;
  return t[i] + (t[i + 1] - t[i]) * (v - i);
};
// Linear sRGB floats (RGBA) to encoded values of a space, written as RGB(A) into `out` at `at`.
function encodeRow(f, from, n, sp, out, at, step, max, bias = 0, dither = false) {
  const m = SPACES[sp].m,
    t = curveOf(sp);
  for (let i = 0; i < n; i++, from += 4, at += step) {
    let r = f[from],
      g = f[from + 1],
      b = f[from + 2];
    if (m) {
      const x = r * m[0] + g * m[1] + b * m[2],
        y = r * m[3] + g * m[4] + b * m[5];
      b = r * m[6] + g * m[7] + b * m[8];
      r = x;
      g = y;
    }
    const d = dither ? Math.random() - 0.5 : bias;
    out[at] = Math.min(max, look(t, r) * max + d);
    out[at + 1] = Math.min(max, look(t, g) * max + d);
    out[at + 2] = Math.min(max, look(t, b) * max + d);
  }
}

// Full-size render in tiles, so big photos fit in memory on phones too. The canvas holds the numbers of the chosen space;
// the profile added when the file is written says which space that is.
async function tiles(W, H, fn, onp) {
  const T = 2048,
    n = Math.ceil(W / T) * Math.ceil(H / T);
  let k = 0;
  for (let y = 0; y < H; y += T)
    for (let x = 0; x < W; x += T) {
      const w = Math.min(T, W - x),
        h = Math.min(T, H - y);
      fn(x, y, w, h, [x / W, y / H, w / W, h / H]);
      onp?.(++k / n);
      await tick();
    }
}
export async function fullCanvas(s, p, W, H, space = 'srgb', onp) {
  const E = engine(),
    c = canvas(W, H),
    x = c.getContext('2d', { willReadFrequently: true });
  if (!x) throw new Error('This device ran out of memory for that size. Try a smaller export.');
  await tiles(
    W,
    H,
    (u, v, w, h, view) => {
      if (space === 'srgb' || space === 'p3') return x.putImageData(E.pixels(s, p, w, h, { out: space === 'p3' ? 1 : 0, view }), u, v);
      const f = E.floats(s, p, w, h, { out: 6, view }), // keeps what sRGB has no room for
        d = new ImageData(w, h);
      encodeRow(f, 0, w * h, space, d.data, 0, 4, 255, 0, true);
      for (let i = 3; i < f.length; i += 4) d.data[i] = 255;
      x.putImageData(d, u, v);
    },
    onp,
  );
  return c;
}
// The same in 16 bits per color. `space` null gives plain linear light, for DNG.
async function fullDeep(s, p, W, H, space, onp) {
  const E = engine(),
    o = new Uint16Array(W * H * 3);
  await tiles(
    W,
    H,
    (u, v, w, h, view) => {
      const f = E.floats(s, p, w, h, { out: space && space !== 'srgb' ? 6 : 4, view });
      for (let j = 0; j < h; j++) {
        const at = ((v + j) * W + u) * 3;
        if (space) encodeRow(f, j * w * 4, w, space, o, at, 3, 65535, 0.5);
        else for (let i = 0; i < w; i++) for (let c = 0; c < 3; c++) o[at + i * 3 + c] = clamp(f[(j * w + i) * 4 + c]) * 65535 + 0.5;
      }
    },
    onp,
  );
  return o;
}
function sharpenDeep(o, W, H, amt) {
  const row = (y) => {
    const l = new Float32Array(W);
    for (let i = 0, a = y * W * 3; i < W; i++, a += 3) l[i] = 0.3 * o[a] + 0.59 * o[a + 1] + 0.11 * o[a + 2];
    return l;
  };
  if (H < 3) return;
  let a = row(0),
    b = row(1);
  for (let y = 1; y < H - 1; y++) {
    const c = row(y + 1);
    for (let x = 1, at = (y * W + 1) * 3; x < W - 1; x++, at += 3) {
      const m = (b[x - 1] + b[x + 1] + a[x] + c[x]) * 0.15 + (a[x - 1] + a[x + 1] + c[x - 1] + c[x + 1]) * 0.1,
        e = clamp((b[x] - m) * amt, -5654, 5654);
      for (let k = 0; k < 3; k++) o[at + k] = clamp(o[at + k] + e, 0, 65535);
    }
    a = b;
    b = c;
  }
}
export function sharpenCanvas(c, amt, r = 1) {
  const W = c.width,
    H = c.height,
    x = c.getContext('2d', { willReadFrequently: true }),
    S = 1024;
  for (let y = 0; y < H; y += S) {
    const y0 = Math.max(0, y - 2),
      h = Math.min(H, y + S + 2) - y0,
      a = x.getImageData(0, y0, W, h),
      d = a.data,
      L = new Float32Array(W * h);
    for (let i = 0; i < L.length; i++) L[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
    const o = new Uint8ClampedArray(d);
    for (let v = 1; v < h - 1; v++)
      for (let u = 1; u < W - 1; u++) {
        const i = v * W + u,
          b = (L[i - 1] + L[i + 1] + L[i - W] + L[i + W]) * 0.15 + (L[i - W - 1] + L[i - W + 1] + L[i + W - 1] + L[i + W + 1]) * 0.1,
          e = clamp((L[i] - b) * amt, -22, 22);
        for (let k = 0; k < 3; k++) o[i * 4 + k] = d[i * 4 + k] + e;
      }
    const cut = y - y0,
      hh = Math.min(S, H - y);
    x.putImageData(new ImageData(o, W, h), 0, y0, 0, cut, W, hh);
  }
  return c;
}
// Where the watermark goes, and the mark itself on its own sRGB canvas.
function mark(CW, CH, w) {
  if (!w?.on || (!w.text && !w.img)) return null;
  const L = Math.min(CW, CH),
    m = L * 0.035,
    ax = 'lcr'.indexOf(w.pos?.[1] ?? 'r'),
    ay = 'tmb'.indexOf(w.pos?.[0] ?? 'b');
  let W, H;
  const c = canvas(1, 1);
  let x = c.getContext('2d', { willReadFrequently: true });
  if (w.img) {
    W = ((L * (w.size || 20)) / 100) * 1.5;
    H = (W * w.img.height) / w.img.width;
  } else {
    H = ((L * (w.size || 20)) / 100) * 0.22;
    x.font = `600 ${H}px Geist, sans-serif`;
    W = x.measureText(w.text).width;
    const k = Math.min(1, (CW - 2 * m) / W); // long text shrinks to fit
    W *= k;
    H *= k;
  }
  const px = ax === 0 ? m : ax === 1 ? (CW - W) / 2 : CW - W - m,
    py = ay === 0 ? m : ay === 1 ? (CH - H) / 2 : CH - H - m,
    pad = w.img ? 1 : Math.ceil(H * 0.6),
    x0 = Math.max(0, Math.floor(px - pad)),
    y0 = Math.max(0, Math.floor(py - pad)),
    x1 = Math.min(CW, Math.ceil(px + W + pad)),
    y1 = Math.min(CH, Math.ceil(py + H + pad));
  if (x1 <= x0 || y1 <= y0) return null;
  c.width = x1 - x0;
  c.height = y1 - y0;
  x.globalAlpha = (w.opacity ?? 70) / 100;
  x.imageSmoothingQuality = 'high';
  if (w.img) x.drawImage(w.img, px - x0, py - y0, W, H);
  else {
    x.font = `600 ${H}px Geist, sans-serif`;
    x.textBaseline = 'top';
    x.shadowColor = 'rgba(0,0,0,.55)';
    x.shadowBlur = H * 0.3;
    x.fillStyle = w.color || '#fff';
    x.fillText(w.text, px - x0, py - y0);
  }
  return { x: x0, y: y0, d: x.getImageData(0, 0, c.width, c.height) };
}
// Same color in another space, so a logo does not change when the photo is not in sRGB. Returns 0..1 values.
function markIn(d, space) {
  const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4)),
    n = d.width * d.height,
    f = new Float32Array(n * 4),
    o = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) f[i] = lin[d.data[i]];
  encodeRow(f, 0, n, space, o, 0, 4, 1);
  return o;
}
export function watermark(c, w, space = 'srgb') {
  const m = mark(c.width, c.height, w);
  if (!m) return;
  if (space !== 'srgb') {
    const o = markIn(m.d, space);
    for (let i = 0; i < o.length; i++) if (i % 4 < 3) m.d.data[i] = o[i] * 255;
  }
  const t = canvas(m.d.width, m.d.height);
  t.getContext('2d').putImageData(m.d, 0, 0);
  c.getContext('2d').drawImage(t, m.x, m.y);
}
function watermarkDeep(o, W, H, w, space) {
  const m = mark(W, H, w);
  if (!m) return;
  const v = markIn(m.d, space);
  for (let y = 0, i = 0; y < m.d.height; y++)
    for (let x = 0; x < m.d.width; x++, i += 4) {
      const a = m.d.data[i + 3] / 255,
        at = ((m.y + y) * W + m.x + x) * 3;
      if (a) for (let k = 0; k < 3; k++) o[at + k] = o[at + k] * (1 - a) + v[i + k] * 65535 * a;
    }
}
// ---------- metadata ----------
const rat = (v) => {
  const d = v < 1 ? 1000000 : 1000;
  return [Math.round(v * d), d];
};
const dstr = (t) => {
  const d = new Date(t),
    z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}:${z(d.getMonth() + 1)}:${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
};
function exifBytes(rec, W, H, mode, space) {
  const tags = tiffTags(rec, W, H, mode, space).filter((e) => e[0] !== 700);
  return cat(te.encode('Exif\0\0'), new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd(tags, 8));
}
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
function xmpPacket(rec, mode, extra = '', ns = '') {
  const all = mode === 'all' || mode === 'nogps',
    kw = all ? rec.keywords || [] : [],
    alt = (tag, v) => (v ? `<dc:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${xml(v)}</rdf:li></rdf:Alt></dc:${tag}>` : ''),
    who = mode !== 'none' && (rec.artist || rec.exif?.artist);
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ${ns}${all && rec.rating ? ` xmp:Rating="${rec.rating}"` : ''}>${kw.length ? `<dc:subject><rdf:Bag>${kw.map((k) => `<rdf:li>${xml(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>` : ''}${all ? alt('title', rec.title) + alt('description', rec.caption) : ''}${mode !== 'none' ? alt('rights', rec.copyright || rec.exif?.copyright) : ''}${who ? `<dc:creator><rdf:Seq><rdf:li>${xml(who)}</rdf:li></rdf:Seq></dc:creator>` : ''}${extra}</rdf:Description></rdf:RDF></x:xmpmeta>`;
}
const cat = (...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of a) {
    o.set(x, p);
    p += x.length;
  }
  return o;
};
const te = new TextEncoder(),
  seg = (m, body) => cat(new Uint8Array([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255]), body);
const stripApp = (j) => {
  let p = 2;
  const keep = [];
  while (j[p] === 0xff && j[p + 1] !== 0xda) {
    const n = ((j[p + 2] << 8) | j[p + 3]) + 2;
    if (j[p + 1] === 0xee || j[p + 1] < 0xe0 || j[p + 1] > 0xef) keep.push(j.subarray(p, p + n));
    p += n;
  }
  return [keep, j.subarray(p)];
}; // our own profile and metadata replace what the browser wrote
async function tagJpeg(blob, rec, mode, W, H, xmpExtra, ns, space = 'srgb') {
  const j = new Uint8Array(await blob.arrayBuffer()),
    [k, rest] = stripApp(j);
  return cat(
    new Uint8Array([0xff, 0xd8]),
    seg(0xe1, exifBytes(rec, W, H, mode, space)),
    seg(0xe1, te.encode('http://ns.adobe.com/xap/1.0/\0' + xmpPacket(rec, mode, xmpExtra, ns))),
    seg(0xe2, cat(te.encode('ICC_PROFILE\0'), new Uint8Array([1, 1]), iccOf(space))),
    ...k,
    rest,
  );
}

// ---------- PNG and WebP ----------
const deflate = async (...parts) =>
  new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
const u32 = (n) => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]);
let crcT;
const crc = (...parts) => {
  crcT ||= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let c = -1;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = crcT[(c ^ p[i]) & 255] ^ (c >>> 8);
  return u32(~c);
};
const chunk = (type, d) => {
  const t = te.encode(type);
  return [u32(d.length), t, d, crc(t, d)];
};
async function pngInfo(rec, mode, W, H, space) {
  return [
    ...chunk('iCCP', cat(te.encode('ICC\0\0'), await deflate(iccOf(space)))),
    ...chunk('eXIf', exifBytes(rec, W, H, mode, space).subarray(6)),
    ...chunk('iTXt', cat(te.encode('XML:com.adobe.xmp\0\0\0\0\0'), te.encode(xmpPacket(rec, mode)))),
  ];
}
const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
async function tagPng(blob, rec, mode, W, H, space) {
  const b = new Uint8Array(await blob.arrayBuffer()),
    v = new DataView(b.buffer),
    out = [PNG_SIG];
  for (let p = 8; p < b.length;) {
    const n = v.getUint32(p) + 12,
      t = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (!['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'iTXt'].includes(t)) out.push(b.subarray(p, p + n));
    if (t === 'IHDR') out.push(...(await pngInfo(rec, mode, W, H, space)));
    p += n;
  }
  return new Blob(out, { type: 'image/png' });
}
async function png16(px, W, H, rec, mode, space, onp) {
  const hd = new Uint8Array(13);
  hd.set(u32(W));
  hd.set(u32(H), 4);
  hd.set([16, 2], 8);
  let y = 0;
  const R = W * 6,
    rows = new ReadableStream({
      async pull(ctl) {
        if (y >= H) return ctl.close();
        const n = Math.min(64, H - y),
          o = new Uint8Array(n * (R + 1));
        for (let j = 0; j < n; j++, y++) {
          // "Up" filter: each row is stored as the difference from the one above, byte by byte
          const at = j * (R + 1),
            a = y * W * 3,
            up = a - W * 3;
          o[at] = 2;
          for (let i = 0; i < W * 3; i++) {
            const c = px[a + i],
              u = y ? px[up + i] : 0;
            o[at + 1 + i * 2] = (c >> 8) - (u >> 8);
            o[at + 2 + i * 2] = (c & 255) - (u & 255);
          }
        }
        ctl.enqueue(o);
        onp?.(y / H);
        await tick();
      },
    });
  const z = new Uint8Array(await new Response(rows.pipeThrough(new CompressionStream('deflate'))).arrayBuffer()),
    out = [PNG_SIG, ...chunk('IHDR', hd), ...(await pngInfo(rec, mode, W, H, space))];
  for (let p = 0; p < z.length; p += 1 << 24) out.push(...chunk('IDAT', z.subarray(p, p + (1 << 24))));
  return new Blob([...out, ...chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}
async function tagWebp(blob, rec, mode, W, H, space) {
  if (blob.type !== 'image/webp') throw new Error('This browser cannot write WebP files. Choose JPEG or PNG instead.');
  const b = new Uint8Array(await blob.arrayBuffer()),
    v = new DataView(b.buffer),
    img = [];
  let alpha = false;
  for (let p = 12; p + 8 <= b.length;) {
    const t = String.fromCharCode(...b.subarray(p, p + 4)),
      n = v.getUint32(p + 4, true),
      len = 8 + n + (n & 1);
    if (t === 'ALPH') alpha = true;
    if (t === 'VP8L') alpha = !!(b[p + 12] & 16);
    if (['ALPH', 'VP8 ', 'VP8L'].includes(t)) img.push(b.slice(p, p + len));
    p += len;
  }
  const le = (n, k) => Uint8Array.from({ length: k }, (_, i) => n >>> (8 * i)),
    ch = (t, d) => cat(te.encode(t), le(d.length, 4), d, new Uint8Array(d.length & 1)),
    body = [
      te.encode('WEBP'),
      ch('VP8X', cat(new Uint8Array([0x2c | (alpha ? 16 : 0), 0, 0, 0]), le(W - 1, 3), le(H - 1, 3))),
      ch('ICCP', iccOf(space)),
      ...img,
      ch('EXIF', exifBytes(rec, W, H, mode, space).subarray(6)),
      ch('XMP ', te.encode(xmpPacket(rec, mode))),
    ];
  return new Blob(
    [
      te.encode('RIFF'),
      le(
        body.reduce((n, x) => n + x.length, 0),
        4,
      ),
      ...body,
    ],
    { type: 'image/webp' },
  );
}

// ---------- HDR JPEG with a gain map (opens as a normal JPEG everywhere, brighter on HDR screens) ----------
async function hdrJpeg(s, p, c, rec, q, mode, stops = 2.3) {
  const E = engine(),
    W = c.width,
    H = c.height,
    gw = Math.round(W / 4),
    gh = Math.round(H / 4),
    flat = {
      ...defaults(),
      ...Object.fromEntries(
        [
          'crop',
          'orient',
          'flipH',
          'flipV',
          'lens',
          'lensOn',
          'dist',
          'gVert',
          'gHorz',
          'gRot',
          'gSkew',
          'gAsp',
          'gScale',
          'gX',
          'gY',
          'gProj',
          'temp',
          'tint',
          'heals',
        ].map((k) => [k, p[k]]),
      ),
    };
  if (p.hdr) stops = p.hdrMax;
  const a = E.floats(s, p, gw, gh, { out: p.hdr ? 4 : 2 }),
    bright = p.hdr && E.floats(s, p, gw, gh, { out: 2 }), // an HDR edit says exactly how bright each spot is
    scene = p.hdr ? null : sceneLuma(E, s, flat, gw, gh),
    g = new Uint8ClampedArray(gw * gh * 4);
  let mx = 0,
    mn = 0;
  const lv = new Float32Array(gw * gh);
  for (let i = 0; i < lv.length; i++) {
    const luma = (f) => 0.2126 * f[i * 4] + 0.7152 * f[i * 4 + 1] + 0.0722 * f[i * 4 + 2],
      l = luma(a),
      h = bright ? luma(bright) : scene[i] * 2 ** p.exposure;
    const v = bright
      ? clamp(Math.log2((h + 0.015) / (l + 0.015)), -2, stops)
      : clamp(Math.log2((Math.max(h, l) + 0.015) / (l + 0.015)) * clamp((l - 0.35) / 0.4), 0, stops);
    lv[i] = v;
    if (v > mx) mx = v;
    if (v < mn) mn = v;
  }
  mx = Math.max(mx, 0.01);
  for (let i = 0; i < lv.length; i++) {
    const v = ((lv[i] - mn) / (mx - mn)) * 255;
    g[i * 4] = g[i * 4 + 1] = g[i * 4 + 2] = v;
    g[i * 4 + 3] = 255;
  }
  const gc = canvas(gw, gh);
  gc.getContext('2d').putImageData(new ImageData(g, gw, gh), 0, 0);
  const gj = new Uint8Array(await (await toBlob(gc, 'image/jpeg', 0.85)).arrayBuffer());
  const hx = te.encode(
    `http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" hdrgm:GainMapMin="${mn.toFixed(4)}" hdrgm:GainMapMax="${mx.toFixed(4)}" hdrgm:Gamma="1" hdrgm:OffsetSDR="0.015" hdrgm:OffsetHDR="0.015" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="${mx.toFixed(4)}" hdrgm:BaseRenditionIsHDR="False"/></rdf:RDF></x:xmpmeta>`,
  );
  const gain = cat(gj.subarray(0, 2), seg(0xe1, hx), gj.subarray(2));
  const base = await tagJpeg(
    await toBlob(c, 'image/jpeg', q),
    rec,
    mode,
    W,
    H,
    `<Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gain.length}"/></rdf:li></rdf:Seq></Container:Directory>`,
    'xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0"',
  );
  // multi-picture index, placed after the first two APP1 segments
  let at = 2;
  for (let i = 0; i < 2; i++) at += ((base[at + 2] << 8) | base[at + 3]) + 2;
  const m = new Uint8Array(4 + 82),
    v = new DataView(m.buffer);
  m.set([0x4d, 0x50, 0x46, 0], 0);
  const o = 4;
  v.setUint16(o, 0x4d4d);
  v.setUint16(o + 2, 42);
  v.setUint32(o + 4, 8);
  v.setUint16(o + 8, 3);
  const ent = (i, t, ty, n, val) => {
    const q2 = o + 10 + i * 12;
    v.setUint16(q2, t);
    v.setUint16(q2 + 2, ty);
    v.setUint32(q2 + 4, n);
    if (typeof val === 'string') m.set(te.encode(val), q2 + 8);
    else v.setUint32(q2 + 8, val);
  };
  ent(0, 0xb000, 7, 4, '0100');
  ent(1, 0xb001, 4, 1, 2);
  ent(2, 0xb002, 7, 32, 50);
  v.setUint32(o + 46, 0);
  const full = base.length + m.length + 4;
  v.setUint32(o + 50, 0x030000);
  v.setUint32(o + 54, full);
  v.setUint32(o + 58, 0);
  v.setUint32(o + 66, 0);
  v.setUint32(o + 70, gain.length);
  v.setUint32(o + 74, full - (at + 4 + 4));
  return { blob: new Blob([base.subarray(0, at), seg(0xe2, m), base.subarray(at), gain], { type: 'image/jpeg' }), stops: mx };
}
function sceneLuma(E, s, p, W, H) {
  // un-tonemapped light, straight from the source
  const { w, h, px } = s.small,
    o = new Float32Array(W * H);
  const m = mapFor(E, s, p);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [a, b] = m.toSrc((x + 0.5) / W, (y + 0.5) / H),
        i = (clamp((b * h) | 0, 0, h - 1) * w + clamp((a * w) | 0, 0, w - 1)) * 4;
      o[y * W + x] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    }
  return o;
}
import { mapping } from './geometry.js';
const mapFor = (E, s, p) => mapping(p, s.w, s.h, s.lens);

// ---------- TIFF and DNG ----------
// An image file directory: entries [tag, type, values], where a value that is itself a list of entries becomes a sub-directory.
function ifd(entries, at, tail) {
  entries = entries.filter((e) => e[2] != null).sort((a, b) => a[0] - b[0]);
  const head = new Uint8Array(6 + entries.length * 12),
    v = new DataView(head.buffer),
    out = [head];
  let end = at + head.length;
  const put = (b) => {
    const p = end;
    out.push(b);
    end += b.length;
    if (end % 2) {
      out.push(new Uint8Array(1));
      end++;
    }
    return p;
  };
  v.setUint16(0, entries.length, true);
  entries.forEach(([tag, type, val, sub], i) => {
    const q = 2 + i * 12;
    v.setUint16(q, tag, true);
    v.setUint16(q + 2, type, true);
    if (sub) {
      v.setUint32(q + 4, 1, true);
      v.setUint32(q + 8, end, true);
      const d = ifd(val, end);
      put(d);
      return;
    }
    const w = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 7: 1, 10: 4 }[type],
      b = val instanceof Uint8Array ? val : new Uint8Array(val.length * w);
    if (b !== val) {
      const d = new DataView(b.buffer);
      val.forEach((x, k) =>
        w === 1
          ? d.setUint8(k, x)
          : w === 2
            ? d.setUint16(k * 2, x, true)
            : type === 10
              ? d.setInt32(k * 4, x, true)
              : d.setUint32(k * 4, x, true),
      );
    }
    v.setUint32(q + 4, val.length / (type === 5 || type === 10 ? 2 : 1), true);
    if (b.length <= 4) head.set(b, q + 8);
    else v.setUint32(q + 8, put(b), true);
  });
  return cat(...out);
}
function tiffTags(rec, W, H, mode, space) {
  const e = rec.exif || {},
    all = mode === 'all' || mode === 'nogps',
    asc = (s) => (s ? te.encode(s + '\0') : null),
    own = mode !== 'none',
    dms = (v) => {
      const a = Math.abs(v),
        d = a | 0,
        m = ((a - d) * 60) | 0;
      return [d, 1, m, 1, Math.round(((a - d) * 60 - m) * 60 * 10000), 10000];
    },
    x = [
      [36864, 7, te.encode('0232')],
      [40961, 3, [space === 'srgb' ? 1 : 65535]],
      [40962, 4, [W]],
      [40963, 4, [H]],
    ],
    z = [
      [305, 2, asc('Latent')],
      [315, 2, asc(own && (rec.artist || e.artist))],
      [33432, 2, asc(own && (rec.copyright || e.copyright))],
      [700, 1, te.encode(xmpPacket(rec, mode))],
      [34665, 4, x, true],
    ];
  if (all) {
    z.push([270, 2, asc(rec.caption)], [271, 2, asc(e.make)], [272, 2, asc(e.model)]);
    x.push(
      [33434, 5, e.t ? (e.t < 0.4 ? [1, Math.round(1 / e.t)] : rat(e.t)) : null],
      [33437, 5, e.f ? rat(e.f) : null],
      [34855, 3, e.iso ? [Math.min(65535, e.iso)] : null],
      [36867, 2, asc(rec.taken && dstr(rec.taken))],
      [37386, 5, e.fl ? rat(e.fl) : null],
      [42036, 2, asc(e.lens)],
    );
    if (rec.gps && mode === 'all')
      z.push([
        34853,
        4,
        [
          [0, 1, [2, 3, 0, 0]],
          [1, 2, asc(rec.gps[0] < 0 ? 'S' : 'N')],
          [2, 5, dms(rec.gps[0])],
          [3, 2, asc(rec.gps[1] < 0 ? 'W' : 'E')],
          [4, 5, dms(rec.gps[1])],
        ],
        true,
      ]);
  }
  return z;
}
// px: RGB, 16 bits per color, or 8 for a Uint8Array. TIFF strips are ZIP compressed; DNG stays uncompressed so every raw converter reads it.
async function tiff(px, W, H, dng, rec, mode, space, onp) {
  const bits = px.BYTES_PER_ELEMENT * 8,
    rows = dng ? H : 128,
    strips = [];
  if (dng) strips.push(new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
  else
    for (let y = 0; y < H; y += rows) {
      const n = Math.min(rows, H - y),
        o = px.slice(y * W * 3, (y + n) * W * 3);
      for (let j = 0; j < n; j++) for (let i = W * 3 - 1, a = j * W * 3; i > 2; i--) o[a + i] -= o[a + i - 3]; // predictor 2
      strips.push(await deflate(o));
      onp?.((y + n) / H);
    }
  const size = strips.map((s) => s.length),
    dir = (base) => {
      let p = base;
      const t = [
        ...tiffTags(rec, W, H, mode, space),
        [254, 4, [0]],
        [256, 4, [W]],
        [257, 4, [H]],
        [258, 3, [bits, bits, bits]],
        [259, 3, [dng ? 1 : 8]],
        [262, 3, [dng ? 34892 : 2]],
        [273, 4, size.map((n) => ((p += n + (n & 1)), p - n - (n & 1)))],
        [274, 3, [1]],
        [277, 3, [3]],
        [278, 4, [rows]],
        [279, 4, size],
        [284, 3, [1]],
        [282, 5, [300, 1]],
        [283, 5, [300, 1]],
        [296, 3, [2]],
      ];
      if (!dng) return [...t, [317, 3, [2]], [34675, 7, iccOf(space)]];
      const cm = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252],
        name = rec.exif?.model || 'Latent',
        asc = (s) => te.encode(s + '\0');
      return [
        ...t.filter((e) => ![271, 272].includes(e[0])),
        [271, 2, asc(rec.exif?.make || 'Latent')],
        [272, 2, asc(rec.exif?.model || 'Linear')],
        [50706, 1, [1, 4, 0, 0]],
        [50707, 1, [1, 1, 0, 0]],
        [50708, 2, asc(name + ' linear')],
        [50721, 10, cm.flatMap((v) => [Math.round(v * 10000), 10000])],
        [50728, 5, [1, 1, 1, 1, 1, 1]],
        [50778, 3, [21]],
        [50714, 4, [0]],
        [50717, 4, [65535]],
      ];
    };
  const len = ifd(dir(0), 8).length;
  return new Blob(
    [
      new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]),
      ifd(dir(8 + len), 8),
      ...strips.flatMap((s) => (s.length & 1 ? [s, new Uint8Array(1)] : [s])),
    ],
    {
      type: dng ? 'image/x-adobe-dng' : 'image/tiff',
    },
  );
}

// ---------- the export itself ----------
export const FORMATS = {
  jpeg: ['JPEG', 'jpg'],
  hdrjpeg: ['HDR JPEG (gain map)', 'jpg'],
  png: ['PNG', 'png'],
  png16: ['PNG 16-bit', 'png'],
  webp: ['WebP', 'webp'],
  tiff: ['TIFF 16-bit', 'tif'],
  tiff8: ['TIFF 8-bit', 'tif'],
  dng: ['DNG (linear, edits applied)', 'dng'],
  hdr: ['Radiance HDR', 'hdr'],
  original: ['Original file', ''],
  xmp: ['Original with settings (.xmp)', ''],
};
// What each format can carry, so the export window shows only choices that do something.
const CANVAS = ['jpeg', 'png', 'webp', 'tiff8'],
  DEEP = ['png16', 'tiff'];
export const can = {
  up: (f) => CANVAS.includes(f),
  space: (f) => [...CANVAS, ...DEEP].includes(f),
  finish: (f) => [...CANVAS, ...DEEP, 'hdrjpeg'].includes(f), // sharpening and watermark
  meta: (f) => [...CANVAS, ...DEEP, 'hdrjpeg', 'dng'].includes(f),
  deep: (f) => DEEP.includes(f),
};
export const EXPORT_DEF = {
  fmt: 'jpeg',
  q: 90,
  size: 'full',
  px: 2048,
  up: 1,
  space: 'srgb',
  sharp: 'screen',
  meta: 'all',
  name: '{name}',
  wm: { on: false, text: '', pos: 'br', opacity: 70, size: 20 },
};
export function nameFor(rec, tpl, i = 0) {
  const d = new Date(rec.taken || rec.added || Date.now()),
    z = (n) => String(n).padStart(2, '0'),
    base = rec.name.replace(/\.\w+$/, '') + (rec.copy ? '-v' + (rec.copy + 1) : '');
  return (
    (tpl || '{name}')
      .replace(/\{name\}/g, base)
      .replace(/\{title\}/g, rec.title || base)
      .replace(/\{date\}/g, `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`)
      .replace(/\{time\}/g, z(d.getHours()) + z(d.getMinutes()))
      .replace(/\{n\}/g, String(i + 1).padStart(3, '0'))
      .replace(/\{camera\}/g, rec.exif?.model || 'camera')
      .replace(/\{rating\}/g, rec.rating || 0)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim() || base
  );
}
export async function exportOne(rec, o, i = 0, onp, signal) {
  const nm = nameFor(rec, o.name, i);
  if (o.fmt === 'original') return [[rec.name, await fileBlob(rec)]];
  if (o.fmt === 'xmp')
    return [
      [rec.name, await fileBlob(rec)],
      [rec.name.replace(/\.\w+$/, '') + '.xmp', new Blob([toXMP(effective(rec.p), rec.name)], { type: 'text/xml' })],
    ];
  return withPhoto(rec, async (s) => {
    const E = engine(),
      p = effective(rec.p);
    await prepare(s, rec.p, null, true);
    let [w, h] = E.size(s, p);
    if (s.lin && s.tw < s.w && !(o.up > 1)) {
      const k = s.tw / s.w;
      if (o.size === 'full') {
        w = Math.round(w * k);
        h = Math.round(h * k);
      }
    }
    let k = 1;
    const long = Math.max(w, h),
      short = Math.min(w, h);
    if (o.size === 'long') k = o.px / long;
    else if (o.size === 'short') k = o.px / short;
    else if (o.size === 'mp') k = Math.sqrt((o.px * 1e6) / (w * h));
    else if (o.size === 'width') k = o.px / w;
    else if (o.size === 'height') k = o.px / h;
    const up = o.up > 1 && can.up(o.fmt) ? +o.up : 1;
    if (o.size !== 'full' && k > 1 && up === 1) k = Math.min(k, 1);
    let W = Math.max(1, Math.round(w * k)),
      H = Math.max(1, Math.round(h * k));
    if (W * H * up * up > 2.6e8 || Math.max(W, H) * up > 16000)
      throw new Error(`${rec.name} would be ${W * up} × ${H * up}, larger than a browser can save.`);
    const space = can.space(o.fmt) && SPACES[o.space] && (o.space !== 'prophoto' || can.deep(o.fmt)) ? o.space : 'srgb',
      amt = { screen: 0.45, matte: 0.9, glossy: 0.7 }[o.sharp] || 0,
      wm = o.wm?.on ? { ...o.wm, img: o.wm.file ? await createImageBitmap(o.wm.file) : null } : null;
    if (o.fmt === 'hdr') {
      const f = E.floats(s, p, Math.min(W, 4096), Math.round(H * Math.min(1, 4096 / W)), { out: 2 }),
        ww = Math.min(W, 4096),
        hh = Math.round(H * Math.min(1, 4096 / W)),
        sc = p.hdr ? [] : sceneLuma(E, s, p, ww, hh);
      for (let i2 = 0; i2 < sc.length; i2++) {
        const l = 0.2126 * f[i2 * 4] + 0.7152 * f[i2 * 4 + 1] + 0.0722 * f[i2 * 4 + 2],
          g = Math.max(1, Math.min(16, (sc[i2] * 2 ** p.exposure + 0.01) / (l + 0.01))) ** clamp((l - 0.35) / 0.4);
        for (let c = 0; c < 3; c++) f[i2 * 4 + c] *= g;
      }
      return [[nm + '.hdr', encodeHdr(f, ww, hh)]];
    }
    if (o.fmt === 'dng') return [[nm + '.dng', await tiff(await fullDeep(s, p, W, H, null, onp), W, H, true, rec, o.meta)]];
    if (can.deep(o.fmt)) {
      const u = await fullDeep(s, p, W, H, space, (v) => onp?.(v * 0.6)),
        end = (v) => onp?.(0.6 + v * 0.4);
      if (amt) sharpenDeep(u, W, H, amt);
      watermarkDeep(u, W, H, wm, space);
      if (o.fmt === 'png16') return [[nm + '.png', await png16(u, W, H, rec, o.meta, space, end)]];
      return [[nm + '.tif', await tiff(u, W, H, false, rec, o.meta, space, end)]];
    }
    let c = await fullCanvas(s, p, W, H, space, (v) => onp?.(v * (up > 1 ? 0.2 : 0.8)));
    if (up > 1) {
      const u = await enlarge(c, up === 2 ? 2 : 4, (v) => onp?.(0.2 + v * 0.75), signal);
      if (up === 3) {
        const t = canvas(W * 3, H * 3),
          x = t.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(u, 0, 0, t.width, t.height);
        c = t;
      } else c = u;
      W = c.width;
      H = c.height;
    }
    if (amt) sharpenCanvas(c, amt);
    watermark(c, wm, space);
    if (o.fmt === 'png') return [[nm + '.png', await tagPng(await toBlob(c, 'image/png'), rec, o.meta, W, H, space)]];
    if (o.fmt === 'webp') return [[nm + '.webp', await tagWebp(await toBlob(c, 'image/webp', o.q / 100), rec, o.meta, W, H, space)]];
    if (o.fmt === 'tiff8') {
      const x = c.getContext('2d'),
        u = new Uint8Array(W * H * 3);
      for (let y = 0, a = 0; y < H; y += 512) {
        const d = x.getImageData(0, y, W, Math.min(512, H - y)).data;
        for (let i = 0; i < d.length; i++) if (i % 4 < 3) u[a++] = d[i];
      }
      return [[nm + '.tif', await tiff(u, W, H, false, rec, o.meta, space)]];
    }
    if (o.fmt === 'hdrjpeg') return [[nm + '-hdr.jpg', (await hdrJpeg(s, p, c, rec, o.q / 100, o.meta)).blob]];
    let q = o.q / 100,
      b = await toBlob(c, 'image/jpeg', q);
    if (o.limit > 0 && b.size > o.limit * 1024) {
      // the best quality that fits
      let lo = 0.2,
        hi = q,
        fit = null;
      for (let n = 0; n < 7; n++) {
        q = (lo + hi) / 2;
        const t = await toBlob(c, 'image/jpeg', q);
        if (t.size > o.limit * 1024) hi = q;
        else {
          lo = q;
          fit = t;
        }
      }
      if (!fit) throw new Error(`${rec.name} does not fit in ${o.limit} KB at this size. Choose a smaller size or a higher limit.`);
      b = fit;
    }
    return [[nm + '.jpg', new Blob([await tagJpeg(b, rec, o.meta, W, H, '', '', space)], { type: 'image/jpeg' })]];
  });
}
export const infoLine = (rec) =>
  [
    rec.exif?.model,
    rec.exif?.lens,
    rec.exif?.fl && Math.round(rec.exif.fl) + ' mm',
    rec.exif?.f && 'f/' + rec.exif.f,
    fmtShutter(rec.exif?.t),
    rec.exif?.iso && 'ISO ' + rec.exif.iso,
  ]
    .filter(Boolean)
    .join('  ');
