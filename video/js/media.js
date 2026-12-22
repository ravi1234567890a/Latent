// Media access: reading files, decoding frames by their real timestamps, thumbnails, waveforms, storage.
import * as MB from 'mediabunny';
export { MB };
export const RATE = 48000,
  BLOCK = 4; // audio is held as 4 s stereo blocks at 48 kHz
const phone = matchMedia('(pointer:coarse)').matches;

// ---- IndexedDB
const open = (name, stores) =>
  new Promise((ok, no) => {
    let r;
    try {
      r = indexedDB.open(name, 1);
    } catch (e) {
      return no(e);
    }
    r.onupgradeneeded = () => {
      for (const s of stores)
        if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const dbs = {};
const db = (n, s) =>
  (dbs[n] ??= open(n, s).catch(e => {
    delete dbs[n];
    throw e;
  }));
const run = async (n, stores, store, mode, fn) => {
  const d = await db(n, stores);
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode),
      r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
const LV = ['projects', 'files', 'versions'];
export const store = {
  get: (s, id) => run('latent-video', LV, s, 'readonly', o => o.get(id)),
  put: (s, v) => run('latent-video', LV, s, 'readwrite', o => o.put(v)),
  del: (s, id) => run('latent-video', LV, s, 'readwrite', o => o.delete(id)),
  all: s => run('latent-video', LV, s, 'readonly', o => o.getAll()),
  range: (s, a, b) => run('latent-video', LV, s, 'readonly', o => o.getAll(IDBKeyRange.bound(a, b))),
  keys: s => run('latent-video', LV, s, 'readonly', o => o.getAllKeys()),
};
export const shared = {
  all: () => run('studio-shared', ['media'], 'media', 'readonly', o => o.getAll()),
  put: v => run('studio-shared', ['media'], 'media', 'readwrite', o => o.put(v)),
};

// ---- open media
const files = new Map(),
  opened = new Map();
export const missing = new Set(); // the file is not here
const broken = new Map(); // the file is here but would not decode just now: tried again after a moment, never called offline
const unusable = id => missing.has(id) || performance.now() - (broken.get(id) ?? -1e9) < 2000;
// Items cut from one file (subclips) share its stored copy.
export const fileId = m => m.file || m.id;
export const setFile = (id, blob) => {
  files.set(id, blob);
  for (const k of [id, id + '#p']) {
    opened
      .get(k)
      ?.then(o => o.input?.dispose?.())
      .catch(() => {});
    opened.delete(k);
  }
  missing.delete(id);
  broken.delete(id);
};
export async function getBlob(m) {
  const id = fileId(m);
  if (files.has(id)) return files.get(id);
  let b;
  if (m.src?.at != null) {
    b = (await pack(m.src.path)).slice(m.src.at, m.src.at + m.src.len, 'audio/mpeg');
  } else if (m.src?.path) {
    const r = await fetch(m.src.path);
    if (!r.ok) throw new Error('Could not load ' + m.name);
    b = await r.blob();
  } else if (m.src?.shared) b = (await shared.all()).find(x => x.id === m.src.shared)?.blob;
  else b = (await store.get('files', id))?.blob;
  if (!b) throw new Error(m.name + ' is offline');
  files.set(id, b);
  return b;
}
// Many small sounds live in one file; a sound's src gives its byte range.
export const packs = {};
export async function pack(path) {
  if (packs[path]) return packs[path];
  const r = await fetch(path);
  if (!r.ok) throw new Error('Could not load the sounds.');
  return (packs[path] = await r.blob());
}
// Safari before 26 decodes video but has no AudioDecoder: decode the whole file once with Web Audio instead.
const WHOLE = 400e6;
function wholeSink(blob) {
  if (blob.size > WHOLE) return null;
  let p;
  const get = () => (p ??= blob.arrayBuffer().then(b => new OfflineAudioContext(2, 1, 48000).decodeAudioData(b)));
  return {
    async *buffers(a = 0, z = Infinity) {
      const b = await get(),
        R = b.sampleRate,
        C = b.numberOfChannels;
      for (let i = Math.floor(a); i < Math.min(z, b.duration); i++) {
        const o = i * R,
          n = Math.min(R, b.length - o);
        if (n <= 0) return;
        const x = new AudioBuffer({ length: n, numberOfChannels: C, sampleRate: R });
        for (let c = 0; c < C; c++) x.copyToChannel(b.getChannelData(c).subarray(o, o + n), c);
        yield { buffer: x, timestamp: i, duration: n / R };
      }
    },
  };
}
// Browsers cannot decode ProRes. The decoder is only downloaded when a ProRes file turns up.
let prores;
const ready = async v => {
  if (v?.codec === 'prores')
    await (prores ??= import('../lib/mediabunny-prores.min.mjs').then(
      x => x.registerProresDecoder(),
      e => {
        prores = null;
        throw new Error('The ProRes decoder could not be loaded. Check the connection and import the file again.');
      },
    ));
  return v;
};
// Camera streams (.ts, .mts) can start hours into their own clock. Everything else in the editor counts from 0.
const shiftV = (k, b) =>
  !b
    ? k
    : {
        async *samples(a = 0, z = Infinity) {
          for await (const s of k.samples(a + b, z + b)) {
            s.setTimestamp(s.timestamp - b);
            yield s;
          }
        },
        async getSample(t) {
          const s = await k.getSample(t + b);
          s?.setTimestamp(s.timestamp - b);
          return s;
        },
      };
const shiftA = (k, b) =>
  !b || !k
    ? k
    : {
        async *buffers(a = 0, z = Infinity) {
          for await (const x of k.buffers(a + b, z + b)) yield { ...x, timestamp: x.timestamp - b };
        },
      };
export function openMedia(m, proxy) {
  const id = fileId(m),
    key = proxy && m.proxy ? id + '#p' : id;
  let p = opened.get(key);
  if (!p) {
    p = (async () => {
      const blob =
        proxy && m.proxy
          ? (await store.get('files', id + '#p'))?.blob
          : await getBlob(m).catch(e => {
              missing.add(id).add(m.id);
              throw e;
            });
      if (!blob) {
        m.proxy = false;
        return openMedia(m);
      }
      if (m.kind === 'image') return { image: await createImageBitmap(blob) };
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(blob) }),
        v = await ready(await input.getPrimaryVideoTrack()),
        a = await input.getPrimaryAudioTrack(),
        base = key === id ? m.base || 0 : 0;
      return {
        input,
        base,
        v,
        a,
        vs: v && (await v.canDecode()) ? shiftV(new MB.VideoSampleSink(v), base) : null,
        as:
          a && (await a.canDecode())
            ? shiftA(new MB.AudioBufferSink(a), base)
            : a && !('AudioDecoder' in window)
              ? wholeSink(blob)
              : null,
        turn: v ? (v.rotation / 90) | 0 : 0,
        t0: v ? await v.getFirstTimestamp() : 0,
      };
    })();
    p.catch(() => opened.delete(key));
    opened.set(key, p);
  }
  return p;
}
const cannotRead = n =>
  /\.(avi|wmv|flv|mpe?g|vob|3gp|mxf|r3d|braw|insv)$/i.test(n)
    ? `${n.split('.').pop().toUpperCase()} files cannot be opened in a browser. Convert it to MP4 or MOV first.`
    : 'This file is damaged or not a video, sound or picture file.';
const cannotDecode = c =>
  c === 'hevc'
    ? 'This browser cannot play HEVC (H.265) video. Try Safari or Chrome on a newer device, or set the iPhone camera to Most Compatible under Settings, Camera, Formats.'
    : `This browser cannot play ${c ? c.toUpperCase() : 'this kind of'} video. Convert it to H.264 MP4 first.`;
export async function probe(file, m) {
  // fills a media item from a file
  if (m.kind === 'image') {
    const b = await createImageBitmap(file);
    m.width = b.width;
    m.height = b.height;
    m.duration = 0;
    m.thumb = shrink(b, b.width, b.height);
    b.close();
    return m;
  }
  const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
  if (!(await input.canRead())) throw new Error(cannotRead(file.name));
  const v = await ready(await input.getPrimaryVideoTrack()),
    a = await input.getPrimaryAudioTrack();
  m.duration = await input.computeDuration();
  if (v) {
    if (!(await v.canDecode())) throw new Error(cannotDecode(v.codec));
    m.kind = 'video';
    m.width = v.displayWidth;
    m.height = v.displayHeight;
    m.codec = v.codec;
    m.duration = await v.computeDuration();
    const first = Math.min(await v.getFirstTimestamp(), a ? await a.getFirstTimestamp() : Infinity);
    if (first > 0.5) {
      m.base = first;
      m.duration -= first;
    }
    const r = await v.computeFrameRateMetrics({ targetPacketCount: 200 });
    m.fps = +(r.bestGuessFrameRate || 30).toFixed(3);
    m.vfr = r.underlyingFrameRate == null;
  } else m.kind = 'audio';
  m.hasAudio = !!(a && ((await a.canDecode()) || !('AudioDecoder' in window)));
  if (a) {
    m.acodec = a.codec;
    m.mute = v && !m.hasAudio ? (a.codec || 'unknown').toUpperCase() : undefined;
  }
  if (!v && !m.hasAudio) throw new Error('No picture or sound that this browser can decode.');
  return m;
}
export const kindOf = f =>
  f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(f.name) ? 'image' : 'video';
// Phones slow the frame rate down in poor light, often well into a clip, so after import the whole file is checked.
// Only the label depends on this: frames always play by their own times.
export const checkRate = m =>
  m.kind !== 'video' || m.vfr
    ? Promise.resolve(false)
    : later(async () => {
        const o = await openMedia(m),
          r = await o.v.computeFrameRateMetrics({ targetPacketCount: 40000 });
        // a steady grid with frames missing from it is uneven too
        const steady = r.underlyingFrameRate,
          real = r.averageFrameRate;
        if (steady == null || Math.abs(steady - m.fps) > 0.5 || real < steady * 0.95) return (m.vfr = true);
      }).catch(() => false);
export function shrink(src, w, h, W = 160) {
  const c = document.createElement('canvas'),
    H = Math.round((W * h) / w);
  c.width = W;
  c.height = H;
  c.getContext('2d').drawImage(src, 0, 0, W, H);
  return c.toDataURL('image/jpeg', 0.6);
}

// Filmstrip: a row of small frames per media item.
const strips = new Map();
let q = Promise.resolve();
const later = f => {
  const p = q.then(f, f);
  q = p.catch(() => {});
  return p;
};
// waveforms have their own line, so they do not wait for film strips; the newest request goes first
const waves = [];
let waving = false;
const laterWave = f =>
  new Promise((ok, no) => {
    waves.push(() => f().then(ok, no));
    if (waving) return;
    waving = true;
    (async () => {
      while (waves.length) await waves.pop()();
      waving = false;
    })();
  });
export const strip = m => strips.get(m.id);
// Drops everything worked out from an item's old file.
export const forget = m => {
  strips.delete(m.id);
  peaks.delete(m.id);
  for (const k of [...blocks.keys()]) if (k.startsWith(m.id + ':')) blocks.delete(k);
};
export function makeStrip(m, done) {
  if (strips.has(m.id) || m.kind === 'audio') return;
  const s = {
    every: Math.max(0.5, (m.duration || 1) / 40),
    h: 44,
    w: Math.round((44 * m.width) / m.height) || 78,
    img: [],
  };
  strips.set(m.id, s);
  later(async () => {
    const o = await openMedia(m, true);
    if (o.image) {
      const c = document.createElement('canvas');
      c.width = s.w;
      c.height = s.h;
      c.getContext('2d').drawImage(o.image, 0, 0, s.w, s.h);
      s.img[0] = c;
      s.every = 1e9;
      m.thumb ||= shrink(o.image, m.width, m.height);
      return done?.();
    }
    if (!o.v) return;
    const sink = new MB.CanvasSink(o.v, { height: s.h * 2, poolSize: 0 }),
      ts = [];
    for (let t = 0; t < m.duration; t += s.every) ts.push(Math.max(o.t0, o.base + t) + 0.02);
    let i = 0;
    for await (const f of sink.canvasesAtTimestamps(ts)) {
      s.img[i++] = f?.canvas;
      if (f && !m.thumb && i > Math.min(Math.max(2, Math.floor((m.mi || 0) / s.every)), ts.length - 1))
        m.thumb = shrink(f.canvas, f.canvas.width, f.canvas.height);
      if (i % 6 === 0) done?.();
    }
    done?.();
  }).catch(() => {});
}
// Waveform peaks: 50 per second, kept as bytes.
const peaks = new Map();
export const PPS = 50;
export const getPeaks = m => peaks.get(m.id);
export function makePeaks(m, done) {
  if (peaks.has(m.id) || !m.hasAudio) return peaks.get(m.id)?.p;
  const P = { d: new Uint8Array(Math.ceil((m.duration || 1) * PPS) + 2) };
  peaks.set(m.id, P);
  return (P.p = laterWave(async () => {
    const o = await openMedia(m);
    let n = 0;
    if (!o.as) return;
    for await (const { buffer: b, timestamp: t } of o.as.buffers()) {
      const d = b.getChannelData(0),
        e = b.numberOfChannels > 1 ? b.getChannelData(1) : d,
        st = b.sampleRate / PPS;
      for (let i = 0; i < d.length; i += 4) {
        const k = Math.floor((t - 0 + i / b.sampleRate) * PPS),
          v = Math.max(Math.abs(d[i]), Math.abs(e[i])) * 255;
        if (k >= 0 && k < P.d.length && v > P.d[k]) P.d[k] = Math.min(255, v);
      }
      if (++n % 200 === 0) {
        done?.();
        await new Promise(r => setTimeout(r));
      }
    }
    P.ready = true;
    done?.();
  }).catch(() => {}));
}

// ---- audio blocks
const clampi = (i, n) => (i < 0 ? 0 : i >= n ? n - 1 : i);
const blocks = new Map();
const BMAX = phone ? 30 : 90;
export function audioBlock(m, i) {
  const k = m.id + ':' + i;
  let b = blocks.get(k);
  if (b) {
    blocks.delete(k);
    blocks.set(k, b);
    return b;
  }
  b = (async () => {
    const o = await openMedia(m),
      n = BLOCK * RATE,
      L = new Float32Array(n),
      R = new Float32Array(n);
    if (!o.as) return [L, R];
    const a = i * BLOCK,
      z = a + BLOCK;
    let tail = null,
      tl = 0,
      tr = 0;
    for await (const { buffer: x, timestamp: t } of o.as.buffers(Math.max(0, a - 0.05), z + 0.05)) {
      const sr = x.sampleRate,
        l = x.getChannelData(0),
        chn = x.numberOfChannels,
        r = chn > 1 ? x.getChannelData(1) : l,
        c = chn >= 3 ? x.getChannelData(2) : null,
        N = l.length;
      const from = Math.max(0, Math.ceil((t - 1 / sr - a) * RATE)),
        to = Math.min(n, Math.ceil((t + (N - 1) / sr - a) * RATE)); // interpolate across buffer edges with the previous sample
      for (let j = from; j < to; j++) {
        const p = (a + j / RATE - t) * sr,
          k0 = Math.floor(p),
          f = p - k0,
          k1 = clampi(k0 + 1, N);
        const l0 = k0 < 0 ? (tail ? tl : l[0]) : l[clampi(k0, N)],
          r0 = k0 < 0 ? (tail ? tr : r[0]) : r[clampi(k0, N)];
        L[j] = l0 + (l[k1] - l0) * f;
        R[j] = r0 + (r[k1] - r0) * f;
        if (c) {
          const q = c[Math.max(0, k0)] * 0.707;
          L[j] += q;
          R[j] += q;
        }
      }
      tail = true;
      tl = l[N - 1];
      tr = r[N - 1];
    }
    return [L, R];
  })();
  blocks.set(k, b);
  b.catch(() => blocks.delete(k));
  while (blocks.size > BMAX) blocks.delete(blocks.keys().next().value);
  return b;
}
export async function pcm(m, t0, dur) {
  // stereo Float32 for a source range
  const n = Math.round(dur * RATE),
    L = new Float32Array(n),
    R = new Float32Array(n),
    s0 = Math.round(t0 * RATE),
    B = BLOCK * RATE;
  for (let i = Math.max(0, Math.floor(s0 / B)); i * B < s0 + n; i++) {
    if (m.duration && i * BLOCK > m.duration) break;
    const [l, r] = await audioBlock(m, i),
      o = i * B - s0,
      a = Math.max(0, -o),
      z = Math.min(B, n - o);
    if (z > a) {
      L.set(l.subarray(a, z), o + a);
      R.set(r.subarray(a, z), o + a);
    }
  }
  return [L, R];
}

// ---- picture cursors: one per clip, holding the frame that covers the wanted time
export class Frames {
  constructor(comp, mediaOf) {
    this.comp = comp;
    this.mediaOf = mediaOf;
    this.map = new Map();
    this.images = new Map();
    this.proxy = true;
    this.hook = null;
    this.max = phone ? 5 : 10;
  }
  key(c) {
    return c.id;
  }
  cursor(c) {
    let k = this.map.get(c.id);
    const m = this.mediaOf(c.m);
    if (!m || m.kind === 'image') return null;
    if (k && k.m !== m.id) {
      this.drop(c.id);
      k = null;
    }
    if (!k) {
      k = new Cursor(this, m, c);
      this.map.set(c.id, k);
      if (this.map.size > this.max)
        for (const [id, o] of this.map) {
          if (id !== c.id && !o.running && performance.now() - o.used > 700) {
            this.drop(id);
            if (this.map.size <= this.max) break;
          }
        }
    }
    k.used = performance.now();
    k.c = c;
    return k;
  }
  drop(id) {
    this.map.get(id)?.close();
    this.map.delete(id);
  }
  clear() {
    for (const id of [...this.map.keys()]) this.drop(id);
    this.scrub?.clear();
  }
  async image(m) {
    let i = this.images.get(m.id);
    if (i?.tex?.gen === this.comp.gen) return i;
    const o = await openMedia(m);
    let src = o.image;
    const M = Math.min(this.comp.maxTex, phone ? 4096 : 8192);
    i = { w: src.width, h: src.height, tex: null };
    if (Math.max(i.w, i.h) > M) {
      const s = M / Math.max(i.w, i.h);
      src = await createImageBitmap(src, {
        resizeWidth: Math.round(i.w * s),
        resizeHeight: Math.round(i.h * s),
        resizeQuality: 'high',
      });
    }
    i.tex = this.comp.upload(null, src, true);
    this.images.set(m.id, i);
    return i;
  }
  // Ask for a frame. Resolves once the exact frame is ready; playback does not wait for it.
  want(c, t) {
    const m = this.mediaOf(c.m);
    if (!m || unusable(m.id)) return Promise.resolve();
    if (m.kind === 'image') return this.image(m).catch(() => {});
    const k = this.cursor(c);
    k.alt = null;
    return k.want(t);
  }
  ready(c, t) {
    const m = this.mediaOf(c.m);
    if (!m || unusable(m.id)) return true;
    if (m.kind === 'image') return this.images.get(m.id)?.tex?.gen === this.comp.gen;
    const k = this.cursor(c);
    return !!k.covers(t) && !k.maskMissing();
  }
  peek(c, t) {
    const m = this.mediaOf(c.m);
    if (!m) return null;
    if (m.kind === 'image') return this.images.get(m.id) || null;
    const k = this.map.get(c.id);
    if (k?.alt) return k.alt; // a small copy, while scrubbing
    if (!k?.cur) return null;
    const f = { tex: k.cur.tex, w: k.cur.w, h: k.cur.h, turn: k.turn, mask: k.cur.mask };
    if (c.p?.ip && t != null) k.between(f, t);
    return f;
  }
}
class Cursor {
  constructor(F, m, c) {
    this.F = F;
    this.m = m.id;
    this.media = m;
    this.c = c;
    this.cur = null;
    this.nx = null;
    this.t = 0;
    this.waits = [];
  }
  covers(t) {
    return (
      this.cur &&
      t >= this.cur.ts - 1e-4 &&
      (this.nx ? t < this.nx.timestamp - 1e-4 : this.ended || t < this.cur.ts + this.cur.dur - 1e-4)
    );
  }
  want(t) {
    t = Math.max(0, t);
    this.t = t;
    if (!this.running && this.covers(t) && !this.maskMissing()) return Promise.resolve();
    return new Promise(r => {
      this.waits.push(r);
      if (!this.running) this.loop();
    });
  }
  maskMissing() {
    return this.F.hook && this.c.fx?.some(e => e.type === 'person' && !e.off) && this.cur && !this.cur.mask;
  }
  async loop() {
    this.running = true;
    try {
      const o = (this.o ??= await openMedia(this.media, this.F.proxy));
      this.turn = o.turn;
      if (!o.vs) {
        return;
      }
      while (!this.dead && (!this.covers(this.t) || this.maskMissing())) {
        const t = this.t + o.t0 * 0;
        if (this.c.reverse && this.rev) {
          const h = this.rev.find(r => t >= r.ts - 1e-4 && t < r.ts + r.dur - 1e-4);
          if (h) {
            this.show(h);
            break;
          }
        }
        if (this.c.reverse && this.cur && t < this.cur.ts) {
          await this.chunk(o, t);
          continue;
        }
        if (this.it && this.cur && t >= this.cur.ts && t - this.cur.ts < 1.2 && !this.ended && !this.maskMissing()) {
          if (this.nx) {
            if (t >= this.nx.timestamp - 1e-4) {
              const s = this.nx;
              this.nx = null;
              const r = await this.it.next();
              this.nx = r.done ? null : r.value;
              this.ended = r.done;
              if (this.nx && t >= this.nx.timestamp - 1e-4) {
                s.close();
                continue;
              }
              await this.put(s);
            } else break;
          } else {
            const r = await this.it.next();
            this.nx = r.done ? null : r.value;
            this.ended = r.done;
          }
          continue;
        }
        this.stop();
        this.it = o.vs.samples(Math.max(0, t));
        let r = await this.it.next();
        if (r.done) {
          const s = await o.vs.getSample(1e9).catch(() => null);
          if (s) await this.put(s);
          this.ended = true;
          break;
        }
        const s = r.value;
        r = await this.it.next();
        this.nx = r.done ? null : r.value;
        this.ended = r.done;
        await this.put(s);
        if (t < s.timestamp) this.cur.ts = Math.min(this.cur.ts, t);
      }
    } catch (e) {
      if (!this.dead) {
        console.warn(this.media.name, e);
        if (!this.fails) {
          this.fails = 1;
          this.stop();
        } else {
          this.fails = 0;
          broken.set(this.m, performance.now());
        }
      }
    } finally {
      this.running = false;
      const w = this.waits;
      this.waits = [];
      for (const r of w) r();
      if (this.dead) this.close();
    }
  }
  async put(s, keep) {
    const vf = s.toVideoFrame(),
      old = keep ? null : this.own;
    const tex = this.F.comp.upload(old, vf),
      f = { ts: s.timestamp, dur: s.duration || 0.033, tex, w: vf.displayWidth, h: vf.displayHeight };
    if (this.F.hook && this.c.fx?.some(e => e.type === 'person' && !e.off))
      try {
        f.mask = await this.F.hook(vf, keep ? null : this.maskTex);
        if (!keep) this.maskTex = f.mask;
      } catch (e) {
        console.warn(e);
      }
    vf.close();
    s.close();
    if (!keep) {
      this.own = tex;
      this.cur = f;
      if (this.F.scrub && !this.F.playing) this.F.scrub.cache.add(this.m, f, this.turn);
    }
    return f;
  }
  show(f) {
    this.cur = f;
  }
  // For smooth slow motion: the frame after this one, and how far the moment lies between the two.
  between(f, t) {
    const a = this.cur;
    let b = null;
    if (this.c.reverse && this.rev?.includes(a)) {
      const n = this.rev.filter(r => r.ts > a.ts).sort((x, y) => x.ts - y.ts)[0];
      b = n && { ts: n.ts, tex: n.tex };
    } else if (this.nx) {
      if (this.after?.ts !== this.nx.timestamp || this.after.tex.gen !== this.F.comp.gen) {
        const vf = this.nx.toVideoFrame();
        this.after = { ts: this.nx.timestamp, tex: this.F.comp.upload(this.after?.tex, vf) };
        vf.close();
      }
      b = this.after;
    }
    // a long gap is a held frame in the file, not movement
    if (!b || b.ts - a.ts > 0.2) return;
    f.next = b.tex;
    f.mix = Math.min(1, Math.max(0, (t - a.ts) / (b.ts - a.ts)));
    if (this.pair?.a !== a.ts || this.pair.b !== b.ts) this.pair = { a: a.ts, b: b.ts };
    f.pair = this.pair;
  }
  async chunk(o, t) {
    for (const r of this.rev || []) if (r !== this.cur) this.F.comp.free(r.tex);
    const keep = this.cur;
    this.stop();
    this.rev = [];
    for await (const s of o.vs.samples(Math.max(0, t - 0.3), t + 0.02)) this.rev.push(await this.put(s, true));
    if (!this.rev.length) {
      this.ended = true;
      return;
    }
    this.rev[this.rev.length - 1].dur = Math.max(
      this.rev[this.rev.length - 1].dur,
      t + 0.01 - this.rev[this.rev.length - 1].ts,
    );
    if (t < this.rev[0].ts) this.rev[0].ts = t;
    void keep;
  }
  stop() {
    this.nx?.close();
    this.nx = null;
    this.it?.return?.();
    this.it = null;
    this.ended = false;
  }
  close() {
    this.dead = true;
    if (this.running) return;
    this.stop();
    this.F.comp.free(this.own);
    this.F.comp.free(this.after?.tex);
    this.F.comp.free(this.maskTex);
    for (const r of this.rev || []) this.F.comp.free(r.tex);
    this.own = this.rev = null;
  }
}
export async function makeProxy(m, onp, signal) {
  // light 540p copy for smooth editing; export always uses the original
  const vert = m.height > m.width,
    src = await getBlob(m);
  await openMedia(m); // loads the ProRes decoder when it is needed
  const attempt = async () => {
    // written out as it is made, so a long clip never sits in memory
    let file = new Blob([]);
    const target = new MB.StreamTarget(
        new WritableStream({
          write({ data, position: p }) {
            const n = p + data.byteLength;
            file = p === file.size ? new Blob([file, data]) : new Blob([file.slice(0, p), data, file.slice(n)]);
          },
        }),
        { chunked: true, chunkSize: 4 << 20 },
      ),
      input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(src) }),
      cv = await MB.Conversion.init({
        input,
        output: new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: false }), target }),
        trim: { start: m.base || 0 },
        video: {
          [vert ? 'width' : 'height']: 540,
          codec: 'avc',
          bitrate: 2e6,
          keyFrameInterval: 0.5,
          forceTranscode: true,
          allowTransformationMetadata: false,
        },
        audio: { discard: true }, // sound always comes from the original
      });
    if (!cv.isValid) return null;
    cv.onProgress = onp;
    const stop = () => cv.cancel();
    signal?.addEventListener('abort', stop);
    try {
      await cv.execute();
      signal?.throwIfAborted();
    } finally {
      signal?.removeEventListener('abort', stop);
      input.dispose?.();
    }
    return new Blob([file], { type: 'video/mp4' });
  };
  const blob = await attempt();
  if (!blob) throw new Error('This browser cannot make a light copy of this clip.');
  const id = fileId(m) + '#p';
  await store.put('files', { id, blob });
  m.proxy = true;
  opened.delete(id);
}

// ---- smooth scrubbing: small copies of decoded frames, so dragging back and forth does not decode again
const SIDE = phone ? 640 : 960, // longest side of a kept frame
  FAST = 6, // seconds of source per second; above this a drag shows key frames only
  KEEP = phone ? 80 : 120; // about 75 MB on phones, 250 MB on computers

class FrameCache {
  constructor(comp) {
    this.comp = comp;
    this.all = new Set(); // oldest first
    this.by = new Map(); // media id -> Map(time stamp -> frame)
    this.fb = null;
  }
  // Copies a full-size texture into a small one on the graphics chip.
  add(id, f, turn) {
    const set = this.by.get(id) || this.by.set(id, new Map()).get(id);
    const old = set.get(f.ts);
    if (old?.tex.gen === this.comp.gen) return this.touch(old);
    if (old) this.drop(old);
    const gl = this.comp.gl,
      k = Math.min(1, SIDE / Math.max(f.w, f.h)),
      w = Math.max(1, Math.round(f.w * k)),
      h = Math.max(1, Math.round(f.h * k));
    let tex = null;
    while (this.all.size >= KEEP) {
      const x = this.far();
      if (!tex && x.pw === w && x.ph === h && x.tex.gen === this.comp.gen) {
        tex = x.tex; // use its memory again
        x.tex = null;
      }
      this.drop(x);
    }
    if (this.gen !== this.comp.gen) {
      this.gen = this.comp.gen;
      this.fb = [gl.createFramebuffer(), gl.createFramebuffer()];
    }
    if (!tex) {
      tex = { id: gl.createTexture(), gen: this.comp.gen };
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex.id);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.comp.params(0);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fb[0]);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, f.tex.id, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fb[1]);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.id, 0);
    gl.blitFramebuffer(0, 0, f.w, f.h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const e = { id, ts: f.ts, dur: f.dur, tex, w: f.w, h: f.h, pw: w, ph: h, turn };
    set.set(f.ts, e);
    this.all.add(e);
    return e;
  }
  // What to forget first: other clips' frames, oldest first, then whatever is farthest from the playhead.
  far() {
    let best = null,
      gap = -1;
    for (const e of this.all) {
      if (e.id !== this.at?.id) return e;
      const g = Math.abs(e.ts - this.at.t);
      if (g > gap) {
        gap = g;
        best = e;
      }
    }
    return best;
  }
  touch(e) {
    this.all.delete(e);
    this.all.add(e);
    return e;
  }
  drop(e) {
    this.all.delete(e);
    this.by.get(e.id)?.delete(e.ts);
    this.comp.free(e.tex);
  }
  clear() {
    for (const e of [...this.all]) this.drop(e);
    this.by.clear();
  }
  // The frame showing at t, or the closest one within `near` seconds.
  get(id, t, near = 0) {
    let best = null,
      gap = Infinity;
    for (const e of this.by.get(id)?.values() || []) {
      if (e.tex.gen !== this.comp.gen) continue;
      const g = t < e.ts - 1e-4 ? e.ts - t : t >= e.ts + e.dur - 1e-4 ? t - e.ts - e.dur + 1e-3 : 0;
      if (g < gap) {
        gap = g;
        best = e;
      }
    }
    return best && gap <= near ? this.touch(best) : null;
  }
}

export class Scrubber {
  constructor(F) {
    this.F = F;
    this.cache = new FrameCache(F.comp);
    this.jobs = new Map(); // media id -> running backward fill
    this.last = new Map(); // clip id -> source time last shown
    this.speed = 0;
    this.cost = 0.004; // seconds to prepare one frame, measured
    F.scrub = this;
  }
  clear() {
    this.cache.clear();
    this.last.clear();
    this.F.comp.free(this.scratch);
    this.scratch = null;
  }
  simple(v) {
    const m = this.F.mediaOf(v.c.m);
    return m && m.kind !== 'image' && !unusable(m.id) && !v.c.fx?.some(e => e.type === 'person' && !e.off) ? m : null;
  }
  // Puts the best frame at hand on screen. True when it is the right one.
  show(v) {
    const m = this.simple(v);
    if (!m) return this.F.ready(v.c, v.t);
    const k = this.F.cursor(v.c);
    this.pace(v);
    this.cache.at = { id: m.id, t: v.t };
    k.alt = null;
    if (k.covers(v.t)) return true;
    const e = this.cache.get(m.id, v.t);
    if (e) {
      k.alt = e;
      this.ahead(m, v);
      return true;
    }
    this.near(v);
    return false;
  }
  near(v) {
    const m = this.simple(v),
      k = m && this.F.map.get(v.c.id);
    if (k && !k.covers(v.t)) k.alt = this.cache.get(m.id, v.t, Math.abs(this.speed) > FAST ? 1.2 : 0.5) || k.alt;
  }
  // Seconds of source passed per second of dragging, smoothed. Negative means backward.
  pace(v) {
    const now = performance.now(),
      d = v.t - (this.last.get(v.c.id) ?? v.t),
      n = (d * 1000) / Math.max(8, now - (this.when || 0));
    if (!this.last.has(v.c.id)) this.last.set(v.c.id, v.t);
    if (!d) return;
    this.when = now;
    this.last.set(v.c.id, v.t);
    this.speed = d * this.speed > 0 ? this.speed * 0.6 + n * 0.4 : n;
  }
  // Decodes what show() could not find.
  fetch(v) {
    const m = this.simple(v);
    if (m && Math.abs(this.speed) > FAST) return this.jump(m, v);
    return m && this.speed < 0 ? this.fill(m, v.t) : this.F.want(v.c, v.t);
  }
  // Going backward: get the next stretch before it is needed.
  ahead(m, v) {
    const t = v.t - Math.max(0.3, -this.speed * 0.35);
    if (this.speed < 0 && this.speed > -FAST && t > 0 && !this.jobs.has(m.id) && !this.cache.get(m.id, t))
      this.fill(m, t);
  }
  // The playhead rests: get the frames just before it, so that a drag back starts at once.
  rest(vis) {
    this.speed = 0;
    for (const v of vis.slice(0, 2)) {
      const m = this.simple(v);
      if (!m) continue;
      this.last.set(v.c.id, v.t);
      this.cache.at = { id: m.id, t: v.t };
      const t = v.t - 0.002;
      if (t > 0 && !this.jobs.has(m.id) && !this.cache.get(m.id, v.t - 0.3)) this.fill(m, t);
    }
  }
  // Fast drag: the key frame before t is one decode away. The exact frame follows when the drag rests.
  async jump(m, v) {
    const o = await openMedia(m, this.F.proxy).catch(() => null);
    if (!o?.vs) return;
    const key = await this.key(o, v.t);
    if (key == null || v.t - key > 1.2) return this.F.want(v.c, v.t);
    if (this.cache.get(m.id, key + 1e-3)) return;
    const s = await o.vs.getSample(key).catch(() => null);
    if (s) this.keep(m, o, s);
  }
  // Time of the key frame at or before t, on the clip's own clock.
  async key(o, t) {
    const b = o.base || 0,
      k = await (o.keys ??= new MB.EncodedPacketSink(o.v)).getKeyPacket(t + b, { metadataOnly: true });
    return k && Math.max(0, k.timestamp - b);
  }
  keep(m, o, s) {
    const vf = s.toVideoFrame(),
      f = { ts: s.timestamp, dur: s.duration || 0.033, w: vf.displayWidth, h: vf.displayHeight };
    s.close();
    f.tex = this.scratch = this.F.comp.upload(this.scratch, vf);
    vf.close();
    return this.cache.add(m.id, f, o.turn);
  }
  // Decodes the stretch that ends at t once, from a key frame, and keeps its frames.
  fill(m, t, span = 1.2) {
    const job = this.jobs.get(m.id);
    if (job) return job.then(() => (this.cache.get(m.id, t) ? null : this.fill(m, t)));
    const p = this.stretch(m, t, span)
      .catch(e => console.warn(m.name, e))
      .finally(() => this.jobs.delete(m.id));
    this.jobs.set(m.id, p);
    return p;
  }
  async stretch(m, t, span) {
    const o = await openMedia(m, this.F.proxy);
    if (!o.vs) return;
    const key = await this.key(o, t),
      // Keep only as many frames as the drag shows and this device can prepare in time.
      gap = Math.abs(this.speed) * Math.max(1 / 120, this.cost * 1.3),
      from = Math.max(0, Math.min(t - 0.6, Math.max(key ?? 0, t - Math.max(span, gap * 16)))),
      t0 = performance.now();
    let last = null,
      n = 0;
    for await (const s of o.vs.samples(from, t + 1e-3)) {
      const end = s.timestamp + (s.duration || 0.033),
        due = !last || s.timestamp - last.ts >= gap || end > t;
      n++;
      if (!due) {
        s.close();
        continue;
      }
      const had = this.cache.get(m.id, s.timestamp + 1e-3);
      if (last) last.dur = Math.max(last.dur, s.timestamp - last.ts); // stands in for the ones left out
      if (had) s.close();
      last = had || this.keep(m, o, s);
    }
    if (n > 5) this.cost = this.cost * 0.5 + ((performance.now() - t0) / 1000 / n) * 0.5;
  }
}
