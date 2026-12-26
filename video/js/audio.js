// Sound engine. One chain per clip, used the same way for playback and export.
import { SND, sndDef, val, volAt, sourceAdvance, srcSpan, end, track, prevClip, nextClip, seqEnd, clamp } from './model.js';
import { RATE, BLOCK, audioBlock, pcm, missing } from './media.js';
import { toast } from './ui.js';
let W,
  told = false,
  seq = 0;
const jobs = new Map();
export function dsp(op, d, tr = []) {
  if (!W) {
    W = new Worker(new URL('./dsp.worker.js', import.meta.url));
    W.onmessage = ({ data }) => {
      const j = jobs.get(data.id);
      jobs.delete(data.id);
      if (data.noVoice && !told) {
        told = true;
        toast('Voice isolation could not load, so you hear the original sound.');
      }
      data.e ? j.no(new Error(data.e)) : j.ok(data.r);
    };
    W.onerror = e => {
      for (const j of jobs.values()) j.no(new Error(e.message || 'Audio worker failed'));
      jobs.clear();
    };
  }
  return new Promise((ok, no) => {
    const id = ++seq;
    jobs.set(id, { ok, no });
    W.postMessage({ op, id, ...d }, tr);
  });
}
export const db = v => (v <= -60 ? 0 : 10 ** (v / 20));
const CLEAN = ['dn', 'vi', 'es', 'hum', 'sepV', 'sepB', 'stV', 'stD', 'stB', 'stO', 'pit', 'tune'], // clean-up that needs the whole clip at once
  special = c => (c.p?.sp ?? 1) !== 1 || c.k?.sp?.length || c.reverse || CLEAN.some(k => c.p?.[k]);

// All audible clips, with nested sequences flattened into the parent timeline.
export function audible(p, q, depth = 0) {
  const out = [],
    solo = q.tracks.some(t => t.kind === 'audio' && t.solo);
  for (const c of q.clips) {
    const t = track(q, c.tr);
    if (!t || t.kind !== 'audio' || t.mute || (solo && !t.solo) || c.off) continue;
    const pv = prevClip(q, c),
      nx = nextClip(q, c);
    const inD = c.tin ? c.tin.d / q.fps : 0,
      outN = nx?.tin ? nx.tin.d / q.fps : 0,
      both = pv && c.tin;
    const v = {
      c,
      q,
      t,
      a: c.s / q.fps - (both ? inD / 2 : 0),
      b: end(c) / q.fps + outN / 2,
      s: c.s / q.fps,
      xi: inD,
      xo: outN || (c.tout ? c.tout.d / q.fps : 0),
    };
    if (c.type === 'av') out.push(v);
    else if (c.type === 'seq' && depth < 4) {
      const n = p.seqs.find(s => s.id === c.seq);
      if (n)
        for (const x of audible(p, n, depth + 1)) {
          const off = v.s - c.in,
            a = Math.max(x.a + off, v.a),
            b = Math.min(x.b + off, v.b);
          const at = o => ({ ...o, a: o.a + off, b: o.b + off, s: o.s + off });
          if (b > a) out.push({ ...x, a, b, s: x.s + off, outer: [...(x.outer || []).map(at), v] });
        }
    }
  }
  return out;
}
const procCache = new Map();
function processed(m, c, fps) {
  // whole-clip buffer for speed, ramps, reverse and noise reduction
  const key = JSON.stringify([m.id, c.in, c.d, fps, c.p?.sp, c.k?.sp, c.reverse, ...CLEAN.map(k => c.p?.[k]), c.key, c.scale]);
  let r = procCache.get(key);
  if (r) return r;
  r = (async () => {
    const span = srcSpan(c, fps),
      d = c.d / fps,
      pad = c.reverse ? 0 : 0.15,
      ch = await pcm(m, c.in, span + pad),
      sp = (c.p?.sp ?? 1) !== 1 || c.k?.sp?.length;
    let map = null;
    if (sp) {
      const rate = 50,
        t = [];
      for (let i = 0; i <= Math.ceil(d * rate) + 1; i++) t.push(sourceAdvance(c, i / rate));
      map = { rate, t };
    }
    return dsp(
      'clip',
      {
        ch,
        dn: (c.p?.dn || 0) / 100,
        vi: (c.p?.vi || 0) / 100,
        es: (c.p?.es || 0) / 100,
        hum: c.p?.hum,
        sep: (c.p?.sepV || c.p?.sepB) && [db(c.p.sepV || 0), db(c.p.sepB || 0)],
        stems:
          (c.p?.stV || c.p?.stD || c.p?.stB || c.p?.stO) &&
          Object.fromEntries(['V', 'D', 'B', 'O'].map(k => [k.toLowerCase(), db(c.p['st' + k] || 0)])),
        pit: c.p?.pit,
        tune: (c.p?.tune || 0) / 100,
        key: c.key,
        scale: c.scale,
        reverse: c.reverse,
        map,
        n: Math.round(d * RATE),
      },
      ch.map(x => x.buffer),
    );
  })();
  procCache.set(key, r);
  r.catch(() => procCache.delete(key));
  while (procCache.size > 12) procCache.delete(procCache.keys().next().value);
  return r;
}
let ir;
const impulse = ctx => {
  if (!ir) {
    const n = RATE * 2.2,
      a = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: RATE });
    for (let c = 0; c < 2; c++) {
      const d = a.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        lp += (Math.random() * 2 - 1 - lp) * Math.max(0.08, 0.7 - t * 0.35);
        d[i] = i < 480 ? 0 : lp * Math.exp(-t * 3.2);
      }
    }
    ir = a;
  }
  return ir;
};

// The studio's effects run in an audio worklet, live and in exports alike.
const ready = new WeakMap();
const studio = ctx => {
  let r = ready.get(ctx);
  if (!r) {
    r = ctx.audioWorklet
      ? ctx.audioWorklet.addModule(new URL('./dsp.worker.js', import.meta.url)).then(() => true)
      : Promise.reject(new Error('no audio worklet'));
    r = r.catch(e => {
      console.warn(e);
      return false;
    });
    ready.set(ctx, r);
  }
  return r.then(ok => (ctx.studio = ok));
};
export const chainOf = o =>
  o?.sndOff ? [] : (o?.snd || []).filter(e => !e.off && SND[e.type]).map(e => ({ id: e.id, type: e.type, p: { ...sndDef(e.type), ...e.p } }));
const usesStudio = (p, q) =>
  p.seqs.concat(q).some(s => [s.master, ...s.tracks, ...(s.buses || []), ...s.clips].some(o => chainOf(o).length));
let warned = false;
const noStudio = () => {
  if (!warned) toast('This browser cannot run the studio effects, so they are left out.');
  warned = true;
};
// an effect chain that sits between two nodes and gets out of the way when it is empty
class Rack {
  constructor(ctx, a, b, live) {
    Object.assign(this, { ctx, a, b, live, gr: {} });
    a.connect(b);
  }
  set(o) {
    const l = chainOf(o),
      sig = JSON.stringify(l);
    if (sig === this.sig || !this.ctx.studio) return;
    this.sig = sig;
    if (!l.length) {
      if (!this.n) return;
      this.a.disconnect(this.n);
      this.a.connect(this.b);
      this.end();
      return;
    }
    if (this.n) return this.n.port.postMessage(l);
    this.n = new AudioWorkletNode(this.ctx, 'latent-chain', {
      outputChannelCount: [2],
      processorOptions: { list: l, live: this.live },
    });
    this.n.port.onmessage = e => (this.gr = Object.fromEntries(e.data));
    this.a.disconnect(this.b);
    this.a.connect(this.n).connect(this.b);
  }
  end() {
    if (!this.n) return;
    this.n.port.postMessage('end');
    this.n.disconnect();
    this.n = null;
    this.gr = {};
  }
}

export class Mixer {
  // tracks -> master, either live or offline
  constructor(ctx, q, live) {
    this.ctx = ctx;
    this.q = q;
    this.voices = new Map();
    this.bus = new Map();
    const g = (this.master = ctx.createGain());
    g.gain.value = db(q.master?.vol || 0);
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1.5;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    lim.release.value = 0.08;
    const trim = ctx.createGain();
    trim.gain.value = 10 ** (-0.9 / 20);
    this.rack = new Rack(ctx, g, lim, !!live);
    this.rack.set(q.master);
    lim.connect(trim);
    this.out = trim;
    trim.connect(live?.dest || ctx.destination);
    if (live) {
      this.meter = this.split(trim);
      if (ctx.studio) {
        this.loud = new AudioWorkletNode(ctx, 'latent-loud', { numberOfOutputs: 1 });
        this.loud.port.onmessage = e => (this.reading = e.data);
        trim.connect(this.loud).connect(ctx.destination); // it plays nothing, but a node has to lead somewhere to run
      }
    }
    this.live = !!live;
  }
  split(n) {
    const s = this.ctx.createChannelSplitter(2),
      a = [0, 1].map(i => {
        const x = this.ctx.createAnalyser();
        x.fftSize = 1024;
        s.connect(x, i);
        return x;
      });
    n.connect(s);
    return a;
  }
  trackBus(q, t) {
    let b = this.bus.get(t.id);
    if (!b) {
      const c = this.ctx,
        g = c.createGain(),
        p = c.createStereoPanner();
      const eq = [
        ['lowshelf', 200],
        ['peaking', 1800],
        ['highshelf', 6000],
      ].map(([type, f]) => {
        const n = c.createBiquadFilter();
        n.type = type;
        n.frequency.value = f;
        if (type === 'peaking') n.Q.value = 0.8;
        return n;
      });
      let last = g;
      for (const n of eq) last = last.connect(n);
      if (t.comp > 0) last = this.squeeze(last, t.comp);
      const rack = new Rack(c, last, p, this.live);
      const to = this.into(q, t);
      p.connect(to);
      b = { g, p, eq, rack, q, to, meter: this.live ? this.split(p) : null };
      this.bus.set(t.id, b);
      this.setBus(t);
    }
    return b;
  }
  // where a track goes: one of the sequence's buses, or straight to the mix
  into(q, t) {
    const o = t.out && q.buses?.find(x => x.id === t.out);
    if (!o) return this.master;
    let b = this.bus.get(o.id);
    if (!b) {
      const g = this.ctx.createGain(),
        p = this.ctx.createStereoPanner();
      b = { g, p, rack: new Rack(this.ctx, g, p, this.live), meter: this.live ? this.split(p) : null };
      p.connect(this.master);
      this.bus.set(o.id, b);
      this.setBus(o);
    }
    return b.g;
  }
  setBus(t) {
    const b = this.bus.get(t.id);
    if (b && !b.eq) {
      b.g.gain.value = t.mute ? 0 : db(t.vol || 0);
      b.p.pan.value = (t.pan || 0) / 100;
      b.rack.set(t);
    } else if (b) {
      b.rack.set(t);
      const to = this.into(b.q, t);
      if (to !== b.to) {
        b.p.disconnect(b.to);
        b.p.connect((b.to = to));
      }
      b.g.gain.value = db(t.vol || 0);
      b.p.pan.value = (t.pan || 0) / 100;
      ['eqL', 'eqM', 'eqH'].forEach((k, i) => (b.eq[i].gain.value = t[k] || 0));
    }
  }
  // "Even out": a compressor whose threshold and ratio follow one amount
  squeeze(from, amt) {
    const k = amt / 100,
      d = this.ctx.createDynamicsCompressor(),
      m = this.ctx.createGain();
    d.threshold.value = -12 - 24 * k;
    d.ratio.value = 1.5 + 5 * k;
    d.knee.value = 12;
    d.attack.value = 0.006;
    d.release.value = 0.16;
    m.gain.value = 10 ** (-k / 20);
    return from.connect(d).connect(m);
  }
  chain(v) {
    const x = this.ctx,
      c = v.c,
      p = n => c.p?.[n],
      n = {};
    const add = (k, type, f, g) => {
      const b = (n[k] = x.createBiquadFilter());
      b.type = type;
      b.frequency.value = f;
      if (g !== undefined) b.gain.value = g;
      if (k === 'eqM') b.Q.value = 0.8;
      return b;
    };
    let last = (n.in = x.createGain());
    const go = y => {
      last.connect(y);
      last = y;
    };
    if (p('hp') > 21 || this.live) go(add('hp', 'highpass', p('hp') || 20));
    if ((p('lp') && p('lp') < 19900) || this.live) go(add('lp', 'lowpass', p('lp') || 20000));
    go(add('eqL', 'lowshelf', 200, p('eqL') || 0));
    go(add('eqM', 'peaking', 1800, p('eqM') || 0));
    go(add('eqH', 'highshelf', 6000, p('eqH') || 0));
    if (p('comp') > 0) last = this.squeeze(last, p('comp'));
    n.gain = x.createGain();
    n.gain.gain.value = 0;
    n.rack = new Rack(x, last, n.gain, this.live);
    n.rack.set(c);
    last = n.gain;
    n.pan = x.createStereoPanner();
    go(n.pan);
    const outs = [last];
    if (p('rev') > 0) {
      const s = x.createGain(),
        r = x.createConvolver();
      s.gain.value = (p('rev') / 100) * 1.2;
      r.buffer = impulse(x);
      last.connect(s).connect(r);
      outs.push(r);
    }
    let dest = this.trackBus(v.q, v.t).g;
    for (const o of v.outer || []) {
      const g = x.createGain();
      g.gain.value = db(val(o.c, 'vol', 0));
      (n.outer ??= []).push([o, g.gain]);
      g.connect(this.trackBus(o.q, o.t).g);
      dest = g;
    }
    for (const o of outs) o.connect(dest);
    n.outs = outs;
    return n;
  }
  level(v, t) {
    const c = v.c,
      lt = t - v.s,
      D = c.d / v.q.fps;
    let g = db(volAt(c, clamp(lt, 0, D)));
    const fi = c.p?.fadeIn || 0,
      fo = c.p?.fadeOut || 0;
    if (fi && lt < fi) g *= clamp(lt / fi, 0, 1);
    if (fo && lt > D - fo) g *= clamp((D - lt) / fo, 0, 1);
    if (v.xi && t < v.a + v.xi) g *= Math.sin((clamp((t - v.a) / v.xi, 0, 1) * Math.PI) / 2);
    if (v.xo && t > v.b - v.xo) g *= Math.cos((clamp((t - v.b + v.xo) / v.xo, 0, 1) * Math.PI) / 2);
    return g;
  }
  moving(v) {
    const c = v.c;
    return c.k?.vol?.length || c.k?.dk?.length || c.p?.fadeIn || c.p?.fadeOut || v.xi || v.xo;
  }
  // schedule [a,b) of a voice; when = context time that corresponds to timeline time zero
  async feed(v, m, a, b, zero, alive = () => true) {
    const n = (v.n ??= this.chain(v)),
      c = v.c,
      fps = v.q.fps,
      list = [];
    if (special(c)) {
      const ch = await processed(m, c, fps);
      const o = Math.round((a - v.s) * RATE),
        from = Math.max(0, o),
        to = Math.min(ch[0].length, Math.round((b - v.s) * RATE));
      if (to > from) list.push([ch, from, to, v.s + from / RATE]);
    } else {
      let t = c.in + (a - v.s);
      const e = Math.min(c.in + (b - v.s), m.duration || 1e9);
      if (t < 0) {
        a -= t;
        t = 0;
      }
      const B = BLOCK * RATE;
      let i = Math.round(t * RATE),
        z = Math.round(e * RATE);
      while (i < z) {
        const k = Math.floor(i / B),
          ch = await audioBlock(m, k),
          to = Math.min(B, z - k * B);
        list.push([ch, i - k * B, to, v.s - c.in + i / RATE]);
        i = k * B + to;
      }
    }
    if (!alive()) return;
    const x = this.ctx,
      now = x.currentTime;
    for (const [ch, from, to, t] of list) {
      let len = to - from,
        at = zero + t,
        f = from;
      if (this.live && at < now) {
        const s = Math.ceil((now - at) * RATE);
        f += s;
        len -= s;
        at += s / RATE;
      }
      if (len <= 0) continue;
      const buf = x.createBuffer(2, len, RATE);
      buf.copyToChannel(ch[0].subarray(f, f + len), 0);
      buf.copyToChannel(ch[1].subarray(f, f + len), 1);
      const s = x.createBufferSource();
      s.buffer = buf;
      s.connect(n.in);
      s.start(Math.max(0, at));
      (v.src ??= []).push(s);
      s.onended = () => {
        v.src = v.src?.filter(o => o !== s);
      };
    }
    const pn = n.pan.pan,
      A = Math.max(zero + a, now),
      Z = zero + b;
    if (Z <= A) return;
    for (const [o, g] of [[v, n.gain.gain], ...(n.outer || [])])
      if (this.moving(o)) {
        g.setValueAtTime(this.level(o, A - zero), A);
        for (let t = A; t < Z; t += 0.02)
          g.linearRampToValueAtTime(this.level(o, Math.min(t + 0.02, Z) - zero), Math.min(t + 0.02, Z));
      } else g.setValueAtTime(this.level(o, a), A);
    if (c.k?.pan?.length) for (let t = A; t < Z; t += 0.05) pn.setValueAtTime(val(c, 'pan', t - zero - v.s) / 100, t);
    else pn.setValueAtTime((c.p?.pan || 0) / 100, A);
  }
  update(c) {
    for (const v of this.voices.values())
      if (v.c.id === c.id && v.n) {
        const n = v.n,
          p = c.p || {};
        v.c = c;
        if (n.hp) n.hp.frequency.value = p.hp || 20;
        if (n.lp) n.lp.frequency.value = p.lp || 20000;
        n.rack.set(c);
        n.eqL.gain.value = p.eqL || 0;
        n.eqM.gain.value = p.eqM || 0;
        n.eqH.gain.value = p.eqH || 0;
        if (!this.moving(v)) {
          n.gain.gain.cancelScheduledValues(0);
          n.gain.gain.value = db(p.vol || 0);
        }
        n.pan.pan.cancelScheduledValues(0);
        n.pan.pan.value = (p.pan || 0) / 100;
      }
  }
  // how much an effect turns the sound down right now, in dB
  gr(on, id) {
    const r = on === 'master' ? this.rack : this.bus.get(on)?.rack || [...this.voices.values()].find(v => v.c.id === on && v.n)?.n.rack;
    return r?.gr[id] || 0;
  }
  // a finer analyser for the picture behind the equalizer, on a track, a bus or the mix
  tap(k) {
    const n = k === 'master' ? this.out : this.bus.get(k)?.p;
    if (!n) return null;
    if (this.tapped !== n) {
      this.an?.disconnect();
      this.an = this.ctx.createAnalyser();
      this.an.fftSize = 4096;
      n.connect(this.an);
      this.tapped = n;
    }
    return this.an;
  }
  kill() {
    for (const r of [this.rack, ...[...this.bus.values()].map(b => b.rack), ...[...this.voices.values()].map(v => v.n?.rack)]) r?.end();
    this.loud?.port.postMessage('end');
    for (const v of this.voices.values())
      for (const s of v.src || [])
        try {
          s.stop();
        } catch {}
    this.voices.clear();
    try {
      this.out.disconnect();
    } catch {}
  }
}
export class LiveAudio {
  constructor() {
    this.ctx = null;
    this.gen = 0;
  }
  async start(p, q, t) {
    this.stop();
    this.ctx ??= new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise(r => setTimeout(r, 400))]);
    const gen = this.gen;
    if (!(await studio(this.ctx)) && usesStudio(p, q)) noStudio();
    if (gen !== this.gen) return false;
    this.p = p;
    this.q = q;
    this.mix = new Mixer(this.ctx, q, {});
    this.quiet(this.hush);
    this.vs = audible(p, q);
    this.pos = t;
    const pre = this.vs.filter(v => v.a < t + 0.5 && v.b > t);
    this.fed = t;
    await Promise.race([
      Promise.all(
        pre.map(v => {
          const m = p.media.find(m => m.id === v.c.m);
          return m && !missing.has(m.id)
            ? (special(v.c)
                ? processed(m, v.c, v.q.fps)
                : audioBlock(m, Math.max(0, Math.floor((v.c.in + Math.max(0, t - v.s)) / BLOCK)))
              ).catch(() => {})
            : 0;
        }),
      ),
      new Promise(r => setTimeout(r, 1500)),
    ]);
    if (gen !== this.gen) return false;
    this.zero = this.ctx.currentTime + 0.06 - t;
    this.running = true;
    this.tick();
    this.timer = setInterval(() => this.tick(), 120);
    return true;
  }
  tick() {
    const gen = this.gen,
      now = this.ctx.currentTime - this.zero,
      to = now + (document.hidden ? 2.5 : 0.9);
    if (to <= this.fed) return;
    const a = this.fed;
    this.fed = to;
    for (const v of this.vs) {
      const x = Math.max(a, v.a),
        y = Math.min(to, v.b);
      if (y <= x) continue;
      const m = this.p.media.find(m => m.id === v.c.m);
      if (!m || !m.hasAudio || missing.has(m.id)) continue;
      this.mix.voices.set(v.c.id + v.a, v);
      this.mix.feed(v, m, x, y, this.zero, () => gen === this.gen).catch(e => console.warn(e));
    }
  }
  // silences the speakers without stopping the clock, for recording over the picture
  quiet(on) {
    this.hush = !!on;
    if (this.mix) this.mix.out.gain.value = on ? 0 : 10 ** (-0.9 / 20);
  }
  get time() {
    return this.ctx.currentTime - this.zero - Math.min(0.2, this.ctx.outputLatency || this.ctx.baseLatency || 0);
  }
  stop() {
    this.gen++;
    this.running = false;
    clearInterval(this.timer);
    this.mix?.kill();
    this.mix = null;
  }
  levels() {
    const f = a => {
      const d = new Float32Array(1024);
      return a.map(x => {
        x.getFloatTimeDomainData(d);
        let m = 0;
        for (const v of d) m = Math.max(m, Math.abs(v));
        return m;
      });
    };
    if (!this.mix) return null;
    return {
      master: f(this.mix.meter),
      loud: this.mix.reading,
      tracks: Object.fromEntries([...this.mix.bus].filter(b => b[1].meter).map(([k, b]) => [k, f(b.meter)])),
    };
  }
  async blip(m, t) {
    if (!this.ctx || this.ctx.state !== 'running' || this.running) return;
    const ch = await audioBlock(m, Math.max(0, Math.floor(t / BLOCK))),
      i = Math.floor((t % BLOCK) * RATE),
      n = Math.min(2400, ch[0].length - i);
    if (n < 100) return;
    const b = this.ctx.createBuffer(2, n, RATE);
    b.copyToChannel(ch[0].subarray(i, i + n), 0);
    b.copyToChannel(ch[1].subarray(i, i + n), 1);
    const s = this.ctx.createBufferSource(),
      g = this.ctx.createGain();
    s.buffer = b;
    g.gain.value = 0.7;
    g.gain.linearRampToValueAtTime(0, this.ctx.currentTime + n / RATE);
    s.connect(g).connect(this.ctx.destination);
    s.start();
  }
}
// Offline mix in 30 s pieces with a run-in, so long programs do not need one huge buffer.
export async function* renderMix(p, q, a, b, only) {
  const vs = audible(p, q).filter(v => !only || only(v.c)),
    fx = usesStudio(p, q),
    S = 30,
    PRE = fx ? 8 : 2.5; // long enough for echoes and levels to settle before the part that is kept
  for (let t = a; t < b - 1e-6; t += S) {
    const z = Math.min(b, t + S),
      from = Math.max(a, t - PRE),
      n = Math.round((z - from) * RATE),
      ctx = new OfflineAudioContext(2, n, RATE);
    if (fx && !(await studio(ctx))) noStudio();
    const mx = new Mixer(ctx, q, null);
    for (const v0 of vs) {
      const v = { ...v0, n: null },
        x = Math.max(from, v.a),
        y = Math.min(z, v.b);
      if (y <= x) continue;
      const m = p.media.find(m => m.id === v.c.m);
      if (!m?.hasAudio || missing.has(m.id)) continue;
      await mx.feed(v, m, x, y, -from);
    }
    const r = await ctx.startRendering(),
      skip = Math.round((t - from) * RATE);
    const out = new AudioBuffer({ length: r.length - skip, numberOfChannels: 2, sampleRate: RATE });
    for (let c = 0; c < 2; c++) out.copyToChannel(r.getChannelData(c).subarray(skip), c);
    yield out;
  }
}
export async function mixdown(p, q, a, b, only) {
  const n = Math.round((b - a) * RATE),
    ch = [new Float32Array(n), new Float32Array(n)];
  let o = 0;
  for await (const x of renderMix(p, q, a, b, only)) {
    for (let c = 0; c < 2; c++) ch[c].set(x.getChannelData(c).subarray(0, n - o), o);
    o += x.length;
  }
  return ch;
}
