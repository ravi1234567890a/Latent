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

// Full-size render in tiles, so big photos fit in memory on phones too.
export async function fullCanvas(s, p, W, H, out, onp) {
  const E = engine(),
    T = 2048,
    c = canvas(W, H),
    x = c.getContext('2d', { colorSpace: out === 1 ? 'display-p3' : 'srgb', willReadFrequently: true });
  if (!x) throw new Error('This device ran out of memory for that size. Try a smaller export.');
  const nx = Math.ceil(W / T),
    ny = Math.ceil(H / T);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const w = Math.min(T, W - i * T),
        h = Math.min(T, H - j * T),
        id = E.pixels(s, p, w, h, { out, view: [(i * T) / W, (j * T) / H, w / W, h / H] });
      x.putImageData(out === 1 ? new ImageData(id.data, w, h, { colorSpace: 'display-p3' }) : id, i * T, j * T);
      onp?.((j * nx + i + 1) / (nx * ny));
      await tick();
    }
  return c;
}
async function fullFloats(s, p, W, H, out) {
  const E = engine(),
    T = 2048,
    o = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y += T)
    for (let x = 0; x < W; x += T) {
      const w = Math.min(T, W - x),
        h = Math.min(T, H - y),
        d = E.floats(s, p, w, h, { out, view: [x / W, y / H, w / W, h / H] });
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const a = ((y + j) * W + x + i) * 3,
            b = (j * w + i) * 4;
          o[a] = d[b];
          o[a + 1] = d[b + 1];
          o[a + 2] = d[b + 2];
        }
      await tick();
    }
  return o;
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
export function watermark(c, w) {
  if (!w?.on || (!w.text && !w.img)) return;
  const x = c.getContext('2d'),
    L = Math.min(c.width, c.height),
    m = L * 0.035,
    ax = 'lcr'.indexOf(w.pos?.[1] ?? 'r'),
    ay = 'tmb'.indexOf(w.pos?.[0] ?? 'b');
  x.save();
  x.globalAlpha = (w.opacity ?? 70) / 100;
  let W, H;
  if (w.img) {
    W = ((L * (w.size || 20)) / 100) * 1.5;
    H = (W * w.img.height) / w.img.width;
  } else {
    H = ((L * (w.size || 20)) / 100) * 0.22;
    x.font = `600 ${H}px Geist, sans-serif`;
    W = x.measureText(w.text).width;
  }
  const px = ax === 0 ? m : ax === 1 ? (c.width - W) / 2 : c.width - W - m,
    py = ay === 0 ? m : ay === 1 ? (c.height - H) / 2 : c.height - H - m;
  if (w.img) x.drawImage(w.img, px, py, W, H);
  else {
    x.textBaseline = 'top';
    x.shadowColor = 'rgba(0,0,0,.55)';
    x.shadowBlur = H * 0.3;
    x.fillStyle = w.color || '#fff';
    x.fillText(w.text, px, py);
  }
  x.restore();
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
async function exifBytes(rec, W, H, mode) {
  await loadScript(new URL('../vendor/piexif.js', import.meta.url).href);
  const P = piexif,
    e = rec.exif || {},
    z = {},
    x = {},
    g = {},
    u = (s) => unescape(encodeURIComponent(String(s)));
  z[P.ImageIFD.Software] = 'Latent';
  if (mode !== 'none') {
    const cr = rec.copyright || e.copyright,
      ar = rec.artist || e.artist;
    if (cr) z[P.ImageIFD.Copyright] = u(cr);
    if (ar) z[P.ImageIFD.Artist] = u(ar);
  }
  if (mode === 'all' || mode === 'nogps') {
    if (rec.caption) z[P.ImageIFD.ImageDescription] = u(rec.caption);
    if (e.make) z[P.ImageIFD.Make] = u(e.make);
    if (e.model) z[P.ImageIFD.Model] = u(e.model);
    if (rec.taken) x[P.ExifIFD.DateTimeOriginal] = dstr(rec.taken);
    if (e.t) x[P.ExifIFD.ExposureTime] = e.t < 0.4 ? [1, Math.round(1 / e.t)] : rat(e.t);
    if (e.f) x[P.ExifIFD.FNumber] = rat(e.f);
    if (e.iso) x[P.ExifIFD.ISOSpeedRatings] = Math.min(65535, e.iso);
    if (e.fl) x[P.ExifIFD.FocalLength] = rat(e.fl);
    if (e.lens) x[P.ExifIFD.LensModel] = u(e.lens);
    if (rec.gps && mode === 'all') {
      const [a, b] = rec.gps;
      g[P.GPSIFD.GPSLatitudeRef] = a < 0 ? 'S' : 'N';
      g[P.GPSIFD.GPSLatitude] = P.GPSHelper.degToDmsRational(Math.abs(a));
      g[P.GPSIFD.GPSLongitudeRef] = b < 0 ? 'W' : 'E';
      g[P.GPSIFD.GPSLongitude] = P.GPSHelper.degToDmsRational(Math.abs(b));
    }
  }
  x[P.ExifIFD.PixelXDimension] = W;
  x[P.ExifIFD.PixelYDimension] = H;
  const s = P.dump({ '0th': z, Exif: x, GPS: g }),
    o = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
  return o;
}
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
function xmpPacket(rec, mode, extra = '', ns = '') {
  const kw = mode === 'all' || mode === 'nogps' ? rec.keywords || [] : [];
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ${ns}${mode !== 'none' && rec.rating ? ` xmp:Rating="${rec.rating}"` : ''}>${kw.length ? `<dc:subject><rdf:Bag>${kw.map((k) => `<rdf:li>${xml(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>` : ''}${rec.title && mode !== 'none' ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(rec.title)}</rdf:li></rdf:Alt></dc:title>` : ''}${extra}</rdf:Description></rdf:RDF></x:xmpmeta>`;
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
    if (j[p + 1] === 0xe2 || j[p + 1] < 0xe0 || j[p + 1] > 0xef) keep.push(j.subarray(p, p + n));
    p += n;
  }
  return [keep, j.subarray(p)];
}; // keeps the colour profile
async function tagJpeg(blob, rec, mode, W, H, xmpExtra, ns) {
  const j = new Uint8Array(await blob.arrayBuffer()),
    [k, rest] = stripApp(j);
  return cat(
    new Uint8Array([0xff, 0xd8]),
    seg(0xe1, await exifBytes(rec, W, H, mode)),
    seg(0xe1, te.encode('http://ns.adobe.com/xap/1.0/\0' + xmpPacket(rec, mode, xmpExtra, ns))),
    ...k,
    rest,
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
function tiff(px, W, H, dng, rec) {
  // px: Uint16 RGB
  const E = [],
    extra = [];
  let off = 8;
  const add = (t, ty, v) => E.push([t, ty, v]);
  const strip = px.byteLength;
  const asc = (s) => te.encode(s + '\0');
  add(254, 4, [0]);
  add(256, 4, [W]);
  add(257, 4, [H]);
  add(258, 3, [16, 16, 16]);
  add(259, 3, [1]);
  add(262, 3, [dng ? 34892 : 2]);
  add(273, 4, [0]);
  add(274, 3, [1]);
  add(277, 3, [3]);
  add(278, 4, [H]);
  add(279, 4, [strip]);
  add(284, 3, [1]);
  add(305, 2, asc('Latent'));
  if (!dng) {
    add(282, 5, [300, 1]);
    add(283, 5, [300, 1]);
    add(296, 3, [2]);
    add(339, 3, [1, 1, 1]);
  }
  if (dng) {
    const cm = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];
    add(271, 2, asc(rec.exif?.make || 'Latent'));
    add(272, 2, asc(rec.exif?.model || 'Linear'));
    add(50706, 1, new Uint8Array([1, 4, 0, 0]));
    add(50707, 1, new Uint8Array([1, 1, 0, 0]));
    add(50708, 2, asc((rec.exif?.model || 'Latent') + ' linear'));
    add(
      50721,
      10,
      cm.flatMap((v) => [Math.round(v * 10000), 10000]),
    );
    add(50728, 5, [1, 1, 1, 1, 1, 1]);
    add(50778, 3, [21]);
    add(50714, 4, [0]);
    add(50717, 4, [65535]);
  }
  E.sort((a, b) => a[0] - b[0]);
  const sz = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 },
    head = 8 + 2 + E.length * 12 + 4;
  let ex = head;
  const buf = [],
    dir = new ArrayBuffer(head),
    v = new DataView(dir);
  v.setUint16(0, 0x4949);
  v.setUint16(2, 42, true);
  v.setUint32(4, 8, true);
  v.setUint16(8, E.length, true);
  const enc = (ty, a) => {
    if (a instanceof Uint8Array) return a;
    const o = new DataView(new ArrayBuffer(a.length * (ty === 3 ? 2 : 4)));
    a.forEach((x, i) => (ty === 3 ? o.setUint16(i * 2, x, true) : ty === 10 ? o.setInt32(i * 4, x, true) : o.setUint32(i * 4, x, true)));
    return new Uint8Array(o.buffer);
  };
  let stripAt;
  E.forEach(([t, ty, a], i) => {
    const b = enc(ty, a),
      n = ty === 5 || ty === 10 ? a.length / 2 : a.length,
      q = 10 + i * 12;
    v.setUint16(q, t, true);
    v.setUint16(q + 2, ty, true);
    v.setUint32(q + 4, n, true);
    if (t === 273) stripAt = q + 8;
    if (b.length <= 4) new Uint8Array(dir).set(b, q + 8);
    else {
      v.setUint32(q + 8, ex, true);
      const pad = b.length % 2 ? cat(b, new Uint8Array(1)) : b;
      buf.push(pad);
      ex += pad.length;
    }
  });
  if (ex % 2) {
    buf.push(new Uint8Array(1));
    ex++;
  }
  v.setUint32(stripAt, ex, true);
  return new Blob([dir, ...buf, px], { type: dng ? 'image/x-adobe-dng' : 'image/tiff' });
}

// ---------- the export itself ----------
export const FORMATS = {
  jpeg: ['JPEG', 'jpg'],
  hdrjpeg: ['HDR JPEG (gain map)', 'jpg'],
  png: ['PNG', 'png'],
  webp: ['WebP', 'webp'],
  tiff: ['TIFF 16-bit', 'tif'],
  dng: ['DNG (linear, edits applied)', 'dng'],
  hdr: ['Radiance HDR', 'hdr'],
  original: ['Original file', ''],
  xmp: ['Original with settings (.xmp)', ''],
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
    const up = o.up > 1 && ['jpeg', 'png', 'webp'].includes(o.fmt) ? +o.up : 1;
    if (o.size !== 'full' && k > 1 && up === 1) k = Math.min(k, 1);
    let W = Math.max(1, Math.round(w * k)),
      H = Math.max(1, Math.round(h * k));
    if (W * H * up * up > 2.6e8 || Math.max(W, H) * up > 16000)
      throw new Error(`${rec.name} would be ${W * up} × ${H * up}, larger than a browser can save.`);
    const sp = o.space === 'p3' ? 1 : 0;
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
    if (o.fmt === 'tiff' || o.fmt === 'dng') {
      const f = await fullFloats(s, p, W, H, o.fmt === 'dng' ? 4 : 0),
        u = new Uint16Array(f.length);
      for (let i2 = 0; i2 < f.length; i2++) u[i2] = clamp(f[i2]) * 65535 + 0.5;
      return [[nm + (o.fmt === 'dng' ? '.dng' : '.tif'), tiff(u, W, H, o.fmt === 'dng', rec)]];
    }
    let c = await fullCanvas(s, p, W, H, sp, (v) => onp?.(v * (up > 1 ? 0.2 : 0.8)));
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
    if (o.sharp && o.sharp !== 'none') sharpenCanvas(c, { screen: 0.45, matte: 0.9, glossy: 0.7 }[o.sharp] ?? 0.45);
    if (o.wm?.on) {
      let w2 = o.wm;
      if (o.wm.file) w2 = { ...o.wm, img: await createImageBitmap(o.wm.file) };
      watermark(c, w2);
    }
    if (o.fmt === 'png') return [[nm + '.png', await toBlob(c, 'image/png')]];
    if (o.fmt === 'webp') return [[nm + '.webp', await toBlob(c, 'image/webp', o.q / 100)]];
    if (o.fmt === 'hdrjpeg') return [[nm + '-hdr.jpg', (await hdrJpeg(s, p, c, rec, o.q / 100, o.meta)).blob]];
    let q = o.q / 100,
      b = await toBlob(c, 'image/jpeg', q);
    if (o.limit > 0) {
      let lo = 0.3,
        hi = q;
      for (let i2 = 0; i2 < 6 && b.size > o.limit * 1024; i2++) {
        q = (lo + hi) / 2;
        const t = await toBlob(c, 'image/jpeg', q);
        if (t.size > o.limit * 1024) hi = q;
        else {
          lo = q;
        }
        b = t;
      }
      if (b.size > o.limit * 1024) b = await toBlob(c, 'image/jpeg', lo);
    }
    return [[nm + '.jpg', new Blob([await tagJpeg(b, rec, o.meta, W, H)], { type: 'image/jpeg' })]];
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
