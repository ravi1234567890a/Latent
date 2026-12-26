// Project data model and every timeline edit. No DOM in here, so it runs in Node for tests.
// Times on the timeline are whole frames. Times inside source media are seconds.
export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
export const LABELS = ['#4f7fbf', '#4d9a8a', '#a8794a', '#8a6bb0', '#b0596c', '#7d8f45', '#5b8c9e', '#8c8c90'];

export const DEF = {
  // default value of every built-in clip parameter
  x: 0,
  y: 0,
  scale: 100,
  sx: 100,
  sy: 100,
  rot: 0,
  ax: 0,
  ay: 0,
  op: 100,
  fit: 0,
  cl: 0,
  cr: 0,
  ct: 0,
  cb: 0,
  round: 0,
  mb: 0,
  ip: 0,
  sp: 1,
  temp: 0,
  tint: 0,
  exp: 0,
  con: 0,
  hi: 0,
  sh: 0,
  wh: 0,
  bl: 0,
  sat: 100,
  vib: 0,
  fade: 0,
  sharp: 0,
  clar: 0,
  lx: 0,
  ly: 0,
  ll: 0,
  mx: 0,
  my: 0,
  ml: 0,
  gx: 0,
  gy: 0,
  gl: 0,
  ox: 0,
  oy: 0,
  ol: 0,
  hue: 0,
  piv: 50,
  nmix: 100,
  lutAmt: 100,
  vig: 0,
  vigMid: 50,
  vigF: 50,
  grain: 0,
  vol: 0,
  pan: 0,
  eqL: 0,
  eqM: 0,
  eqH: 0,
  hp: 20,
  lp: 20000,
  comp: 0,
  rev: 0,
  dn: 0,
  vi: 0,
  es: 0,
  sepV: 0,
  sepB: 0,
  stV: 0,
  stD: 0,
  stB: 0,
  stO: 0,
  pit: 0,
  tune: 0,
  fadeIn: 0,
  fadeOut: 0,
  dk: 0,
};
// The sound studio's effects: [key, label, min, max, step, default, { unit, log }]. A clip, a track, a bus and the mix can
// each carry a list `snd[]` of { id, type, off, p }. The processing is in dsp.worker.js under the same type names.
const HZ = { unit: 'Hz', log: true },
  MS = { unit: 'ms', log: true },
  DB = { unit: 'dB' },
  PC = { unit: '%' };
export const SND = {
  eq: {
    name: 'Equalizer',
    icon: 'chart-spline',
    p: [
      ['c1', 'Low cut', 0, 1, 1, 0],
      ['f1', 'Low cut at', 20, 1000, 1, 80, HZ],
      ['g2', 'Low shelf', -24, 24, 0.1, 0, DB],
      ['f2', 'Low shelf at', 30, 1000, 1, 120, HZ],
      ['g3', 'Band 1', -24, 24, 0.1, 0, DB],
      ['f3', 'Band 1 at', 20, 20000, 1, 350, HZ],
      ['q3', 'Band 1 width', 0.2, 12, 0.1, 1, { log: true }],
      ['g4', 'Band 2', -24, 24, 0.1, 0, DB],
      ['f4', 'Band 2 at', 20, 20000, 1, 1500, HZ],
      ['q4', 'Band 2 width', 0.2, 12, 0.1, 1, { log: true }],
      ['g5', 'Band 3', -24, 24, 0.1, 0, DB],
      ['f5', 'Band 3 at', 20, 20000, 1, 4500, HZ],
      ['q5', 'Band 3 width', 0.2, 12, 0.1, 1, { log: true }],
      ['g6', 'High shelf', -24, 24, 0.1, 0, DB],
      ['f6', 'High shelf at', 1000, 18000, 1, 9000, HZ],
      ['c7', 'High cut', 0, 1, 1, 0],
      ['f7', 'High cut at', 500, 20000, 1, 12000, HZ],
      ['out', 'Output', -18, 18, 0.1, 0, DB],
    ],
  },
  ess: {
    name: 'De-esser',
    icon: 'waves',
    p: [
      ['amt', 'Sensitivity', 0, 100, 1, 50, PC],
      ['range', 'Most reduction', 1, 24, 0.5, 9, DB],
      ['freq', 'S sounds above', 2500, 11000, 10, 5200, HZ],
      ['hear', 'Hear only what is removed', 0, 1, 1, 0],
    ],
  },
  comp: {
    name: 'Compressor',
    icon: 'fold-horizontal',
    p: [
      ['th', 'Threshold', -60, 0, 0.5, -22, DB],
      ['ratio', 'Ratio', 1, 20, 0.1, 3, { unit: ':1', log: true }],
      ['gain', 'Make-up gain', 0, 24, 0.5, 3, DB],
      ['att', 'Attack', 0.1, 200, 0.1, 8, MS],
      ['rel', 'Release', 10, 2000, 1, 140, MS],
      ['knee', 'Knee', 0, 24, 1, 8, DB],
      ['mix', 'Mix', 0, 100, 1, 100, PC],
    ],
  },
  gate: {
    name: 'Gate',
    icon: 'volume-x',
    p: [
      ['th', 'Opens above', -80, 0, 0.5, -46, DB],
      ['range', 'Reduction', 0, 80, 1, 24, DB],
      ['att', 'Attack', 0.1, 100, 0.1, 2, MS],
      ['hold', 'Hold', 1, 1000, 1, 90, MS],
      ['rel', 'Release', 10, 2000, 1, 180, MS],
    ],
  },
  lim: {
    name: 'Limiter',
    icon: 'gauge',
    p: [
      ['gain', 'Drive', 0, 24, 0.1, 0, DB],
      ['ceil', 'Ceiling', -12, 0, 0.1, -1, DB],
      ['rel', 'Release', 10, 1000, 1, 90, MS],
    ],
  },
  verb: {
    name: 'Reverb',
    icon: 'house',
    p: [
      ['mix', 'Amount', 0, 100, 1, 25, PC],
      ['decay', 'Decay', 0.2, 10, 0.1, 1.6, { unit: 's', log: true }],
      ['size', 'Room size', 0, 100, 1, 45, PC],
      ['pre', 'Pre-delay', 0, 200, 1, 15, { unit: 'ms' }],
      ['damp', 'Softness', 0, 100, 1, 45, PC],
      ['low', 'Low cut', 20, 800, 1, 140, HZ],
    ],
  },
  delay: {
    name: 'Delay',
    icon: 'copy',
    p: [
      ['mix', 'Amount', 0, 100, 1, 30, PC],
      ['time', 'Time', 10, 2000, 1, 350, MS],
      ['fb', 'Repeats', 0, 92, 1, 35, PC],
      ['tone', 'Tone', 500, 18000, 10, 5000, HZ],
      ['ping', 'Side to side', 0, 1, 1, 0],
    ],
  },
  wide: {
    name: 'Stereo width',
    icon: 'unfold-horizontal',
    p: [
      ['width', 'Width', 0, 200, 1, 130, PC],
      ['mono', 'Keep bass centered below', 20, 400, 1, 120, HZ],
    ],
  },
  warm: {
    name: 'Warmth',
    icon: 'sun',
    p: [
      ['drive', 'Drive', 0, 100, 1, 25, PC],
      ['mix', 'Mix', 0, 100, 1, 100, PC],
    ],
  },
};
export const sndDef = t => Object.fromEntries(SND[t].p.map(a => [a[0], a[5]]));

export const ANIM = new Set([
  'x',
  'y',
  'scale',
  'sx',
  'sy',
  'rot',
  'op',
  'cl',
  'cr',
  'ct',
  'cb',
  'round',
  'sp',
  'temp',
  'tint',
  'exp',
  'con',
  'hi',
  'sh',
  'wh',
  'bl',
  'sat',
  'vib',
  'fade',
  'sharp',
  'clar',
  'lutAmt',
  'vig',
  'grain',
  'vol',
  'pan',
  'lx',
  'ly',
  'll',
  'mx',
  'my',
  'ml',
  'gx',
  'gy',
  'gl',
  'ox',
  'oy',
  'ol',
  'hue',
  'nmix',
]);

const EASE = {
  linear: t => t,
  hold: () => 0,
  in: t => t * t * t,
  out: t => 1 - (1 - t) ** 3,
  ease: t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};
// A keyframe with e: 'bez' has its own curve, b: [x1, y1, x2, y2], as in CSS cubic-bezier.
function bezier([x1, y1, x2, y2], u) {
  const f = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (f(x1, x2, m) < u) lo = m;
    else hi = m;
  }
  return f(y1, y2, (lo + hi) / 2);
}
export const easeFn = k => (k.e === 'bez' && k.b ? u => bezier(k.b, u) : EASE[k.e] || EASE.linear);
export function evalKeys(ks, t) {
  if (t <= ks[0].t) return ks[0].v;
  const n = ks.length;
  if (t >= ks[n - 1].t) return ks[n - 1].v;
  let i = 1;
  while (ks[i].t < t) i++;
  const a = ks[i - 1],
    b = ks[i],
    u = easeFn(a)((t - a.t) / (b.t - a.t || 1e-9));
  return a.v + (b.v - a.v) * u;
}
// value of a parameter at local time t (seconds from the clip start)
export function val(o, name, t, def) {
  const k = o.k?.[name];
  if (k && k.length) return evalKeys(k, t);
  const v = o.p?.[name];
  return v === undefined ? (def === undefined ? DEF[name] : def) : v;
}
// Volume in dB with ducking on top. Ducking has its own keys (dk), so it never touches volume keyframes.
export const volAt = (c, t) => val(c, 'vol', t) + (c.k?.dk?.length ? evalKeys(c.k.dk, t) : 0);
export function setKey(o, name, t, v, e = 'ease') {
  o.k ??= {};
  const ks = (o.k[name] ??= []);
  const i = ks.findIndex(k => Math.abs(k.t - t) < 1e-3);
  if (i >= 0) ks[i].v = v;
  else {
    ks.push({ t, v, e });
    ks.sort((a, b) => a.t - b.t);
  }
}
const keyed = c => {
  const r = [];
  const grades = [c, ...(c.nodes || [])].flatMap(o => [o, o.key, ...(o.ranges || [])]);
  for (const o of [...grades, ...(c.fx || []), ...(c.masks || [])])
    if (o?.k) for (const n in o.k) r.push([o, n]);
  return r;
};
function shiftKeys(c, dt) {
  for (const [o, n] of keyed(c)) for (const k of o.k[n]) k.t += dt;
}

// Speed. With keyframed speed the source position is the integral of the speed curve.
export function sourceAdvance(c, t) {
  const ks = c.k?.sp;
  if (!ks?.length) return t * (c.p?.sp ?? 1);
  let s = 0;
  const n = Math.max(1, Math.ceil(t * 60)),
    h = t / n;
  for (let i = 0; i < n; i++) s += Math.max(0.02, evalKeys(ks, (i + 0.5) * h)) * h;
  return s;
}
export const srcSpan = (c, fps) => sourceAdvance(c, c.d / fps);
export function srcTime(c, f, fps) {
  if (c.hold != null) return c.hold;
  const a = sourceAdvance(c, Math.max(0, f) / fps);
  return c.reverse ? c.in + srcSpan(c, fps) - a - 1e-3 : c.in + a - (f < 0 ? (-f / fps) * (c.p?.sp ?? 1) : 0);
}

export const end = c => c.s + c.d;
export const track = (q, id) => q.tracks.find(t => t.id === id);
export const clipsOn = (q, id) => q.clips.filter(c => c.tr === id).sort((a, b) => a.s - b.s);
export const seqEnd = q => q.clips.reduce((m, c) => Math.max(m, end(c)), 0);
export const videoTracks = q => q.tracks.filter(t => t.kind === 'video'); // bottom to top
export const audioTracks = q => q.tracks.filter(t => t.kind === 'audio');
export const prevClip = (q, c) => q.clips.find(o => o.tr === c.tr && o !== c && end(o) === c.s);
export const nextClip = (q, c) => q.clips.find(o => o.tr === c.tr && o !== c && o.s === end(c));

export function newSeq(name = 'Sequence 1', w = 1920, h = 1080, fps = 30) {
  const T = (kind, name) => ({ id: uid(), kind, name, vol: 0, pan: 0 });
  return {
    id: uid(),
    name,
    w,
    h,
    fps,
    tracks: [
      T('video', 'V1'),
      T('video', 'V2'),
      T('video', 'V3'),
      T('audio', 'A1'),
      T('audio', 'A2'),
      T('audio', 'A3'),
    ],
    clips: [],
    markers: [],
    caps: { on: true, style: {}, items: [] },
    master: { vol: 0 },
  };
}
export function newProject(name = 'Untitled project') {
  const q = newSeq();
  return {
    v: 1,
    app: 'latent-video',
    id: uid(),
    name,
    created: Date.now(),
    modified: Date.now(),
    media: [],
    seqs: [q],
    active: q.id,
  };
}
export function addTrack(q, kind) {
  const n = q.tracks.filter(t => t.kind === kind).length + 1,
    t = { id: uid(), kind, name: (kind === 'video' ? 'V' : 'A') + n, vol: 0, pan: 0 };
  if (kind === 'video') q.tracks.splice(q.tracks.filter(x => x.kind === 'video').length, 0, t);
  else q.tracks.push(t);
  return t;
}
const copy = c => structuredClone(c);

// Trim or split whatever occupies [a,b) on a track.
export function overwriteRegion(q, tr, a, b, except = new Set()) {
  for (const c of clipsOn(q, tr)) {
    if (except.has(c.id) || end(c) <= a || c.s >= b) continue;
    if (c.s >= a && end(c) <= b) q.clips.splice(q.clips.indexOf(c), 1);
    else if (c.s < a && end(c) > b) {
      const r = splitClip(q, c, b);
      splitClip(q, c, a);
      q.clips = q.clips.filter(o => !(o.tr === tr && o.s === a && end(o) === b && o !== r && !except.has(o.id)));
    } else if (c.s < a) trimEnd(q, c, a);
    else trimStart(q, c, b);
  }
}
export function trimStart(q, c, s) {
  // raw: moves the left edge, keeps the right edge
  const df = s - c.s;
  if (!df) return;
  const dt = df / q.fps;
  if (c.hold == null && !c.reverse) c.in += df > 0 ? sourceAdvance(c, dt) : dt * val(c, 'sp', 0);
  c.s = s;
  c.d -= df;
  shiftKeys(c, -dt);
  if (c.type !== 'av' && c.type !== 'seq') c.in = 0;
}
export function trimEnd(q, c, e) {
  const d = e - c.s;
  if (d === c.d) return;
  if (c.reverse && c.hold == null) {
    const before = srcSpan(c, q.fps);
    c.d = d;
    c.in += before - srcSpan(c, q.fps);
  } else c.d = d;
}
export function splitClip(q, c, f) {
  if (f <= c.s || f >= end(c)) return null;
  const r = copy(c);
  r.id = uid();
  for (const o of [...(r.fx || []), ...(r.masks || []), ...(r.ranges || [])]) o.id = uid();
  trimStart(q, r, f);
  trimEnd(q, c, f);
  delete r.tin;
  delete c.tout;
  if (r.p) delete r.p.fadeIn;
  if (c.p) delete c.p.fadeOut;
  q.clips.push(r);
  return r;
}
export function split(q, ids, f) {
  // splits clips and keeps the A/V pairs linked on both sides
  const map = {},
    out = [];
  for (const id of ids) {
    const c = q.clips.find(c => c.id === id),
      r = c && unlocked(q, c) && splitClip(q, c, f);
    if (r) {
      if (r.link) r.link = map[r.link] ??= uid();
      out.push(r);
    }
  }
  return out;
}
export const linked = (q, ids) => {
  const L = new Set(q.clips.filter(c => ids.has(c.id) && c.link).map(c => c.link));
  return new Set(q.clips.filter(c => ids.has(c.id) || (c.link && L.has(c.link))).map(c => c.id));
};
export const unlocked = (q, c) => !track(q, c.tr)?.lock;
// A track with `nosync` keeps its place when an edit on another track ripples. `own` holds the tracks being edited.
const follows = (q, c, own) => unlocked(q, c) && (!track(q, c.tr)?.nosync || own.has(c.tr));
// Linked clips on other tracks that play alongside this one, whatever their exact edges (J and L cuts included).
export const mates = (q, c) =>
  c.link
    ? q.clips.filter(
        o => o !== c && o.link === c.link && o.tr !== c.tr && o.s < end(c) && end(o) > c.s && unlocked(q, o),
      )
    : [];

export function rippleShift(q, from, delta, except = new Set()) {
  if (!delta) return;
  for (const c of q.clips) if (c.s >= from && !except.has(c.id) && unlocked(q, c)) c.s = Math.max(0, c.s + delta);
  shiftNotes(q, from, delta);
}
// Move everything after an edit. `starts` maps an edited track to the frame its later clips begin at.
// Nothing ends up overlapping: the main track and the edited tracks limit how far a gap closes,
// and an overlay or sound that would collide moves to a free track. Captions and markers move from `notes` on.
// Returns the frames moved.
export function ripple(q, from, delta, { except = new Set(), starts = {}, notes = from } = {}) {
  if (!delta) return 0;
  const own = new Set(Object.keys(starts)),
    go = new Set(q.clips.filter(c => !except.has(c.id) && follows(q, c, own) && c.s >= (starts[c.tr] ?? from)));
  const links = new Set([...go].filter(c => c.link).map(c => c.link));
  for (const c of q.clips) if (c.link && links.has(c.link) && !except.has(c.id) && follows(q, c, own)) go.add(c);
  if (delta < 0) {
    let room = -delta;
    const main = videoTracks(q)[0]?.id;
    for (const c of go) {
      room = Math.min(room, c.s);
      if (c.tr === main || own.has(c.tr))
        for (const o of q.clips) if (o.tr === c.tr && !go.has(o) && o.s < c.s) room = Math.min(room, c.s - end(o));
    }
    delta = -Math.max(0, room);
    if (!delta) return 0;
    removeCaps(q, (notes + delta) / q.fps, notes / q.fps);
  }
  for (const c of go) c.s += delta;
  shiftNotes(q, notes, delta);
  if (delta < 0) untangle(q);
  return delta;
}
function shiftNotes(q, from, delta) {
  for (const m of q.markers) if (m.f >= from) m.f = Math.max(0, m.f + delta);
  const fs = from / q.fps,
    ds = delta / q.fps;
  for (const i of q.caps.items)
    if (i.s >= fs - 1e-6) {
      i.s += ds;
      i.e += ds;
      for (const w of i.words || []) {
        w.s += ds;
        w.e += ds;
      }
    }
}
export function removeCaps(q, a, b) {
  // seconds
  const items = [];
  for (const i of q.caps.items) {
    if (i.e <= a || i.s >= b) {
      items.push(i);
      continue;
    }
    if (i.words?.length) {
      i.words = i.words.filter(w => (w.s + w.e) / 2 < a || (w.s + w.e) / 2 >= b);
      if (!i.words.length) continue;
      i.text = i.words.map(w => w.w).join(' ');
      items.push(i);
    } else if (i.s < a || i.e > b) items.push(i);
  }
  q.caps.items = items;
}
export function lift(q, a, b, tracks) {
  for (const t of q.tracks) if (!t.lock && (!tracks || tracks.has(t.id))) overwriteRegion(q, t.id, a, b);
}
export function extract(q, a, b, own = new Set()) {
  // remove a time range everywhere and close the gap
  if (b <= a) return;
  lift(q, a, b, new Set(q.tracks.filter(t => !t.nosync || own.has(t.id)).map(t => t.id)));
  removeCaps(q, a / q.fps, b / q.fps);
  for (const i of q.caps.items)
    if (i.words) for (const w of i.words) if (w.s < b / q.fps && w.s >= a / q.fps) w.s = a / q.fps;
  const fps = q.fps,
    A = a / fps,
    B = b / fps;
  for (const c of q.clips) if (c.s >= b && follows(q, c, own)) c.s -= b - a;
  for (const m of q.markers)
    if (m.f >= b) m.f -= b - a;
    else if (m.f > a) m.f = a;
  const mv = t => (t >= B ? t - (B - A) : Math.min(t, A));
  for (const i of q.caps.items) {
    i.s = mv(i.s);
    i.e = mv(i.e);
    for (const w of i.words || []) {
      w.s = mv(w.s);
      w.e = mv(w.e);
    }
  }
}
// Closing a gap can slide one overlay or sound under another. Move the later one to a free track instead of overlapping.
export function untangle(q) {
  for (const t of [...q.tracks]) {
    if (t.lock) continue;
    let last = null;
    for (const c of clipsOn(q, t.id)) {
      if (!last || c.s >= end(last)) {
        last = c;
        continue;
      }
      const same = q.tracks.filter(x => x.kind === t.kind).slice(t.kind === 'video' ? 1 : 0);
      const free = same.find(
        x => x.id !== t.id && !x.lock && !clipsOn(q, x.id).some(o => o.s < end(c) && end(o) > c.s),
      );
      c.tr = (free || addTrack(q, t.kind)).id;
    }
  }
}
export function insertGap(q, at, d, own = new Set()) {
  // split everything at the point and push it right
  for (const c of [...q.clips])
    if (follows(q, c, own) && c.s < at && end(c) > at)
      split(
        q,
        [...linked(q, new Set([c.id]))].filter(id => {
          const o = q.clips.find(x => x.id === id);
          return o && follows(q, o, own) && o.s < at && end(o) > at;
        }),
        at,
      );
  for (const c of q.clips) if (c.s >= at && follows(q, c, own)) c.s += d;
  shiftNotes(q, at, d);
}
export function remove(q, ids) {
  q.clips = q.clips.filter(c => !ids.has(c.id) || !unlocked(q, c));
}
export function rippleDelete(q, ids) {
  const cs = q.clips.filter(c => ids.has(c.id) && unlocked(q, c));
  if (!cs.length) return;
  const spans = [...cs]
    .sort((a, b) => b.s - a.s)
    .map(c => [c.s, end(c)])
    .reduce((m, s) => {
      const l = m[m.length - 1];
      if (l && s[1] >= l[0]) {
        l[0] = Math.min(l[0], s[0]);
        l[1] = Math.max(l[1], s[1]);
      } else m.push([...s]);
      return m;
    }, []);
  const starts = b => Object.fromEntries(cs.map(c => [c.tr, b]));
  remove(q, ids);
  for (const [a, b] of spans) ripple(q, b, a - b, { starts: starts(b) });
}
export function rippleTrim(q, c, edge, delta, solo) {
  // delta in frames, positive = later. Linked clips keep their J or L cut and stay in sync.
  const set = [c, ...(solo ? [] : mates(q, c))],
    from = end(c),
    notes = edge === 'start' ? c.s + Math.max(0, delta) : from,
    starts = Object.fromEntries(set.map(o => [o.tr, end(o)]));
  for (const o of set) {
    if (edge === 'start') {
      trimStart(q, o, o.s + delta);
      o.s -= delta;
    } else trimEnd(q, o, end(o) + delta);
  }
  return ripple(q, from, edge === 'start' ? -delta : delta, { except: new Set(set.map(o => o.id)), starts, notes });
}
export function closeGaps(q) {
  const cov = q.clips.map(c => [c.s, end(c)]).sort((a, b) => a[0] - b[0]);
  let e = 0;
  const gaps = [];
  for (const [a, b] of cov) {
    if (a > e) gaps.push([e, a]);
    e = Math.max(e, b);
  }
  for (const [a, b] of gaps.reverse()) extract(q, a, b);
  return gaps.length;
}
// How far an edge may move, in frames, given the source media length.
export function headroom(q, c, media) {
  if (c.type === 'seq' || c.type !== 'av' || c.hold != null || media?.kind === 'image' || !media?.duration)
    return { left: Infinity, right: Infinity };
  const sp = Math.max(0.01, c.p?.sp ?? 1),
    L = (c.in / sp) * q.fps,
    R = ((media.duration - c.in - srcSpan(c, q.fps)) / sp) * q.fps;
  const f = v => Math.max(0, Math.floor(v + 1e-3));
  return c.reverse ? { left: f(R), right: f(L) } : { left: f(L), right: f(R) };
}
export function setSpeed(q, c, sp, push) {
  if (!unlocked(q, c)) return;
  const span = srcSpan(c, q.fps),
    e0 = end(c);
  (c.p ??= {}).sp = sp;
  if (c.k) delete c.k.sp;
  const d = Math.max(1, Math.round((span / sp) * q.fps));
  c.d = d;
  for (const o of q.clips)
    if (o !== c && o.link && o.link === c.link && end(o) === e0 && unlocked(q, o)) {
      (o.p ??= {}).sp = sp;
      if (o.k) delete o.k.sp;
      o.d = d;
    }
  const n = clipsOn(q, c.tr).find(o => o.s >= e0);
  if (push || (n && n.s < c.s + d)) {
    const set = q.clips.filter(o => o === c || (o.link && o.link === c.link));
    ripple(q, e0, c.s + d - e0, { except: new Set(set.map(o => o.id)), starts: { [c.tr]: e0 } });
  }
}
// After the speed curve changes, keep showing the same stretch of source and let the length follow.
export function refitSpeed(q, c, span) {
  const e0 = end(c),
    set = [c, ...q.clips.filter(o => o !== c && o.link && o.link === c.link && o.s === c.s && end(o) === e0)];
  let lo = 0,
    hi = 1;
  while (sourceAdvance(c, hi) < span && hi < 36000) hi *= 2;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (sourceAdvance(c, m) < span) lo = m;
    else hi = m;
  }
  const d = Math.max(1, Math.round(hi * q.fps));
  for (const o of set) {
    o.d = d;
    if (o !== c) (o.k ??= {}).sp = structuredClone(c.k?.sp || []);
  }
  rippleShift(q, e0, end(c) - e0, new Set(set.map(o => o.id)));
}
export function nest(p, q, ids) {
  const cs = q.clips.filter(c => ids.has(c.id) && unlocked(q, c));
  if (!cs.length) return null;
  const a = Math.min(...cs.map(c => c.s)),
    b = Math.max(...cs.map(end)),
    n = newSeq('Nested ' + p.seqs.length, q.w, q.h, q.fps);
  n.tracks = q.tracks.map(t => ({ ...t, id: uid() }));
  const m = Object.fromEntries(q.tracks.map((t, i) => [t.id, n.tracks[i].id]));
  n.clips = cs.map(c => ({ ...copy(c), tr: m[c.tr], s: c.s - a }));
  p.seqs.push(n);
  const used = q.tracks.filter(t => cs.some(c => c.tr === t.id)),
    v = used.find(t => t.kind === 'video'),
    au = used.find(t => t.kind === 'audio'),
    link = uid(),
    out = [];
  remove(q, ids);
  for (const t of [v, au])
    if (t) {
      const c = { id: uid(), tr: t.id, s: a, d: b - a, type: 'seq', seq: n.id, in: 0, name: n.name, link, p: {} };
      q.clips.push(c);
      out.push(c);
    }
  return out;
}
// Multicam without nesting: from the playhead on, only the chosen video track stays visible.
export function cutToAngle(q, f, n, tracks) {
  const all = tracks || videoTracks(q),
    vs = all.filter(t => !t.lock);
  if (!all[n]) return false;
  for (const t of vs) for (const c of clipsOn(q, t.id)) if (c.s < f && end(c) > f) splitClip(q, c, f);
  for (const t of vs) for (const c of clipsOn(q, t.id)) if (c.s >= f) c.off = t !== all[n];
  return true;
}
// Change the angle of the shot under the playhead only, up to the cuts on either side.
export function switchAngle(q, f, n) {
  const all = videoTracks(q),
    vs = all.filter(t => !t.lock),
    cs = q.clips.filter(c => vs.some(t => t.id === c.tr));
  if (!all[n]) return false;
  let a = 0,
    b = Infinity;
  for (const c of cs)
    for (const e of [c.s, end(c)])
      if (e <= f) a = Math.max(a, e);
      else b = Math.min(b, e);
  for (const c of cs)
    if (c.s < b && end(c) > a) {
      if (c.s < a) splitClip(q, c, a);
    }
  for (const c of q.clips.filter(c => vs.some(t => t.id === c.tr) && c.s < b && end(c) > a)) {
    if (end(c) > b) splitClip(q, c, b);
    c.off = c.tr !== all[n].id;
  }
  return true;
}
export function makeClips(p, q, m, at, o = {}) {
  // clips for a media item: a linked video + audio pair where it has both
  // without a range of its own, a clip uses the in and out points marked on the media item
  const fps = q.fps,
    i = o.in ?? (o.out == null ? m.mi : null) ?? 0,
    dur = m.kind === 'image' ? (o.dur ?? 5) : (o.out ?? (o.in == null ? m.mo : null) ?? m.duration) - i,
    d = Math.max(1, Math.round(dur * fps)),
    link = uid(),
    out = [];
  const base = { s: at, d, type: 'av', m: m.id, in: i, name: m.name, link, p: {} };
  if (m.kind !== 'audio' && o.video !== false) out.push({ ...copy(base), id: uid(), kind: 'video' });
  if (m.hasAudio && o.audio !== false)
    out.push({ ...copy(base), id: uid(), kind: 'audio', role: m.role || (m.kind === 'audio' ? 'music' : 'dialogue') });
  return out;
}
export function place(q, cs, tv, ta, mode) {
  // mode: insert | overwrite
  if (!cs.length) return;
  const at = cs[0].s,
    d = cs[0].d;
  const open = id =>
    track(q, id)?.lock
      ? (q.tracks.find(t => t.kind === track(q, id).kind && !t.lock) || addTrack(q, track(q, id).kind)).id
      : id;
  if (cs.some(c => c.kind !== 'audio')) tv = open(tv);
  if (cs.some(c => c.kind === 'audio')) ta = open(ta);
  if (mode === 'insert') insertGap(q, at, d, new Set(cs.map(c => (c.kind === 'audio' ? ta : tv))));
  for (const c of cs) {
    c.tr = c.kind === 'audio' ? ta : tv;
    delete c.kind;
    if (mode !== 'insert') overwriteRegion(q, c.tr, c.s, end(c));
    q.clips.push(c);
  }
}
// Markers on a clip sit at a time in its source, so they follow slips, splits and speed changes.
export function clipMarks(c, fps) {
  if (!c.marks?.length || c.hold != null || c.k?.sp?.length) return [];
  const sp = c.p?.sp ?? 1;
  return c.marks
    .map(k => [Math.round(((k.t - c.in) / sp) * fps), k])
    .map(([f, k]) => [c.reverse ? c.d - f : f, k])
    .filter(([f]) => f >= 0 && f <= c.d)
    .map(([f, k]) => [c.s + f, k]);
}
export function snapPoints(q, f, except, playhead) {
  const s = new Set([0, playhead]);
  for (const c of q.clips)
    if (!except.has(c.id)) {
      s.add(c.s);
      s.add(end(c));
      for (const [f] of clipMarks(c, q.fps)) s.add(f);
    }
  for (const m of q.markers) {
    s.add(m.f);
    if (m.d) s.add(m.f + m.d);
  }
  return [...s];
}

export class History {
  constructor(p) {
    this.reset(p);
  }
  reset(p) {
    this.stack = [{ json: JSON.stringify(p), label: 'Open project', view: {} }];
    this.i = 0;
  }
  push(p, label, view) {
    const json = JSON.stringify(p);
    if (json === this.stack[this.i].json) return false;
    this.stack.length = this.i + 1;
    this.stack.push({ json, label, view });
    if (this.stack.length > 250) this.stack.shift();
    this.i = this.stack.length - 1;
    return true;
  }
  go(i) {
    if (i < 0 || i >= this.stack.length || i === this.i) return null;
    const back = i < this.i,
      e = this.stack[i],
      view = back ? this.stack[i + 1].view?.before || e.view : e.view;
    this.i = i;
    return { project: JSON.parse(e.json), view, label: back ? this.stack[i + 1].label : e.label };
  }
}

export function tc(f, fps) {
  // timecode; drop-frame for 29.97 and 59.94
  const nom = Math.round(fps),
    df = Math.abs(fps - nom) > 0.01 && nom !== 24;
  f = Math.max(0, Math.round(f));
  if (df) {
    const drop = nom / 15,
      per10 = Math.round(fps * 600),
      perMin = nom * 60 - drop,
      d = Math.floor(f / per10),
      m = f % per10;
    f += drop * 9 * d + (m > drop ? drop * Math.floor((m - drop) / perMin) : 0);
  }
  const p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(f / nom / 3600))}:${p(Math.floor(f / nom / 60) % 60)}:${p(Math.floor(f / nom) % 60)}${df ? ';' : ':'}${p(f % nom)}`;
}
export function parseTc(s, fps) {
  s = s.trim();
  if (/^\d+$/.test(s) && s.length < 3) return +s;
  const a = s.split(/[:;.]/).map(Number);
  if (a.some(isNaN)) return null;
  while (a.length < 4) a.unshift(0);
  const nom = Math.round(fps);
  let f = ((a[0] * 60 + a[1]) * 60 + a[2]) * nom + a[3];
  if (s.includes(';')) {
    const drop = nom / 15,
      m = a[0] * 60 + a[1];
    f -= drop * (m - Math.floor(m / 10));
  }
  return f;
}

// Captions
const ts = (t, c) => {
  const ms = Math.round(t * 1000),
    p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${c}${p(ms % 1000, 3)}`;
};
export const toSRT = items =>
  items.map((i, n) => `${n + 1}\n${ts(i.s, ',')} --> ${ts(i.e, ',')}\n${i.text}\n`).join('\n');
export const toVTT = items =>
  'WEBVTT\n\n' + items.map(i => `${ts(i.s, '.')} --> ${ts(i.e, '.')}\n${i.text}\n`).join('\n');
export function parseSubs(txt) {
  const T = s => {
      const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)/);
      return m ? +(m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0').slice(0, 3) / 1000 : NaN;
    },
    out = [];
  for (const b of txt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const L = b.split('\n'),
      i = L.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = L[i].split('-->');
    const s = T(a),
      e = T(z.trim().split(/\s/)[0]);
    if (isNaN(s) || isNaN(e)) continue;
    const text = L.slice(i + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (text) out.push({ id: uid(), s, e, text, words: spreadWords(text, s, e) });
  }
  return out;
}
export function spreadWords(text, s, e) {
  const w = text.split(/\s+/).filter(Boolean),
    n = w.reduce((a, x) => a + x.length + 1, 0) || 1;
  let t = s;
  return w.map(x => {
    const d = ((e - s) * (x.length + 1)) / n,
      r = { w: x, s: t, e: t + d };
    t += d;
    return r;
  });
}
export function chunkWords(words, { max = 32, gap = 0.7, dur = 4 } = {}) {
  // words with times -> caption items
  const out = [];
  let cur = [];
  const flush = () => {
    if (cur.length)
      out.push({ id: uid(), s: cur[0].s, e: cur[cur.length - 1].e, text: cur.map(w => w.w).join(' '), words: cur });
    cur = [];
  };
  for (const w of words) {
    if (
      cur.length &&
      (w.s - cur[cur.length - 1].e > gap ||
        cur.map(x => x.w).join(' ').length + w.w.length + 1 > max ||
        w.e - cur[0].s > dur ||
        /[.!?]$/.test(cur[cur.length - 1].w))
    )
      flush();
    cur.push({ ...w });
  }
  flush();
  for (let i = 0; i < out.length; i++) {
    const n = out[i + 1];
    out[i].e = Math.min(out[i].e + 0.25, n ? n.s : Infinity);
  }
  return out;
}

// Problems worth knowing before an export, each with a place on the timeline.
export function preflight(p, q, { missing = new Set(), fonts = new Set(), from = 0, to = seqEnd(q) } = {}) {
  const out = [],
    add = (lvl, f, msg, clip) => out.push({ lvl, f, msg, clip });
  if (!q.clips.length) add('error', 0, 'The sequence is empty.');
  for (const c of q.clips) {
    if (end(c) <= from || c.s >= to || c.off) continue;
    const t = track(q, c.tr);
    if (t.hide || t.mute) continue;
    if (c.type === 'av') {
      const m = p.media.find(m => m.id === c.m);
      if (!m || missing.has(c.m)) {
        add('error', c.s, `“${c.name}” is offline. Relink the file.`, c.id);
        continue;
      }
      if (m.kind !== 'image' && m.duration && c.hold == null && c.in + srcSpan(c, q.fps) > m.duration + 2 / q.fps)
        add('warn', c.s, `“${c.name}” runs past the end of its media, so the last frame repeats.`, c.id);
      if (
        t.kind === 'video' &&
        m.width &&
        (m.width * val(c, 'scale', 0)) / 100 &&
        (Math.max(q.w / m.width, 0) * val(c, 'scale', 0)) / 100 > 2.01
      )
        add(
          'info',
          c.s,
          `“${c.name}” is enlarged ${(((q.w / m.width) * val(c, 'scale', 0)) / 100).toFixed(1)}× and may look soft.`,
          c.id,
        );
    }
    if (c.type === 'title' && fonts.size && c.text?.font && !fonts.has(c.text.font))
      add('warn', c.s, `Title “${c.name}” uses the font ${c.text.font}, which is not available here.`, c.id);
  }
  const vis = q.clips
    .filter(c => track(q, c.tr).kind === 'video' && !c.off && !track(q, c.tr).hide)
    .map(c => [c.s, end(c)])
    .sort((a, b) => a[0] - b[0]);
  let e = from;
  for (const [a, b] of vis) {
    if (a > e && a <= to && e >= from) add('warn', e, `Black gap of ${a - e} frame${a - e === 1 ? '' : 's'}.`);
    e = Math.max(e, b);
  }
  if (vis.length && e < to) add('info', e, 'Audio continues after the last picture.');
  for (const i of q.caps.items)
    if (q.caps.on !== false && i.words?.length && i.text.length / Math.max(0.1, i.e - i.s) > 25)
      add('info', Math.round(i.s * q.fps), `Caption “${i.text.slice(0, 24)}…” is on screen too briefly to read.`);
  return out.sort((a, b) => a.f - b.f);
}
