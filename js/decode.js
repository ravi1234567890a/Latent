// Opens anything a photographer is likely to have: camera RAW, DNG, HEIC, TIFF, Radiance HDR and the web formats.
import { canvas, loadScript, clamp } from './util.js';
import { toHalf, decS, encS } from './engine.js';
import { decodeRaw, rawExif } from './raw.js';
import { readIcc, readNclx, toP3, toSrgb } from './raw-color.js';
export { rawThumb } from './raw.js';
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
  const e = await readTags(blob);
  if (!RAW_EXT.test(blob.name || '') || (e.model && e.lens && e.iso && e.taken)) return e;
  // Several RAW formats keep their details where only the RAW decoder looks.
  const r = await rawExif(blob).catch(() => ({}));
  for (const k in r) if (r[k] !== undefined && (e[k] === undefined || e[k] === '' || /[^\x20-\x7e]/.test(k === 'make' || k === 'model' || k === 'lens' ? e[k] : ''))) e[k] = r[k];
  return e;
}
async function readTags(blob) {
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
// ---------- color profiles ----------
// The color profile stored in a JPEG, PNG, WebP, HEIC or AVIF file, or null when it has none (which means sRGB).
async function profileIn(blob) {
  const u = new Uint8Array(await blob.slice(0, 2 ** 20).arrayBuffer()),
    v = new DataView(u.buffer),
    name = (p, n = 4) => String.fromCharCode(...u.subarray(p, p + n));
  try {
    if (v.getUint16(0) === 0xffd8) {
      const parts = [];
      for (let p = 2; u[p] === 0xff && u[p + 1] !== 0xda; p += 2 + v.getUint16(p + 2)) if (u[p + 1] === 0xe2 && name(p + 4, 11) === 'ICC_PROFILE') parts[u[p + 16]] = u.subarray(p + 18, p + 2 + v.getUint16(p + 2));
      return parts.length ? readIcc(new Uint8Array(await new Blob(parts.filter(Boolean)).arrayBuffer())) : null;
    }
    if (name(1, 3) === 'PNG') {
      let icc = null;
      for (let p = 8; p < u.length - 12 && name(p + 4) !== 'IDAT'; p += 12 + v.getUint32(p)) {
        if (name(p + 4) === 'cICP') return readNclx(u[p + 8], u[p + 9]);
        if (name(p + 4) !== 'iCCP') continue;
        await loadScript(vendor('fflate.js'));
        icc = readIcc(fflate.unzlibSync(u.subarray(u.indexOf(0, p + 8) + 2, p + 8 + v.getUint32(p))));
      }
      return icc;
    }
    if (name(0) === 'RIFF' && name(8) === 'WEBP') {
      for (let p = 12; p < u.length - 8; p += 8 + v.getUint32(p + 4, true) + (v.getUint32(p + 4, true) & 1)) if (name(p) === 'ICCP') return readIcc(u.subarray(p + 8, p + 8 + v.getUint32(p + 4, true)));
      return null;
    }
    if (name(4) === 'ftyp') {
      let p = 0;
      while (p < u.length - 8 && name(p + 4) !== 'meta') p += v.getUint32(p) || u.length;
      const end = Math.min(p + v.getUint32(p), u.length - 12);
      let r = null,
        bits = 8;
      for (p += 8; p < end; p++) {
        if (u[p] === 0x70 && name(p) === 'pixi') bits = Math.max(bits, u[p + 9]);
        if (u[p] !== 0x63 || name(p) !== 'colr') continue;
        const kind = name(p + 4);
        if (kind === 'prof' || kind === 'rICC') r = (!r?.icc && readIcc(u.subarray(p + 8, p - 4 + v.getUint32(p - 4)))) || r;
        else if (kind === 'nclx') r ||= readNclx(v.getUint16(p + 8), v.getUint16(p + 10));
      }
      return bits > 8 ? { ...(r || readNclx(1, 13)), bits } : r;
    }
  } catch {}
  return null;
}
// The browser converts any profile while drawing. A Display P3 canvas keeps the colors sRGB has no room for.
async function drawWide(blob, max) {
  const im = new Image(),
    url = URL.createObjectURL(blob);
  try {
    im.src = url;
    await im.decode();
    const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)),
      c = canvas(Math.round(im.naturalWidth * s), Math.round(im.naturalHeight * s)),
      x = c.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true });
    if (x.getContextAttributes?.().colorSpace !== 'display-p3') return null;
    x.imageSmoothingQuality = 'high';
    x.drawImage(im, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height, { colorSpace: 'display-p3' }).data;
    // Same numbers without the label, so nothing converts them back on the way to the GPU.
    const img = await createImageBitmap(new ImageData(d, c.width, c.height));
    c.width = 0;
    return { img, w: im.naturalWidth, h: im.naturalHeight, wide: true, rv: 3 };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
// Turns numbers in the file's own color space into linear light for the editor. at(i) reads channel value i, top is the largest one.
function linearize(at, top, n, step, prof) {
  const o = new Uint16Array(n * 4),
    m = prof.wide ? toP3(prof) : toSrgb(prof),
    lut = prof.curves.map((f) => Float32Array.from({ length: top + 1 }, (_, i) => f(i / top)));
  let mx = 1;
  for (let i = 0; i < n; i++) {
    let r = lut[0][at(i * step)],
      g = lut[1][at(i * step + 1)],
      b = lut[2][at(i * step + 2)];
    if (prof.system) {
      const k = Math.max(0.2627 * r + 0.678 * g + 0.0593 * b, 1e-6) ** 0.2 * HLG_SCALE; // HLG is stored as scene light; this is its picture on a 1000 nit screen
      r *= k;
      g *= k;
      b *= k;
    }
    for (let c = 0; c < 3; c++) {
      const v = Math.max(m[c * 3] * r + m[c * 3 + 1] * g + m[c * 3 + 2] * b, 0);
      if (v > mx) mx = v;
      o[i * 4 + c] = toHalf(v);
    }
    o[i * 4 + 3] = 0x3c00;
  }
  return { data: o, headroom: prof.hdr ? Math.min(mx, 64) : 1 };
}
const HLG_SCALE = (203 / 1000) ** 0.2;
async function decodeTiff(blob, old) {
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
      linear = !!big.t50706 || big.t34892,
      prof = !old && !linear && big.t34675 && readIcc(Uint8Array.from(big.t34675));
    if (prof && !prof.srgb) {
      const f = linearize((i) => v.getUint16(i * 2, le), 65535, w * h, spp, prof);
      return { img: { data: f.data, w, h }, w, h, wide: prof.wide, rv: 3 };
    }
    const lut = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) lut[i] = toHalf(linear ? i / 65535 : decS(i / 65535));
    for (let i = 0; i < w * h; i++) {
      for (let c = 0; c < 3; c++) o[i * 4 + c] = lut[v.getUint16((i * spp + c) * 2, le)];
      o[i * 4 + 3] = 0x3c00;
    }
    return { img: { data: o, w, h }, w, h };
  }
  const px = UTIF.toRGBA8(big),
    prof = !old && spp >= 3 && big.t262?.[0] === 2 && big.t34675 && readIcc(Uint8Array.from(big.t34675));
  if (prof && !prof.srgb) return { ...(await convert8(px, w, h, prof)), rv: 3 };
  return { img: await createImageBitmap(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h)), w, h };
}
// 8-bit numbers in the file's own color space, as 8-bit Display P3 or sRGB.
async function convert8(px, w, h, prof) {
  const d = new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4),
    m = prof.wide ? toP3(prof) : toSrgb(prof),
    lut = prof.curves.map((f) => Float32Array.from({ length: 256 }, (_, i) => f(i / 255))),
    back = Uint8Array.from({ length: 16385 }, (_, i) => Math.round(encS(i / 16384) * 255));
  if (!prof.p3)
    for (let i = 0; i < d.length; i += 4) {
      const r = lut[0][d[i]],
        g = lut[1][d[i + 1]],
        b = lut[2][d[i + 2]];
      for (let c = 0; c < 3; c++) d[i + c] = back[Math.round(clamp(m[c * 3] * r + m[c * 3 + 1] * g + m[c * 3 + 2] * b) * 16384)];
    }
  return { img: await createImageBitmap(new ImageData(d, w, h)), w, h, wide: prof.wide };
}
// HEIF files with more than 8 bits per color, from cameras and HDR phones, keep all of them.
function decodeDeep(L, bytes, prof) {
  const ctx = L._heif_context_alloc(),
    err = L._malloc(64),
    out = L._malloc(8),
    buf = L._malloc(bytes.length),
    ok = () => {
      if (new Int32Array(L.HEAPU8.buffer, err, 1)[0]) throw new Error('This HEIF file could not be read.');
      return new Uint32Array(L.HEAPU8.buffer, out, 1)[0];
    };
  let hd = 0,
    im = 0;
  try {
    L.HEAPU8.set(bytes, buf);
    L._heif_context_read_from_memory_without_copy(err, ctx, buf, bytes.length, 0);
    ok();
    L._heif_context_get_primary_image_handle(err, ctx, out);
    hd = ok();
    L._heif_decode_image(err, hd, out, 1, 14, 0); // RGB, three little endian 16-bit numbers per pixel
    im = ok();
    const w = L._heif_image_get_width(im, 10),
      h = L._heif_image_get_height(im, 10),
      bits = L._heif_image_get_bits_per_pixel_range(im, 10),
      p = L._heif_image_get_plane_readonly(im, 10, out),
      row = new Int32Array(L.HEAPU8.buffer, out, 1)[0] / 2,
      u = new Uint16Array(L.HEAPU8.buffer, p, row * h),
      top = 2 ** bits - 1,
      gap = row - w * 3,
      f = linearize(gap ? (i) => u[i + ((i / (w * 3)) | 0) * gap] & top : (i) => u[i] & top, top, w * h, 3, prof);
    return { img: { data: f.data, w, h }, w, h, headroom: f.headroom, wide: prof.wide, rv: 3 };
  } finally {
    if (im) L._heif_image_release(im);
    if (hd) L._heif_image_handle_release(hd);
    L._heif_context_free(ctx);
    for (const q of [err, out, buf]) L._free(q);
  }
}
async function decodeHeic(blob, max, old) {
  const prof = old ? null : await profileIn(blob),
    deep = prof?.bits > 8 && !phone;
  if (!deep && prof?.wide) {
    const r = await drawWide(blob, max);
    if (r) return r;
  }
  if (!deep) try {
    const b = await createImageBitmap(blob);
    return { img: b, w: b.width, h: b.height };
  } catch {}
  await loadScript(vendor('heif/libheif-bundle.js'));
  let L = window.libheif;
  if (typeof L === 'function') L = L();
  if (L?.then) L = await L;
  if (L.ready) await L.ready;
  if (prof?.bits > 8)
    try {
      return decodeDeep(L, new Uint8Array(await blob.arrayBuffer()), prof);
    } catch (e) {
      console.warn('heif', e.message);
    }
  const im = new L.HeifDecoder().decode(new Uint8Array(await blob.arrayBuffer()))[0];
  if (!im) throw new Error('This HEIC file has no readable image.');
  const w = im.get_width(),
    h = im.get_height(),
    id = new ImageData(w, h);
  await new Promise((r, j) => im.display(id, (x) => (x ? r() : j(new Error('HEIC decoding failed.')))));
  if (prof && !prof.srgb) return { ...(await convert8(id.data, w, h, prof)), rv: 3 };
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

// old: 1 reads a file the way the first version of the app did, 2 the way the RAW decoder did before wide color. For photos edited back then.
export async function decode(blob, name, max = MAXDIM, old = false) {
  const k = kindOf(name);
  let r;
  if (k === 'raw') r = await decodeRaw(blob, name, max, old, phone);
  else if (k === 'hdr') r = decodeHdr(new Uint8Array(await blob.arrayBuffer()));
  else if (k === 'tiff') r = await decodeTiff(blob, old);
  else if (k === 'heic') r = await decodeHeic(blob, max, old);
  else if (!old && (await profileIn(blob))?.wide && (r = await drawWide(blob, max))) {
    // read as Display P3
  } else {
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
