// Trims on the sequence, without any DOM. Each takes frames, keeps linked picture and sound together,
// stops at the end of the media, leaves locked tracks alone and returns how far it really moved.
// `media` is a function from a media id to the media item. `solo` leaves linked clips out.
import * as M from './model.js';
const { end, clamp } = M;

const room = (q, c, media) => M.headroom(q, c, media(c.m));
const group = (q, c, solo) => [c, ...(solo ? [] : M.mates(q, c))].filter(o => M.unlocked(q, o));
const isEdge = (c, o, edge) => (edge === 'start' ? o.s === c.s : end(o) === end(c));

// kind: trim (overwrites what it runs into), ripple or roll
export function trim(q, c, edge, d, kind, media, solo) {
  const st = edge === 'start',
    set = group(q, c, solo).filter(o => kind === 'ripple' || isEdge(c, o, edge));
  if (!set.includes(c)) return 0;
  let lo = -Infinity,
    hi = Infinity;
  for (const o of set) {
    const h = room(q, o, media);
    if (st) {
      lo = Math.max(lo, -h.left, kind === 'ripple' ? -Infinity : -o.s);
      hi = Math.min(hi, o.d - 1);
    } else {
      lo = Math.max(lo, 1 - o.d);
      hi = Math.min(hi, h.right);
    }
  }
  const near = o => (st ? M.prevClip(q, o) : M.nextClip(q, o)),
    pairs = kind === 'roll' ? set.map(o => [o, near(o)]) : [];
  for (const [, n] of pairs)
    if (n) {
      const h = room(q, n, media);
      lo = Math.max(lo, st ? 1 - n.d : -h.left);
      hi = Math.min(hi, st ? h.right : n.d - 1);
    }
  d = clamp(d, lo, hi);
  if (!d) return 0;
  if (kind === 'ripple') {
    M.rippleTrim(q, c, edge, d, solo);
    return d;
  }
  const ids = new Set(set.map(o => o.id));
  if (kind === 'roll')
    for (const [o, n] of pairs) {
      if (n) ids.add(n.id);
      if (n) st ? M.trimEnd(q, n, end(n) + d) : M.trimStart(q, n, n.s + d);
    }
  for (const o of set) {
    const a = o.s,
      b = end(o);
    if (st) {
      if (d < 0) M.overwriteRegion(q, o.tr, a + d, a, ids);
      M.trimStart(q, o, a + d);
    } else {
      if (d > 0) M.overwriteRegion(q, o.tr, b, b + d, ids);
      M.trimEnd(q, o, b + d);
    }
  }
  return d;
}

// Change which part of the source shows, without moving the clip. Dragging right shows earlier media.
export function slip(q, c, d, media, solo) {
  const set = group(q, c, solo).filter(o => o.type === 'av' && o.hold == null && media(o.m)?.kind !== 'image');
  if (!set.includes(c)) return 0;
  for (const o of set) {
    const h = room(q, o, media);
    d = o.reverse ? clamp(d, -h.left, h.right) : clamp(d, -h.right, h.left);
  }
  for (const o of set) o.in = Math.max(0, o.in - (d / q.fps) * (o.p?.sp ?? 1) * (o.reverse ? -1 : 1));
  return d;
}

// Move a clip between its neighbours, which give and take the time.
export function slide(q, c, d, media, solo) {
  const set = group(q, c, solo);
  if (!set.includes(c)) return 0;
  const ids = new Set(set.map(o => o.id)),
    sides = set.map(o => [o, M.prevClip(q, o), M.nextClip(q, o)]);
  for (const [o, p, n] of sides) {
    const rest = M.clipsOn(q, o.tr).filter(x => !ids.has(x.id)),
      before = rest.filter(x => end(x) <= o.s).pop(),
      after = rest.find(x => x.s >= end(o));
    const lo = Math.max(p ? 1 - p.d : (before ? end(before) : 0) - o.s, n ? -room(q, n, media).left : -Infinity),
      hi = Math.min(n ? n.d - 1 : after ? after.s - end(o) : Infinity, p ? room(q, p, media).right : Infinity);
    d = clamp(d, lo, hi);
  }
  if (!d) return 0;
  for (const [o, p, n] of sides) {
    o.s += d;
    if (p) M.trimEnd(q, p, end(p) + d);
    if (n) M.trimStart(q, n, n.s + d);
  }
  return d;
}

// How many frames a clip runs late (+) or early (−) against the clip it is linked to. 0 when in step or not comparable.
export function syncOffset(q, c) {
  const plain = o => o.type === 'av' && o.hold == null && !o.reverse && !o.k?.sp?.length;
  if (!c.link || !plain(c)) return 0;
  const o = q.clips.find(
    o => o !== c && o.link === c.link && o.tr !== c.tr && o.m === c.m && plain(o) && (o.p?.sp ?? 1) === (c.p?.sp ?? 1),
  );
  if (!o) return 0;
  const at = x => x.s - (x.in / (x.p?.sp ?? 1)) * q.fps,
    n = Math.round(at(c) - at(o));
  return Object.is(n, -0) ? 0 : n;
}
export function resync(q, c, bySlip, media) {
  const n = syncOffset(q, c);
  if (!n || !M.unlocked(q, c)) return false;
  if (bySlip) {
    const h = room(q, c, media);
    if (n > 0 ? n > h.right : -n > h.left) return false;
    c.in += (n / q.fps) * (c.p?.sp ?? 1);
    return true;
  }
  const s = c.s - n;
  if (s < 0 || M.clipsOn(q, c.tr).some(o => o !== c && o.s < s + c.d && end(o) > s)) return false;
  c.s = s;
  return true;
}
