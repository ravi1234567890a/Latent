// The timeline: drawing and pointer editing on one canvas.
import * as M from './model.js';
import * as E from './edit-ops.js';
import { $, touch, mobile, menu, toast } from './ui.js';
import { strip, makeStrip, getPeaks, makePeaks, PPS, missing } from './media.js';
import { fontSet } from './text.js';
const { end, clamp } = M;
const RULER = 28,
  CAPH = 24;
export class Timeline {
  constructor(A) {
    this.A = A;
    this.cv = $('#tlc');
    this.x = this.cv.getContext('2d');
    this.ppf = 3;
    this.sx = 0;
    this.sy = 0;
    this.ptr = new Map();
    this.ghost = null;
    new ResizeObserver(() => this.size()).observe(this.cv.parentElement);
    const c = this.cv;
    c.onpointerdown = e => this.down(e);
    c.onpointermove = e => this.move(e);
    c.onpointerup = c.onpointercancel = e => this.up(e);
    c.onwheel = e => this.wheel(e);
    c.addEventListener('wheel', e => e.preventDefault(), { passive: false });
    c.oncontextmenu = e => {
      e.preventDefault();
      if (!touch()) this.ctx(e);
    };
    c.ondblclick = e => this.dbl(e);
    c.ondragover = e => {
      if (!A.drag && !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      const p = this.pt(e);
      this.ghost = { f: this.snap(Math.max(0, this.f(p.x)), new Set()), tr: this.trackAt(p.y), d: A.dragLen?.() || 60 };
      this.draw();
    };
    c.ondragleave = () => {
      this.ghost = null;
      this.draw();
    };
    c.ondrop = e => {
      e.preventDefault();
      const g = this.ghost;
      this.ghost = null;
      if (g) A.dropOn(g, e, this.hit(this.pt(e)));
      this.draw();
    };
  }
  get hw() {
    return mobile() ? 62 : 132;
  }
  size() {
    const r = this.cv.parentElement.getBoundingClientRect(),
      d = devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    this.cv.width = Math.round(r.width * d);
    this.cv.height = Math.round(r.height * d);
    this.cv.style.width = r.width + 'px';
    this.cv.style.height = r.height + 'px';
    this.x.setTransform(d, 0, 0, d, 0, 0);
    if (this.wantFit && this.w) {
      this.wantFit = false;
      this.fit();
    }
    this.draw();
  }
  X(f) {
    return this.hw + f * this.ppf - this.sx;
  }
  f(x) {
    return Math.round((x - this.hw + this.sx) / this.ppf);
  }
  rows() {
    // tracks top to bottom: highest video first, then audio
    const q = this.A.q,
      th = t => t.h || (mobile() ? 44 : t.kind === 'video' ? 50 : 46);
    let y = RULER + (q.caps.items.length ? CAPH : 0) - this.sy;
    const out = [];
    for (const t of [...M.videoTracks(q)].reverse().concat(M.audioTracks(q))) {
      const H = th(t);
      if (t.kind === 'audio' && out.length && out[out.length - 1].t.kind === 'video') y += 5;
      out.push({ t, y, h: H });
      y += H + 1;
    }
    this.total = y + this.sy;
    return out;
  }
  trackAt(y) {
    const R = this.rows();
    return (R.find(r => y >= r.y && y < r.y + r.h + 1) || (y < R[0].y ? R[0] : R[R.length - 1])).t.id;
  }
  pt(e) {
    const r = this.cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  snap(f, except, d = 0) {
    this.snapF = null;
    if (!this.A.S.snap) return f;
    const lim = (touch() ? 12 : 8) / this.ppf;
    let best = lim,
      r = f;
    for (const s of (this.pts ??= M.snapPoints(this.A.q, f, except, this.A.S.f)))
      for (const o of d ? [0, d] : [0]) {
        const k = Math.abs(f + o - s);
        if (k < best) {
          best = k;
          r = s - o;
          this.snapF = s;
        }
      }
    return r;
  }
  hit(p) {
    const q = this.A.q;
    if (p.x < this.hw) {
      const r = this.rows().find(r => p.y >= r.y && p.y < r.y + r.h);
      return { z: 'head', r, x: p.x, y: p.y };
    }
    if (p.y < RULER) return { z: 'ruler' };
    if (q.caps.items.length && p.y < RULER + CAPH) {
      const t = (p.x - this.hw + this.sx) / this.ppf / q.fps,
        m = 7 / this.ppf / q.fps,
        i = q.caps.items.find(i => t >= i.s - m && t <= i.e + m);
      return { z: 'cap', i, edge: i && (t < i.s + m ? 'start' : t > i.e - m ? 'end' : null) };
    }
    const row = this.rows().find(r => p.y >= r.y && p.y < r.y + r.h);
    if (!row) return { z: 'none' };
    const E = touch() ? 15 : 7;
    let best = null;
    for (const c of M.clipsOn(q, row.t.id)) {
      const a = this.X(c.s),
        b = this.X(end(c));
      if (p.x < a - E / 2 || p.x > b + E / 2) continue;
      const T = c.tin;
      if (T) {
        const both = M.prevClip(q, c),
          s = both ? c.s - Math.floor(T.d / 2) : c.s;
        if (p.x >= this.X(s) && p.x <= this.X(s + T.d) && p.y > row.y + row.h - 17)
          return { z: 'trans', c, side: 'tin', row };
      }
      if (c.tout && p.x >= this.X(end(c) - c.tout.d) && p.x <= b && p.y > row.y + row.h - 17)
        return { z: 'trans', c, side: 'tout', row };
      const e = Math.min(E, (b - a) / 3),
        sel = this.A.S.sel.has(c.id);
      let edge = null;
      if (!touch() || sel) {
        if (p.x < a + e) edge = 'start';
        else if (p.x > b - e) edge = 'end';
      }
      const h = { z: 'clip', c, edge, row };
      if (p.x >= a && p.x <= b) best = h;
      else best ??= h;
    }
    return best || { z: 'empty', row };
  }
  cursor(h) {
    const t = this.A.S.tool;
    return h.z === 'ruler'
      ? 'col-resize'
      : h.z === 'clip'
        ? t === 'razor'
          ? 'crosshair'
          : h.edge && t !== 'slip' && t !== 'slide'
            ? 'ew-resize'
            : t === 'hand'
              ? 'grab'
              : 'default'
        : h.z === 'trans'
          ? 'ew-resize'
          : 'default';
  }

  down(e) {
    const A = this.A,
      S = A.S,
      p = this.pt(e);
    this.cv.focus({ preventScroll: true });
    this.ptr.set(e.pointerId, p);
    this.cv.setPointerCapture(e.pointerId);
    if (this.ptr.size === 2) {
      this.cancel();
      const [a, b] = [...this.ptr.values()];
      this.pinch = {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        ppf: this.ppf,
        f: ((a.x + b.x) / 2 - this.hw + this.sx) / this.ppf,
      };
      return;
    }
    if (e.button === 1 || S.tool === 'hand') {
      this.dr = { k: 'pan', p, sx: this.sx, sy: this.sy };
      return;
    }
    if (e.button === 2) return;
    const h = this.hit(p),
      q = A.q;
    this.pts = null;
    this.h0 = h;
    const mod = e.shiftKey || e.metaKey || e.ctrlKey;
    const base = () => ({ p, q: JSON.stringify(q), before: A.view(), moved: false, alt: e.altKey });
    if (h.z === 'ruler') {
      const m = q.markers.find(m => p.y > 13 && Math.abs(this.X(m.f) - p.x) < 7);
      if (m) {
        this.dr = { ...base(), k: 'mark', id: m.id };
        return;
      }
      A.pause();
      this.dr = { k: 'scrub' };
      A.seek(clamp(this.f(p.x), 0, 1e9));
      return;
    }
    if (h.z === 'head') return this.head(h, e);
    if (h.z === 'cap') {
      if (h.i) {
        A.seek(Math.round((h.i.s + 0.01) * q.fps));
        this.dr = { ...base(), k: 'cap', id: h.i.id, edge: h.edge };
      }
      return;
    }
    if (S.tool === 'zoom') return this.zoomAt(p.x, e.altKey ? 0.6 : 1.6);
    if (h.z === 'trans') {
      A.select([h.c.id]);
      this.dr = { ...base(), k: 'trans', id: h.c.id, side: h.side, d0: h.c[h.side].d };
      return;
    }
    if (h.z !== 'clip') {
      if (S.tool === 'trackf' || S.tool === 'trackb') {
        const f = this.f(p.x);
        A.select(
          q.clips
            .filter(c => (S.tool === 'trackf' ? end(c) > f : c.s < f) && (!mod || c.tr === h.row?.t.id))
            .map(c => c.id),
        );
        return;
      }
      if (e.pointerType === 'touch') {
        this.dr = { k: 'pan', p, sx: this.sx, sy: this.sy, tap: true };
      } else {
        if (!mod) A.select([]);
        this.dr = { k: 'box', p, q: p, keep: new Set(S.sel) };
      }
      return;
    }
    const c = h.c,
      lk = h.row.t.lock,
      eds = S.edits;
    if (h.edge && e.shiftKey && !lk && A.pickEdit && ['select', 'ripple', 'roll'].includes(S.tool)) {
      A.pickEdit(c.id, h.edge, true);
      return;
    }
    if (S.tool === 'razor') {
      const f = this.snap(this.f(p.x), new Set([c.id]));
      if (!lk)
        A.edit('Razor', () => {
          M.split(
            q,
            e.altKey
              ? [c.id]
              : M.linked(
                  q,
                  e.shiftKey ? new Set(q.clips.filter(o => o.s < f && end(o) > f).map(o => o.id)) : new Set([c.id]),
                ),
            f,
          );
        });
      return;
    }
    if (S.tool === 'trackf' || S.tool === 'trackb') {
      const f = this.f(p.x);
      A.select(
        q.clips.filter(o => (S.tool === 'trackf' ? end(o) > f : o.s < f) && (!mod || o.tr === c.tr)).map(o => o.id),
      );
      this.dr = { ...base(), k: 'move', ids: new Set(S.sel), c: c.id };
      return;
    }
    if (e.pointerType === 'touch' && !S.sel.has(c.id)) {
      this.dr = { k: 'pan', p, sx: this.sx, sy: this.sy, tap: true, c };
      this.hold = setTimeout(() => {
        if (this.dr?.tap && !this.dr.moved) {
          A.select([...M.linked(q, new Set([c.id]))]);
          navigator.vibrate?.(12);
          this.dr = { ...base(), k: 'move', ids: new Set(S.sel), c: c.id };
        }
      }, 330);
      return;
    }
    const L = e.altKey ? new Set([c.id]) : M.linked(q, new Set([c.id]));
    if (mod) {
      const s = new Set(S.sel);
      if (s.has(c.id)) for (const i of L) s.delete(i);
      else for (const i of L) s.add(i);
      A.select([...s]);
      if (!s.has(c.id)) return;
    } else if (!S.sel.has(c.id) || e.altKey) A.select([...L]);
    if (lk) return;
    if (h.edge && eds?.some(o => o.id === c.id && o.edge === h.edge)) S.edits = eds;
    let k = 'move';
    if (S.tool === 'slip') k = 'slip';
    else if (S.tool === 'slide') k = 'slide';
    else if (h.edge)
      k = { ripple: 'ripple', roll: 'roll', rate: 'rate' }[S.tool] || (e.ctrlKey || e.metaKey ? 'ripple' : 'trim');
    this.dr = {
      ...base(),
      k,
      ids: e.altKey ? new Set([c.id]) : new Set(S.sel),
      c: c.id,
      edge: h.edge,
      was: S.sel.size,
    };
    if (k !== 'move') A.pause();
  }
  cancel() {
    clearTimeout(this.hold);
    if (this.dr?.q && this.dr.moved && this.dr.k !== 'box') {
      this.A.setQ(JSON.parse(this.dr.q));
      this.A.refresh();
    }
    this.dr = null;
    this.snapF = null;
  }
  move(e) {
    const p = this.pt(e),
      A = this.A;
    if (!this.ptr.has(e.pointerId)) {
      this.cv.style.cursor = this.cursor(this.hit(p));
      return;
    }
    this.ptr.set(e.pointerId, p);
    if (this.pinch && this.ptr.size === 2) {
      const [a, b] = [...this.ptr.values()],
        z = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d;
      this.ppf = clamp(this.pinch.ppf * z, 0.02, 40);
      this.sx = Math.max(0, this.pinch.f * this.ppf - ((a.x + b.x) / 2 - this.hw));
      return this.draw();
    }
    const D = this.dr;
    if (!D) return;
    if (D.k === 'scrub') {
      A.seek(clamp(this.f(p.x), 0, 1e9), true);
      if (p.x > this.w - 20) this.sx += 12;
      if (p.x < this.hw + 14) this.sx = Math.max(0, this.sx - 12);
      return;
    }
    const dx = p.x - D.p.x,
      dy = p.y - D.p.y;
    if (!D.moved && Math.hypot(dx, dy) < (touch() ? 7 : 3)) return;
    if (D.tap) clearTimeout(this.hold);
    D.moved = true;
    if (D.k === 'pan') {
      this.sx = Math.max(0, D.sx - dx);
      this.sy = clamp(D.sy - dy, 0, Math.max(0, this.total - this.h + 30));
      return this.draw();
    }
    if (D.k === 'box') {
      D.q = p;
      const [x0, x1] = [D.p.x, p.x].sort((a, b) => a - b),
        [y0, y1] = [D.p.y, p.y].sort((a, b) => a - b),
        s = new Set(D.keep);
      for (const r of this.rows())
        if (r.y < y1 && r.y + r.h > y0)
          for (const c of M.clipsOn(A.q, r.t.id))
            if (this.X(c.s) < x1 && this.X(end(c)) > x0) for (const i of M.linked(A.q, new Set([c.id]))) s.add(i);
      A.select([...s]);
      return this.draw();
    }
    if (D.k === 'fader') {
      D.t.vol = clamp(Math.round((D.v0 - dy * 0.3) * 2) / 2, -60, 12);
      A.live();
      return this.draw();
    }
    const q = JSON.parse(D.q),
      df = Math.round(dx / this.ppf),
      g = id => q.clips.find(c => c.id === id),
      c = g(D.c),
      media = id => A.p.media.find(m => m.id === id);
    let tip = '';
    this.pts =
      this.pts ||
      M.snapPoints(
        q,
        0,
        D.k === 'move'
          ? D.ids
          : new Set([D.c, ...(c?.link ? q.clips.filter(o => o.link === c.link).map(o => o.id) : [])]),
        A.S.f,
      );
    const sg = n => (n > 0 ? '+' : n < 0 ? '−' : '') + M.tc(Math.abs(n), q.fps).slice(3);
    const pair = [...(D.alt || !c ? [] : M.linked(q, new Set([c.id])))]
        .map(g)
        .filter(o => o && o !== c && o.s === c.s && o.d === c.d && M.unlocked(q, o)),
      set = c ? [c, ...pair] : [];
    if (D.k === 'mark') {
      const m = q.markers.find(m => m.id === D.id);
      this.pts = this.pts.filter(f => f !== m.f);
      m.f = Math.max(0, this.snap(m.f + df, new Set()));
      tip = M.tc(m.f, q.fps);
    } else if (D.k === 'cap') {
      const i = q.caps.items.find(i => i.id === D.id),
        d = dx / this.ppf / q.fps,
        sh = (o, d) => {
          o.s += d;
          o.e += d;
        };
      if (!D.edge) {
        const k = Math.max(-i.s, d);
        sh(i, k);
        for (const w of i.words || []) sh(w, k);
      } else if (D.edge === 'start') i.s = clamp(i.s + d, 0, i.e - 0.1);
      else i.e = Math.max(i.s + 0.1, i.e + d);
    } else if (D.k === 'trans') {
      const T = g(D.id)[D.side];
      T.d = clamp(D.d0 + df * (D.side === 'tout' ? -1 : M.prevClip(q, g(D.id)) ? 2 : 1), 2, Math.max(2, g(D.id).d));
      tip = T.d + ' frames';
    } else if (D.k === 'move') {
      let ids = D.ids;
      if (D.alt) {
        D.nid ??= Object.fromEntries([...ids].map(i => [i, M.uid()]));
        D.nl ??= {};
        for (const i of ids) {
          const o = structuredClone(g(i));
          o.id = D.nid[i];
          if (o.link) o.link = D.nl[o.link] ??= M.uid();
          q.clips.push(o);
        }
        ids = new Set(Object.values(D.nid));
      }
      const cs = [...ids].map(g).filter(o => o && !M.track(q, o.tr).lock);
      if (!cs.length) return;
      const s0 = Math.min(...cs.map(o => o.s)),
        e0 = Math.max(...cs.map(end)),
        to = Math.max(0, this.snap(s0 + df, ids, e0 - s0)),
        d = to - s0,
        kind = M.track(q, c.tr).kind,
        R = this.rows();
      let list = q.tracks.filter(t => t.kind === kind);
      const a = list.findIndex(t => t.id === c.tr),
        b = list.findIndex(t => t.id === this.trackAt(p.y));
      let dt = b >= 0 ? b - a : 0;
      if (kind === 'video' && a === list.length - 1 && p.y < R[0].y - 10 && p.y > 4) {
        M.addTrack(q, 'video');
        dt = 1;
      }
      for (const o of cs) {
        const k = M.track(q, o.tr).kind,
          l = q.tracks.filter(t => t.kind === k),
          i = l.findIndex(t => t.id === o.tr),
          n = clamp(i + (k === kind ? dt : 0), 0, l.length - 1);
        o._t = l[n].lock ? o.tr : l[n].id;
      }
      if (e.ctrlKey || e.metaKey) {
        const mv = new Set(cs),
          hold = [...cs];
        q.clips = q.clips.filter(o => !mv.has(o));
        M.insertGap(q, to, e0 - s0);
        for (const o of hold) {
          o.s += d;
          o.tr = o._t;
          delete o._t;
          q.clips.push(o);
        }
      } else {
        for (const o of cs) {
          o.s += d;
          o.tr = o._t;
          delete o._t;
        }
        for (const o of cs) M.overwriteRegion(q, o.tr, o.s, end(o), ids);
      }
      tip = sg(d);
    } else if (D.k === 'slip') {
      E.slip(q, c, df, media, D.alt);
      tip = 'Source ' + M.tc(c.in * q.fps, q.fps);
      A.slipView = c.id;
    } else if (D.k === 'slide') tip = sg(E.slide(q, c, df, media, D.alt));
    else if (D.k === 'rate') {
      const sp0 = c.p?.sp ?? 1,
        d = Math.max(1, D.edge === 'end' ? this.snap(end(c) + df, new Set(set.map(o => o.id))) - c.s : c.d - df),
        sp = clamp((sp0 * c.d) / d, 0.05, 20),
        e1 = end(c);
      for (const o of set) {
        (o.p ??= {}).sp = +sp.toFixed(4);
        if (o.k) delete o.k.sp;
        o.d = d;
        if (D.edge === 'start') o.s = Math.max(0, e1 - d);
        M.overwriteRegion(q, o.tr, o.s, end(o), new Set([o.id]));
      }
      tip = Math.round(sp * 100) + '%';
    } else {
      const st = D.edge === 'start',
        ids = new Set([c, ...M.mates(q, c)].map(o => o.id)),
        eds = A.S.edits || [],
        d = E.trim(q, c, D.edge, this.snap((st ? c.s : end(c)) + df, ids) - (st ? c.s : end(c)), D.k, media, D.alt);
      if (eds.some(o => o.id === c.id && o.edge === D.edge))
        // several edit points picked: they all move
        for (const o of eds) if (!ids.has(o.id) && g(o.id)) E.trim(q, g(o.id), o.edge, d, D.k, media, D.alt);
      tip = sg(d);
      D.look = st ? c.s : end(c) - 1;
    }
    this.tip = { ...p, t: tip };
    A.setQ(q);
    A.peekAt(D.look);
    this.draw();
  }
  up(e) {
    clearTimeout(this.hold);
    this.ptr.delete(e.pointerId);
    if (this.pinch) {
      if (!this.ptr.size) this.pinch = null;
      return;
    }
    const D = this.dr,
      A = this.A;
    this.dr = null;
    this.tip = null;
    this.snapF = null;
    this.pts = null;
    A.slipView = null;
    if (!D) return this.draw();
    if (D.k === 'pan' && D.tap && !D.moved) {
      if (D.c) A.select([...M.linked(A.q, new Set([D.c.id]))]);
      else {
        A.select([]);
        A.seek(Math.max(0, this.f(D.p.x)));
      }
    } else if (D.k === 'scrub') A.seekDone?.();
    else if (D.k === 'fader') {
      if (D.moved) A.commit('Track volume', D.before);
    } else if (D.q && D.k !== 'box') {
      if (D.nid && D.moved) A.S.sel = new Set(Object.values(D.nid));
      if (D.moved)
        A.commit(
          {
            move: 'Move clip',
            slip: 'Slip',
            slide: 'Slide',
            rate: 'Rate stretch',
            ripple: 'Ripple trim',
            roll: 'Rolling edit',
            trim: 'Trim',
            trans: 'Transition length',
            cap: 'Move caption',
            mark: 'Move marker',
          }[D.k],
          D.before,
        );
      else if (D.k === 'mark') A.seek(A.q.markers.find(m => m.id === D.id).f);
      else if (D.edge && ['trim', 'ripple', 'roll'].includes(D.k)) A.pickEdit?.(D.c, D.edge);
      else if (D.k === 'move' && D.was > 1 && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        A.select([...M.linked(A.q, new Set([D.c]))]);
      }
    }
    this.draw();
  }
  head(h, e) {
    const A = this.A,
      r = h.r;
    if (!r) return;
    const t = r.t,
      W = this.hw,
      n = mobile() ? 1 : 3,
      i = Math.floor((W - h.x) / 24),
      toggle = (k, l) =>
        A.edit(l, () => {
          t[k] = !t[k];
        });
    if (e.button === 2) return;
    if (mobile()) {
      if (h.x > W - 30) return t.kind === 'video' ? toggle('hide', 'Track visibility') : toggle('mute', 'Mute track');
      return this.trackMenu(t, e);
    }
    if (i < n) {
      const k = t.kind === 'video' ? ['hide', 'lock', null][i] : ['mute', 'solo', 'lock'][i];
      if (k)
        return toggle(k, { hide: 'Track visibility', lock: 'Lock track', mute: 'Mute track', solo: 'Solo track' }[k]);
    }
    if (h.x < 30) {
      A.S[t.kind === 'video' ? 'tv' : 'ta'] = t.id;
      return this.draw();
    }
    if (t.kind === 'audio') this.dr = { k: 'fader', t, v0: t.vol || 0, p: { x: h.x, y: h.y }, before: A.view() };
  }
  trackMenu(t, e) {
    const A = this.A,
      q = A.q,
      same = q.tracks.filter(x => x.kind === t.kind);
    menu(e.clientX, e.clientY, [
      [
        'Use as target track',
        () => {
          A.S[t.kind === 'video' ? 'tv' : 'ta'] = t.id;
          this.draw();
        },
      ],
      [
        t.lock ? 'Unlock track' : 'Lock track',
        () =>
          A.edit('Lock track', () => {
            t.lock = !t.lock;
          }),
      ],
      t.kind === 'audio'
        ? [
            t.solo ? 'Unsolo track' : 'Solo track',
            () =>
              A.edit('Solo track', () => {
                t.solo = !t.solo;
              }),
          ]
        : null,
      [
        t.nosync ? 'Turn on sync lock' : 'Turn off sync lock',
        () =>
          A.edit('Sync lock', () => {
            t.nosync = !t.nosync;
          }),
      ],
      ['Rename track', () => A.renameTrack(t)],
      [
        (t.h || 0) > 60 ? 'Normal height' : 'Taller',
        () =>
          A.edit('Track height', () => {
            t.h = (t.h || 0) > 60 ? undefined : 84;
          }),
      ],
      '-',
      [
        'Add video track',
        () =>
          A.edit('Add track', () => {
            M.addTrack(q, 'video');
          }),
      ],
      [
        'Add audio track',
        () =>
          A.edit('Add track', () => {
            M.addTrack(q, 'audio');
          }),
      ],
      [
        'Delete track',
        () =>
          A.edit('Delete track', () => {
            q.tracks.splice(q.tracks.indexOf(t), 1);
            q.clips = q.clips.filter(c => c.tr !== t.id);
          }),
        '',
        { disabled: same.length < 2 },
      ],
    ]);
  }
  // extra lines for the clip menu: put picture and sound back in step
  clipItems(c) {
    const A = this.A,
      n = E.syncOffset(A.q, c),
      marks = A.clipMarkItems?.(c) || [];
    if (!n) return marks;
    const fix = slip =>
      A.edit(slip ? 'Slip into sync' : 'Move into sync', () => {
        const k = A.q.clips.find(o => o.id === c.id);
        if (!E.resync(A.q, k, slip, id => A.p.media.find(m => m.id === id)))
          toast(
            slip ? 'There is not enough media to slip this clip into sync.' : 'There is no room to move this clip.',
          );
      });
    return [['Move into sync', () => fix(false)], ['Slip into sync', () => fix(true)], ...marks];
  }
  ctx(e) {
    const h = this.hit(this.pt(e));
    if (h.z === 'head' && h.r) return this.trackMenu(h.r.t, e);
    this.A.context(h, e, this.f(this.pt(e).x));
  }
  dbl(e) {
    const h = this.hit(this.pt(e));
    if (h.z === 'clip') this.A.openClip(h.c);
    else if (h.z === 'ruler') this.fit();
  }
  wheel(e) {
    const p = this.pt(e);
    if (e.ctrlKey || e.metaKey || e.altKey) return this.zoomAt(p.x, Math.exp(-e.deltaY * 0.003));
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) this.sx = Math.max(0, this.sx + (e.deltaX || e.deltaY));
    else if (this.total > this.h + 4 && p.x < this.hw)
      this.sy = clamp(this.sy + e.deltaY, 0, Math.max(0, this.total - this.h + 30));
    else if (this.total > this.h + 4 && !e.shiftKey && p.y > RULER)
      this.sy = clamp(this.sy + e.deltaY, 0, Math.max(0, this.total - this.h + 30));
    else this.sx = Math.max(0, this.sx + e.deltaY);
    this.draw();
  }
  zoomAt(x, k) {
    const f = (x - this.hw + this.sx) / this.ppf;
    this.ppf = clamp(this.ppf * k, 0.02, 40);
    this.sx = Math.max(0, f * this.ppf - (x - this.hw));
    this.draw();
  }
  zoom(k) {
    this.zoomAt(clamp(this.X(this.A.S.f), this.hw, this.w), k);
  }
  fit() {
    if (!this.w) {
      this.wantFit = true;
      return;
    }
    const n = M.seqEnd(this.A.q) || 300;
    this.ppf = clamp((this.w - this.hw - 24) / n, 0.02, 40);
    this.sx = 0;
    this.draw();
  }
  follow() {
    const x = this.X(this.A.S.f);
    if (x > this.w - 30 || x < this.hw) {
      this.sx = Math.max(0, this.A.S.f * this.ppf - (this.w - this.hw) * 0.1);
    }
    this.draw();
  }
  flash(ids) {
    this.fl = { ids: new Set(ids), t: performance.now() };
    const me = this.fl,
      go = () => {
        if (this.fl !== me) return;
        this.draw();
        if (performance.now() - me.t < 700) requestAnimationFrame(go);
        else {
          this.fl = null;
          this.draw();
        }
      };
    go();
  }
  draw() {
    if (this.rq) return;
    this.rq = requestAnimationFrame(() => {
      this.rq = 0;
      this.paint();
    });
  }
  paint() {
    const { x, w, h, A } = this,
      S = A.S,
      q = A.q;
    if (!w || !q) return;
    const hw = this.hw,
      F = '"Geist Variable",Geist,sans-serif';
    x.fillStyle = '#1b1b1c';
    x.fillRect(0, 0, w, h);
    const R = this.rows(),
      E = M.seqEnd(q);
    x.save();
    x.beginPath();
    x.rect(hw, 0, w - hw, h);
    x.clip();
    for (const r of R) {
      x.fillStyle = r.t.lock ? '#19191a' : '#202021';
      x.fillRect(hw, r.y, w - hw, r.h);
      if (r.t.lock) {
        x.strokeStyle = '#2b2b2d';
        x.lineWidth = 1;
        x.beginPath();
        for (let i = hw - r.h; i < w; i += 9) {
          x.moveTo(i, r.y + r.h);
          x.lineTo(i + r.h, r.y);
        }
        x.save();
        x.beginPath();
        x.rect(hw, r.y, w - hw, r.h);
        x.clip();
        x.beginPath();
        for (let i = hw - r.h; i < w; i += 9) {
          x.moveTo(i, r.y + r.h);
          x.lineTo(i + r.h, r.y);
        }
        x.stroke();
        x.restore();
      }
    }
    if (S.in != null || S.out != null) {
      const a = this.X(S.in ?? 0),
        b = this.X(S.out ?? E);
      x.fillStyle = '#ffffff0d';
      x.fillRect(a, RULER, b - a, h);
    }
    for (const r of R) for (const c of M.clipsOn(q, r.t.id)) this.clip(c, r, q, S);
    for (const r of R) for (const c of M.clipsOn(q, r.t.id)) this.trans(c, r, q);
    for (const o of S.edits || []) {
      const c = q.clips.find(c => c.id === o.id),
        r = c && R.find(r => r.t.id === c.tr);
      if (!r) continue;
      const st = o.edge === 'start',
        X = this.X(st ? c.s : end(c)),
        i = st ? 1 : -1;
      x.strokeStyle = '#ffd98a';
      x.lineWidth = 3;
      x.beginPath();
      x.moveTo(X + 8 * i, r.y + 2);
      x.lineTo(X + 1.5 * i, r.y + 2);
      x.lineTo(X + 1.5 * i, r.y + r.h - 2);
      x.lineTo(X + 8 * i, r.y + r.h - 2);
      x.stroke();
    }
    if (q.caps.items.length) {
      const y = RULER;
      x.fillStyle = '#1b1b1c';
      x.fillRect(hw, y, w - hw, CAPH);
      x.font = '11px ' + F;
      x.textBaseline = 'middle';
      for (const i of q.caps.items) {
        const a = this.X(i.s * q.fps),
          b = this.X(i.e * q.fps);
        if (b < hw || a > w) continue;
        const on = S.f >= i.s * q.fps && S.f < i.e * q.fps;
        x.fillStyle = q.caps.on === false ? '#2a2a2c' : on ? '#d9d9db' : '#4a4a4d';
        x.beginPath();
        x.roundRect(a, y + 3, Math.max(2, b - a - 1), CAPH - 6, 3);
        x.fill();
        if (b - a > 22) {
          x.save();
          x.beginPath();
          x.rect(a, y, b - a - 4, CAPH);
          x.clip();
          x.fillStyle = on ? '#161617' : '#ededee';
          x.fillText(i.text, a + 5, y + CAPH / 2 + 0.5);
          x.restore();
        }
      }
    }
    const g = this.ghost;
    if (g) {
      const r = R.find(r => r.t.id === g.tr);
      x.fillStyle = '#ededee40';
      x.fillRect(this.X(g.f), r.y, Math.max(6, g.d * this.ppf), r.h);
    }
    // ruler
    x.fillStyle = '#242425';
    x.fillRect(hw, 0, w - hw, RULER);
    if (S.in != null || S.out != null) {
      x.fillStyle = '#5a5a5e';
      const a = this.X(S.in ?? 0),
        b = this.X(S.out ?? E);
      x.fillRect(a, RULER - 5, b - a, 5);
    }
    const nom = Math.round(q.fps),
      st = [
        1,
        2,
        5,
        10,
        nom / 2,
        nom,
        nom * 2,
        nom * 5,
        nom * 10,
        nom * 30,
        nom * 60,
        nom * 120,
        nom * 300,
        nom * 600,
        nom * 1800,
        nom * 3600,
      ].filter(s => s === Math.round(s)),
      big = st.find(s => s * this.ppf > 92) || nom * 7200,
      sm = big / (big % 5 === 0 ? 5 : big % 4 === 0 ? 4 : 2);
    x.strokeStyle = '#5c5c60';
    x.fillStyle = '#a5a5a9';
    x.font = '11px ' + F;
    x.textBaseline = 'alphabetic';
    x.lineWidth = 1;
    x.beginPath();
    for (let f = Math.floor(this.sx / this.ppf / sm) * sm; this.X(f) < w; f += sm) {
      const X = Math.round(this.X(f)) + 0.5,
        b = Math.abs(f / big - Math.round(f / big)) < 1e-6;
      x.moveTo(X, RULER);
      x.lineTo(X, RULER - (b ? 10 : 5));
      if (b) x.fillText(M.tc(f, q.fps).replace(/^00[:;]/, ''), X + 4, 13);
    }
    x.stroke();
    for (const m of q.markers) {
      const X = this.X(m.f);
      x.fillStyle = m.color || '#ffc24a';
      if (m.d) {
        x.globalAlpha = 0.45;
        x.fillRect(X, 15, m.d * this.ppf, 6);
        x.globalAlpha = 1;
      }
      x.beginPath();
      x.moveTo(X - 5, 15);
      x.lineTo(X + 5, 15);
      x.lineTo(X + 5, 21);
      x.lineTo(X, 27);
      x.lineTo(X - 5, 21);
      x.fill();
      x.globalAlpha = 0.25;
      x.fillRect(X - 0.5, RULER, 1, h);
      x.globalAlpha = 1;
    }
    if (this.dr?.k === 'box' && this.dr.moved) {
      const a = this.dr.p,
        b = this.dr.q;
      x.strokeStyle = '#ededee';
      x.fillStyle = '#ffffff14';
      x.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      x.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
    }
    if (this.snapF != null) {
      x.strokeStyle = '#ededee';
      x.setLineDash([3, 3]);
      x.beginPath();
      x.moveTo(this.X(this.snapF) + 0.5, RULER);
      x.lineTo(this.X(this.snapF) + 0.5, h);
      x.stroke();
      x.setLineDash([]);
    }
    const px = Math.round(this.X(S.f)) + 0.5;
    x.strokeStyle = '#ff5a3c';
    x.fillStyle = '#ff5a3c';
    x.lineWidth = 1.5;
    x.beginPath();
    x.moveTo(px, 8);
    x.lineTo(px, h);
    x.stroke();
    x.beginPath();
    x.moveTo(px - 6, 2);
    x.lineTo(px + 6, 2);
    x.lineTo(px + 6, 11);
    x.lineTo(px, 18);
    x.lineTo(px - 6, 11);
    x.fill();
    x.restore();
    // headers
    x.fillStyle = '#242425';
    x.fillRect(0, 0, hw, h);
    x.fillStyle = '#3b3b3e';
    x.fillRect(hw - 1, 0, 1, h);
    x.textBaseline = 'middle';
    if (q.caps.items.length) {
      x.font = '12px ' + F;
      x.fillStyle = '#a5a5a9';
      x.fillText(mobile() ? 'CC' : 'Captions', 10, RULER + CAPH / 2);
    }
    x.save();
    x.beginPath();
    x.rect(0, RULER + (q.caps.items.length ? CAPH : 0), hw - 1, h);
    x.clip();
    for (const r of R) {
      const t = r.t,
        cy = r.y + Math.min(r.h, 50) / 2,
        tg = t.id === (t.kind === 'video' ? S.tv : S.ta);
      x.fillStyle = '#3b3b3e';
      x.fillRect(0, r.y + r.h, hw, 1);
      if (tg) {
        x.fillStyle = '#4a4a4d';
        x.beginPath();
        x.roundRect(5, cy - 10, 26, 20, 4);
        x.fill();
      }
      x.font = '600 12px ' + F;
      x.fillStyle = t.hide || t.mute ? '#6d6d71' : '#ededee';
      x.textAlign = 'center';
      x.fillText(t.name.length > 4 ? t.name.slice(0, 3) + '…' : t.name, 18, cy + 0.5);
      const ic = (n, on, i, hot) => this.icon(n, hw - 24 * (i + 1) + 4, cy - 8, on ? hot || '#ededee' : '#77777b');
      if (t.nosync && r.h >= 40) {
        x.fillStyle = '#a5a5a9';
        x.font = '10px ' + F;
        x.textAlign = 'left';
        x.fillText(mobile() ? 'free' : 'sync lock off', 6, cy + 17);
      }
      if (mobile())
        t.kind === 'video'
          ? ic(t.hide ? 'eye-off' : 'eye', !t.hide, 0)
          : ic(t.mute ? 'volume-x' : 'volume-2', !t.mute, 0);
      else if (t.kind === 'video') {
        ic(t.hide ? 'eye-off' : 'eye', !t.hide, 0);
        ic(t.lock ? 'lock' : 'lock-open', t.lock, 1);
      } else {
        ic(t.mute ? 'volume-x' : 'volume-2', !t.mute, 0);
        ic('headphones', t.solo, 1, '#ff5a3c');
        ic(t.lock ? 'lock' : 'lock-open', t.lock, 2);
        if (this.dr?.k === 'fader' && this.dr.t === t) {
          x.fillStyle = '#ededee';
          x.font = '11px ' + F;
          x.fillText(t.vol + ' dB', 18, cy + 15);
        }
      }
      x.textAlign = 'left';
    }
    x.restore();
    if (this.tip?.t) {
      x.font = '600 12px ' + F;
      const W = x.measureText(this.tip.t).width + 14,
        X = clamp(this.tip.x + 12, hw, w - W - 4),
        Y = Math.max(4, this.tip.y - 34);
      x.fillStyle = '#ededee';
      x.beginPath();
      x.roundRect(X, Y, W, 22, 5);
      x.fill();
      x.fillStyle = '#161617';
      x.textBaseline = 'middle';
      x.fillText(this.tip.t, X + 7, Y + 11.5);
    }
    if (!q.clips.length) {
      x.fillStyle = '#a5a5a9';
      x.font = '14px ' + F;
      x.textAlign = 'center';
      x.fillText(mobile() ? 'Tap Media, then + to add a clip' : 'Drag a clip here to start', hw + (w - hw) / 2, h / 2);
      x.textAlign = 'left';
    }
  }
  icon(n, X, Y, col) {
    const k = n + col;
    let c = (this.ic ??= {})[k];
    if (!c) {
      c = this.ic[k] = new Image();
      import('./icons.js').then(m => {
        c.onload = () => this.draw();
        c.src =
          'data:image/svg+xml,' +
          encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${m.default[n]}</svg>`,
          );
      });
    }
    if (c.complete && c.naturalWidth) this.x.drawImage(c, X, Y, 16, 16);
  }
  clip(c, r, q, S) {
    const x = this.x,
      a = this.X(c.s),
      b = this.X(end(c)),
      W = Math.max(1.5, b - a - 1);
    if (b < this.hw || a > this.w) return;
    const m = this.A.p.media.find(m => m.id === c.m),
      vid = r.t.kind === 'video',
      sel = S.sel.has(c.id),
      y = r.y + 1,
      H = r.h - 2,
      off = c.type === 'av' && (!m || missing.has(c.m));
    const base =
      c.label ||
      (c.type === 'title'
        ? '#8a6bb0'
        : c.type === 'adjust'
          ? '#6d6d71'
          : c.type === 'color'
            ? c.color
            : c.type === 'seq'
              ? '#4d9a8a'
              : vid
                ? '#4f7fbf'
                : { music: '#7d8f45', sfx: '#a8794a', ambience: '#5b8c9e' }[c.role] || '#4d9a8a');
    x.save();
    x.beginPath();
    x.roundRect(a, y, W, H, Math.min(4, W / 3));
    x.clip();
    x.globalAlpha = c.off ? 0.35 : 1;
    x.fillStyle = off ? '#7a2e22' : mix(base, '#1b1b1c', sel ? 0.38 : 0.52);
    x.fillRect(a, y, W, H);
    const sp = c.p?.sp ?? 1;
    if (vid && m && W > 26 && !off) {
      const st = strip(m);
      if (!st) makeStrip(m, () => this.draw());
      else if (st.img.length) {
        const hh = H - 15,
          ww = (hh * st.w) / st.h,
          x0 = Math.max(a, this.hw - (((this.hw - a) % ww) + ww));
        const s0 = a + Math.floor((x0 - a) / ww) * ww;
        for (let X = s0; X < Math.min(b, this.w); X += ww) {
          const t = M.srcTime(c, (X - a) / this.ppf, q.fps),
            im = st.img[Math.min(st.img.length - 1, Math.max(0, Math.floor(t / st.every)))];
          if (im) x.drawImage(im, X, y + 15, ww + 0.5, hh);
        }
      }
    }
    if (!vid && m && !off) {
      const P = getPeaks(m);
      if (!P) makePeaks(m, () => this.draw());
      else {
        const mid = y + 13 + (H - 13) / 2,
          A2 = (H - 15) / 2,
          g = 10 ** ((c.p?.vol || 0) / 20);
        x.fillStyle = mix(base, '#ffffff', 0.35);
        const i0 = Math.max(0, Math.floor(this.hw - a)),
          i1 = Math.min(W, this.w - a),
          vk = c.k?.vol?.length || c.k?.dk?.length,
          ramp = c.k?.sp?.length;
        let per = (sp / (this.ppf * q.fps)) * PPS;
        for (let i = i0; i < i1; i++) {
          let t0;
          if (ramp || c.reverse) t0 = M.srcTime(c, i / this.ppf, q.fps) * PPS;
          else t0 = c.in * PPS + i * per;
          let v = 0;
          const e = Math.max(1, Math.ceil(per));
          for (let k = 0, stp = Math.max(1, e >> 4); k < e; k += stp) v = Math.max(v, P.d[Math.floor(t0) + k] || 0);
          let G = vk ? 10 ** (M.volAt(c, i / this.ppf / q.fps) / 20) : g;
          const lt = i / this.ppf / q.fps,
            D = c.d / q.fps,
            fi = c.p?.fadeIn || 0,
            fo = c.p?.fadeOut || 0;
          if (lt < fi) G *= lt / fi;
          if (lt > D - fo) G *= (D - lt) / fo;
          const hh = Math.max(0.5, Math.min(1, Math.sqrt((v / 255) * G)) * A2);
          x.fillRect(a + i, mid - hh, 1, hh * 2);
        }
      }
      if (c.k?.vol?.length || c.k?.dk?.length) {
        x.strokeStyle = '#ffffffc0';
        x.fillStyle = '#fff';
        x.lineWidth = 1;
        x.beginPath();
        const Y = v => y + 13 + (H - 16) * (1 - (clamp(v, -36, 12) + 36) / 48);
        for (let i = 0; i <= W; i += 3) x.lineTo(a + i, Y(M.volAt(c, i / this.ppf / q.fps)));
        x.stroke();
        for (const k of c.k.vol || []) x.fillRect(a + k.t * q.fps * this.ppf - 1.5, Y(k.v) - 1.5, 3, 3);
      }
    }
    if (c.k?.sp?.length) {
      x.strokeStyle = '#ffd98a';
      x.lineWidth = 1.2;
      x.beginPath();
      for (let i = 0; i <= W; i += 3)
        x.lineTo(
          a + i,
          y + 15 + (H - 18) * (1 - clamp(Math.log2(M.val(c, 'sp', i / this.ppf / q.fps)) / 6 + 0.5, 0, 1)),
        );
      x.stroke();
    }
    if (W > 24) {
      x.fillStyle = mix(base, '#1b1b1c', sel ? 0.1 : 0.3);
      x.fillRect(a, y, W, 14);
      x.fillStyle = '#fff';
      x.font = '500 11px "Geist Variable",Geist,sans-serif';
      x.textBaseline = 'middle';
      let tx = Math.max(a, this.hw) + 5;
      const tags = [],
        late = E.syncOffset(q, c);
      if (late) tags.push((late > 0 ? '+' : '−') + Math.abs(late) + ' out of sync');
      if (c.reverse) tags.push('−' + Math.round(sp * 100) + '%');
      else if (c.k?.sp?.length) tags.push('ramp');
      else if (sp !== 1) tags.push(Math.round(sp * 100) + '%');
      if (c.hold != null) tags.push('hold');
      if (c.fx?.some(f => !f.off)) tags.push('fx');
      if (c.stab?.on) tags.push('steady');
      const bad = c.type === 'title' && c.text?.font && !fontSet.has(c.text.font);
      x.fillText(
        (bad ? 'Missing font · ' : off ? 'Offline · ' : '') +
          (c.type === 'title' ? (c.text?.text || c.name).split('\n')[0] : c.name) +
          (tags.length ? '  [' + tags.join(', ') + ']' : ''),
        tx,
        y + 7.5,
      );
    }
    for (const [f, k] of M.clipMarks(c, q.fps)) {
      const X = this.X(f);
      x.fillStyle = k.color || '#ffc24a';
      x.beginPath();
      x.moveTo(X - 4, y);
      x.lineTo(X + 4, y);
      x.lineTo(X, y + 9);
      x.fill();
      x.fillRect(X - 0.5, y, 1, H);
    }
    x.restore();
    if (sel) {
      x.strokeStyle = '#fff';
      x.lineWidth = 1.5;
      x.beginPath();
      x.roundRect(a + 0.75, y + 0.75, Math.max(1, W - 1.5), H - 1.5, 4);
      x.stroke();
      if (touch()) {
        x.fillStyle = '#fff';
        x.fillRect(a, y + H / 2 - 9, 4, 18);
        x.fillRect(a + W - 4, y + H / 2 - 9, 4, 18);
      }
    }
    if (this.fl?.ids.has(c.id)) {
      x.globalAlpha = Math.max(0, 1 - (performance.now() - this.fl.t) / 700) * 0.7;
      x.fillStyle = '#fff';
      x.fillRect(a, y, W, H);
      x.globalAlpha = 1;
    }
  }
  trans(c, r, q) {
    const x = this.x,
      box = (a, d, T) => {
        const X = this.X(a),
          W = d * this.ppf,
          y = r.y + r.h - 16;
        if (X > this.w || X + W < this.hw) return;
        x.fillStyle = '#ededeee0';
        x.beginPath();
        x.roundRect(X, y, Math.max(3, W), 14, 3);
        x.fill();
        x.save();
        x.beginPath();
        x.rect(X, y, W, 14);
        x.clip();
        x.strokeStyle = '#77777b';
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(X, y + 14);
        x.lineTo(X + W, y);
        x.stroke();
        if (W > 40) {
          x.fillStyle = '#161617';
          x.font = '500 10px "Geist Variable",sans-serif';
          x.textBaseline = 'middle';
          x.fillText(T.type.replace(/([a-z])([A-Z])/g, '$1 $2'), X + 5, y + 7.5);
        }
        x.restore();
      };
    if (c.tin) box(M.prevClip(q, c) ? c.s - Math.floor(c.tin.d / 2) : c.s, c.tin.d, c.tin);
    if (c.tout && !M.nextClip(q, c)?.tin) box(end(c) - c.tout.d, c.tout.d, c.tout);
  }
}
function mix(a, b, k) {
  const f = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)),
    A = f(a.length >= 7 ? a : '#777777'),
    B = f(b);
  return (
    '#' +
    A.map((v, i) =>
      Math.round(v * (1 - k) + B[i] * k)
        .toString(16)
        .padStart(2, '0'),
    ).join('')
  );
}
