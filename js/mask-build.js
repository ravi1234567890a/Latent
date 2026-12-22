// Turns a mask (a list of parts) into one texture, and works out what a mask can skip.
import { maskDefaults } from './params.js';
import { hash } from './util.js';
import { brushTex } from './mask-brush.js';

const coarse = matchMedia('(pointer:coarse)').matches;
const KIND = { linear: 1, radial: 2, color: 3, lum: 4, depth: 5, all: 6 };
const zero = [0, 0, 0, 0];

// Mask size. Photos with a lot of masks get slightly smaller ones, so phones do not run out of memory.
export function maskSize(s, count = 1) {
  const long = (coarse ? 1600 : 2560) * (count > 12 ? 0.625 : 1),
    k = Math.min(1, long / Math.max(s.w, s.h));
  return [Math.max(1, Math.round(s.w * k)), Math.max(1, Math.round(s.h * k))];
}

// A mask whose settings are all at their defaults changes nothing. Checks every setting, including ones added later.
const base = maskDefaults(),
  flat = Object.keys(base).filter((k) => typeof base[k] !== 'object' || base[k] === null),
  deep = Object.keys(base).filter((k) => !flat.includes(k) && k !== 'off' && k !== 'amt'),
  deepText = Object.fromEntries(deep.map((k) => [k, JSON.stringify(base[k])]));
export function changesPhoto(p) {
  for (const k in p) if (!(k in base)) return true;
  for (const k of flat) if (p[k] !== undefined && p[k] !== base[k]) return true;
  return deep.some((k) => p[k] !== undefined && JSON.stringify(p[k]) !== deepText[k]);
}

const partSig = (s, c, v) => [c.type, c.op, +!!c.inv, +!!c.hide, c.a, c.b, c.more, c.bmp, v];
const isPending = (s, c) => {
  if (c.hide || c.type === 'brush') return false;
  if (c.type === 'depth') return !s.bmpTex.depth;
  if (KIND[c.type]) return false;
  return !s.bmpTex[c.bmp] && !(c.type === 'object' && !c.pts);
};

export function buildMask(E, s, m, count) {
  const gl = E.gl,
    [w, h] = maskSize(s, count),
    key = s.id + ':' + m.id,
    hit = E.maskCache.get(key);
  if (hit) hit.used = E.frame;
  // Parts that are still being found: keep the last good mask, or leave the photo alone until they are ready.
  if (m.comps.some((c) => isPending(s, c))) return hit || null;
  const sig = hash(
    JSON.stringify([
      w,
      m.feather || 0,
      m.edge || 0,
      m.grow || 0,
      +!!m.invert,
      m.comps.map((c) =>
        partSig(s, c, c.type === 'brush' ? (c.hide ? 0 : brushTex(E, s, c, w, h, E.liveBrush === c).v) : +!!s.bmpTex[c.bmp]),
      ),
    ]),
  );
  if (hit?.sig === sig) {
    if (!hit.box && E.frame > hit.born + 1) hit.box = extent(E, hit); // measured once the mask has settled
    return hit;
  }
  const L = Math.max(s.w, s.h),
    dims = [s.w / L, s.h / L];
  let A = E.get(w, h, 'r');
  gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  let first = true;
  m.comps.forEach((c, i) => {
    if (c.hide) return;
    const kind = KIND[c.type] ?? 0,
      tx = kind === 0 ? s.bmpTex[c.bmp] : null;
    if (kind === 0 && !tx) return;
    // Hiding the first part leaves nothing to subtract from. An intersect then simply shows itself.
    let op = i === 0 ? 0 : { add: 0, sub: 1, int: 2 }[c.op || 'add'];
    if (first && op === 2) op = 0;
    first = false;
    const more = new Float32Array(16);
    (c.more || []).slice(0, 4).forEach((v, j) => more.set(v.slice(0, 3), j * 4));
    const B = E.run(
      'maskComp',
      {
        acc: A.t,
        bmp: tx || E.black,
        src: s.t,
        dpt: s.bmpTex.depth || E.black,
        kind,
        op,
        inv: !!c.inv,
        a: c.a || zero,
        b: c.b || zero,
        more,
        nMore: Math.min(4, c.more?.length || 0),
        dims,
        lod: Math.max(0, Math.log2(s.tw / w)),
      },
      E.get(w, h, 'r'),
    );
    E.put(A);
    A = B;
  });
  if (m.grow) A = grow(E, A, m.grow / 100);
  if (m.feather > 0) A = soften(E, A, (m.feather / 100) * Math.max(w, h) * 0.05 + 0.5 * (w / Math.min(w, 1600)));
  const out = E.own(w, h, 'r');
  E.run('maskEdge', { t: A.t, ed: (m.edge || 0) / 100, soft: 0.3, inv: !!m.invert }, out);
  E.put(A);
  if (hit) E.free(hit);
  Object.assign(out, { sig, used: E.frame, born: E.frame, box: null });
  E.maskCache.set(key, out);
  return out;
}

// Gaussian blur. Wide ones run on a small copy, which is faster and has no stepping.
function soften(E, A, sg) {
  const { w, h } = A;
  let k = 1,
    X = A;
  while (sg * k > 9) {
    k /= 2;
    const Y = E.run('copy', { t: X.t, rect: [0, 0, 1, 1] }, E.get(w * k, h * k, 'r'));
    if (X !== A) E.put(X);
    X = Y;
  }
  for (const dir of [[1 / X.w, 0], [0, 1 / X.h]]) {
    const Y = E.run('gauss', { t: X.t, dir, sg: sg * k }, E.get(X.w, X.h, 'r'));
    if (X !== A) E.put(X);
    X = Y;
  }
  E.put(A);
  return X;
}
// Move the edge in or out by a real distance, up to 2% of the long side.
function grow(E, A, amount) {
  const { w, h } = A,
    r = Math.abs(amount) * Math.max(w, h) * 0.02,
    n = Math.max(1, Math.ceil(Math.log2(r / 6 + 1)));
  let left = r;
  for (let i = 0; i < n; i++) {
    const step = i === n - 1 ? left : (r * 2 ** (n - 1 - i)) / (2 ** n - 1);
    left -= step;
    const B = E.run('maskGrow', { t: A.t, px: [1 / w, 1 / h], r: step, dir: Math.sign(amount) }, E.get(w, h, 'r'));
    E.put(A);
    A = B;
  }
  return A;
}

// The part of the photo a mask touches, as [x0, y0, x1, y1].
function extent(E, m) {
  const gl = E.gl;
  let w = m.w,
    h = m.h,
    X = m;
  while (Math.max(w, h) > 48) {
    w = Math.ceil(w / 4);
    h = Math.ceil(h / 4);
    const Y = E.run('maskMax', { t: X.t }, E.get(w, h, 'b'));
    if (X !== m) E.put(X);
    X = Y;
  }
  if (X === m) return [0, 0, 1, 1];
  const d = new Uint8Array(w * h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, X.fb);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
  E.put(X);
  const kx = m.w / w,
    ky = m.h / h;
  let a = w,
    b = h,
    c = -1,
    e = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[(y * w + x) * 4]) {
        a = Math.min(a, x);
        c = Math.max(c, x);
        b = Math.min(b, y);
        e = Math.max(e, y);
      }
  if (c < 0) return [0, 0, 0, 0];
  // Each step rounds up, so cells can start a little earlier than an even split suggests. Two spare cells cover it.
  return [(a - 2) * kx, (b - 2) * ky, (c + 3) * kx, (e + 3) * ky].map((v, i) => Math.min(1, Math.max(0, v / (i % 2 ? m.h : m.w))));
}

// Same box in the pixels of a tile, or null when drawing the whole tile is just as quick.
export function tileBox(m, rect, w, h) {
  if (!m.box) return null;
  const [a, b, c, d] = m.box,
    X = (v) => ((v - rect[0]) / rect[2]) * w,
    Y = (v) => ((v - rect[1]) / rect[3]) * h;
  const x0 = Math.max(0, Math.floor(X(a)) - 2),
    y0 = Math.max(0, Math.floor(Y(b)) - 2),
    x1 = Math.min(w, Math.ceil(X(c)) + 2),
    y1 = Math.min(h, Math.ceil(Y(d)) + 2);
  if (x1 <= x0 || y1 <= y0 || c <= a) return [0, 0, 0, 0];
  return (x1 - x0) * (y1 - y0) > w * h * 0.7 ? null : [x0, y0, x1 - x0, y1 - y0];
}

// Drop masks that no longer belong to a photo's recipe.
export function sweepMasks(E, keep) {
  if (E.maskCache.size <= keep + 6) return;
  const old = [...E.maskCache].sort((a, b) => a[1].used - b[1].used);
  for (const [k, m] of old.slice(0, E.maskCache.size - keep - 6))
    if (m.used < E.frame) {
      E.free(m);
      E.maskCache.delete(k);
    }
}
