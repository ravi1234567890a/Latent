// The Cut page: the whole edit at a glance, and one-press ways to put a clip in. Also the Deliver page.
import { $, h, icon, toast } from './ui.js';
import * as M from './model.js';
import { strip, makeStrip } from './media.js';
import { faces } from './ai.js';
const { end, clamp } = M;

export function mount(A, P) {
  const S = A.S,
    on = k => A.page?.() === k;

  // ---------- putting clips in
  // what the source viewer has open, or the clip last chosen in the library
  const source = () => {
    const s = A.sourceNow?.();
    if (!s) toast('Click a clip in the library first.');
    return s;
  };
  const main = () => S.tv;
  const at = f => M.clipsOn(A.q, main()).find(c => c.s <= f && end(c) > f);
  // the cut nearest to the playhead, or the end of the edit
  const nearest = () => {
    const cuts = M.clipsOn(A.q, main()).flatMap(c => [c.s, end(c)]);
    return cuts.length ? cuts.reduce((a, b) => (Math.abs(b - S.f) < Math.abs(a - S.f) ? b : a)) : 0;
  };
  const range = s => (s.m.kind === 'image' ? {} : { in: s.span[0], out: s.span[1] });
  const put = (label, fn) => {
    const s = source();
    if (!s) return;
    if (!A.q.clips.length) return A.takeSource('overwrite');
    if (!s.m.duration && s.m.kind !== 'image') return toast('Still reading this file.');
    const q = A.q;
    let got;
    A.edit(label, () => {
      got = fn(q, (f, mode, tr, o) => {
        const cs = M.makeClips(A.p, q, s.m, f, { ...range(s), ...o });
        M.place(q, cs, tr || main(), S.ta, mode);
        S.sel = new Set(cs.map(c => c.id));
        return cs;
      });
    });
    if (!got) return;
    A.seek(end(got[0]));
    A.tl.follow();
  };
  const smart = () => put('Smart insert', (q, add) => add(nearest(), 'insert'));
  const append = () => put('Append', (q, add) => add(Math.max(0, ...M.clipsOn(q, main()).map(end)), 'overwrite'));
  const swap = () => {
    const c = at(S.f) || at(S.f - 1);
    if (!c) return toast('Move the playhead over the clip to replace.');
    put('Ripple overwrite', (q, add) => {
      const f = c.s;
      M.rippleDelete(q, M.linked(q, new Set([c.id])));
      return add(f, 'insert');
    });
  };
  const above = (q, f, d) => {
    const v = M.videoTracks(q),
      i = v.findIndex(t => t.id === main());
    return (
      v.slice(i + 1).find(t => !t.lock && !M.clipsOn(q, t.id).some(c => c.s < f + d && end(c) > f)) ||
      M.addTrack(q, 'video')
    ).id;
  };
  const top = () =>
    put('Place on top', (q, add) => {
      const f = S.f,
        s = A.sourceNow(),
        d = s.m.kind === 'image' ? 5 * q.fps : (s.span[1] - s.span[0]) * q.fps;
      return add(f, 'overwrite', above(q, f, Math.ceil(d)), { audio: false });
    });
  // a tighter copy of the shot under the playhead, framed on a face when there is one
  const closeUp = async () => {
    const c = at(S.f);
    if (!c || c.type !== 'av') return toast('Move the playhead over a video clip.');
    const q = A.q,
      f = S.f,
      z = 1.5;
    let x = 0,
      y = 0;
    try {
      const w = 640,
        hh = Math.round((640 * q.h) / q.w),
        cv = h('canvas', { width: w, height: hh });
      A.C.render({ ...q, clips: [{ ...c, tin: null, tout: null }], caps: { items: [] } }, f, A.env, w * 2, hh * 2);
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(A.C.read(w, hh).px), w, hh), 0, 0);
      A.request();
      const l = await faces(cv),
        b = l?.sort((a, b) => b.w - a.w)[0];
      if (b) {
        const fx = (b.x - 0.5) * q.w,
          fy = (b.y - 0.5) * q.h,
          mx = (q.w * (z - 1)) / 2,
          my = (q.h * (z - 1)) / 2;
        x = Math.round(clamp(-fx * z, -mx, mx));
        y = Math.round(clamp(-(fy * z) - q.h * 0.1, -my, my));
      }
    } catch (e) {
      console.warn(e);
    }
    if (A.q !== q || !q.clips.some(o => o.id === c.id)) return;
    A.edit('Close up', () => {
      const d = Math.min(end(c) - f, Math.round(q.fps * 5)),
        n = structuredClone(c);
      n.id = M.uid();
      delete n.link;
      delete n.tin;
      delete n.tout;
      n.in = M.srcTime(c, f, q.fps);
      n.s = f;
      n.d = d;
      const p0 = M.val(c, 'scale', (f - c.s) / q.fps),
        x0 = M.val(c, 'x', (f - c.s) / q.fps),
        y0 = M.val(c, 'y', (f - c.s) / q.fps);
      n.p = { ...n.p, scale: Math.round(p0 * z), x: Math.round(x0 * z + x), y: Math.round(y0 * z + y) };
      if (n.k) for (const k of ['scale', 'x', 'y']) delete n.k[k];
      n.tr = above(q, f, d);
      q.clips.push(n);
      S.sel = new Set([n.id]);
    });
  };
  const joint = t => {
    const f = nearest(),
      c = M.clipsOn(A.q, main()).find(c => c.s === f) || M.clipsOn(A.q, main()).find(c => end(c) === f);
    if (!c) return toast('Add a clip first.');
    const side = c.s === f ? 'tin' : 'tout';
    if (t) return A.applyTrans(t, c, side);
    if (!c[side]) return toast('This is already a straight cut.');
    A.edit('Straight cut', () => {
      delete c[side];
      for (const o of A.q.clips) if (o !== c && o.link && o.link === c.link) delete o[side];
    });
  };

  // ---------- the overview
  const cv = h('canvas', { id: 'ovw', tabIndex: 0, 'aria-label': 'The whole edit. Drag to move through it.' }),
    b = (ic, l, t, f) => h('button', { class: 'b', title: t, onclick: f }, icon(ic), l),
    bar = h(
      'div',
      { class: 'bar' },
      b('between-vertical-start', 'Smart insert', 'Insert at the nearest cut, so no clip is split', smart),
      b('arrow-right-to-line', 'Append', 'Add to the end', append),
      b('replace', 'Ripple overwrite', 'Replace the clip under the playhead and move the rest to fit', swap),
      b('scan-face', 'Close up', 'Add a tighter copy of this shot, framed on a face', closeUp),
      b('arrow-up-to-line', 'Place on top', 'Put it over the picture at the playhead', top),
      h('span', { class: 'sp' }),
      b('scissors', 'Split', 'Split at the playhead (Ctrl+K)', () => A.split()),
      b('square', 'Cut', 'Straight cut at the nearest joint', () => joint(null)),
      b('blend', 'Dissolve', 'Dissolve at the nearest joint', () => joint('Fade')),
    ),
    dock = h('section', { id: 'cutd', class: 'only-d', 'aria-label': 'Quick editing' }, bar, cv);
  $('#app').append(dock);
  let q0 = 0;
  const draw = () => {
    cancelAnimationFrame(q0);
    q0 = requestAnimationFrame(() => {
      if (!on('cut') || !cv.offsetWidth) return;
      const d = devicePixelRatio || 1,
        W = cv.offsetWidth,
        H = cv.offsetHeight;
      if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) {
        cv.width = W * d;
        cv.height = H * d;
      }
      const x = cv.getContext('2d'),
        q = A.q,
        E = Math.max(1, M.seqEnd(q)),
        X = f => (f / E) * W;
      x.setTransform(d, 0, 0, d, 0, 0);
      x.fillStyle = '#161617';
      x.fillRect(0, 0, W, H);
      const vs = M.videoTracks(q).filter(t => t.id === main() || M.clipsOn(q, t.id).length),
        as = M.audioTracks(q).filter(t => M.clipsOn(q, t.id).length),
        thin = 6,
        big = Math.max(18, H - 4 - (vs.length - 1 + as.length) * (thin + 2));
      let y = 2;
      for (const t of [...vs].reverse()) {
        const hh = t.id === main() ? big : thin;
        for (const c of M.clipsOn(q, t.id)) {
          const a = X(c.s),
            w = Math.max(1, X(c.d) - 1),
            m = A.media(c.m);
          x.save();
          x.beginPath();
          x.rect(a, y, w, hh);
          x.clip();
          x.fillStyle = c.type === 'title' ? '#8a6bb0' : c.type === 'adjust' ? '#8c8c90' : '#3c5a82';
          x.fillRect(a, y, w, hh);
          if (hh === big && m && m.kind !== 'audio') {
            const st = strip(m);
            if (!st) makeStrip(m, draw);
            else if (st.img.length) {
              const ww = (hh * st.w) / st.h;
              for (let p = 0; p < w; p += ww) {
                const im =
                  st.img[clamp(Math.floor(M.srcTime(c, (p / w) * c.d, q.fps) / st.every), 0, st.img.length - 1)];
                if (im) x.drawImage(im, a + p, y, ww, hh);
              }
            }
          }
          if (S.sel.has(c.id)) {
            x.strokeStyle = '#ededee';
            x.lineWidth = 2;
            x.strokeRect(a + 1, y + 1, w - 2, hh - 2);
          }
          x.restore();
        }
        y += hh + 2;
      }
      for (const t of as) {
        x.fillStyle = '#4d9a8a';
        for (const c of M.clipsOn(q, t.id)) x.fillRect(X(c.s), y, Math.max(1, X(c.d) - 1), thin);
        y += thin + 2;
      }
      // the part the timeline below shows
      const a = X(Math.max(0, A.tl.f(A.tl.hw || 0))),
        z = X(Math.min(E, A.tl.f(A.tl.w || 0)));
      if (z - a < W - 2 && z > a) {
        x.strokeStyle = '#ffffff70';
        x.lineWidth = 1;
        x.strokeRect(a + 0.5, 0.5, z - a - 1, H - 1);
      }
      x.fillStyle = '#ff6b5e';
      x.fillRect(X(S.f) - 1, 0, 2, H);
    });
  };
  const to = e => {
    const r = cv.getBoundingClientRect();
    A.seek(Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * M.seqEnd(A.q)), true);
    A.tl.follow();
    draw();
  };
  cv.onpointerdown = e => {
    cv.setPointerCapture(e.pointerId);
    to(e);
    cv.onpointermove = to;
    cv.onpointerup = cv.onpointercancel = () => {
      cv.onpointermove = null;
      A.seekDone?.();
    };
  };

  // ---------- Deliver
  const set = h('div'),
    list = h('div');
  let dlg = null,
    sig = '';
  const settings = () => {
    if (!on('deliver')) return;
    const s = [A.q.id, M.seqEnd(A.q), S.in, S.out, A.hist.i].join();
    if (s === sig) return;
    sig = s;
    dlg?.then?.(d => d?.close?.());
    dlg = A.q.clips.length
      ? P.exportDialog(set)
      : (set.replaceChildren(h('p', { class: 'empty' }, 'Add clips to the timeline, then export here.')), null);
  };
  P.views.left.deliver = b => b.append(set);
  P.views.queue = b => b.append(list);
  let queue = null;
  A.onPage.push((k, was) => {
    if (k === 'deliver') {
      S.sel = new Set(); // no handles over the picture
      queue = P.exportQueue(list);
      settings();
    } else if (was === 'deliver') {
      sig = '';
      dlg?.then?.(d => d?.close?.());
      dlg = null;
      queue?.close?.();
      queue = null;
    }
  });

  const update = P.update,
    time = P.time;
  P.update = t => {
    update(t);
    if (!t) {
      draw();
      settings();
    }
  };
  P.time = () => {
    time();
    if (on('cut')) draw();
  };
}
