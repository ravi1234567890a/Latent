// Application state, playback, editing commands and the program monitor.
import * as M from './model.js';
import { Compositor, visibleClips, BLENDS, FX } from './gl.js';
import * as MD from './media.js';
import { TextLayer, loadFonts, fontSet, TITLE, titleLayout, addFont } from './text.js';
import { LiveAudio, dsp, mixdown } from './audio.js';
import * as AI from './ai.js';
import { Timeline } from './timeline.js';
import { TouchTimeline } from './touch.js';
import { phoneCommands, buildHome } from './phone.js';
import {
  $,
  h,
  btn,
  icon,
  toast,
  dialog,
  menu,
  ask,
  confirmBox,
  progress,
  mobile,
  touch,
  select,
  clock,
  bytes,
} from './ui.js';
import * as X from './export.js';
import { buildPanels } from './panels.js';
const { end, clamp, uid, val } = M,
  embedded = window.parent !== window;

export const A = (window.latentVideo = {
  S: {
    sel: new Set(),
    f: 0,
    tool: 'select',
    snap: true,
    playing: false,
    rate: 1,
    in: null,
    out: null,
    tv: null,
    ta: null,
    quality: 'auto',
    loop: false,
    overlay: true,
    mask: null,
    source: null,
    tab: 'media',
    itab: 'clip',
  },
  clip: null,
  get q() {
    return this.S.source ? this.S.source.q : this.p.seqs.find(s => s.id === this.p.active) || this.p.seqs[0];
  },
  setQ(q) {
    const i = this.p.seqs.findIndex(s => s.id === q.id);
    if (i >= 0) this.p.seqs[i] = q;
  },
  media(id) {
    return this.p.media.find(m => m.id === id);
  },
  view() {
    return { f: this.S.f, sel: [...this.S.sel], seq: this.p.active };
  },
  get sel() {
    return this.q.clips.filter(c => this.S.sel.has(c.id));
  },
  get vclip() {
    return this.sel.find(c => M.track(this.q, c.tr)?.kind === 'video');
  },
  get aclip() {
    return this.sel.find(c => M.track(this.q, c.tr)?.kind === 'audio');
  },
  local(c) {
    return clamp((this.S.f - c.s) / this.q.fps, 0, c.d / this.q.fps);
  },

  // ---- edits. Every change goes through commit(), which records undo and autosaves.
  edit(label, fn) {
    const before = this.view();
    const r = fn();
    this.commit(label, before);
    return r;
  },
  commit(label, before) {
    const ids = new Set(this.q.clips.map(c => c.id));
    for (const i of this.S.sel) if (!ids.has(i)) this.S.sel.delete(i);
    this.p.modified = Date.now();
    if (!this.S.source && this.hist.push(this.p, label, { ...this.view(), before })) this.save();
    this.refresh(true);
    if (this.S.playing) this.play(true);
  },
  undo(d = -1) {
    const r = this.hist.go(this.hist.i + d);
    if (!r) return;
    this.restore(r, d < 0 ? 'Undid ' : 'Redid ');
  },
  jump(i) {
    const r = this.hist.go(i);
    if (r) this.restore(r, 'Went to ');
  },
  restore(r, w) {
    this.closeSource();
    const old = new Map(this.p.seqs.flatMap(s => s.clips).map(c => [c.id, JSON.stringify(c)]));
    this.p = r.project;
    if (r.view?.seq && this.p.seqs.some(s => s.id === r.view.seq)) this.p.active = r.view.seq;
    const ids = new Set(this.q.clips.map(c => c.id));
    this.S.sel = new Set((r.view?.sel || []).filter(i => ids.has(i)));
    if (r.view?.f != null) this.S.f = r.view.f;
    this.tracks();
    this.save();
    this.refresh(true);
    this.tl.follow();
    this.tl.flash(this.q.clips.filter(c => old.get(c.id) !== JSON.stringify(c)).map(c => c.id));
    toast(w + r.label.toLowerCase(), null, 1600);
  },
  tracks() {
    const v = M.videoTracks(this.q),
      a = M.audioTracks(this.q);
    if (!v.some(t => t.id === this.S.tv)) this.S.tv = v[0]?.id;
    if (!a.some(t => t.id === this.S.ta)) this.S.ta = a[0]?.id;
  },
  live() {
    this.shot = null;
    for (const c of this.sel) this.au.mix?.update(c);
    if (this.au.mix) {
      for (const t of this.q.tracks) this.au.mix.setBus(t);
      this.au.mix.master.gain.value = 10 ** ((this.q.master?.vol || 0) / 20);
    }
    this.request();
    this.tl.draw();
  },
  refresh(all) {
    this.tracks();
    this.request();
    this.tl.draw();
    this.topbar();
    if (all) this.panels?.update();
    this.transport();
  },
  select(ids) {
    this.S.sel = new Set(ids);
    this.S.mask = null;
    this.tl.draw();
    this.panels?.update();
    this.overlay();
  },
  save() {
    if (!this.p.media.length && !this.q.clips.length && this.hist.stack.length < 2) return;
    $('#save').textContent = 'Saving…';
    clearTimeout(this.sv);
    this.sv = setTimeout(async () => {
      try {
        const json = JSON.stringify(this.p);
        await MD.store.put('projects', { id: this.p.id, name: this.p.name, modified: this.p.modified, json });
        localStorage.setItem('latent-video-last', this.p.id);
        if (Date.now() - (this.lastV || 0) > 6e4) {
          this.lastV = Date.now();
          await MD.store.put('versions', { id: this.p.id + '@' + Date.now(), pid: this.p.id, t: Date.now(), json });
          const v = (await MD.store.keys('versions')).filter(k => k.startsWith(this.p.id)).sort();
          for (const k of v.slice(0, -25)) await MD.store.del('versions', k);
        }
        $('#save').textContent = 'Saved on this device';
      } catch (e) {
        $('#save').textContent = 'Not saved. Use Save project file.';
        if (!this.warned) {
          this.warned = 1;
          toast(
            'This browser is not keeping data. Save a project file before you leave.',
            ['Save file', () => this.saveFile()],
            9000,
          );
        }
      }
    }, 350);
  },

  // ---- picture
  async frame(f, exact) {
    const q = this.q,
      vis = visibleClips(q, f, this.seqOf);
    const waits = vis.map(v => this.F.want(v.c, v.t));
    if (exact) await Promise.all(waits);
    else if (
      vis.some(v => {
        const m = this.media(v.c.m);
        return m?.kind !== 'image' && !this.F.map.get(v.c.id)?.cur;
      })
    )
      await Promise.race([Promise.all(waits), new Promise(r => setTimeout(r, 120))]);
  },
  request() {
    if (this.S.playing) {
      this.dirty = true;
      return;
    }
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    (async () => {
      do {
        this.again = false;
        const f = this.S.f;
        const t = setTimeout(() => $('#stage').classList.add('wait'), 250);
        try {
          await this.frame(this.look ?? f, true);
          this.paint(this.look ?? f);
        } catch (e) {
          console.error(e);
        }
        clearTimeout(t);
        $('#stage').classList.remove('wait');
      } while (this.again);
      this.busy = false;
    })();
  },
  peekAt(f) {
    this.look = f;
    this.request();
    clearTimeout(this.lk);
    this.lk = setTimeout(() => {
      this.look = null;
    }, 60);
  },
  paint(f) {
    const { w, h } = this.box || { w: 640, h: 360 },
      q = this.q,
      d = Math.min(2, devicePixelRatio || 1),
      Q = { full: 1, half: 0.5, quarter: 0.25, auto: (this.S.playing && (touch() ? 0.75 : 1)) || 1 }[this.S.quality];
    const k = Math.min(1, (w * d) / q.w) * Q * (this.S.playing && this.S.quality === 'auto' ? this.auto || 1 : 1);
    this.C.render(q, f, this.env, Math.round(q.w * k), Math.round(q.h * k));
    $('#boot')?.remove();
    if (!this.S.playing || performance.now() - (this.lastScope || 0) > 120) {
      this.lastScope = performance.now();
      this.panels?.scopes();
    }
    this.overlay();
  },
  layout() {
    const s = $('#stage').getBoundingClientRect(),
      q = this.q,
      k = Math.min((s.width - 16) / q.w, (s.height - 10) / q.h),
      w = Math.max(20, q.w * k),
      h = Math.max(20, q.h * k);
    this.box = { w, h, x: (s.width - w) / 2, y: (s.height - h) / 2, k, W: s.width, H: s.height };
    Object.assign(this.C.canvas.style, {
      width: w + 'px',
      height: h + 'px',
      left: this.box.x + 'px',
      top: this.box.y + 'px',
    });
    const o = $('#over'),
      d = devicePixelRatio || 1;
    o.width = s.width * d;
    o.height = s.height * d;
    o.style.width = s.width + 'px';
    o.style.height = s.height + 'px';
    this.request();
  },

  // ---- playback. The audio clock is the master; pictures follow it.
  async play(restart) {
    if (!restart && this.S.playing) return;
    const q = this.q,
      E = M.seqEnd(q);
    if (!E) return;
    if (!restart && this.S.f >= (this.S.out ?? E) - 1) this.S.f = this.S.in ?? 0;
    const tok = (this.tok = {});
    this.S.playing = true;
    this.transport();
    const t0 = this.S.f / q.fps;
    if (this.S.rate === 1) {
      this.frame(this.S.f, false);
      try {
        if (!(await this.au.start(this.p, q, t0))) return;
      } catch (e) {
        console.warn('audio', e);
      }
    } else this.au.stop();
    if (tok !== this.tok) return;
    this.clk = {
      t0,
      at: performance.now(),
      sound: this.S.rate === 1 && this.au.running && this.au.ctx.state === 'running',
    };
    this.last = -1;
    this.slow = 0;
    const loop = () => {
      if (tok !== this.tok) return;
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  },
  tick() {
    const q = this.q,
      E = M.seqEnd(q),
      c = this.clk,
      t = c.sound ? Math.max(c.t0, this.au.time) : c.t0 + ((performance.now() - c.at) / 1000) * this.S.rate;
    let f = Math.floor(t * q.fps + 1e-3);
    const stop = this.S.loop || this.S.playOut ? (this.S.out ?? E) : E;
    if (f >= stop || f < 0) {
      if (this.S.loop && f >= stop) {
        this.S.f = this.S.in ?? 0;
        return this.play(true);
      }
      this.S.f = clamp(f, 0, stop);
      this.pause();
      return;
    }
    if (f === this.last && !this.dirty) {
      this.vu();
      return;
    }
    const n = performance.now();
    if (this.pt && this.last >= 0 && f > this.last + 1) {
      if (++this.slow > 12) {
        this.auto = Math.max(0.35, (this.auto || 1) * 0.8);
        this.slow = 0;
      }
    }
    this.pt = n;
    this.last = f;
    this.dirty = false;
    this.S.f = f;
    for (const v of visibleClips(q, f, this.seqOf)) this.F.want(v.c, v.t);
    if (f % 4 === 0) {
      const g = f + Math.round(q.fps * 0.6 * Math.sign(this.S.rate));
      if (g < E && g > 0) {
        const now = new Set(visibleClips(q, f, this.seqOf).map(v => v.c.id));
        for (const v of visibleClips(q, g, this.seqOf))
          if (!now.has(v.c.id) && !this.F.map.has(v.c.id)) {
            const w =
              visibleClips(q, Math.max(v.q === q ? v.c.s - Math.floor((v.c.tin?.d || 0) / 2) : g, 0), this.seqOf).find(
                o => o.c.id === v.c.id,
              ) || v;
            this.F.want(w.c, w.t);
          }
      }
    }
    this.paint(f);
    this.tc();
    this.tl.follow();
    this.vu();
    this.panels?.time();
  },
  pause() {
    if (!this.S.playing) return;
    this.tok = null;
    cancelAnimationFrame(this.raf);
    this.S.playing = false;
    this.S.rate = 1;
    this.S.playOut = false;
    this.au.stop();
    this.auto = 1;
    this.transport();
    this.request();
    this.panels?.update(true);
    this.vu();
  },
  toggle() {
    this.S.rate = 1;
    this.S.playing ? this.pause() : this.play();
  },
  shuttle(d) {
    if (d === 0) return this.pause();
    const r = this.S.playing ? this.S.rate : 0;
    this.S.rate = Math.sign(r) === d ? clamp(r * 2, -16, 16) : d;
    this.play(true);
  },
  seek(f, scrub) {
    f = Math.max(0, Math.round(f));
    if (this.S.playing) this.pause();
    const ch = f !== this.S.f;
    this.S.f = f;
    this.tc();
    this.tl.draw();
    this.request();
    if (ch) {
      clearTimeout(this.pu);
      this.pu = setTimeout(() => this.panels?.update(true), scrub ? 90 : 0);
      if (scrub) {
        const c = this.q.clips.find(
            c =>
              c.type === 'av' &&
              M.track(this.q, c.tr).kind === 'audio' &&
              !M.track(this.q, c.tr).mute &&
              c.s <= f &&
              end(c) > f,
          ),
          m = c && this.media(c.m);
        if (m) this.au.blip(m, M.srcTime(c, f - c.s, this.q.fps)).catch(() => {});
      }
    }
  },
  step(n) {
    this.seek(this.S.f + n);
    this.tl.follow();
  },
  toCut(d) {
    const pts = [
        ...new Set([
          0,
          ...this.q.clips.filter(c => !M.track(this.q, c.tr).lock).flatMap(c => [c.s, end(c)]),
          ...this.q.markers.map(m => m.f),
        ]),
      ].sort((a, b) => a - b),
      f = d > 0 ? pts.find(p => p > this.S.f) : pts.reverse().find(p => p < this.S.f);
    if (f != null) {
      this.seek(f);
      this.tl.follow();
    }
  },
  vu() {
    const c = $('#meters');
    if (!c.offsetParent) return;
    const x = c.getContext('2d'),
      d = devicePixelRatio || 1,
      W = 46,
      H = c.parentElement.clientHeight;
    if (c.height !== Math.round(H * d)) {
      c.width = W * d;
      c.height = H * d;
    }
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, W, H);
    const L = this.au.levels(),
      y = v => 8 + (H - 22) * Math.min(1, -v / 60);
    this.lv = L;
    x.font = '9px sans-serif';
    x.fillStyle = '#77777b';
    for (const v of [0, -6, -12, -24, -36, -48]) x.fillText(String(-v), 30, y(v) + 3);
    this.pk ??= [-60, -60];
    for (let i = 0; i < 2; i++) {
      const v = L ? 20 * Math.log10(L.master[i] || 1e-6) : -60;
      this.pk[i] = Math.max(v, this.pk[i] - 0.5);
      x.fillStyle = '#2f2f31';
      x.fillRect(6 + i * 11, 8, 8, H - 22);
      for (const [a, b, col] of [
        [-60, -12, '#8fae6b'],
        [-12, -4, '#e0b34a'],
        [-4, 0, '#ff5a3c'],
      ])
        if (v > a) {
          const t = y(Math.min(v, b));
          x.fillStyle = col;
          x.fillRect(6 + i * 11, t, 8, y(a) - t);
        }
      if (this.pk[i] > -59) {
        x.fillStyle = '#ededee';
        x.fillRect(6 + i * 11, y(this.pk[i]), 8, 1.5);
      }
    }
    this.panels?.meters(L);
  },

  // ---- commands
  ids(all) {
    const f = this.S.f;
    if (this.S.sel.size && !all) return new Set(this.S.sel);
    return new Set(this.q.clips.filter(c => c.s < f && end(c) > f && !M.track(this.q, c.tr).lock).map(c => c.id));
  },
  split(all) {
    const f = this.S.f,
      q = this.q;
    let ids = this.ids(all);
    if (
      ![...ids].some(i => {
        const c = q.clips.find(c => c.id === i);
        return c.s < f && end(c) > f;
      })
    )
      ids = this.ids(true);
    if (!ids.size) return toast('Move the playhead over a clip to split it.');
    this.edit('Split', () => {
      const r = M.split(q, ids, f);
      if (r.length) this.S.sel = new Set(r.map(c => c.id));
    });
  },
  del(ripple) {
    if (this.S.mask) {
      const c = this.vclip;
      if (c)
        return this.edit('Delete mask', () => {
          c.masks = c.masks.filter(m => m.id !== this.S.mask);
          this.S.mask = null;
        });
    }
    if (!this.S.sel.size) return toast('Select a clip first.');
    this.edit(ripple ? 'Ripple delete' : 'Delete', () => {
      if (ripple) M.rippleDelete(this.q, this.S.sel);
      else this.q.clips = this.q.clips.filter(c => !this.S.sel.has(c.id));
      this.S.sel.clear();
    });
  },
  range() {
    const E = M.seqEnd(this.q);
    return [this.S.in ?? 0, this.S.out ?? E];
  },
  liftEx(ex) {
    if (this.S.in == null && this.S.out == null) return toast('Mark an in and an out point first (I and O).');
    const [a, b] = this.range();
    this.edit(ex ? 'Extract' : 'Lift', () => {
      ex ? M.extract(this.q, a, b) : M.lift(this.q, a, b);
    });
    if (ex) {
      this.S.in = this.S.out = null;
      this.seek(a);
    }
  },
  topTail(side) {
    const q = this.q,
      f = this.S.f,
      c =
        this.vclip && this.vclip.s < f && end(this.vclip) > f
          ? this.vclip
          : q.clips.find(c => c.s < f && end(c) > f && !M.track(q, c.tr).lock);
    if (!c) return;
    this.edit('Ripple trim to playhead', () => {
      side === 'start' ? M.extract(q, c.s, f) : M.extract(q, f, end(c));
    });
    if (side === 'start') this.seek(c.s);
  },
  mark(k) {
    const s = this.S.source || this.S;
    s[k] = s[k] === this.S.f ? null : this.S.f + (k === 'out' && !this.S.source ? 0 : 0);
    if (s.in != null && s.out != null && s.in >= s.out) s[k === 'in' ? 'out' : 'in'] = null;
    if (this.S.source) {
      this.S.in = s.in;
      this.S.out = s.out;
    }
    this.tl.draw();
    this.transport();
  },
  marker() {
    const f = this.S.f,
      q = this.q,
      m = q.markers.find(m => m.f === f);
    this.edit(m ? 'Remove marker' : 'Add marker', () => {
      m ? q.markers.splice(q.markers.indexOf(m), 1) : q.markers.push({ id: uid(), f, name: '' });
    });
  },
  addMedia(m, mode = 'overwrite', at, tr, o = {}) {
    if (!m.duration && m.kind !== 'image') return toast('Still reading this file.');
    const q = this.q,
      first = !q.clips.length && m.width;
    at ??= this.S.f;
    const go = () =>
      this.edit(mode === 'insert' ? 'Insert' : 'Add clip', () => {
        if (first && !this.S.keep) {
          const vert = m.height > m.width;
          if (m.kind === 'video' && !FXSIZE(q, m)) {
            q.w = vert ? 1080 : 1920;
            q.h = vert ? 1920 : 1080;
            q.fps = M.FPS.reduce((a, b) => (Math.abs(b - m.fps) < Math.abs(a - m.fps) ? b : a));
            at = 0;
          }
        }
        const cs = M.makeClips(this.p, q, m, at, o);
        let tv = this.S.tv,
          ta = this.S.ta;
        if (tr) {
          const t = M.track(q, tr);
          if (t.kind === 'video') tv = tr;
          else ta = tr;
          if (t.kind === 'video' && cs.some(c => c.kind === 'audio')) {
            const i = M.videoTracks(q).indexOf(t);
            ta = (M.audioTracks(q)[i] || M.audioTracks(q)[0]).id;
          }
        }
        if (m.kind === 'audio' && !tr) {
          const e = at + cs[0].d;
          ta = (
            M.audioTracks(q).find(t => !t.lock && !M.clipsOn(q, t.id).some(c => c.s < e && end(c) > at)) ||
            M.addTrack(q, 'audio')
          ).id;
        }
        M.place(q, cs, tv, ta, mode);
        this.S.sel = new Set(cs.map(c => c.id));
        return cs;
      });
    const cs = go();
    this.layout();
    if (mode === 'insert' || o.step) this.S.f = end(cs[0]);
    if (first) this.tl.fit();
    this.request();
    this.tl.draw();
    return cs;
  },
  freeTrack(at, d, min = 1) {
    const q = this.q,
      v = M.videoTracks(q);
    return (
      v.slice(min).find(t => !t.lock && !M.clipsOn(q, t.id).some(c => c.s < at + d && end(c) > at)) ||
      M.addTrack(q, 'video')
    ).id;
  },
  addSpecial(type, o = {}, at = this.S.f, tr) {
    const q = this.q,
      d = Math.round((o.dur || 4) * q.fps);
    return this.edit('Add ' + { title: 'title', color: 'color matte', adjust: 'adjustment layer' }[type], () => {
      const c = {
        id: uid(),
        tr: tr && M.track(q, tr).kind === 'video' ? tr : this.freeTrack(at, d),
        s: at,
        d,
        type,
        in: 0,
        name: o.name || type,
        p: { ...o.p },
        ...o.x,
      };
      if (tr) M.overwriteRegion(q, c.tr, at, at + d);
      q.clips.push(c);
      this.S.sel = new Set([c.id]);
      if (type === 'title' && at === this.S.f) this.S.f = Math.min(at + Math.round(q.fps * 0.7), at + d - 1);
      return c;
    });
  },
  applyFx(type, c) {
    const cs = c ? [c] : this.sel.filter(c => M.track(this.q, c.tr).kind === 'video');
    if (!cs.length) {
      const u = M.videoTracks(this.q)
        .reverse()
        .map(t => M.clipsOn(this.q, t.id).find(c => c.s <= this.S.f && end(c) > this.S.f))
        .find(Boolean);
      if (!u) return toast('Select a clip, then choose an effect.');
      cs.push(u);
      this.S.sel = M.linked(this.q, new Set([u.id]));
    }
    this.edit(FX[type][0], () => {
      for (const c of cs) (c.fx ??= []).push({ id: uid(), type, p: {} });
    });
    toast(FX[type][0] + ' added');
    this.panels.show('clip');
  },
  applyTrans(name, c, side) {
    const q = this.q;
    if (!c && this.S.cut) {
      c = q.clips.find(o => o.id === this.S.cut);
      side = 'tin';
    }
    if (!c) {
      const f = this.S.f;
      const cand = this.sel.length ? this.sel : q.clips.filter(c => M.track(q, c.tr).kind === 'video');
      c = cand
        .filter(c => M.track(q, c.tr).kind === 'video' && c.type !== 'adjust')
        .sort(
          (a, b) =>
            Math.min(Math.abs(a.s - f), Math.abs(end(a) - f)) - Math.min(Math.abs(b.s - f), Math.abs(end(b) - f)),
        )[0];
      if (!c) return toast('Add a clip first.');
      if (!side) {
        const n = M.nextClip(q, c);
        if (Math.abs(end(c) - f) < Math.abs(c.s - f)) {
          if (n) c = n;
          else side = 'tout';
        }
      }
    }
    side ??= 'tin';
    this.edit('Transition', () => {
      const d = Math.max(
        2,
        Math.min(c[side]?.d || Math.round(q.fps * 0.8), c.d, side === 'tin' ? M.prevClip(q, c)?.d * 2 || 1e9 : 1e9),
      );
      c[side] = { type: name, d };
      for (const o of q.clips)
        if (o !== c && o.link && o.link === c.link && o.s === c.s && M.track(q, o.tr).kind === 'audio')
          o[side] = { type: 'Constant power', d };
      if (!mobile()) this.S.sel = M.linked(q, new Set([c.id]));
    });
    const at = side === 'tin' ? c.s : end(c);
    this.S.f = Math.max(0, at - Math.round(q.fps * 0.8));
    this.S.playOut = false;
    clearTimeout(this.pv);
    this.play(true);
    this.pv = setTimeout(() => this.pause(), 1900);
  },
  copy(cut) {
    if (!this.S.sel.size) return;
    const s = Math.min(...this.sel.map(c => c.s));
    this.clip = this.sel.map(c => ({ ...structuredClone(c), s: c.s - s }));
    toast(`${cut ? 'Cut' : 'Copied'} ${this.clip.length} clip${this.clip.length > 1 ? 's' : ''}`, null, 1400);
    if (cut) this.del();
  },
  paste(ins) {
    if (!this.clip) return;
    const q = this.q,
      at = this.S.f,
      L = {};
    this.edit('Paste', () => {
      const ks = structuredClone(this.clip),
        D = Math.max(...ks.map(end));
      if (ins) M.insertGap(q, at, D);
      const sel = [];
      for (const c of ks) {
        c.id = uid();
        if (c.link) c.link = L[c.link] ??= uid();
        c.s += at;
        if (!M.track(q, c.tr)) c.tr = c.role ? this.S.ta : this.S.tv;
        M.overwriteRegion(q, c.tr, c.s, end(c), new Set(sel));
        q.clips.push(c);
        sel.push(c.id);
      }
      this.S.sel = new Set(sel);
    });
    this.seek(at + Math.max(...this.clip.map(end)));
  },
  pasteAttrs() {
    const v = this.clip?.find(c => !c.role),
      a = this.clip?.find(c => c.role);
    if (!this.clip || !this.sel.length) return toast('Copy a clip, select others, then paste attributes.');
    const s = new Set(['motion', 'color', 'fx', 'audio']);
    const o = [
      ['motion', 'Motion, opacity and crop'],
      ['color', 'Color'],
      ['fx', 'Effects and masks'],
      ['audio', 'Sound'],
    ];
    const d = dialog(
      'Paste attributes',
      h(
        'div',
        null,
        o.map(([k, l]) =>
          h(
            'label',
            { class: 'ck' },
            h('input', { type: 'checkbox', checked: true, onchange: e => (e.target.checked ? s.add(k) : s.delete(k)) }),
            l,
          ),
        ),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              d.close();
              this.edit('Paste attributes', () => {
                for (const c of this.sel) {
                  const au = M.track(this.q, c.tr).kind === 'audio',
                    src = au ? a : v;
                  if (!src) continue;
                  const take = ns => {
                    c.p ??= {};
                    for (const n of ns) {
                      if (src.p?.[n] !== undefined) c.p[n] = src.p[n];
                      else delete c.p[n];
                      if (src.k?.[n]) (c.k ??= {})[n] = structuredClone(src.k[n]);
                      else if (c.k) delete c.k[n];
                    }
                  };
                  if (!au && s.has('motion')) take(MOTION);
                  if (!au && s.has('color')) {
                    take(COLOR);
                    for (const n of ['curves', 'hsl', 'lut', 'colorOff'])
                      src[n] !== undefined ? (c[n] = structuredClone(src[n])) : delete c[n];
                  }
                  if (!au && s.has('fx')) {
                    c.fx = structuredClone(src.fx || []);
                    c.masks = structuredClone(src.masks || []);
                  }
                  if (au && s.has('audio')) take(SOUND);
                }
              });
            },
          },
          'Paste',
        ),
      ],
    );
  },
  dup() {
    this.copy();
    const keep = this.clip,
      q = this.q,
      e = Math.max(...this.sel.map(end));
    this.S.f = e;
    this.clip = keep;
    this.paste(true);
  },
  link() {
    const q = this.q,
      cs = this.sel;
    if (!cs.length) return;
    const on = cs.some(c => c.link && cs.filter(o => o.link === c.link).length > 1);
    this.edit(on ? 'Unlink' : 'Link', () => {
      const l = uid();
      for (const c of cs)
        if (on) delete c.link;
        else c.link = l;
    });
    toast(on ? 'Picture and sound unlinked' : 'Clips linked', null, 1500);
  },
  enable() {
    this.edit('Enable or disable', () => {
      const v = !this.sel[0]?.off;
      for (const c of this.sel) c.off = v;
    });
  },
  nest() {
    if (!this.S.sel.size) return toast('Select the clips to nest.');
    this.edit('Nest', () => {
      const r = M.nest(this.p, this.q, this.S.sel);
      this.S.sel = new Set(r.map(c => c.id));
    });
  },
  hold() {
    const c = this.vclip;
    if (!c || c.type !== 'av') return toast('Select a video clip.');
    const q = this.q,
      f = clamp(this.S.f, c.s, end(c) - 1),
      t = M.srcTime(c, f - c.s, q.fps);
    this.edit('Freeze frame', () => {
      const n = Math.round(q.fps * 2);
      M.insertGap(q, f, n);
      const k = { ...structuredClone(c), id: uid(), s: f, d: n, hold: t, in: t };
      delete k.link;
      delete k.tin;
      delete k.tout;
      if (k.k) delete k.k.sp;
      if (k.p) delete k.p.sp;
      q.clips.push(k);
      this.S.sel = new Set([k.id]);
    });
  },
  speed(sp, ripple = true) {
    const cs = this.sel.filter(c => c.type === 'av' || c.type === 'seq');
    if (!cs.length) return toast('Select a clip.');
    this.edit('Speed', () => {
      const done = new Set();
      for (const c of cs) {
        if (done.has(c.link)) continue;
        M.setSpeed(this.q, c, sp, ripple);
        if (c.link) done.add(c.link);
      }
    });
  },
  ramp(kind) {
    const c = this.vclip;
    if (!c || c.type !== 'av') return toast('Select a video clip.');
    const q = this.q,
      set = [c, ...q.clips.filter(o => o !== c && o.link && o.link === c.link && o.s === c.s)],
      span = M.srcSpan(c, q.fps);
    const R = {
      'Fast to slow': [
        [0, 3],
        [0.4, 3],
        [0.6, 0.35],
        [1, 0.35],
      ],
      'Slow to fast': [
        [0, 0.35],
        [0.4, 0.35],
        [0.6, 3],
        [1, 3],
      ],
      Hero: [
        [0, 2.5],
        [0.32, 2.5],
        [0.42, 0.3],
        [0.6, 0.3],
        [0.7, 2.5],
        [1, 2.5],
      ],
      Pulse: [
        [0, 0.6],
        [0.2, 2.4],
        [0.4, 0.6],
        [0.6, 2.4],
        [0.8, 0.6],
        [1, 2.4],
      ],
    }[kind];
    let s = 0;
    for (let i = 0; i < 400; i++) {
      const u = (i + 0.5) / 400;
      s +=
        M.evalKeys(
          R.map(([t, v]) => ({ t, v, e: 'ease' })),
          u,
        ) / 400;
    }
    const D = span / s,
      e0 = end(c);
    this.edit('Speed ramp', () => {
      for (const o of set) {
        (o.p ??= {}).sp = 1;
        (o.k ??= {}).sp = R.map(([t, v]) => ({ t: t * D, v, e: 'ease' }));
        o.d = Math.max(1, Math.round(D * q.fps));
      }
      M.rippleShift(q, e0, end(c) - e0, new Set(set.map(o => o.id)));
    });
  },
  angle(n) {
    if (!M.videoTracks(this.q)[n]) return;
    if (this.S.playing) {
      const before = this.view();
      M.cutToAngle(this.q, this.S.f, n);
      this.hist.push(this.p, 'Cut to angle ' + (n + 1), { ...this.view(), before });
      this.save();
      this.dirty = true;
      this.tl.draw();
    } else this.edit('Cut to angle ' + (n + 1), () => M.cutToAngle(this.q, this.S.f, n));
  },
  async syncClips() {
    const q = this.q,
      cs = this.sel.filter(c => M.track(q, c.tr).kind === 'audio' && c.type === 'av');
    if (cs.length < 2) return toast('Select two or more clips with sound to line them up.');
    const p = progress('Lining up clips by sound');
    try {
      const pk = [];
      for (const c of cs) {
        const m = this.media(c.m);
        await MD.makePeaks(m, () => {});
        const P = MD.getPeaks(m);
        await P?.p;
        const a = Math.floor(c.in * MD.PPS);
        pk.push(P.d.slice(a, a + Math.ceil(M.srcSpan(c, q.fps) * MD.PPS)));
      }
      const off = [0];
      for (let i = 1; i < cs.length; i++) {
        const r = await dsp('xcorr', { a: pk[0], b: pk[i] });
        off.push(r.offset / MD.PPS);
      }
      this.edit('Synchronize', () => {
        const s0 = cs[0].s;
        const mv = cs.map((c, i) => Math.round(s0 + off[i] * q.fps) - c.s),
          low = Math.min(0, ...cs.map((c, i) => c.s + mv[i]));
        cs.forEach((c, i) => {
          const n = M.audioTracks(q);
          for (const o of [...M.linked(q, new Set([c.id]))].map(id => q.clips.find(x => x.id === id))) {
            o.s += mv[i] - low;
            if (i) {
              const k = M.track(q, o.tr).kind,
                l = k === 'audio' ? n : M.videoTracks(q);
              while ((k === 'audio' ? M.audioTracks(q) : M.videoTracks(q)).length <= i) M.addTrack(q, k);
              o.tr = (k === 'audio' ? M.audioTracks(q) : M.videoTracks(q))[i].id;
              void l;
            }
          }
        });
      });
      toast('Clips lined up. Press 1 to 9 during playback to cut between angles.');
    } catch (e) {
      toast(e.message);
    }
    p.close();
  },

  // ---- files
  async importFiles(list, at) {
    const added = [];
    for (const f of list) {
      try {
        const n = f.name.toLowerCase();
        if (/\.(srt|vtt)$/.test(n)) {
          const it = M.parseSubs(await f.text());
          this.edit('Import captions', () => {
            this.q.caps.items = it;
            this.q.caps.on = true;
          });
          toast(it.length + ' captions imported');
          this.panels.show('captions');
          continue;
        }
        if (/\.cube$/.test(n)) {
          this.panels.addCube(f.name.replace(/\.cube$/i, ''), await f.text());
          continue;
        }
        if (/\.(ttf|otf|woff2?)$/.test(n)) {
          const name = await addFont(f);
          await MD.store.put('files', { id: 'font:' + name, blob: f, name: f.name }).catch(() => {});
          toast('Font added: ' + name);
          this.panels.update();
          continue;
        }
        if (/\.(latent|json)$/.test(n)) {
          await this.openFile(f);
          continue;
        }
        const m = {
          id: uid(),
          name: f.name,
          kind: MD.kindOf(f),
          size: f.size,
          src: { type: 'file' },
        };
        await MD.probe(f, m);
        const off = this.matchOffline(f, m);
        if (off) {
          const { id, name, src, ...n } = m;
          await this.setMediaFile(off, f, n);
          toast(off.name + ' is back online');
          this.refresh(true);
          continue;
        }
        if (m.mute) toast(`${f.name} has ${m.mute} sound, which this browser cannot play. The picture was imported without it.`, null, 8000);
        MD.setFile(m.id, f);
        this.p.media.push(m);
        added.push(m);
        MD.store.put('files', { id: m.id, blob: f }).catch(e => {
          if (!this.qw) {
            this.qw = 1;
            toast(
              e?.name === 'QuotaExceededError'
                ? 'The browser is out of space, so this file must be picked again next time.'
                : 'This file will need to be picked again next time.',
              null,
              7000,
            );
          }
        });
        MD.makeStrip(m, () => {
          this.tl.draw();
          this.panels.thumbs();
        });
        if (m.hasAudio) MD.makePeaks(m, () => this.tl.draw());
        MD.checkRate(m).then(v => v && (this.save(), this.panels.update()));
      } catch (e) {
        toast(`${f.name}: ${e.message}`, null, 6000);
      }
    }
    const heavy = added.filter(m => this.proxies.heavy(m));
    if (heavy.length)
      toast(
        `${heavy.length > 1 ? heavy.length + ' clips are' : 'This clip is'} heavy to play. Light copies keep editing smooth, and exports still use the originals.`,
        ['Make them', () => this.proxies.add(heavy)],
        9000,
      );
    if (added.length) {
      navigator.storage?.persist?.().catch(() => {});
      this.edit('Import', () => {});
      this.commit('Import ' + (added.length > 1 ? added.length + ' files' : added[0].name), this.view());
      if (at) {
        let f = at.f;
        for (const m of added) {
          this.addMedia(m, 'overwrite', f, at.tr);
          f = end(this.sel[0]);
        }
      }
    }
    return added;
  },
  async loadSample(s) {
    let m = this.media(s.id);
    if (!m) {
      m = { ...structuredClone(s) };
      this.p.media.push(m);
      MD.makeStrip(m, () => {
        this.tl.draw();
        this.panels.thumbs();
      });
    }
    return m;
  },
  dropOn(g, e, hit) {
    const d = this.drag;
    this.drag = null;
    if (e.dataTransfer.files.length) return this.importFiles(e.dataTransfer.files, { f: g.f, tr: g.tr });
    if (!d) return;
    if (d.fx) return hit.c ? this.applyFx(d.fx, hit.c) : toast('Drop effects on a clip.');
    if (d.trans) {
      if (!hit.c) return toast('Drop transitions on a clip.');
      const f = this.tl.f(this.tl.pt(e).x),
        right = f > hit.c.s + hit.c.d / 2,
        n = right && M.nextClip(this.q, hit.c);
      return this.applyTrans(d.trans, n || hit.c, right && !n ? 'tout' : 'tin');
    }
    if (d.make) return d.make(g.f, g.tr);
    if (d.media) {
      this.addMedia(d.media(), e.ctrlKey || e.metaKey ? 'insert' : 'overwrite', g.f, g.tr, d.o);
    }
  },
  dragLen() {
    return this.drag?.len ? Math.round(this.drag.len * this.q.fps) : 60;
  },
  async saveBlob(name, blob) {
    try {
      const st = embedded && window.parent.studio;
      if (st?.save) return await st.save(name, blob);
    } catch (e) {
      if (e?.name === 'AbortError' || /declin|cancel/i.test(e?.message || '')) throw e;
      console.warn(e);
    }
    const cl =
      window.claude ||
      (() => {
        try {
          return embedded && window.parent.claude;
        } catch {}
      })();
    if (cl?.use) {
      const d = await Promise.race([cl.use('downloads'), new Promise(r => setTimeout(() => r(null), 4000))]);
      if (d) return d.save({ filename: name, data: blob });
    }
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
  },
  fname(x) {
    return (this.p.name.replace(/[^\w\- ]+/g, '').trim() || 'video') + '.' + x;
  },
  async saveFile() {
    await this.saveBlob(
      this.fname('latent.json'),
      new Blob([JSON.stringify(this.p, null, 1)], { type: 'application/json' }),
    )
      .then(() => toast('Project file saved'))
      .catch(() => toast('The project file was not saved.'));
  },
  async openFile(f) {
    let j;
    try {
      j = JSON.parse(await f.text());
    } catch {
      return toast('That is not a project file.');
    }
    if (j.app !== 'latent-video' || !Array.isArray(j.seqs)) return toast('That is not a Latent video project.');
    if (j.v > 1)
      toast('This project was saved by a newer version. Parts it added are kept, but may not show here.', null, 7000);
    if (await MD.store.get('projects', j.id).catch(() => null)) {
      j.id = uid();
      j.name += ' (opened copy)';
    }
    await this.open(j);
  },
  async open(p) {
    this.pause();
    this.closeSource();
    this.F.clear();
    this.p = p;
    this.S.sel.clear();
    this.S.f = 0;
    this.S.in = this.S.out = null;
    this.S.tv = this.S.ta = null;
    this.hist = new M.History(p);
    this.tracks();
    const off = [];
    await Promise.all(
      p.media.map(async m => {
        try {
          if (!m.src?.path) await MD.getBlob(m);
          MD.makeStrip(m, () => {
            this.tl.draw();
            this.panels?.thumbs();
          });
        } catch {
          MD.missing.add(m.id);
          off.push(m);
        }
      }),
    );
    await this.panels?.luts(p);
    this.layout();
    this.refresh(true);
    this.tl.fit();
    this.save();
    if (off.length)
      toast(
        `${off.length} file${off.length > 1 ? 's are' : ' is'} missing.`,
        ['Find', () => this.relink()],
        9000,
      );
  },
  pick(accept) {
    const f = $('#file');
    f.accept = accept ?? 'video/*,audio/*,image/*,.mkv,.mov,.srt,.vtt,.cube,.ttf,.otf,.woff,.woff2,.json';
    f.value = '';
    f.onchange = () => this.importFiles([...f.files]);
    f.click();
  },
  async projects() {
    const all = (await MD.store.all('projects').catch(() => [])).sort((a, b) => b.modified - a.modified),
      vs = (await MD.store.all('versions').catch(() => [])).filter(v => v.pid === this.p.id).sort((a, b) => b.t - a.t);
    const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const d = dialog(
      'Projects',
      h(
        'div',
        null,
        h(
          'div',
          { class: 'bar' },
          h(
            'button',
            {
              class: 'go',
              onclick: () => {
                d.close();
                const p = M.newProject();
                this.open(p);
              },
            },
            'New project',
          ),
          h(
            'button',
            {
              class: 'b',
              onclick: () => {
                d.close();
                this.pick('.json,application/json');
              },
            },
            'Open project file',
          ),
          h('button', { class: 'b', onclick: () => this.saveFile() }, 'Save project file'),
          h(
            'button',
            {
              class: 'b',
              onclick: () => {
                d.close();
                this.demo().then(p => this.open(p));
              },
            },
            'Open the demo',
          ),
        ),
        all.map(r =>
          h(
            'div',
            { class: 'li' },
            h(
              'span',
              {
                role: 'button',
                tabIndex: 0,
                onclick: () => {
                  d.close();
                  this.open(JSON.parse(r.json));
                },
                onkeydown: e => e.key === 'Enter' && e.target.click(),
              },
              h('b', null, r.name + (r.id === this.p.id ? ' (open)' : '')),
              h('small', null, when(r.modified)),
            ),
            r.id !== this.p.id &&
              btn('trash-2', 'Delete ' + r.name, async e => {
                const el = e.currentTarget.parentElement;
                if (
                  await confirmBox(
                    'Delete project?',
                    `“${r.name}” will be removed from this browser. This cannot be undone.`,
                    'Delete',
                  )
                ) {
                  await MD.store.del('projects', r.id);
                  el.remove();
                }
              }),
          ),
        ),
        vs.length > 1 &&
          h(
            'details',
            { class: 'sec' },
            h('summary', null, `Earlier versions of this project (${vs.length})`),
            vs.map(v =>
              h(
                'button',
                {
                  class: 'li',
                  onclick: () => {
                    d.close();
                    const p = JSON.parse(v.json);
                    this.p = p;
                    this.commit('Restore version', this.view());
                    this.open(p);
                  },
                },
                when(v.t),
              ),
            ),
          ),
      ),
    );
  },

  // ---- source monitor
  openSource(m) {
    this.pause();
    const q = M.newSeq(
      m.name,
      m.width || 1280,
      m.height || 720,
      M.FPS.reduce((a, b) => (Math.abs(b - (m.fps || 30)) < Math.abs(a - (m.fps || 30)) ? b : a)),
    );
    q.id = 'source';
    const cs = M.makeClips(this.p, q, m, 0, { in: 0, out: m.duration });
    M.place(q, cs, q.tracks[0].id, q.tracks[3].id, 'overwrite');
    this.back = { f: this.S.f, in: this.S.in, out: this.S.out, sel: this.S.sel, tv: this.S.tv, ta: this.S.ta };
    this.S.source = { m, q, in: null, out: null };
    Object.assign(this.S, { f: 0, in: null, out: null, sel: new Set() });
    this.tracks();
    this.layout();
    this.refresh(true);
    this.tl.fit();
  },
  closeSource() {
    if (!this.S.source) return;
    this.pause();
    this.S.source = null;
    Object.assign(this.S, this.back);
    this.layout();
    this.refresh(true);
    this.tl.fit();
  },
  fromSource(mode) {
    const s = this.S.source,
      fps = s.q.fps,
      a = s.in ?? 0,
      b = s.out ?? M.seqEnd(s.q);
    this.closeSource();
    const o = s.m.kind === 'image' ? {} : { in: a / fps, out: b / fps };
    this.addMedia(s.m, mode, this.S.in ?? this.S.f, null, { ...o, step: true });
  },
  openClip(c) {
    if (c.type === 'seq') {
      this.p.active = c.seq;
      this.S.sel.clear();
      this.S.f = 0;
      this.layout();
      this.refresh(true);
      this.tl.fit();
      return;
    }
    this.panels.show(M.track(this.q, c.tr).kind === 'audio' ? 'sound' : 'clip');
  },
  useSeq(id) {
    this.pause();
    this.p.active = id;
    this.S.sel.clear();
    this.S.f = 0;
    this.S.in = this.S.out = null;
    this.S.tv = this.S.ta = null;
    this.layout();
    this.refresh(true);
    this.tl.fit();
    this.save();
  },

  // ---- chrome
  topbar() {
    const t = $('#top');
    if (!this.tb) {
      const nm = h('input', {
        type: 'text',
        class: 'name',
        'aria-label': 'Project name',
        onchange: e =>
          this.edit('Rename project', () => {
            this.p.name = e.target.value.trim() || 'Untitled project';
          }),
      });
      this.tb = {
        nm,
        un: btn('undo-2', 'Undo', () => this.undo(-1), { title: 'Undo (Ctrl+Z)' }),
        re: btn('redo-2', 'Redo', () => this.undo(1), { title: 'Redo (Ctrl+Shift+Z)' }),
      };
      t.append(
        ...[
          btn('house', 'All projects', () => this.home()),
          btn('folder', 'Project files and versions', () => this.projects(), { class: 'only-d' }),
          nm,
          h('span', { class: 'ur only-d' }, this.tb.un, this.tb.re),
          h('span', { id: 'save' }),
          h('span', { class: 'sp' }),
          this.spaceBar?.(),
          h('span', { class: 'sp' }),
          btn('wand-sparkles', 'Assistant', () => this.panels.assistant(), { class: 'only-d', text: true }),
          btn('keyboard', 'Shortcuts', () => this.keys(), { class: 'only-d' }),
          btn('download', 'Export', () => this.exportDialog(), { class: 'go', text: true }),
        ].filter(Boolean),
      );
      if (!embedded)
        t.insertBefore(
          h('a', { href: '../index.html', class: 'only-d', style: { padding: '0 8px', color: 'var(--dim)' } }, 'Photo'),
          t.children[2],
        );
    }
    if (document.activeElement !== this.tb.nm) this.tb.nm.value = this.p.name;
    for (const [k, v] of [
      ['Undo', this.hist.i === 0],
      ['Redo', this.hist.i >= this.hist.stack.length - 1],
    ])
      for (const b of document.querySelectorAll(`[aria-label=${k}]`)) b.disabled = v;
  },
  transport() {
    const t = $('#transport'),
      S = this.S,
      src = S.source;
    const sig = JSON.stringify([!!src, src?.m.id, S.playing, S.loop, S.quality, this.p.active, this.p.seqs.length]);
    if (sig !== this.tsig && mobile()) {
      this.tsig = sig;
      t.replaceChildren(
        ...(src
          ? [
              h('button', { class: 'b', onclick: () => this.closeSource() }, icon('chevron-left'), 'Back'),
              h('span', { class: 'sp' }),
              btn(S.playing ? 'pause' : 'play', S.playing ? 'Pause' : 'Play', () => this.toggle(), { class: 'play' }),
              h('span', { class: 'sp' }),
              btn('plus', 'Add to timeline', () => this.fromSource('insert'), { text: 'Add' }),
            ]
          : [
              btn('undo-2', 'Undo', () => this.undo(-1), { disabled: this.hist.i === 0 }),
              btn('redo-2', 'Redo', () => this.undo(1), { disabled: this.hist.i >= this.hist.stack.length - 1 }),
              h('span', { class: 'sp' }),
              btn(S.playing ? 'pause' : 'play', S.playing ? 'Pause' : 'Play', () => this.toggle(), { class: 'play' }),
              h('span', { class: 'sp r' }, h('span', { class: 'mt' })),
              btn('maximize', 'Full screen', () => this.full()),
            ]),
      );
    } else if (sig !== this.tsig) {
      this.tsig = sig;
      t.replaceChildren(
        ...[
          src
            ? h('button', { class: 'b', onclick: () => this.closeSource() }, icon('chevron-left'), 'Back to timeline')
            : null,
          src
            ? null
            : h('input', {
                class: 'tc',
                type: 'text',
                'aria-label': 'Current time',
                inputMode: 'numeric',
                onchange: e => {
                  const f = M.parseTc(e.target.value, this.q.fps);
                  if (f != null) {
                    this.seek(f);
                    this.tl.follow();
                  }
                  e.target.blur();
                },
              }),
          h('span', { class: 'sp' }),
          btn(null, 'Mark in', () => this.mark('in'), { class: 'only-d', title: 'Mark in (I)', text: 'In' }),
          btn(null, 'Mark out', () => this.mark('out'), { class: 'only-d', title: 'Mark out (O)', text: 'Out' }),
          btn('skip-back', 'Previous cut', () => this.toCut(-1), { title: 'Previous cut (↑)' }),
          btn('step-back', 'Back one frame', () => this.step(-1), { class: 'only-d', title: 'Back one frame (←)' }),
          btn(S.playing ? 'pause' : 'play', S.playing ? 'Pause' : 'Play', () => this.toggle(), {
            class: 'play',
            title: 'Play or pause (Space)',
          }),
          btn('step-forward', 'Forward one frame', () => this.step(1), {
            class: 'only-d',
            title: 'Forward one frame (→)',
          }),
          btn('skip-forward', 'Next cut', () => this.toCut(1), { title: 'Next cut (↓)' }),
          btn(
            'refresh-cw',
            'Loop',
            () => {
              S.loop = !S.loop;
              this.transport();
            },
            { class: 'only-d' + (S.loop ? ' on' : ''), pressed: S.loop },
          ),
          h('span', { class: 'sp' }),
          src
            ? [
                btn('arrow-right-to-line', 'Insert', () => this.fromSource('insert'), {
                  text: true,
                  title: 'Insert (,)',
                }),
                btn('replace', 'Overwrite', () => this.fromSource('overwrite'), { text: true, title: 'Overwrite (.)' }),
              ]
            : [
                h('span', { class: 'dur only-d' }),
                h(
                  'span',
                  { class: 'only-d' },
                  select(
                    [
                      ['auto', 'Auto quality'],
                      ['full', 'Full'],
                      ['half', '1/2'],
                      ['quarter', '1/4'],
                    ],
                    S.quality,
                    v => {
                      S.quality = v;
                      this.auto = 1;
                      this.request();
                    },
                    { 'aria-label': 'Preview quality' },
                  ),
                ),
                btn('camera', 'Export frame', () => this.frameOut(), {
                  class: 'only-d',
                  title: 'Export this frame (Shift+E)',
                }),
              ],
          btn('maximize', 'Full screen', () => this.full()),
        ]
          .flat()
          .filter(Boolean),
      );
    }
    this.tc();
  },
  full() {
    const s = $('#mon');
    if (document.fullscreenElement) return document.exitFullscreen();
    const alt = () => {
      document.body.classList.toggle('big');
      this.layout();
    };
    if (document.body.classList.contains('big')) return alt();
    const r = (s.requestFullscreen || s.webkitRequestFullscreen)?.call(s);
    if (r?.catch) r.catch(alt);
    else if (!s.requestFullscreen && !s.webkitRequestFullscreen) alt();
  },
  tc() {
    const mt = $('#transport .mt');
    if (mt) {
      const f = this.q.fps,
        n = v => {
          const s = v / f;
          return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
        };
      mt.replaceChildren(h('b', null, n(this.S.f)), ' / ' + clock(M.seqEnd(this.q) / f));
    }
    const t = $('#transport .tc'),
      q = this.q;
    if (t && document.activeElement !== t) t.value = M.tc(this.S.f, q.fps);
    const d = $('#transport .dur');
    if (d) d.textContent = M.tc(M.seqEnd(q), q.fps);
  },
  tools() {
    const S = this.S,
      T = [
        ['select', 'mouse-pointer-2', 'Selection (V)'],
        ['trackf', 'arrow-right-to-line', 'Track select forward (A)'],
        ['ripple', 'fold-horizontal', 'Ripple edit (B)'],
        ['roll', 'between-vertical-start', 'Rolling edit (N)'],
        ['rate', 'gauge', 'Rate stretch (R)'],
        ['razor', 'scissors', 'Razor (C)'],
        ['slip', 'arrow-left-right', 'Slip (Y)'],
        ['slide', 'move-horizontal', 'Slide (U)'],
        ['hand', 'hand', 'Hand (H)'],
      ];
    const sn = btn(
      'magnet',
      'Snapping',
      () => {
        S.snap = !S.snap;
        this.tools();
      },
      { class: S.snap ? 'on' : '', pressed: S.snap, title: 'Snapping (S)' },
    );
    if (mobile()) return $('#tools').replaceChildren();
    $('#tools').replaceChildren(
      ...(false
        ? [
            ['scissors', 'Split', () => this.split()],
            ['trash-2', 'Delete', () => this.del(true)],
            ['copy', 'Duplicate', () => this.dup()],
            ['gauge', 'Speed', () => this.panels.show('clip', 'speed')],
            ['snowflake', 'Freeze', () => this.hold()],
            ['arrow-left-to-line', 'Trim left', () => this.topTail('start')],
            ['arrow-right-to-line', 'Trim right', () => this.topTail('end')],
            ['unlink', 'Link', () => this.link()],
            ['flag', 'Marker', () => this.marker()],
            ['clapperboard', 'Copy', () => this.copy()],
            ['replace', 'Paste', () => this.paste()],
            ['ellipsis', 'More', e => this.context({ z: 'clip', c: this.sel[0] }, e, this.S.f)],
          ]
            .map(([i, l, f]) => btn(i, l, f, { text: true }))
            .concat(btn('maximize', 'Fit', () => this.tl.fit(), { text: true }))
        : [
            ...T.map(([k, i, l]) =>
              btn(i, l, () => this.tool(k), { class: S.tool === k ? 'on' : '', pressed: S.tool === k }),
            ),
            h('hr'),
            sn,
            btn('zoom-in', 'Zoom in (=)', () => this.tl.zoom(1.5)),
            btn('zoom-out', 'Zoom out (-)', () => this.tl.zoom(0.67)),
            btn('unfold-horizontal', 'Fit timeline (\\)', () => this.tl.fit()),
          ]),
    );
  },
  tool(k) {
    this.S.tool = k;
    this.tools();
    this.tl.draw();
  },
  context(hit, e, f) {
    const c = hit.c,
      q = this.q,
      x = e.clientX,
      y = e.clientY;
    if (hit.z === 'trans')
      return menu(x, y, [
        [
          'Remove transition',
          () =>
            this.edit('Remove transition', () => {
              delete c[hit.side];
              for (const o of q.clips) if (o.link && o.link === c.link) delete o[hit.side];
            }),
        ],
        [
          'Transition settings',
          () => {
            this.select([c.id]);
            this.panels.show('clip', 'trans');
          },
        ],
      ]);
    if (hit.z === 'ruler')
      return menu(x, y, [
        [
          'Mark in',
          () => {
            this.seek(f);
            this.mark('in');
          },
          'I',
        ],
        [
          'Mark out',
          () => {
            this.seek(f);
            this.mark('out');
          },
          'O',
        ],
        [
          'Clear in and out',
          () => {
            this.S.in = this.S.out = null;
            this.tl.draw();
          },
        ],
        [
          'Add marker',
          () => {
            this.seek(f);
            this.marker();
          },
          'M',
        ],
        ...q.markers
          .filter(m => Math.abs(m.f - f) * this.tl.ppf < 9)
          .map(m => [
            'Rename marker',
            async () => {
              const n = await ask('Marker name', m.name);
              if (n != null)
                this.edit('Rename marker', () => {
                  m.name = n;
                });
            },
          ]),
      ]);
    if (hit.z !== 'clip' || !c)
      return menu(x, y, [
        ['Paste', () => this.paste(), 'Ctrl+V', { disabled: !this.clip }],
        [
          'Close gap here',
          () => {
            const r = hit.row?.t,
              cs = M.clipsOn(q, r?.id),
              n = cs.find(c => c.s > f),
              p = cs.filter(c => end(c) <= f).pop();
            if (n)
              this.edit('Close gap', () => {
                const b = n.s,
                  a = p ? end(p) : 0;
                let room = b - a;
                for (const t of q.tracks) {
                  const cl = M.clipsOn(q, t.id),
                    nx = cl.find(c => c.s >= b),
                    pv = cl.filter(c => c.s < b).pop();
                  if (nx && pv) room = Math.min(room, nx.s - end(pv));
                }
                if (room > 0) M.rippleShift(q, b, -room);
              });
          },
          'Shift+Del',
        ],
        ['Close all gaps', () => this.edit('Close all gaps', () => M.closeGaps(q))],
        '-',
        ['Add adjustment layer', () => this.addSpecial('adjust', { name: 'Adjustment layer' }, f)],
        ['Add color matte', () => this.addSpecial('color', { name: 'Color matte', x: { color: '#20242c' } }, f)],
        ['Sequence settings', () => this.panels.seqSettings()],
      ]);
    if (!this.S.sel.has(c.id)) this.select([...M.linked(q, new Set([c.id]))]);
    const v = c.type === 'av' && M.track(q, c.tr).kind === 'video';
    menu(x, y, [
      ['Split at playhead', () => this.split(), 'Ctrl+K'],
      ['Cut', () => this.copy(true), 'Ctrl+X'],
      ['Copy', () => this.copy(), 'Ctrl+C'],
      ['Paste attributes…', () => this.pasteAttrs(), 'Ctrl+Alt+V', { disabled: !this.clip }],
      ['Delete', () => this.del(), 'Del'],
      ['Ripple delete', () => this.del(true), 'Shift+Del'],
      '-',
      [c.off ? 'Enable' : 'Disable', () => this.enable(), 'Shift+D'],
      ['Link or unlink', () => this.link(), 'Ctrl+L'],
      ['Nest', () => this.nest()],
      v && ['Insert freeze frame', () => this.hold()],
      v && ['Detect scene cuts', () => this.scenes()],
      v && ['Stabilize', () => this.steady()],
      ['Line up by sound', () => this.syncClips()],
      [
        'Rename',
        async () => {
          const n = await ask('Clip name', c.name);
          if (n)
            this.edit('Rename clip', () => {
              c.name = n;
            });
        },
      ],
      [
        'Label color',
        () =>
          menu(
            x,
            y,
            M.LABELS.map((l, i) => [
              ['Blue', 'Teal', 'Brown', 'Violet', 'Rose', 'Olive', 'Steel', 'Grey'][i],
              () =>
                this.edit('Label', () => {
                  for (const s of this.sel) s.label = l;
                }),
            ]),
          ),
      ],
      v && ['Show in source monitor', () => this.openSource(this.media(c.m))],
      c.type === 'seq' && ['Open nested sequence', () => this.openClip(c)],
    ]);
  },
  async scenes() {
    const c = this.vclip;
    if (!c || c.type !== 'av') return toast('Select a video clip.');
    const q = this.q,
      p = progress('Finding cuts');
    try {
      const ts = await AI.sceneCuts(this.media(c.m), c.in, c.in + M.srcSpan(c, q.fps), f =>
        p.set('Comparing frames', f),
      );
      p.close();
      if (!ts.length) return toast('No cuts found in this clip.');
      this.edit('Scene cuts', () => {
        const fs = ts.map(t => Math.round(c.s + ((t - c.in) / (c.p?.sp ?? 1)) * q.fps));
        for (const f of fs.reverse()) {
          const ids = new Set(
            q.clips
              .filter(o => (o.id === c.id || (c.link && o.link === c.link)) && o.s < f && end(o) > f)
              .map(o => o.id),
          );
          M.split(q, ids, f);
        }
      });
      toast(`Split at ${ts.length} cut${ts.length > 1 ? 's' : ''}`);
    } catch (e) {
      p.close();
      toast(e.message);
    }
  },
  async steady(amount = 50) {
    const c = this.vclip;
    if (!c || c.type !== 'av') return toast('Select a video clip.');
    const p = progress('Measuring camera movement');
    try {
      const s = await AI.stabilize(this.media(c.m), c, this.q, amount, f => p.set('Following the picture', f));
      const k = this.q.clips.find(o => o.id === c.id);
      if (k)
        this.edit('Stabilize', () => {
          k.stab = s;
        });
      toast(`Stabilized with a ${Math.round((s.zoom - 1) * 100)}% crop`);
    } catch (e) {
      toast(e.message);
    }
    p.close();
  },
  async frameOut() {
    toast('Rendering this frame…', null, 1500);
    try {
      const b = await X.still(this.p, this.q, this.S.f, this.setup);
      await this.saveBlob(this.fname('png'), b);
      if (!this.S.source)
        MD.shared
          .put({
            id: uid(),
            kind: 'image',
            name: `${this.p.name} ${M.tc(this.S.f, this.q.fps)}.png`,
            blob: b,
            thumb: MD.shrink(this.C.canvas, this.C.canvas.width, this.C.canvas.height, 240),
            width: this.q.w,
            height: this.q.h,
            duration: 0,
            source: 'video',
            createdAt: Date.now(),
          })
          .catch(() => {});
    } catch (e) {
      toast('The frame was not saved.');
    }
  },
  exportDialog() {
    this.closeSource();
    this.pause();
    this.panels.exportDialog();
  },
  keys() {
    this.panels.keys();
  },
});
const FXSIZE = (q, m) => m.kind === 'image';
export const MOTION = [
    'x',
    'y',
    'scale',
    'sx',
    'sy',
    'rot',
    'ax',
    'ay',
    'op',
    'blend',
    'fit',
    'cl',
    'cr',
    'ct',
    'cb',
    'round',
    'flipH',
    'flipV',
  ],
  COLOR = [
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
    'lx',
    'ly',
    'll',
    'mx',
    'my',
    'ml',
    'gx',
    'gy',
    'gl',
    'lutAmt',
    'vig',
    'vigMid',
    'vigF',
    'grain',
  ],
  SOUND = ['vol', 'pan', 'eqL', 'eqM', 'eqH', 'hp', 'lp', 'comp', 'rev', 'dn', 'fadeIn', 'fadeOut'];

// ---- on-screen handles for motion, titles and masks
A.geo = function (c) {
  const q = this.q,
    lt = this.local(c),
    m = this.media(c.m);
  let w = q.w,
    h = q.h,
    s = 1;
  if (c.type === 'av' && m) {
    w = m.width;
    h = m.height;
    const f = c.p?.fit | 0;
    s = f === 2 ? 1 : f === 1 ? Math.max(q.w / w, q.h / h) : Math.min(q.w / w, q.h / h);
  }
  let cx = 0,
    cy = 0;
  if (c.type === 'title') {
    const T = { ...TITLE, ...c.text };
    if (T.shape) {
      w = T.w;
      h = T.h;
    } else {
      const x = (this.mc ??= document.createElement('canvas').getContext('2d')),
        l = titleLayout(x, T),
        P = T.bg ? T.bgPad : 8;
      w = l.W + P * 2;
      h = l.H + P * 1.4;
      cx = T.align === 'left' ? l.W / 2 : T.align === 'right' ? -l.W / 2 : 0;
    }
  }
  const k = (s * val(c, 'scale', lt)) / 100;
  return {
    x: val(c, 'x', lt) + cx * k,
    y: val(c, 'y', lt) + cy * k,
    w: (w * k * val(c, 'sx', lt)) / 100,
    h: (h * k * val(c, 'sy', lt)) / 100,
    r: (val(c, 'rot', lt) * Math.PI) / 180,
    lt,
  };
};
A.toScr = function (x, y) {
  const b = this.box;
  return [b.x + b.w / 2 + x * b.k, b.y + b.h / 2 + y * b.k];
};
A.overlay = function () {
  const o = $('#over'),
    x = o.getContext('2d'),
    d = devicePixelRatio || 1;
  x.setTransform(d, 0, 0, d, 0, 0);
  x.clearRect(0, 0, o.width, o.height);
  this.hs = [];
  if (this.S.playing || !this.S.overlay || this.S.source || !this.box) return;
  const c = this.vclip;
  if (!c || (c.type === 'adjust' && !this.S.mask) || this.S.f < c.s || this.S.f >= end(c)) return;
  const m = c.masks?.find(m => m.id === this.S.mask),
    dot = (X, Y, k, r = 5) => {
      x.beginPath();
      x.arc(X, Y, r, 0, 7);
      x.fillStyle = '#ededee';
      x.fill();
      x.strokeStyle = '#161617';
      x.lineWidth = 1;
      x.stroke();
      this.hs.push([X, Y, k]);
    };
  if (m) {
    const lt = this.local(c),
      v = (n, e) => val(m, n, lt, e),
      cx = v('x', 0),
      cy = v('y', 0),
      w = v('w', 400),
      hh = v('h', 300),
      r = (v('rot', 0) * Math.PI) / 180,
      R = (a, b) => this.toScr(cx + a * Math.cos(r) - b * Math.sin(r), cy + a * Math.sin(r) + b * Math.cos(r));
    x.strokeStyle = '#ff5a3c';
    x.lineWidth = 1.5;
    x.beginPath();
    if (m.shape === 'path') {
      const sx = w / (m.w0 || w),
        sy = hh / (m.h0 || hh);
      (m.pts || []).forEach((p, i) => {
        const q = this.toScr(cx + p[0] * sx, cy + p[1] * sy);
        i ? x.lineTo(...q) : x.moveTo(...q);
      });
      if (!m.draw) x.closePath();
      x.stroke();
      (m.pts || []).forEach((p, i) => dot(...this.toScr(cx + p[0] * sx, cy + p[1] * sy), 'p' + i));
    } else {
      if (m.shape === 'rect') {
        for (const [a, b] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ])
          x.lineTo(...R((a * w) / 2, (b * hh) / 2));
        x.closePath();
      } else x.ellipse(...this.toScr(cx, cy), Math.abs((w / 2) * this.box.k), Math.abs((hh / 2) * this.box.k), r, 0, 7);
      x.stroke();
      dot(...R(w / 2, 0), 'mw');
      dot(...R(0, hh / 2), 'mh');
      dot(...R(w / 2, hh / 2), 'mb');
    }
    dot(...this.toScr(cx, cy), 'mc', 4);
    return;
  }
  if (c.type === 'color' && !c.p?.scale && !c.k?.scale) return;
  const g = this.geo(c),
    R = (a, b) => this.toScr(g.x + a * Math.cos(g.r) - b * Math.sin(g.r), g.y + a * Math.sin(g.r) + b * Math.cos(g.r));
  x.strokeStyle = '#ededeecc';
  x.lineWidth = 1;
  x.beginPath();
  for (const [a, b] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    x.lineTo(...R((a * g.w) / 2, (b * g.h) / 2));
  x.closePath();
  x.stroke();
  for (const [a, b] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const p = R((a * g.w) / 2, (b * g.h) / 2);
    dot(clamp(p[0], 7, this.box.W - 7), clamp(p[1], 7, this.box.H - 7), 's');
  }
  const t = R(0, -g.h / 2 - 22 / this.box.k);
  if (t[1] > 6) dot(...t, 'r', 4);
  if (this.guide) {
    x.strokeStyle = '#ff5a3c';
    x.beginPath();
    if (this.guide[0]) {
      const X = this.toScr(0, 0)[0];
      x.moveTo(X, this.box.y);
      x.lineTo(X, this.box.y + this.box.h);
    }
    if (this.guide[1]) {
      const Y = this.toScr(0, 0)[1];
      x.moveTo(this.box.x, Y);
      x.lineTo(this.box.x + this.box.w, Y);
    }
    x.stroke();
  }
};
export function setParam(o, n, v, lt) {
  if (o.k?.[n]?.length) M.setKey(o, n, +lt.toFixed(4), v);
  else (o.p ??= {})[n] = v;
}
function bindMonitor() {
  const o = $('#over');
  let D = null;
  const pt = e => {
      const r = o.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    },
    seqPt = (X, Y) => [(X - A.box.x - A.box.w / 2) / A.box.k, (Y - A.box.y - A.box.h / 2) / A.box.k];
  o.onpointerdown = e => {
    if (A.S.source) return;
    const [X, Y] = pt(e),
      c = A.vclip,
      m = c?.masks?.find(m => m.id === A.S.mask);
    if (m?.draw) {
      const p = seqPt(X, Y);
      if (m.pts.length > 2 && Math.hypot(...A.toScr(...m.pts[0]).map((v, i) => v - [X, Y][i])) < 14) {
        finishPath(m);
        return;
      }
      m.pts.push(p.map(Math.round));
      A.overlay();
      return;
    }
    const near = (A.hs || []).map(h => [Math.hypot(h[0] - X, h[1] - Y), h[2]]).sort((a, b) => a[0] - b[0])[0];
    let k = near && near[0] < (e.pointerType === 'touch' ? 24 : 11) ? near[1] : null;
    const before = A.view();
    const [sx, sy] = seqPt(X, Y);
    if (!k) {
      if (m) k = 'mc';
      else {
        const f = A.S.f,
          inside = c => {
            const g = A.geo(c),
              a = -g.r,
              dx = sx - g.x,
              dy = sy - g.y;
            return (
              Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= g.w / 2 &&
              Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= g.h / 2
            );
          };
        const top = M.videoTracks(A.q)
          .filter(t => !t.hide)
          .reverse()
          .map(t => M.clipsOn(A.q, t.id).find(c => !c.off && c.type !== 'adjust' && c.s <= f && end(c) > f))
          .filter(Boolean)
          .find(inside);
        if (!top) {
          A.select([]);
          return;
        }
        if (!c || !inside(c) || c.s > f || end(c) <= f) {
          A.select([...M.linked(A.q, new Set([top.id]))]);
          if (e.pointerType === 'touch') return;
        }
        k = 'm';
      }
    }
    const cc = A.vclip;
    if (!cc || M.track(A.q, cc.tr).lock) return;
    o.setPointerCapture(e.pointerId);
    const mm = cc.masks?.find(m => m.id === A.S.mask),
      lt = A.local(cc);
    D = {
      k,
      X,
      Y,
      c: cc.id,
      m: mm?.id,
      before,
      g: A.geo(cc),
      v: n => val(cc, n, lt),
      lt,
      o: JSON.stringify(mm || cc),
      moved: false,
      sx,
      sy,
    };
    if (mm) D.v = (n, d) => val(JSON.parse(D.o), n, lt, d);
    else {
      const s = JSON.parse(D.o);
      D.v = n => val(s, n, lt);
    }
  };
  o.onpointermove = e => {
    if (!D) return;
    const [X, Y] = pt(e);
    if (!D.moved && Math.hypot(X - D.X, Y - D.Y) < 3) return;
    D.moved = true;
    const c = A.q.clips.find(c => c.id === D.c),
      [sx, sy] = seqPt(X, Y),
      dx = sx - D.sx,
      dy = sy - D.sy,
      r = Math.round;
    if (!c) return;
    const m = D.m && c.masks.find(m => m.id === D.m),
      set = (o, n, v) => setParam(o, n, v, D.lt);
    if (m) {
      const cx = D.v('x', 0),
        cy = D.v('y', 0),
        a = (-D.v('rot', 0) * Math.PI) / 180,
        lx = (sx - cx) * Math.cos(a) - (sy - cy) * Math.sin(a),
        ly = (sx - cx) * Math.sin(a) + (sy - cy) * Math.cos(a);
      if (D.k === 'mc') {
        set(m, 'x', r(cx + dx));
        set(m, 'y', r(cy + dy));
      }
      if (D.k === 'mw' || D.k === 'mb') set(m, 'w', r(Math.max(8, Math.abs(lx) * 2)));
      if (D.k === 'mh' || D.k === 'mb') set(m, 'h', r(Math.max(8, Math.abs(ly) * 2)));
      if (D.k[0] === 'p') {
        const p = JSON.parse(D.o).pts[+D.k.slice(1)];
        m.pts[+D.k.slice(1)] = [r(p[0] + dx), r(p[1] + dy)];
      }
    } else if (D.k === 'm') {
      let nx = D.v('x') + dx,
        ny = D.v('y') + dy;
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (ny = D.v('y')) : (nx = D.v('x'));
      const lim = 9 / A.box.k,
        ox = D.g.x - D.v('x'),
        oy = D.g.y - D.v('y');
      A.guide = [Math.abs(nx + ox) < lim, Math.abs(ny + oy) < lim];
      if (A.guide[0]) nx = -ox;
      if (A.guide[1]) ny = -oy;
      set(c, 'x', r(nx * 10) / 10);
      set(c, 'y', r(ny * 10) / 10);
    } else if (D.k === 's') {
      const k = Math.hypot(sx - D.g.x, sy - D.g.y) / Math.max(4, Math.hypot(D.sx - D.g.x, D.sy - D.g.y));
      set(c, 'scale', clamp(r(D.v('scale') * k * 10) / 10, 1, 2000));
    } else if (D.k === 'r') {
      let a = (Math.atan2(sy - D.g.y, sx - D.g.x) * 180) / Math.PI + 90;
      a = ((((a + 180) % 360) + 360) % 360) - 180;
      if (e.shiftKey) a = r(a / 15) * 15;
      else if (Math.abs(a) < 2) a = 0;
      set(c, 'rot', r(a * 10) / 10);
    }
    A.live();
    A.panels.values();
  };
  o.onpointerup = o.onpointercancel = () => {
    const d = D;
    D = null;
    A.guide = null;
    if (d?.moved) A.commit(d.m ? 'Edit mask' : { m: 'Move', s: 'Scale', r: 'Rotate' }[d.k], d.before);
  };
  A.dropDrag = () => {
    if (D?.moved) {
      const c = A.q.clips.find(c => c.id === D.c),
        was = JSON.parse(D.o);
      if (c && !D.m) {
        c.p = was.p;
        c.k = was.k;
      }
    }
    D = null;
    A.guide = null;
  };
  o.ondblclick = () => {
    const c = A.vclip;
    if (c?.type === 'title') A.panels.show('clip', 'text');
  };
}
export function finishPath(m) {
  const X = m.pts.map(p => p[0]),
    Y = m.pts.map(p => p[1]),
    x0 = Math.min(...X),
    x1 = Math.max(...X),
    y0 = Math.min(...Y),
    y1 = Math.max(...Y),
    cx = Math.round((x0 + x1) / 2),
    cy = Math.round((y0 + y1) / 2);
  m.pts = m.pts.map(p => [p[0] - cx, p[1] - cy]);
  Object.assign(m.p, { x: cx, y: cy, w: x1 - x0, h: y1 - y0 });
  m.w0 = x1 - x0;
  m.h0 = y1 - y0;
  delete m.draw;
  A.commit('Draw mask', A.view());
}

// ---- keyboard
const K = {
  ' ': () => A.toggle(),
  k: () => A.shuttle(0),
  l: () => A.shuttle(1),
  j: () => A.shuttle(-1),
  v: () => A.tool('select'),
  a: () => A.tool('trackf'),
  'shift+a': () => A.tool('trackb'),
  b: () => A.tool('ripple'),
  n: () => A.tool('roll'),
  r: () => A.tool('rate'),
  c: () => A.tool('razor'),
  y: () => A.tool('slip'),
  u: () => A.tool('slide'),
  h: () => A.tool('hand'),
  z: () => A.tool('zoom'),
  s: () => {
    A.S.snap = !A.S.snap;
    A.tools();
    toast('Snapping ' + (A.S.snap ? 'on' : 'off'), null, 1000);
  },
  t: () => A.panels.addTitle(0),
  m: () => A.marker(),
  i: () => A.mark('in'),
  o: () => A.mark('out'),
  'ctrl+shift+x': () => {
    A.S.in = A.S.out = null;
    A.tl.draw();
  },
  x: () => {
    const c = A.vclip || A.aclip || A.q.clips.find(c => c.s <= A.S.f && end(c) > A.S.f);
    if (c) {
      A.S.in = c.s;
      A.S.out = end(c);
      A.tl.draw();
    }
  },
  q: () => A.topTail('start'),
  w: () => A.topTail('end'),
  d: () => A.select(A.q.clips.filter(c => c.s <= A.S.f && end(c) > A.S.f && !M.track(A.q, c.tr).lock).map(c => c.id)),
  ',': () => A.S.source && A.fromSource('insert'),
  '.': () => A.S.source && A.fromSource('overwrite'),
  ';': () => A.liftEx(false),
  "'": () => A.liftEx(true),
  delete: () => A.del(false),
  backspace: () => A.del(false),
  'shift+delete': () => A.del(true),
  'shift+backspace': () => A.del(true),
  arrowleft: () => A.step(-1),
  arrowright: () => A.step(1),
  'shift+arrowleft': () => A.step(-5),
  'shift+arrowright': () => A.step(5),
  arrowup: () => A.toCut(-1),
  arrowdown: () => A.toCut(1),
  home: () => {
    A.seek(0);
    A.tl.follow();
  },
  end: () => {
    A.seek(M.seqEnd(A.q));
    A.tl.follow();
  },
  '=': () => A.tl.zoom(1.5),
  '+': () => A.tl.zoom(1.5),
  '-': () => A.tl.zoom(0.67),
  '\\': () => A.tl.fit(),
  'ctrl+z': () => A.undo(-1),
  'ctrl+shift+z': () => A.undo(1),
  'ctrl+y': () => A.undo(1),
  'ctrl+k': () => A.split(),
  'ctrl+shift+k': () => A.split(true),
  'ctrl+c': () => A.copy(),
  'ctrl+x': () => A.copy(true),
  'ctrl+v': () => A.paste(),
  'ctrl+shift+v': () => A.paste(true),
  'ctrl+alt+v': () => A.pasteAttrs(),
  'ctrl+a': () => A.select(A.q.clips.map(c => c.id)),
  'ctrl+shift+a': () => A.select([]),
  'ctrl+d': () => A.applyTrans('Fade'),
  'ctrl+l': () => A.link(),
  'shift+d': () => A.enable(),
  'ctrl+i': () => A.pick(),
  'ctrl+m': () => A.exportDialog(),
  'ctrl+s': () => A.saveFile(),
  'shift+e': () => A.frameOut(),
  'alt+arrowleft': () => nudge(-1),
  'alt+arrowright': () => nudge(1),
  escape: () => {
    if (A.S.source) A.closeSource();
    else A.select([]);
  },
  '?': () => A.keys(),
  'shift+?': () => A.keys(),
  f: () => {
    const c = A.vclip;
    if (c?.type === 'av') A.openSource(A.media(c.m), M.srcTime(c, clamp(A.S.f - c.s, 0, c.d - 1), A.q.fps));
  },
};
for (let i = 1; i < 10; i++) K[i] = () => A.angle(i - 1);
function nudge(n) {
  if (!A.S.sel.size) return;
  const cs = A.sel,
    q = A.q;
  if (cs.some(c => c.s + n < 0)) return;
  A.edit('Nudge', () => {
    for (const c of cs) c.s += n;
    for (const c of cs) M.overwriteRegion(q, c.tr, c.s, end(c), A.S.sel);
  });
}
addEventListener('keydown', e => {
  if ($('#layer').children.length) return;
  const t = e.target;
  if (t.matches?.('textarea,select,input:not([type=range]):not([type=checkbox])')) {
    if (e.key === 'Escape') t.blur();
    return;
  }
  const k =
      (e.ctrlKey || e.metaKey ? 'ctrl+' : '') +
      (e.altKey ? 'alt+' : '') +
      (e.shiftKey ? 'shift+' : '') +
      e.key.toLowerCase(),
    f = K[k] || (e.shiftKey && !e.ctrlKey && !e.metaKey && K[e.key]);
  if (!f) return;
  if (e.key === ' ' && t.closest?.('button') && t.closest('#top,.tabs')) return;
  e.preventDefault();
  if (t.closest?.('button')) t.blur();
  f();
});
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault();
  if (e.dataTransfer.files.length && !e.defaultPreventedByTimeline && e.target.id !== 'tlc')
    A.importFiles([...e.dataTransfer.files]);
});
addEventListener('visibilitychange', () => {
  if (document.hidden) A.pause();
});
addEventListener('unhandledrejection', e => console.error(e.reason));

// ---- the demo: an edit made only from the bundled, openly licensed media
A.demo = async function () {
  const S = this.samples,
    p = M.newProject('Demo edit'),
    q = p.seqs[0];
  q.name = 'Demo';
  q.fps = 24;
  const g = id => {
      let m = p.media.find(m => m.id === id);
      if (!m) {
        m = structuredClone([...S.video, ...S.music].find(m => m.id === id));
        p.media.push(m);
      }
      return m;
    },
    [V1, V2, , A1, A2, A3] = q.tracks.map(t => t.id);
  let at = 0;
  const add = (id, a, b, x = {}) => {
    const cs = M.makeClips(p, q, g(id), at, { in: a, out: b });
    M.place(q, cs, V1, A1, 'overwrite');
    Object.assign(cs[0], x);
    at = end(cs[0]);
    return cs;
  };
  const kf = (...p) => p.map(([t, v]) => ({ t, v, e: 'ease' }));
  q.fps = 30;
  const cut = (a, n, x = {}) => add('s-big-buck-bunny', a, a + n, { p: { sat: 108, con: 6 }, ...x })[1];
  cut(1.6, 4, { p: { sat: 110, con: 8, exp: 0.08 } });
  cut(8, 3, { tin: { type: 'Fade', d: 16 }, k: { scale: kf([0, 100], [3, 112]) } });
  cut(12, 2, { tin: { type: 'WhipPan', d: 12 } });
  const s2 = add('s-big-buck-bunny', 14, 15.5, {
    p: { scale: 150, y: 90, sat: 108, con: 6 },
    tin: { type: 'CrossZoom', d: 14 },
  });
  void s2;
  cut(19.1, 5.6, { tin: { type: 'FilmBurn', d: 20 }, tout: { type: 'FadeColor', d: 18 } });
  for (const c of q.clips) if (c.tr === A1) c.p = { vol: 4 };
  const T = (tr, s, d, name, text, x = 0, y = 0) =>
    q.clips.push({ id: uid(), tr, s, d, type: 'title', in: 0, name, text, p: { x, y } });
  T(
    V2,
    12,
    84,
    'Main title',
    { text: 'Good morning', size: 190, weight: 800, ls: -4, anim: 'words', animOut: 'fade', shadow: 30 },
    0,
    -60,
  );
  T(
    V2,
    130,
    66,
    'Lower third',
    {
      text: 'The stream\nOne minute earlier',
      size: 64,
      weight: 700,
      align: 'left',
      bg: '#1b1b1ce6',
      bgPad: 26,
      bgRound: 6,
      sub: 0.6,
      anim: 'wipe',
      animOut: 'wipe',
    },
    -820,
    340,
  );
  const mu = M.makeClips(p, q, g('m-happy-dance'), 0, { in: 0, out: at / 30 });
  M.place(q, mu, V1, A2, 'overwrite');
  mu[0].p = { vol: -9, fadeIn: 0.3, fadeOut: 1.8 };
  void A3;
  q.markers = [{ id: uid(), f: 210, name: 'Bird' }];
  return p;
};

async function boot() {
  try {
    A.C = new Compositor($('#view'));
  } catch (e) {
    $('#boot').textContent = e.message;
    return;
  }
  if (!('VideoDecoder' in window))
    toast('This browser cannot decode video for editing. Chrome, Edge, or Safari 26 and later will work.', null, 15000);
  A.seqOf = id => A.p.seqs.find(s => s.id === id);
  A.F = new MD.Frames(A.C, id => A.media(id));
  A.T = new TextLayer(A.C);
  A.au = new LiveAudio();
  A.env = {
    frame: c => A.F.peek(c),
    text: (c, lt, q, k) => A.T.title(c, lt, q, k),
    caption: (q, t, w, h) => A.T.caption(q, t, w, h),
    seq: A.seqOf,
    person: c => A.F.peek(c)?.mask,
  };
  const hook = F => async (vf, old) =>
    F.comp.upload(
      old,
      await AI.personMask(vf).catch(e => {
        if (!A.noPerson) {
          A.noPerson = true;
          toast('People detection could not load here, so that effect has nothing to work on.', null, 7000);
        }
        throw e;
      }),
    );
  A.F.hook = hook(A.F);
  const [samples, trans] = await Promise.all([
    fetch('media/samples.json').then(r => r.json()),
    fetch('lib/transitions.json').then(r => r.json()),
    loadFonts(),
  ]);
  A.samples = samples;
  A.trans = trans;
  A.C.setTransitions(trans);
  A.cubes = {};
  A.setup = async (C, F) => {
    C.setTransitions(trans);
    for (const id in A.cubes) C.setLut(id, A.cubes[id].n, A.cubes[id].d);
    F.hook = hook(F);
  };
  A.C.onrestore = () => {
    A.setup(A.C, A.F);
    A.F.clear();
    A.request();
  };
  for (const f of (await MD.store.all('files').catch(() => [])).filter(f => String(f.id).startsWith('font:')))
    await addFont(new File([f.blob], f.name)).catch(() => {});
  A.COLOR = COLOR;
  phoneCommands(A);
  let p = null;
  try {
    const last = localStorage.getItem('latent-video-last'),
      r = last && (await MD.store.get('projects', last));
    if (r) p = JSON.parse(r.json);
  } catch (e) {
    console.warn(e);
  }
  const fresh = !p;
  p ??= M.newProject();
  A.p = p;
  A.hist = new M.History(p);
  A.tracks();
  A.tl = new (mobile() ? TouchTimeline : Timeline)(A);
  A.panels = buildPanels(A);
  A.tools();
  bindMonitor();
  new ResizeObserver(() => A.layout()).observe($('#stage'));
  let mob = mobile();
  addEventListener('resize', () => {
    if (mobile() !== mob) {
      mob = mobile();
      A.tl.dead = true;
      A.tl = new (mob ? TouchTimeline : Timeline)(A);
      A.tl.size();
      A.tl.wantFit = true;
      A.tools();
      A.tsig = null;
      A.panels.layout();
      A.refresh(true);
    }
  });
  const sp = $('#hsplit');
  sp.onpointerdown = e => {
    sp.setPointerCapture(e.pointerId);
    sp.onpointermove = m => {
      const px = clamp(innerHeight - m.clientY, 150, innerHeight - 280);
      document.documentElement.style.setProperty('--tlh', px + 'px');
      A.spaceHeight?.(px);
    };
    sp.onpointerup = () => {
      sp.onpointermove = null;
    };
  };
  buildHome(A);
  const sm = $('#msplit');
  sm.onpointerdown = e => {
    sm.setPointerCapture(e.pointerId);
    const y0 = e.clientY,
      h0 = $('#stage').clientHeight;
    sm.onpointermove = m =>
      document.documentElement.style.setProperty('--sth', clamp(h0 + m.clientY - y0, 120, innerHeight - 330) + 'px');
    sm.onpointerup = sm.onpointercancel = () => {
      sm.onpointermove = null;
    };
  };
  await A.open(p);
  await A.home();
  // Inside the shell's iframe the browser reports no safe area, so the top inset is measured in the
  // shell and only used when nothing of the shell sits above the editor.
  const inset = () => {
    const f = embedded && window.frameElement;
    if (!f) return;
    const d = f.ownerDocument,
      b = d.createElement('div');
    b.style.cssText = 'position:fixed;top:0;visibility:hidden;height:env(safe-area-inset-top,0px)';
    d.body.append(b);
    const n = Math.max(0, b.offsetHeight - f.getBoundingClientRect().top);
    b.remove();
    document.documentElement.style.setProperty('--sat', n + 'px');
  };
  inset();
  addEventListener('resize', inset);
  window.studioShown = () => {
    inset();
    A.panels.sharedList();
    A.layout();
  };
  void fresh;
  A.ready = true;
}
boot().catch(e => {
  console.error(e);
  const b = $('#boot');
  if (b) b.textContent = 'The editor could not start: ' + e.message;
});
