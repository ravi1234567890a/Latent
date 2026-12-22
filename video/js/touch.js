// The phone timeline: the playhead stays in the middle and the edit moves under your finger.
import * as M from './model.js';
import { Timeline } from './timeline.js';
import { strip, makeStrip, getPeaks, makePeaks, PPS, missing } from './media.js';
import { clock } from './ui.js';
const { end, clamp } = M,
  RUL = 26,
  CAP = 26,
  F = '"Geist Variable",Geist,sans-serif',
  HANDLE = 18;
export class TouchTimeline extends Timeline {
  constructor(A) {
    super(A);
    this.pos = A.S.f || 0;
    this.ppf = 1.8;
    // a tap can open a sheet under the finger, so stop the click that would follow it
    this.cv.addEventListener('touchend', e => e.preventDefault(), { passive: false });
  }
  get hw() {
    return 0;
  }
  get c0() {
    return this.w / 2;
  }
  sync() {
    if (Math.round(this.pos) !== this.A.S.f) this.pos = this.A.S.f;
  }
  X(f) {
    if (!this.dr) this.sync();
    return this.c0 + (f - this.pos) * this.ppf;
  }
  f(x) {
    if (!this.dr) this.sync();
    return Math.round(this.pos + (x - this.c0) / this.ppf);
  }
  main() {
    return M.videoTracks(this.A.q)[0];
  }
  isMain(c) {
    return c && c.tr === this.main()?.id && !this.A.S.source;
  }
  rows() {
    const q = this.A.q,
      mc = new Map(
        this.main()
          ? M.clipsOn(q, this.main().id)
              .filter(c => c.link)
              .map(c => [c.link, c])
          : [],
      );
    this.in = new Map();
    for (const c of q.clips) {
      const o = c.link && mc.get(c.link);
      if (o && o !== c && o.s === c.s && o.d === c.d && M.track(q, c.tr)?.kind === 'audio') this.in.set(c.id, o.id);
    }
    const used = t => q.clips.some(c => c.tr === t.id && !this.in.has(c.id)),
      v = M.videoTracks(q),
      m = v[0],
      show = [...v]
        .reverse()
        .filter(t => t === m || used(t) || (this.A.S.source && used(t)))
        .concat(M.audioTracks(q).filter(used));
    let y = RUL + (q.caps.items.length ? CAP + 2 : 0) + 6 - this.sy;
    const out = [];
    for (const t of show) {
      const h = t === m ? 62 : t.kind === 'video' ? 38 : 42;
      out.push({ t, y, h, main: t === m });
      y += h + 6;
    }
    this.total = y + this.sy;
    return out;
  }
  on(tr) {
    return M.clipsOn(this.A.q, tr).filter(c => !this.in?.has(c.id));
  }
  trackAt(y) {
    const t = super.trackAt(y),
      D = this.dr;
    if (D?.k === 'move' && t === this.main()?.id) {
      const c = this.A.q.clips.find(c => c.id === D.c);
      return c?.tr;
    }
    return t;
  }
  fit() {
    if (!this.w) {
      this.wantFit = true;
      return;
    }
    const fps = this.A.q.fps,
      n = M.seqEnd(this.A.q) || 300;
    this.ppf = clamp((this.w * 1.6) / n, 30 / fps, 74 / fps);
    this.sync();
    this.draw();
  }
  follow() {
    this.draw();
  }
  zoom(k) {
    this.ppf = clamp(this.ppf * k, 0.03, 40);
    this.draw();
  }
  cuts() {
    const m = this.main(),
      cs = m ? M.clipsOn(this.A.q, m.id) : [];
    return cs
      .slice(1)
      .filter((c, i) => end(cs[i]) === c.s)
      .map(c => ({ c, x: this.X(c.s) }));
  }
  hit(p) {
    // what is under a finger: selected clip's handles first, then buttons, then clips
    const q = this.A.q,
      R = this.rows(),
      row = R.find(r => p.y >= r.y - 3 && p.y < r.y + r.h + 3);
    if (p.y < RUL) return { z: 'ruler' };
    if (q.caps.items.length && p.y < RUL + CAP + 2) {
      const t = this.pos / q.fps + (p.x - this.c0) / this.ppf / q.fps;
      return { z: 'cap', i: q.caps.items.find(i => t >= i.s && t <= i.e) };
    }
    if (!row) return { z: 'none' };
    for (const c of this.on(row.t.id))
      if (this.A.S.sel.has(c.id)) {
        const a = this.X(c.s),
          b = this.X(end(c));
        if (Math.abs(p.x - (a - HANDLE / 2)) < 20 && p.x < a + 12) return { z: 'clip', c, row, edge: 'start' };
        if (Math.abs(p.x - (b + HANDLE / 2)) < 20 && p.x > b - 12) return { z: 'clip', c, row, edge: 'end' };
      }
    if (row.main) {
      const k = this.cuts().find(k => Math.abs(k.x - p.x) < 17);
      if (k && !this.A.S.sel.has(k.c.id)) return { z: 'cut', c: k.c, row };
      const E = this.on(row.t.id).at(-1),
        e = this.X(E ? end(E) : 0);
      if (p.x > e + 6 && p.x < e + 76) return { z: 'add' };
    }
    const c = this.on(row.t.id).find(c => p.x >= this.X(c.s) - 2 && p.x <= this.X(end(c)) + 2);
    return c ? { z: 'clip', c, row } : { z: 'none', row };
  }
  down(e) {
    const A = this.A,
      p = this.pt(e);
    this.cv.focus({ preventScroll: true });
    this.ptr.set(e.pointerId, p);
    try {
      this.cv.setPointerCapture(e.pointerId);
    } catch {}
    cancelAnimationFrame(this.fling);
    this.sync();
    if (this.ptr.size === 2) {
      this.cancel();
      const [a, b] = [...this.ptr.values()];
      this.pinch = { d: Math.max(20, Math.abs(a.x - b.x)), ppf: this.ppf };
      return;
    }
    if (e.button) return;
    A.pause();
    this.sync();
    const h = this.hit(p),
      q = A.q;
    this.pts = null;
    const base = () => ({ p, q: JSON.stringify(q), before: A.view(), moved: false, alt: false });
    if (h.edge && !M.track(q, h.c.tr).lock) {
      navigator.vibrate?.(6);
      this.dr = {
        ...base(),
        k: this.isMain(h.c) ? 'ripple' : 'trim',
        ids: new Set(A.S.sel),
        c: h.c.id,
        edge: h.edge,
        was: 1,
        hold: this.pos,
      };
      return;
    }
    this.dr = { k: 'scroll', p, h, pos: this.pos, sy: this.sy, t: performance.now(), x: p.x, v: 0, tap: true };
    if (h.z === 'clip' && !A.S.source)
      this.hold = setTimeout(() => {
        const D = this.dr;
        if (!D?.tap) return;
        navigator.vibrate?.(14);
        const L = M.linked(q, new Set([h.c.id]));
        A.select([...L]);
        this.dr = this.isMain(h.c)
          ? { ...base(), k: 'order', c: h.c.id, ids: L, x: p.x }
          : { ...base(), k: 'move', ids: L, c: h.c.id, was: 1 };
        this.draw();
      }, 320);
  }
  move(e) {
    const p = this.pt(e),
      A = this.A;
    if (!this.ptr.has(e.pointerId)) return;
    this.ptr.set(e.pointerId, p);
    if (this.pinch && this.ptr.size === 2) {
      const [a, b] = [...this.ptr.values()];
      this.ppf = clamp((this.pinch.ppf * Math.max(12, Math.abs(a.x - b.x))) / this.pinch.d, 0.03, 40);
      return this.draw();
    }
    const D = this.dr;
    if (!D) return;
    if (D.k === 'scroll') {
      const dx = p.x - D.p.x,
        dy = p.y - D.p.y;
      if (D.tap) {
        if (Math.hypot(dx, dy) < 7) return;
        clearTimeout(this.hold);
        D.tap = false;
        D.vert = Math.abs(dy) > Math.abs(dx) * 1.4 && this.total > this.h;
        D.p = p;
        return;
      }
      if (D.vert) {
        this.sy = clamp(D.sy - dy, 0, Math.max(0, this.total - this.h + 12));
        return this.draw();
      }
      const n = performance.now();
      D.v = D.v * 0.6 + ((p.x - D.x) / Math.max(1, n - D.t)) * 0.4;
      D.x = p.x;
      D.t = n;
      return this.go(D.pos - (p.x - D.p.x) / this.ppf);
    }
    if (D.k === 'order') {
      D.moved ||= Math.abs(p.x - D.p.x) > 5;
      D.x = p.x;
      const c = A.q.clips.find(c => c.id === D.c),
        cs = M.clipsOn(A.q, c.tr).filter(o => o !== c),
        f = this.f(p.x);
      let at = 0;
      for (const o of cs) if (f > o.s + o.d / 2) at = end(o);
      D.at = at;
      this.edge(p);
      return this.draw();
    }
    const c0 = A.q.clips.find(c => c.id === D.c),
      d0 = (D.d0 ??= c0?.d);
    super.move(e);
    if (D.k === 'ripple' && D.edge === 'start') {
      const c = A.q.clips.find(c => c.id === D.c);
      if (c) this.pos = D.hold + c.d - d0;
    }
    if (D.moved && D.k === 'move') this.edge(p);
  }
  edge(p) {
    const d = p.x < 34 ? -1 : p.x > this.w - 34 ? 1 : 0;
    clearInterval(this.eg);
    if (!d) return;
    this.eg = setInterval(() => {
      if (!this.dr) return clearInterval(this.eg);
      const s = (7 / this.ppf) * d;
      this.pos = Math.max(0, this.pos + s);
      this.A.S.f = Math.round(this.pos);
      if (this.dr.p) this.dr.p = { ...this.dr.p, x: this.dr.p.x - 7 * d };
      this.draw();
    }, 16);
  }
  go(v) {
    const E = M.seqEnd(this.A.q);
    this.pos = clamp(v, 0, Math.max(0, E));
    const f = Math.round(this.pos),
      keep = this.pos;
    if (f !== this.A.S.f) this.A.seek(f, true);
    this.pos = keep;
    this.draw();
  }
  up(e) {
    clearTimeout(this.hold);
    clearInterval(this.eg);
    this.ptr.delete(e.pointerId);
    if (this.pinch) {
      if (!this.ptr.size) this.pinch = null;
      return;
    }
    const D = this.dr,
      A = this.A;
    if (!D) return;
    if (D.k === 'scroll') {
      this.dr = null;
      if (D.tap) return this.tapped(D.h, D.p);
      if (D.vert) return this.draw();
      if (performance.now() - D.t < 60 && Math.abs(D.v) > 0.25) {
        let v = D.v;
        const step = () => {
          v *= 0.95;
          if (Math.abs(v) < 0.03) return;
          this.go(this.pos - (v * 16) / this.ppf);
          this.fling = requestAnimationFrame(step);
        };
        step();
      }
      return this.draw();
    }
    if (D.k === 'order') {
      this.dr = null;
      const c = A.q.clips.find(c => c.id === D.c);
      if (D.moved && c && D.at !== c.s && D.at !== end(c))
        A.edit('Reorder clips', () => {
          const q = A.q,
            set = q.clips.filter(o => D.ids.has(o.id)),
            at = D.at > c.s ? D.at - c.d : D.at,
            e0 = end(c),
            s0 = c.s;
          q.clips = q.clips.filter(o => !D.ids.has(o.id));
          M.rippleShift(q, e0, -c.d);
          M.insertGap(q, at, c.d);
          for (const o of set) {
            o.s += at - s0;
            delete o.tin;
            delete o.tout;
            q.clips.push(o);
          }
          for (const o of set) M.overwriteRegion(q, o.tr, o.s, end(o), D.ids);
          M.untangle(q);
        });
      return this.draw();
    }
    const k = D.k,
      was = D.moved,
      start = D.edge === 'start';
    if (was) M.untangle(A.q);
    super.up(e);
    if (was && (k === 'trim' || k === 'ripple')) {
      const c = A.q.clips.find(o => o.id === D.c);
      if (c) A.seek(clamp(start && k === 'ripple' ? Math.round(this.pos) : A.S.f, 0, M.seqEnd(A.q)));
    }
  }
  tapped(h, p) {
    const A = this.A;
    if (h.z === 'clip') {
      const L = [...M.linked(A.q, new Set([h.c.id]))];
      if (A.S.sel.has(h.c.id)) {
        A.select([]);
      } else {
        A.select(L);
        if (A.S.f < h.c.s || A.S.f >= end(h.c)) A.seek(A.S.f < h.c.s ? h.c.s : end(h.c) - 1);
      }
    } else if (h.z === 'cut') {
      A.S.cut = h.c.id;
      A.seek(h.c.s);
      A.select([]);
      A.S.cut = h.c.id;
      A.panels.show('trans');
    } else if (h.z === 'add') A.panels.show('media');
    else if (h.z === 'cap' && h.i) {
      A.seek(Math.round((h.i.s + 0.02) * A.q.fps));
      A.panels.show('captions');
    } else {
      A.select([]);
      if (h.z === 'ruler') this.go(this.f(p.x));
    }
  }
  wheel(e) {
    if (e.ctrlKey || e.metaKey) return this.zoom(Math.exp(-e.deltaY * 0.003));
    this.sync();
    this.go(this.pos + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / this.ppf);
  }
  ctx() {}
  dbl() {}
  paint() {
    if (this.dead) return;
    const { x, w, h, A } = this,
      S = A.S,
      q = A.q;
    if (!w || !q) return;
    if (!this.dr) this.sync();
    const R = this.rows(),
      E = M.seqEnd(q),
      D = this.dr;
    x.fillStyle = '#161617';
    x.fillRect(0, 0, w, h);
    for (const r of R) {
      const cs = this.on(r.t.id).filter(c => !(D?.k === 'order' && D.moved && D.ids.has(c.id)));
      for (const c of cs) if (!S.sel.has(c.id)) this.clip(c, r, q, S);
      if (r.main) this.mainExtras(r, q, D);
      for (const c of cs) if (S.sel.has(c.id)) this.clip(c, r, q, S);
      if ((r.t.kind === 'audio' && r.t.mute) || (r.t.kind === 'video' && r.t.hide)) {
        x.fillStyle = '#161617a0';
        x.fillRect(0, r.y, w, r.h);
      }
    }
    if (D?.k === 'order' && D.moved) this.lifted(D, R, q);
    if (q.caps.items.length) {
      const y = RUL;
      x.font = '500 12px ' + F;
      x.textBaseline = 'middle';
      for (const i of q.caps.items) {
        const a = this.X(i.s * q.fps),
          b = this.X(i.e * q.fps);
        if (b < 0 || a > w) continue;
        const on = S.f >= i.s * q.fps && S.f < i.e * q.fps;
        x.fillStyle = q.caps.on === false ? '#242425' : on ? '#ededee' : '#3b3b3e';
        x.beginPath();
        x.roundRect(a, y + 1, Math.max(3, b - a - 2), CAP - 2, 6);
        x.fill();
        if (b - a > 26) {
          x.save();
          x.beginPath();
          x.rect(a, y, b - a - 7, CAP);
          x.clip();
          x.fillStyle = on ? '#161617' : '#ededee';
          x.fillText(i.text, a + 8, y + CAP / 2 + 0.5);
          x.restore();
        }
      }
    }
    x.fillStyle = '#161617';
    x.fillRect(0, 0, w, RUL - 1);
    const fps = q.fps,
      st = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].map(s => s * fps),
      big = st.find(s => s * this.ppf > 74) || 1200 * fps;
    x.fillStyle = '#8a8a8e';
    x.font = '11px ' + F;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    for (let i = Math.max(0, Math.floor(this.f(0) / big)); this.X(i * big) < w + 30; i++) {
      const X = this.X(i * big),
        t = (i * big) / fps;
      x.fillText(big < fps ? t.toFixed(1) + 's' : clock(t), X, 13);
      for (let k = 1; k < 4; k++) {
        x.beginPath();
        x.arc(X + (big * this.ppf * k) / 4, 13, 1.1, 0, 7);
        x.fill();
      }
    }
    x.textAlign = 'left';
    for (const m of q.markers) {
      const X = this.X(m.f);
      x.fillStyle = m.color || '#ffc24a';
      x.beginPath();
      x.moveTo(X - 5, 1);
      x.lineTo(X + 5, 1);
      x.lineTo(X, 9);
      x.fill();
    }
    if (this.snapF != null) {
      x.strokeStyle = '#ffc24a';
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(this.X(this.snapF), RUL);
      x.lineTo(this.X(this.snapF), h);
      x.stroke();
    }
    const X = Math.round(this.c0);
    x.shadowColor = '#000';
    x.shadowBlur = 4;
    x.fillStyle = '#fff';
    x.beginPath();
    x.roundRect(X - 1, 4, 2, h - 6, 1);
    x.fill();
    x.beginPath();
    x.roundRect(X - 4, 2, 8, 8, 4);
    x.fill();
    x.shadowBlur = 0;
    if (this.tip?.t && D?.k !== 'order') {
      x.font = '600 12px ' + F;
      const W = x.measureText(this.tip.t).width + 16,
        TX = clamp(this.tip.x - W / 2, 4, w - W - 4),
        TY = Math.max(2, this.tip.y - 60);
      x.fillStyle = '#ededee';
      x.beginPath();
      x.roundRect(TX, TY, W, 24, 6);
      x.fill();
      x.fillStyle = '#161617';
      x.textBaseline = 'middle';
      x.fillText(this.tip.t, TX + 8, TY + 12.5);
    }
    void E;
  }
  mainExtras(r, q, D) {
    const x = this.x,
      y = r.y + r.h / 2,
      last = M.clipsOn(q, r.t.id).at(-1),
      e = this.X(last ? end(last) : 0);
    if (!this.A.S.source && e < this.w) {
      x.fillStyle = '#2f2f31';
      x.beginPath();
      x.roundRect(e + 8, r.y + 1, 62, r.h - 2, 8);
      x.fill();
      x.strokeStyle = '#ededee';
      x.lineWidth = 2;
      x.lineCap = 'round';
      x.beginPath();
      x.moveTo(e + 31, y);
      x.lineTo(e + 47, y);
      x.moveTo(e + 39, y - 8);
      x.lineTo(e + 39, y + 8);
      x.stroke();
    }
    if (D?.k === 'order') return;
    for (const { c, x: X } of this.cuts()) {
      if (X < -20 || X > this.w + 20) continue;
      const p = M.prevClip(q, c);
      if (this.A.S.sel.has(c.id) || (p && this.A.S.sel.has(p.id))) continue;
      const t = c.tin || p?.tout;
      x.fillStyle = t ? '#ededee' : '#161617';
      x.beginPath();
      x.roundRect(X - 12, y - 12, 24, 24, 6);
      x.fill();
      x.fillStyle = x.strokeStyle = t ? '#161617' : '#ededee';
      x.lineWidth = 1.6;
      x.beginPath();
      if (t) {
        x.moveTo(X - 6, y - 5);
        x.lineTo(X, y);
        x.lineTo(X - 6, y + 5);
        x.closePath();
        x.fill();
        x.beginPath();
        x.moveTo(X + 6, y - 5);
        x.lineTo(X, y);
        x.lineTo(X + 6, y + 5);
        x.closePath();
        x.fill();
      } else {
        x.moveTo(X, y - 6);
        x.lineTo(X, y + 6);
        x.stroke();
      }
    }
  }
  lifted(D, R, q) {
    const x = this.x,
      c = q.clips.find(c => c.id === D.c),
      r = R.find(r => r.main),
      X = this.X(D.at);
    x.fillStyle = '#ff5a3c';
    x.beginPath();
    x.roundRect(X - 2, r.y - 4, 4, r.h + 8, 2);
    x.fill();
    x.save();
    x.globalAlpha = 0.94;
    x.beginPath();
    x.roundRect(D.x - 40, r.y - 12, 80, r.h, 8);
    x.clip();
    const m = this.A.media(c.m),
      st = m && strip(m),
      im = st?.img?.[Math.floor(c.in / st.every)];
    x.fillStyle = '#4a4a4d';
    x.fillRect(D.x - 40, r.y - 12, 80, r.h);
    if (im) {
      const k = Math.max(80 / st.w, r.h / st.h);
      x.drawImage(im, D.x - (st.w * k) / 2, r.y - 12 + r.h / 2 - (st.h * k) / 2, st.w * k, st.h * k);
    }
    x.restore();
    x.strokeStyle = '#fff';
    x.lineWidth = 2;
    x.beginPath();
    x.roundRect(D.x - 40, r.y - 12, 80, r.h, 8);
    x.stroke();
  }
  clip(c, r, q, S) {
    const x = this.x,
      a = this.X(c.s),
      b = this.X(end(c)),
      W = Math.max(3, b - a - 2),
      y = r.y,
      H = r.h;
    if (b < -30 || a > this.w + 30) return;
    const m = this.A.media(c.m),
      vid = r.t.kind === 'video',
      sel = S.sel.has(c.id),
      off = c.type === 'av' && (!m || missing.has(c.m)),
      sp = c.p?.sp ?? 1;
    const base =
      c.label ||
      (off
        ? '#7a2e22'
        : c.type === 'title'
          ? '#7a5aa6'
          : c.type === 'adjust'
            ? '#5c5c60'
            : c.type === 'color'
              ? c.color
              : c.type === 'seq'
                ? '#2f7567'
                : vid
                  ? '#34445c'
                  : { music: '#5d6f2c', sfx: '#8a5c30', ambience: '#40707f' }[c.role] || '#2f7567');
    x.save();
    x.beginPath();
    x.roundRect(a, y, W, H, sel ? 2 : 7);
    x.clip();
    x.globalAlpha = c.off ? 0.35 : 1;
    x.fillStyle = base;
    x.fillRect(a, y, W, H);
    if (vid && m && !off) {
      const st = strip(m);
      if (!st) makeStrip(m, () => this.draw());
      else if (st.img.length) {
        const ww = r.main ? H * Math.max(0.8, Math.min(st.w / st.h, 1.25)) : (H * st.w) / st.h,
          s0 = a + Math.max(0, Math.floor(-a / ww)) * ww;
        for (let X = s0; X < Math.min(b, this.w); X += ww) {
          const t = M.srcTime(c, (X - a) / this.ppf, q.fps),
            im = st.img[clamp(Math.floor(t / st.every), 0, st.img.length - 1)];
          if (im) {
            const k = Math.max(ww / st.w, H / st.h),
              sw = ww / k,
              sh = H / k;
            const iw = im.width || st.w,
              ih = im.height || st.h;
            x.drawImage(
              im,
              (iw - (sw * iw) / st.w) / 2,
              (ih - (sh * ih) / st.h) / 2,
              (sw * iw) / st.w,
              (sh * ih) / st.h,
              X,
              y,
              ww + 0.6,
              H,
            );
          }
        }
      }
    }
    if (vid && r.main && m?.hasAudio && [...this.in.values()].includes(c.id)) {
      const P = getPeaks(m);
      if (!P) makePeaks(m, () => this.draw());
      else {
        x.fillStyle = '#0000006e';
        x.fillRect(a, y + H - 13, W, 13);
        x.fillStyle = '#ffffffb8';
        const per = (sp / (this.ppf * q.fps)) * PPS,
          st = Math.max(1, Math.ceil(per * 3) >> 3);
        for (let i = Math.max(0, Math.floor(-a / 3) * 3); i < Math.min(W, this.w - a); i += 3) {
          const t0 = c.in * PPS + i * per;
          let v = 0;
          for (let k = 0; k < per * 3; k += st) v = Math.max(v, P.d[Math.floor(t0) + k] || 0);
          const hh = Math.sqrt(v / 255) * 11;
          if (hh > 0.5) x.fillRect(a + i, y + H - 1 - hh, 2, hh);
        }
      }
    }
    if (!vid && m && !off) {
      const P = getPeaks(m);
      if (!P) makePeaks(m, () => this.draw());
      else {
        const mid = y + H * 0.62,
          A2 = H * 0.34,
          g = 10 ** ((c.p?.vol || 0) / 20),
          per = (sp / (this.ppf * q.fps)) * PPS,
          ramp = c.k?.sp?.length || c.reverse,
          D = c.d / q.fps,
          fi = c.p?.fadeIn || 0,
          fo = c.p?.fadeOut || 0;
        x.fillStyle = '#ffffff90';
        for (let i = Math.max(0, Math.floor(-a / 3) * 3); i < Math.min(W, this.w - a); i += 3) {
          const t0 = ramp ? M.srcTime(c, i / this.ppf, q.fps) * PPS : c.in * PPS + i * per;
          let v = 0;
          for (let k = 0, e = Math.max(1, Math.ceil(per * 3)), s = Math.max(1, e >> 4); k < e; k += s)
            v = Math.max(v, P.d[Math.floor(t0) + k] || 0);
          const lt = i / this.ppf / q.fps;
          let G = c.k?.vol?.length || c.k?.dk?.length ? 10 ** (M.volAt(c, lt) / 20) : g;
          if (lt < fi) G *= lt / fi;
          if (lt > D - fo) G *= (D - lt) / fo;
          const hh = Math.max(0.8, Math.min(1, Math.sqrt((v / 255) * G)) * A2);
          x.beginPath();
          x.roundRect(a + i, mid - hh, 2, hh * 2, 1);
          x.fill();
        }
      }
    }
    const tag = [
        c.reverse && 'Reversed',
        c.k?.sp?.length ? 'Ramp' : sp !== 1 && sp.toFixed(2).replace(/0$/, '') + '×',
        c.hold != null && 'Freeze',
        c.stab?.on && 'Steady',
      ]
        .filter(Boolean)
        .join(' · '),
      name = r.main
        ? tag
        : (off ? 'Offline · ' : '') +
          (c.type === 'title' ? (c.text?.text || c.name).split('\n')[0] : c.name) +
          (tag ? ' · ' + tag : '');
    x.font = '600 11px ' + F;
    x.textBaseline = 'middle';
    if (name && W > 26) {
      const tx = Math.max(a, 0) + 7,
        ty = vid && !r.main ? y + H / 2 : y + 9;
      if (r.main || (c.type === 'av' && vid)) {
        const tw = Math.min(W - 6, x.measureText(name).width + 10);
        x.fillStyle = '#000000a0';
        x.beginPath();
        x.roundRect(tx - 4, ty - 8, tw, 16, 4);
        x.fill();
      }
      x.fillStyle = '#fff';
      x.fillText(name, tx, ty + 0.5);
    }
    const ks = new Set(
      Object.values(c.k || {})
        .flat()
        .filter(Boolean)
        .map(k => k.t),
    );
    if (sel)
      for (const t of ks) {
        const X = a + t * q.fps * this.ppf;
        x.fillStyle = Math.abs(c.s + t * q.fps - S.f) < 1 ? '#ff5a3c' : '#fff';
        x.save();
        x.translate(X, y + H - 9);
        x.rotate(Math.PI / 4);
        x.fillRect(-4, -4, 8, 8);
        x.restore();
      }
    x.restore();
    if (sel) {
      x.strokeStyle = '#fff';
      x.lineWidth = 2;
      x.strokeRect(a, y + 1, W, H - 2);
      for (const [X, s] of [
        [a - HANDLE + 1, 1],
        [a + W - 1, 0],
      ]) {
        x.fillStyle = '#fff';
        x.beginPath();
        x.roundRect(X, y, HANDLE, H, s ? [7, 0, 0, 7] : [0, 7, 7, 0]);
        x.fill();
        x.fillStyle = '#161617';
        x.beginPath();
        x.roundRect(X + HANDLE / 2 - 1, y + H / 2 - 8, 2, 16, 1);
        x.fill();
      }
      if (W > 54) {
        const t = (c.d / q.fps).toFixed(1) + 's',
          tw = x.measureText(t).width + 10;
        x.fillStyle = '#000000a0';
        x.beginPath();
        x.roundRect(a + W - tw - 4, y + 4, tw, 15, 4);
        x.fill();
        x.fillStyle = '#fff';
        x.fillText(t, a + W - tw + 1, y + 12);
      }
    }
    if (this.fl?.ids.has(c.id)) {
      x.globalAlpha = Math.max(0, 1 - (performance.now() - this.fl.t) / 700) * 0.6;
      x.fillStyle = '#fff';
      x.fillRect(a, y, W, H);
      x.globalAlpha = 1;
    }
  }
  trans() {}
}
