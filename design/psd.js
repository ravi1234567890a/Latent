// Reads and writes Photoshop files: 8-bit RGB (and grayscale when reading), with layers, masks, blend modes,
// opacity, clipping and visibility. Follows Adobe's published "Photoshop File Format" layout.
import { canvas } from '../js/util.js';

// Canvas blend mode -> the four letter key in the file.
const KEYS = {
  'source-over': 'norm',
  darken: 'dark',
  multiply: 'mul ',
  'color-burn': 'idiv',
  lighten: 'lite',
  screen: 'scrn',
  'color-dodge': 'div ',
  lighter: 'lddg',
  overlay: 'over',
  'soft-light': 'sLit',
  'hard-light': 'hLit',
  difference: 'diff',
  exclusion: 'smud',
  hue: 'hue ',
  saturation: 'sat ',
  color: 'colr',
  luminosity: 'lum ',
};
const MODES = Object.fromEntries(Object.entries(KEYS).map(([a, b]) => [b, a]));

// ---------- writing ----------
class Out {
  parts = [];
  length = 0;
  push(a) {
    this.parts.push(a);
    this.length += a.length;
  }
  u8(...v) {
    this.push(Uint8Array.from(v));
  }
  u16(v) {
    this.u8((v >> 8) & 255, v & 255);
  }
  u32(v) {
    this.u8((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  }
  text(s) {
    this.push(Uint8Array.from(s, (c) => c.charCodeAt(0) & 255));
  }
  // A part that starts with its own length.
  block(inner) {
    this.u32(inner.length);
    for (const p of inner.parts) this.push(p);
  }
}
// PackBits, the run length code Photoshop uses, one row at a time.
function packRow(row, out) {
  let n = 0,
    i = 0;
  while (i < row.length) {
    let run = 1;
    while (run < 128 && i + run < row.length && row[i + run] === row[i]) run++;
    if (run > 2) {
      out[n++] = 257 - run;
      out[n++] = row[i];
      i += run;
      continue;
    }
    let j = i + 1;
    while (j < row.length && j - i < 128 && !(row[j] === row[j + 1] && row[j] === row[j + 2])) j++;
    out[n++] = j - i - 1;
    out.set(row.subarray(i, j), n);
    n += j - i;
    i = j;
  }
  return out.slice(0, n);
}
// Row lengths and rows of one plane.
function pack(plane, w, h) {
  const counts = new Uint8Array(h * 2),
    rows = [],
    tmp = new Uint8Array(w * 2 + 2);
  for (let y = 0; y < h; y++) {
    const r = packRow(plane.subarray(y * w, (y + 1) * w), tmp);
    counts[y * 2] = r.length >> 8;
    counts[y * 2 + 1] = r.length & 255;
    rows.push(r);
  }
  return { counts, rows };
}
const planes = (c) => {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data,
    n = c.width * c.height;
  return [0, 1, 2, 3].map((k) => {
    const p = new Uint8Array(n);
    for (let i = 0; i < n; i++) p[i] = d[i * 4 + k];
    return p;
  });
};
function channel(plane, w, h) {
  const o = new Out(),
    { counts, rows } = pack(plane, w, h);
  o.u16(1);
  o.push(counts);
  rows.forEach((r) => o.push(r));
  return o;
}
// layers bottom first: {name, canvas, opacity, hidden, blend, clip, mask: {gray, disabled}}. All canvases are w by h.
export function writePsd({ w, h, layers, merged }) {
  const records = new Out(),
    pixels = new Out();
  for (const l of layers) {
    const [r, g, b, a] = planes(l.canvas);
    const list = [
      [-1, a],
      [0, r],
      [1, g],
      [2, b],
    ];
    if (l.mask) list.push([-2, planes(l.mask.gray)[0]]);
    for (const v of [0, 0, h, w]) records.u32(v);
    records.u16(list.length);
    for (const [id, p] of list) {
      const data = channel(p, w, h);
      records.u16(id & 0xffff);
      records.u32(data.length);
      data.parts.forEach((q) => pixels.push(q));
    }
    records.text('8BIM' + (KEYS[l.blend] || 'norm'));
    records.u8(Math.round(l.opacity * 255), l.clip ? 1 : 0, l.hidden ? 2 : 0, 0);
    const extra = new Out();
    if (l.mask) {
      extra.u32(20);
      for (const v of [0, 0, h, w]) extra.u32(v);
      extra.u8(0, l.mask.disabled ? 2 : 0, 0, 0);
    } else extra.u32(0);
    extra.u32(0); // blending ranges
    // Old style name, then the full Unicode one.
    const short = [...l.name].slice(0, 200).map((c) => (c.charCodeAt(0) < 128 ? c : '?')).join('');
    extra.u8(short.length);
    extra.text(short);
    extra.push(new Uint8Array((4 - ((short.length + 1) % 4)) % 4));
    extra.text('8BIMluni');
    const name = l.name.slice(0, 250);
    extra.u32(4 + name.length * 2 + (name.length % 2) * 2);
    extra.u32(name.length);
    for (let i = 0; i < name.length; i++) extra.u16(name.charCodeAt(i));
    if (name.length % 2) extra.u16(0);
    records.block(extra);
  }
  const info = new Out();
  info.u16(-layers.length & 0xffff); // negative: the flat picture carries transparency
  records.parts.forEach((p) => info.push(p));
  pixels.parts.forEach((p) => info.push(p));
  if (info.length % 2) info.u8(0);
  const section = new Out();
  section.block(info);
  section.u32(0);
  const file = new Out();
  file.text('8BPS');
  file.u16(1);
  file.push(new Uint8Array(6));
  file.u16(4);
  file.u32(h);
  file.u32(w);
  file.u16(8);
  file.u16(3);
  file.u32(0); // color mode data
  file.u32(0); // image resources
  file.block(section);
  file.u16(1);
  const flat = planes(merged).map((p) => pack(p, w, h));
  flat.forEach((p) => file.push(p.counts));
  flat.forEach((p) => p.rows.forEach((r) => file.push(r)));
  return new Blob(file.parts, { type: 'image/vnd.adobe.photoshop' });
}

// ---------- reading ----------
function unpack(src, out) {
  let i = 0,
    n = 0;
  while (i < src.length && n < out.length) {
    const c = src[i++];
    if (c < 128) {
      out.set(src.subarray(i, i + c + 1).subarray(0, out.length - n), n);
      i += c + 1;
      n += c + 1;
    } else if (c > 128) {
      out.fill(src[i++], n, n + 257 - c);
      n += 257 - c;
    }
  }
}
async function plane(bytes, w, h) {
  const out = new Uint8Array(w * h);
  if (!w || !h || bytes.length < 2) return out;
  const how = (bytes[0] << 8) | bytes[1],
    d = bytes.subarray(2);
  if (how === 0) out.set(d.subarray(0, w * h));
  else if (how === 1) {
    let at = h * 2;
    for (let y = 0; y < h; y++) {
      const n = (d[y * 2] << 8) | d[y * 2 + 1];
      unpack(d.subarray(at, at + n), out.subarray(y * w, (y + 1) * w));
      at += n;
    }
  } else {
    const s = new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate'));
    out.set(new Uint8Array(await new Response(s).arrayBuffer()).subarray(0, w * h));
    if (how === 3) for (let i = 1; i < out.length; i++) if (i % w) out[i] += out[i - 1];
  }
  return out;
}
function paint(w, h, r, g, b, a) {
  const c = canvas(w, h),
    im = new ImageData(c.width, c.height);
  for (let i = 0; i < w * h; i++) {
    im.data[i * 4] = r[i];
    im.data[i * 4 + 1] = g[i];
    im.data[i * 4 + 2] = b[i];
    im.data[i * 4 + 3] = a ? a[i] : 255;
  }
  c.getContext('2d', { willReadFrequently: true }).putImageData(im, 0, 0);
  return c;
}
// Returns {w, h, layers, skipped}. Each layer: {name, canvas, left, top, opacity, hidden, blend, clip, mask}.
// `check(w, h)` may throw before any large buffer is made.
export async function readPsd(buffer, check) {
  const u = new Uint8Array(buffer),
    v = new DataView(buffer);
  let p = 0;
  const u8 = () => u[p++],
    u16 = () => ((p += 2), v.getUint16(p - 2)),
    i16 = () => ((p += 2), v.getInt16(p - 2)),
    u32 = () => ((p += 4), v.getUint32(p - 4)),
    i32 = () => ((p += 4), v.getInt32(p - 4)),
    text = (n) => String.fromCharCode(...u.subarray(p, (p += n))),
    skip = () => {
      const n = u32(); // read first: `p += u32()` would lose the four bytes of the length itself
      p += n;
    };
  if (text(4) !== '8BPS' || u16() !== 1) throw new Error('This is not a PSD file this editor can read.');
  p += 6;
  const channels = u16(),
    h = u32(),
    w = u32(),
    depth = u16(),
    mode = u16();
  if (depth !== 8 || (mode !== 3 && mode !== 1)) throw new Error('Only 8-bit RGB or grayscale PSD files open here.');
  check?.(w, h);
  const gray = mode === 1;
  skip(); // color mode data
  skip(); // image resources
  const sectionLength = u32(),
    after = p + sectionLength;
  const records = [];
  let skipped = 0;
  if (sectionLength && u32()) {
    const count = Math.abs(i16());
    for (let n = 0; n < count; n++) {
      const top = i32(),
        left = i32(),
        bottom = i32(),
        right = i32(),
        list = [];
      for (let k = u16(); k > 0; k--) list.push({ id: i16(), length: u32() });
      text(4);
      const key = text(4),
        opacity = u8() / 255,
        clip = !!u8(),
        flags = u8();
      p++;
      const extraLength = u32(),
        end = p + extraLength;
      const rec = { top, left, w: right - left, h: bottom - top, list, key, opacity, clip, hidden: !!(flags & 2), group: 0, extra: false };
      const maskLength = u32(),
        maskEnd = p + maskLength;
      if (maskLength) {
        const t = i32(),
          l = i32(),
          b = i32(),
          r = i32(),
          fill = u8(),
          f = u8();
        rec.mask = { top: t, left: l, w: r - l, h: b - t, fill, disabled: !!(f & 2) };
      }
      p = maskEnd;
      skip(); // blending ranges
      const len = u8();
      rec.name = text(len);
      p += (4 - ((len + 1) % 4)) % 4;
      while (p + 12 <= end) {
        text(4);
        const tag = text(4),
          size = u32(),
          next = p + size + (size % 2);
        if (tag === 'luni') {
          let s = '';
          for (let i = u32(); i > 0; i--) s += String.fromCharCode(u16());
          rec.name = s.replace(/\0+$/, '');
        } else if (tag === 'lsct') rec.group = u32();
        // Adjustment layers hold settings, not pixels.
        else if (/^(levl|curv|brit|blnc|hue2|blwh|phfl|mixr|clrL|nvrt|post|thrs|grdm|selc|expA|vibA)$/.test(tag)) rec.extra = true;
        p = next;
      }
      p = end;
      records.push(rec);
    }
    for (const rec of records)
      for (const c of rec.list) {
        c.data = u.subarray(p, p + c.length);
        p += c.length;
      }
  }
  const layers = [],
    stack = [];
  for (const rec of records) {
    if (rec.group === 3) {
      stack.push(layers.length);
      continue;
    }
    if (rec.group === 1 || rec.group === 2) {
      // The folder itself: what it says applies to everything inside.
      for (const l of layers.slice(stack.pop() ?? 0)) {
        l.opacity *= rec.opacity;
        l.hidden ||= rec.hidden;
      }
      continue;
    }
    if (rec.extra || rec.w <= 0 || rec.h <= 0) {
      skipped++;
      continue;
    }
    if (rec.w * rec.h > w * h * 4) check?.(rec.w, rec.h);
    const get = async (id, W = rec.w, H = rec.h) => {
      const c = rec.list.find((q) => q.id === id);
      return c && plane(c.data, W, H);
    };
    const r = (await get(0)) || new Uint8Array(rec.w * rec.h),
      g = gray ? r : (await get(1)) || r,
      b = gray ? r : (await get(2)) || r;
    let mask = null;
    if (rec.mask && rec.mask.w > 0 && rec.mask.h > 0) {
      const m = await get(-2, rec.mask.w, rec.mask.h);
      if (m) mask = { canvas: paint(rec.mask.w, rec.mask.h, m, m, m), left: rec.mask.left, top: rec.mask.top, fill: rec.mask.fill, disabled: rec.mask.disabled };
    }
    if (!MODES[rec.key]) skipped++;
    layers.push({
      name: rec.name,
      canvas: paint(rec.w, rec.h, r, g, b, await get(-1)),
      left: rec.left,
      top: rec.top,
      opacity: rec.opacity,
      hidden: rec.hidden,
      blend: MODES[rec.key] || 'source-over',
      clip: rec.clip,
      mask,
    });
  }
  if (!layers.length) {
    // No layers: use the flat picture.
    p = after;
    const how = u16(),
      n = w * h,
      all = [];
    if (how === 0) for (let k = 0; k < channels; k++) all.push(u.slice(p + k * n, p + (k + 1) * n));
    else if (how === 1) {
      const counts = [];
      for (let i = 0; i < h * channels; i++) counts.push(u16());
      for (let k = 0; k < channels; k++) {
        const out = new Uint8Array(n);
        for (let y = 0; y < h; y++) {
          const len = counts[k * h + y];
          unpack(u.subarray(p, p + len), out.subarray(y * w, (y + 1) * w));
          p += len;
        }
        all.push(out);
      }
    } else throw new Error('This PSD stores its picture in a way that cannot be read here.');
    const [r, g, b] = gray ? [all[0], all[0], all[0]] : all;
    layers.push({ name: 'Background', canvas: paint(w, h, r, g, b), left: 0, top: 0, opacity: 1, hidden: false, blend: 'source-over', clip: false });
  }
  return { w, h, layers, skipped };
}
