// Runs the RAW decoder away from the page, so opening a photo never freezes it.
import LibRaw from '../vendor/libraw/libraw.js';
const ready = LibRaw();
let buf = 0,
  tab = [0, 0];
const fns = {
  open(M, { bytes }) {
    if (buf) M._free(buf);
    buf = M._malloc(bytes.length);
    M.HEAPU8.set(bytes, buf);
    const e = M._raw_open(buf, bytes.length);
    if (e) throw new Error('open ' + e);
    const info = JSON.parse(M.UTF8ToString(M._raw_info())),
      n = M._raw_thumb(),
      at = n && M._raw_thumb_ptr();
    return { info, thumb: n ? M.HEAPU8.slice(at, at + n) : null };
  },
  develop(M, { half, quality }) {
    const e = M._raw_develop(+half, quality);
    if (e) throw new Error('develop ' + e);
    const info = JSON.parse(M.UTF8ToString(M._raw_info()));
    return { w: info.w, h: info.h, flip: info.flip, colors: info.colors, errors: M._raw_errors(), clip: [0, 1, 2].map((k) => M._raw_clip(k)) };
  },
  sample(M, a) {
    const p = M._raw_sample(...a.crop, a.w, a.h, ...color(M, a));
    return M.HEAPF32.slice(p >> 2, (p >> 2) + a.w * a.h * 3);
  },
  render(M, a) {
    const p = M._raw_render(...a.crop, ...color(M, a)),
      w = M._raw_w(),
      h = M._raw_h();
    if (!p) throw new Error('memory');
    return { data: M.HEAPU16.slice(p >> 1, (p >> 1) + w * h * 4), w, h };
  },
  legacy(M, { half }) {
    const p = M._raw_legacy(+half);
    if (!p) throw new Error('legacy');
    const w = M._raw_w(),
      h = M._raw_h(),
      ch = M._raw_legacy_colors();
    return { data: M.HEAPU16.slice(p >> 1, (p >> 1) + w * h * ch), w, h, ch };
  },
};
// Copies the matrices and tables of one conversion into the decoder's memory.
function color(M, { m, hs, look }) {
  for (const p of tab) if (p) M._free(p);
  tab = [];
  const put = (a) => {
    const p = M._malloc(a.length * 4);
    M.HEAPF32.set(a, p >> 2);
    tab.push(p);
    return p;
  };
  const t = (x) => (x ? [put(x.data), ...x.dims] : [0, 0, 0, 0]);
  return [put(m), ...t(hs), ...t(look), (hs?.srgb ? 1 : 0) | (look?.srgb ? 2 : 0)];
}
onmessage = async ({ data: { id, fn, a } }) => {
  try {
    const out = fns[fn](await ready, a),
      t = [out.buffer, out.data?.buffer, out.thumb?.buffer].filter(Boolean);
    postMessage({ id, out }, t);
  } catch (e) {
    postMessage({ id, error: String(e.message || e) });
  }
};
