// Opens anything a photographer is likely to have: camera RAW, DNG, HEIC, TIFF, Radiance HDR and the web formats.
import { canvas, loadScript, clamp } from './util.js';
import { toHalf, encS, decS } from './engine.js';
export const RAW_EXT =
  /\.(3fr|ari|arw|bay|cap|cr2|cr3|crw|dcr|dcs|dng|erf|fff|gpr|iiq|k25|kdc|mdc|mef|mos|mrw|nef|nrw|orf|pef|ptx|raf|raw|rw2|rwl|sr2|srf|srw|x3f)$/i;
export const IMG_EXT = /\.(jpe?g|jfif|png|webp|avif|gif|bmp|svg|heic|heif|hif|tiff?|hdr)$/i;
export const ACCEPT = 'image/*,.dng,.cr2,.cr3,.nef,.nrw,.arw,.raf,.orf,.rw2,.pef,.srw,.x3f,.3fr,.iiq,.rwl,.heic,.heif,.tif,.tiff,.hdr';
export const kindOf = (n) =>
  RAW_EXT.test(n) ? 'raw' : /\.hdr$/i.test(n) ? 'hdr' : /\.(heic|heif|hif)$/i.test(n) ? 'heic' : /\.tiff?$/i.test(n) ? 'tiff' : 'img';
const phone = matchMedia('(pointer:coarse)').matches;
export const MAXDIM = phone ? 4096 : 8192;
const vendor = (p) => new URL('../vendor/' + p, import.meta.url).href;

export async function readExif(blob) {
  await loadScript(vendor('exifr.js'));
  try {
    const e = await exifr.parse(blob, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false, mergeOutput: true });
    if (!e) return {};
    return {
      make: e.Make?.trim?.(),
      model: e.Model?.trim?.(),
      lens: e.LensModel || e.Lens,
      fl: +e.FocalLength || undefined,
      f: +e.FNumber || undefined,
      t: +e.ExposureTime || undefined,
      iso: +(Array.isArray(e.ISO) ? e.ISO[0] : e.ISO) || undefined,
      taken: e.DateTimeOriginal instanceof Date ? +e.DateTimeOriginal : undefined,
      gps: isFinite(e.latitude) ? [e.latitude, e.longitude] : undefined,
      rating: +e.Rating || 0,
      copyright: typeof e.Copyright === 'string' ? e.Copyright : undefined,
      artist: typeof e.Artist === 'string' ? e.Artist : undefined,
      keywords: [].concat(e.Keywords || e.subject || []).map(String),
      caption:
        typeof e.description === 'string'
          ? e.description
          : e.description?.value || (typeof e.ImageDescription === 'string' ? e.ImageDescription : undefined),
      dist: +e.SubjectDistance || undefined,
    };
  } catch {
    return {};
  }
}
async function rawLib() {
  const L = (await import(vendor('libraw/index.js'))).default;
  return new L();
}
export async function rawThumb(blob) {
  const r = await rawLib();
  try {
    await r.open(new Uint8Array(await blob.arrayBuffer()), { halfSize: true });
    const t = await r.thumbnailData();
    const d = t?.data || t;
    if (!d?.length || d[0] !== 0xff) return null;
    return new Blob([d], { type: 'image/jpeg' });
  } catch {
    return null;
  } finally {
    r.dispose();
  }
}

async function decodeRaw(blob, name) {
  const lib = await rawLib();
  let im, meta, th;
  try {
    await lib.open(new Uint8Array(await blob.arrayBuffer()), {
      useCameraWb: true,
      outputBps: 16,
      gamm: [1, 1],
      noAutoBright: true,
      outputColor: 1,
      highlight: 2,
      userQual: 3,
      halfSize: phone,
    });
    meta = await lib.metadata().catch(() => ({}));
    im = await lib.imageData();
    try {
      const t = await lib.thumbnailData();
      const d = t?.data || t;
      if (d?.[0] === 0xff) th = await createImageBitmap(new Blob([d], { type: 'image/jpeg' }), { imageOrientation: 'none' });
    } catch {}
  } catch (e) {
    lib.dispose();
    const t = await rawThumb(blob);
    if (t) {
      const b = await createImageBitmap(t);
      return {
        img: b,
        w: b.width,
        h: b.height,
        note: `This camera's RAW data could not be decoded, so the embedded preview of ${name} is open instead.`,
      };
    }
    throw new Error(`${name} uses a RAW format this decoder cannot read.`);
  }
  lib.dispose();
  const { width: w, height: h } = im,
    d = im.data,
    ch = im.colors || (d.length / (w * h)) | 0,
    u = d instanceof Uint16Array ? d : new Uint16Array(d.buffer, d.byteOffset, d.byteLength >> 1);
  // Match brightness to the camera's own preview, then fit a tone curve to it (the "camera match" starting point).
  const N = 4096,
    st = Math.max(1, Math.floor((w * h) / 60000)),
    ys = [];
  for (let i = 0; i < w * h; i += st) {
    const k = i * ch;
    ys.push((0.2126 * u[k] + 0.7152 * u[k + 1] + 0.0722 * u[k + 2]) / 65535);
  }
  ys.sort((a, b) => a - b);
  const q = (t) => ys[Math.min(ys.length - 1, (t * ys.length) | 0)];
  let gain = clamp(0.92 / Math.max(q(0.995), 0.02), 1, 8),
    curve = null;
  if (th) {
    const c = canvas(256, (256 * th.height) / th.width),
      x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(th, 0, 0, c.width, c.height);
    const t = x.getImageData(0, 0, c.width, c.height).data,
      ts = [];
    for (let i = 0; i < t.length; i += 4)
      ts.push(0.2126 * decS(t[i] / 255) + 0.7152 * decS(t[i + 1] / 255) + 0.0722 * decS(t[i + 2] / 255));
    ts.sort((a, b) => a - b);
    const tq = (z) => ts[Math.min(ts.length - 1, (z * ts.length) | 0)];
    const g = [0.5, 0.7, 0.85].map((z) => tq(z) / Math.max(q(z), 1e-4)).sort((a, b) => a - b)[1];
    gain = clamp(g, 0.8, 8);
    const pts = [[0, 0]];
    for (const z of [0.12, 0.35, 0.6, 0.82, 0.94]) {
      const a = encS(Math.min(1, q(z) * gain)),
        b = encS(tq(z));
      if (a > pts.at(-1)[0] + 0.09 && a < 0.93) pts.push([+a.toFixed(3), +clamp(b, pts.at(-1)[1] + 0.01, 0.985).toFixed(3)]);
    }
    pts.push([1, 1]);
    if (pts.length > 2) curve = pts;
    th.close();
  }
  const o = new Uint16Array(w * h * 4),
    lut = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) lut[i] = toHalf((i / 65535) * gain);
  for (let i = 0, j = 0, k = 0; k < o.length; i += ch, k += 4) {
    o[k] = lut[u[i]];
    o[k + 1] = lut[u[i + 1]];
    o[k + 2] = lut[u[i + 2]];
    o[k + 3] = 0x3c00;
  }
  const full = phone ? 2 : 1;
  return { img: { data: o, w, h }, w: w * full, h: h * full, headroom: Math.max(1, gain), curve, raw: true };
}
async function decodeTiff(blob) {
  await loadScript(vendor('fflate.js'));
  window.pako ||= { inflate: (d) => fflate.unzlibSync(d), inflateRaw: (d) => fflate.inflateSync(d) };
  await loadScript(vendor('utif.js'));
  const buf = await blob.arrayBuffer(),
    ifds = UTIF.decode(buf);
  let big = ifds[0],
    vs = 0;
  for (const d of ifds) {
    const s = (d.t256?.[0] || 0) * (d.t257?.[0] || 0);
    if (s > vs) {
      vs = s;
      big = d;
    }
  }
  UTIF.decodeImage(buf, big, ifds);
  const w = big.width,
    h = big.height,
    bps = big.t258?.[0] || 8,
    spp = big.t277?.[0] || 3;
  if (bps === 16 && spp >= 3 && big.data.length >= w * h * spp * 2) {
    const v = new DataView(big.data.buffer, big.data.byteOffset),
      le = big.isLE !== false,
      o = new Uint16Array(w * h * 4),
      linear = !!big.t50706 || big.t34892;
    const lut = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) lut[i] = toHalf(linear ? i / 65535 : decS(i / 65535));
    for (let i = 0; i < w * h; i++) {
      for (let c = 0; c < 3; c++) o[i * 4 + c] = lut[v.getUint16((i * spp + c) * 2, le)];
      o[i * 4 + 3] = 0x3c00;
    }
    return { img: { data: o, w, h }, w, h };
  }
  const px = UTIF.toRGBA8(big);
  return { img: await createImageBitmap(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h)), w, h };
}
async function decodeHeic(blob) {
  try {
    const b = await createImageBitmap(blob);
    return { img: b, w: b.width, h: b.height };
  } catch {}
  await loadScript(vendor('heif/libheif-bundle.js'));
  let L = window.libheif;
  if (typeof L === 'function') L = L();
  if (L?.then) L = await L;
  if (L.ready) await L.ready;
  const im = new L.HeifDecoder().decode(new Uint8Array(await blob.arrayBuffer()))[0];
  if (!im) throw new Error('This HEIC file has no readable image.');
  const w = im.get_width(),
    h = im.get_height(),
    id = new ImageData(w, h);
  await new Promise((r, j) => im.display(id, (x) => (x ? r() : j(new Error('HEIC decoding failed.')))));
  return { img: await createImageBitmap(id), w, h };
}
export function decodeHdr(u8) {
  // Radiance RGBE
  let p = 0;
  const line = () => {
    let s = '';
    while (u8[p] !== 10) s += String.fromCharCode(u8[p++]);
    p++;
    return s;
  };
  while (line() !== '');
  const m = line().match(/-Y (\d+) \+X (\d+)/),
    h = +m[1],
    w = +m[2],
    o = new Uint16Array(w * h * 4),
    row = new Uint8Array(w * 4);
  let mx = 1;
  for (let y = 0; y < h; y++) {
    if (u8[p] === 2 && u8[p + 1] === 2 && w >= 8 && w < 32768) {
      p += 4;
      for (let c = 0; c < 4; c++)
        for (let x = 0; x < w;) {
          let n = u8[p++];
          if (n > 128) {
            n -= 128;
            const v = u8[p++];
            while (n--) row[x++ * 4 + c] = v;
          } else while (n--) row[x++ * 4 + c] = u8[p++];
        }
    } else {
      row.set(u8.subarray(p, p + w * 4));
      p += w * 4;
    }
    for (let x = 0; x < w; x++) {
      const e = row[x * 4 + 3],
        f = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) {
        const v = row[x * 4 + c] * f;
        if (v > mx) mx = v;
        o[(y * w + x) * 4 + c] = toHalf(v);
      }
      o[(y * w + x) * 4 + 3] = 0x3c00;
    }
  }
  return { img: { data: o, w, h }, w, h, headroom: Math.min(mx, 64), raw: true };
}
export function encodeHdr(f, w, h) {
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`),
    o = new Uint8Array(head.length + w * h * 4);
  o.set(head);
  let p = head.length;
  for (let i = 0; i < w * h; i++) {
    const r = f[i * 4],
      g = f[i * 4 + 1],
      b = f[i * 4 + 2],
      m = Math.max(r, g, b);
    if (m > 1e-32) {
      const e = Math.ceil(Math.log2(m) + 1e-9),
        s = (256 / 2 ** e) * 0.9999;
      o[p] = r * s;
      o[p + 1] = g * s;
      o[p + 2] = b * s;
      o[p + 3] = e + 128;
    }
    p += 4;
  }
  return new Blob([o], { type: 'image/vnd.radiance' });
}

export async function decode(blob, name, max = MAXDIM) {
  const k = kindOf(name);
  let r;
  if (k === 'raw') r = await decodeRaw(blob, name);
  else if (k === 'hdr') r = decodeHdr(new Uint8Array(await blob.arrayBuffer()));
  else if (k === 'tiff') r = await decodeTiff(blob);
  else if (k === 'heic') r = await decodeHeic(blob);
  else {
    let b;
    try {
      b = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      throw new Error(`${name} is not an image this browser can open.`);
    }
    r = { img: b, w: b.width, h: b.height };
  }
  const long = r.img.data instanceof Uint16Array ? 0 : Math.max(r.img.width, r.img.height); // very large bitmaps are scaled to what the GPU can hold
  if (long > max) {
    const s = max / long,
      b = await createImageBitmap(r.img, {
        resizeWidth: Math.round(r.img.width * s),
        resizeHeight: Math.round(r.img.height * s),
        resizeQuality: 'high',
      });
    r.img.close();
    r.img = b;
  }
  return r;
}
