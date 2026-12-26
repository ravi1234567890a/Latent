// Source media: the source viewer (its own pane on a desktop, a sheet on a phone), in and out points kept on
// each media item (m.mi and m.mo, in seconds), subclips, missing files and the queue of light editing copies.
import * as M from './model.js';
import * as MD from './media.js';
import { $, h, btn, icon, toast, dialog, confirmBox, mobile, clock } from './ui.js';

const { clamp, uid } = M;
const secs = t => (t < 60 ? t.toFixed(1) + ' s' : clock(t));

// Plays one file. The browser's own player does it where it can; anything else (ProRes, camera streams)
// is decoded here, picture and sound.
function player(m, on) {
  const el = h('div', { class: 'pv' }),
    X = { el, t: 0, playing: false };
  let v,
    url,
    dead,
    raf,
    ctx,
    nodes = [],
    run = 0;
  const tell = () => !dead && on();
  const own = async () => {
    v = null;
    const c = h('canvas'),
      x = c.getContext('2d'),
      o = await MD.openMedia(m, true);
    if (dead) return;
    c.width = Math.min(1280, m.width || 16);
    c.height = Math.round((c.width * (m.height || 9)) / (m.width || 16));
    el.replaceChildren(m.width ? c : icon('music'));
    if (m.width && !o.vs) return el.replaceChildren(h('p', { class: 'note' }, 'This browser cannot show this clip.'));
    let busy, want;
    const draw = async t => {
      want = t;
      if (busy || !o.vs) return;
      busy = true;
      try {
        while (want != null && !dead) {
          const n = want;
          want = null;
          const s = await o.vs.getSample(Math.max(n, o.t0 - o.base));
          if (!s) continue;
          if (!dead) s.draw(x, 0, 0, c.width, c.height);
          s.close();
        }
      } catch (e) {
        console.warn(m.name, e);
      }
      busy = false;
    };
    X.seek = t => {
      const p = X.playing;
      if (p) X.pause();
      X.t = clamp(t, 0, m.duration);
      draw(X.t);
      tell();
      if (p) X.play();
    };
    X.pause = () => {
      run++;
      X.playing = false;
      cancelAnimationFrame(raf);
      for (const n of nodes) n.stop();
      nodes = [];
      tell();
    };
    X.play = async () => {
      const me = ++run;
      X.playing = true;
      tell();
      ctx ??= new AudioContext();
      ctx.resume();
      const from = X.t;
      const chunk = async i => {
        if (!m.hasAudio || from + i >= m.duration) return;
        const [l, r] = await MD.pcm(m, from + i, 1);
        if (me !== run) return;
        const b = ctx.createBuffer(2, l.length, MD.RATE),
          n = ctx.createBufferSource();
        b.copyToChannel(l, 0);
        b.copyToChannel(r, 1);
        n.buffer = b;
        n.connect(ctx.destination);
        return i2 => {
          n.start(at + i, 0);
          nodes.push(n);
        };
      };
      const first = await chunk(0).catch(() => null);
      if (me !== run) return;
      const at = ctx.currentTime + 0.05;
      let next = 1;
      first?.();
      const loop = () => {
        if (me !== run) return;
        X.t = Math.min(m.duration, from + Math.max(0, ctx.currentTime - at));
        if (X.t > from + next - 1.5) {
          const i = next++;
          chunk(i)
            .then(f => me === run && f?.())
            .catch(() => {});
        }
        draw(X.t);
        tell();
        if (X.t >= (X.stop ?? m.duration) - 0.01) return X.pause();
        raf = requestAnimationFrame(loop);
      };
      loop();
    };
    draw(X.t);
    tell();
  };
  const native = blob => {
    url = URL.createObjectURL(blob);
    v = h(m.kind === 'audio' ? 'audio' : 'video', { src: url, preload: 'auto', playsInline: true });
    const fail = () => {
      if (dead || !v) return;
      URL.revokeObjectURL(url);
      own().catch(e => el.replaceChildren(h('p', { class: 'note' }, e.message)));
    };
    v.onerror = fail;
    // a file can load with its sound and no picture
    v.onloadeddata = () => {
      if (m.kind === 'video' && !v.videoWidth) fail();
      else tell();
    };
    v.onplay = v.onpause = () => {
      X.playing = !v.paused;
      tell();
    };
    X.seek = t => {
      X.t = v.currentTime = clamp(t, 0, m.duration);
      tell();
    };
    X.pause = () => v.pause();
    X.play = () => {
      const w = v;
      v.play().catch(() => {});
      const loop = () => {
        if (dead || w !== v) return;
        X.t = w.currentTime;
        if (X.stop != null && X.t >= X.stop) {
          w.pause();
          X.t = w.currentTime = X.stop;
        }
        tell();
        if (!w.paused) raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    };
    el.replaceChildren(v, m.kind === 'audio' ? icon('music') : '');
    if (X.t) v.currentTime = X.t;
  };
  X.seek = t => (X.t = t);
  X.play = X.pause = () => {};
  X.close = () => {
    X.pause();
    dead = true;
    cancelAnimationFrame(raf);
    if (v) {
      v.onerror = v.onloadeddata = null;
      v.removeAttribute('src');
      v.load();
    }
    URL.revokeObjectURL(url);
    ctx?.close();
  };
  MD.getBlob(m)
    .then(b => {
      if (dead) return;
      if (m.kind === 'image') {
        url = URL.createObjectURL(b);
        el.replaceChildren(h('img', { src: url, alt: '' }));
      } else if (m.codec === 'prores' || m.base) return own();
      else native(b);
    })
    .catch(e => !dead && el.replaceChildren(h('p', { class: 'note' }, e.message)));
  return X;
}

export function mount(A, P) {
  const S = A.S;
  const cur = m => A.media(m.id) || m;
  const span = m => [m.mi ?? 0, m.mo ?? m.duration];
  const setMarks = (m, a, b) => {
    m = cur(m);
    const D = m.duration;
    if (a != null && a <= 0.001) a = undefined;
    if (b != null && b >= D - 0.001) b = undefined;
    if ((m.mi ?? undefined) === (a ?? undefined) && (m.mo ?? undefined) === (b ?? undefined)) return;
    A.edit('Mark clip', () => {
      a == null ? delete m.mi : (m.mi = +a.toFixed(4));
      b == null ? delete m.mo : (m.mo = +b.toFixed(4));
    });
  };

  // ---- viewer: a player, a strip with the chosen part, and the buttons both layouts share
  function viewer(m0, at) {
    const V = { m: m0 };
    let live = null; // marks while a handle is being dragged
    const marks = () => live || span(cur(m0)),
      fr = 1 / (m0.fps || 25),
      pl = player(m0, () => draw());
    V.pl = pl;
    const bar = h('canvas', {
      class: 'sbar',
      tabIndex: 0,
      role: 'slider',
      'aria-label': 'Position in the clip',
      'aria-valuemin': 0,
      'aria-valuemax': Math.round(m0.duration || 0),
    });
    const time = h('span', { class: 'mono' }),
      len = h('span', { class: 'dim' }),
      play = btn('play', 'Play the clip', () => V.toggle(), { class: 'play' });
    let icn = 'play';
    const PAD = 12,
      X = t => PAD + (t / m0.duration) * (bar.clientWidth - PAD * 2),
      T = x => clamp(((x - PAD) / (bar.clientWidth - PAD * 2)) * m0.duration, 0, m0.duration);
    const draw = () => {
      const [a, b] = marks(),
        W = bar.clientWidth,
        H = bar.clientHeight,
        d = devicePixelRatio || 1;
      time.textContent = m0.kind === 'image' ? '' : M.tc(Math.round(pl.t / fr), m0.fps || 25);
      len.textContent = m0.kind === 'image' ? 'Picture' : secs(b - a) + (b - a < m0.duration - 0.01 ? ' chosen' : '');
      const w = pl.playing ? 'pause' : 'play';
      if (w !== icn) {
        play.replaceChildren(icon((icn = w)));
        play.setAttribute('aria-label', play.title = w === 'play' ? 'Play the clip' : 'Pause the clip');
      }
      if (!W || !m0.duration) return;
      if (bar.width !== Math.round(W * d) || bar.height !== Math.round(H * d)) {
        bar.width = W * d;
        bar.height = H * d;
      }
      bar.setAttribute('aria-valuenow', Math.round(pl.t));
      const x = bar.getContext('2d');
      x.setTransform(d, 0, 0, d, 0, 0);
      x.fillStyle = '#161617';
      x.fillRect(0, 0, W, H);
      const s = MD.strip(m0),
        p = MD.getPeaks(m0);
      if (s?.img.length && m0.kind === 'video') {
        const cw = (H * m0.width) / m0.height;
        x.save();
        x.beginPath();
        x.rect(PAD, 0, W - PAD * 2, H);
        x.clip();
        for (let q = PAD; q < W - PAD; q += cw) {
          const g = s.img[Math.min(s.img.length - 1, Math.floor(T(q + cw / 2) / s.every))];
          if (g) x.drawImage(g, q, 0, cw, H);
        }
        x.restore();
      } else if (p) {
        x.fillStyle = '#8c8c90';
        for (let q = PAD; q < W - PAD; q++) {
          let k = 0;
          for (let i = Math.floor(T(q) * MD.PPS), z = Math.floor(T(q + 1) * MD.PPS); i <= z; i++) k = Math.max(k, p.d[i] || 0);
          const y = Math.max(1, (k / 255) * (H - 8));
          x.fillRect(q, (H - y) / 2, 1, y);
        }
      }
      const xa = X(a),
        xb = X(b);
      x.fillStyle = '#161617b8';
      x.fillRect(PAD, 0, xa - PAD, H);
      x.fillRect(xb, 0, W - PAD - xb, H);
      x.fillStyle = '#ededee';
      x.fillRect(xa, 0, xb - xa, 2);
      x.fillRect(xa, H - 2, xb - xa, 2);
      x.fillRect(xa - PAD + 2, 0, PAD - 2, H);
      x.fillRect(xb, 0, PAD - 2, H);
      x.fillStyle = '#161617';
      x.fillRect(xa - PAD / 2, H / 2 - 7, 2, 14);
      x.fillRect(xb + PAD / 2 - 2, H / 2 - 7, 2, 14);
      x.fillStyle = '#ff5a3c';
      x.fillRect(X(pl.t) - 1, 0, 2, H);
    };
    V.draw = draw;
    bar.onpointerdown = e => {
      bar.setPointerCapture(e.pointerId);
      const x = e.clientX - bar.getBoundingClientRect().left,
        [a, b] = marks(),
        da = Math.abs(x - X(a) + PAD / 2),
        db = Math.abs(x - X(b) - PAD / 2),
        R = e.pointerType === 'mouse' ? 8 : 22,
        k = Math.min(da, db) > R ? null : da <= db ? 0 : 1,
        grab = k == null ? 0 : x - X(k ? b : a);
      if (k != null) live = [a, b];
      const go = e => {
        const t = Math.round(T(e.clientX - grab - bar.getBoundingClientRect().left) / fr) * fr;
        if (k != null) live[k] = k ? clamp(t, live[0] + fr, m0.duration) : clamp(t, 0, live[1] - fr);
        pl.stop = null;
        pl.seek(k != null ? live[k] : t);
      };
      pl.pause();
      if (k == null) go(e);
      bar.onpointermove = go;
      bar.onpointerup = bar.onpointercancel = () => {
        bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
        if (live) setMarks(m0, ...live);
        live = null;
        draw();
      };
    };
    V.mark = k => {
      let [a, b] = marks();
      if (k) {
        b = Math.min(m0.duration, pl.t + fr); // the frame on screen is the last one kept
        if (a >= b - fr / 2) a = 0;
      } else {
        a = pl.t;
        if (b <= a + fr / 2) b = m0.duration;
      }
      setMarks(m0, a, b);
      draw();
    };
    V.clear = () => (setMarks(m0, null, null), draw());
    V.toggle = () => {
      if (pl.playing) return pl.pause();
      A.pause();
      const [a, b] = marks();
      pl.stop = pl.t < b - fr ? b : null;
      if (pl.t >= m0.duration - fr || (pl.stop == null && b < m0.duration && pl.t < b + fr)) {
        pl.seek(a);
        pl.stop = b;
      }
      pl.play();
    };
    V.step = n => {
      pl.pause();
      pl.seek((Math.round(pl.t / fr) + n + 0.01) * fr);
    };
    V.goto = k => (pl.pause(), pl.seek(marks()[k] - (k ? fr : 0)));
    const mk = (n, l, t, f) => btn(n, l, f, { title: t, text: n ? false : l });
    const still = m0.kind === 'image';
    V.el = h(
      'div',
      { class: 'viewer' },
      pl.el,
      !still && bar,
      h(
        'div',
        { class: 'srow' },
        h('span', { class: 'stime' }, time, len),
        !still && [
          btn('arrow-right-to-line', 'Start here', () => V.mark(0), { title: 'Start here (I)', text: 'In' }),
          mk('step-back', 'Back one frame', 'Back one frame (←)', () => V.step(-1)),
          play,
          mk('step-forward', 'Forward one frame', 'Forward one frame (→)', () => V.step(1)),
          btn('arrow-left-to-line', 'End here', () => V.mark(1), { title: 'End here (O)', text: 'Out' }),
        ],
      ),
    );
    const ro = new ResizeObserver(draw);
    ro.observe(bar);
    V.close = () => (ro.disconnect(), pl.close());
    if (!still) {
      MD.makeStrip(m0, draw);
      if (m0.kind === 'audio') MD.makePeaks(m0, draw);
    }
    pl.seek(at ?? span(m0)[0]);
    return V;
  }

  A.subclip = m => {
    m = cur(m);
    if (m.mi == null && m.mo == null) return toast('Mark a start or an end first, then make the subclip.');
    const base = m.name.replace(/\.[^.]+$/, '').replace(/ part \d+$/, ''),
      n = A.p.media.filter(o => o.name.startsWith(base + ' part ')).length + 1;
    const s = { ...structuredClone(m), id: uid(), file: MD.fileId(m), name: `${base} part ${n}` };
    const st = MD.strip(m),
      pic = st?.img[Math.min(st.img.length - 1, Math.ceil((m.mi ?? 0) / st.every))];
    pic ? (s.thumb = MD.shrink(pic, pic.width, pic.height)) : delete s.thumb;
    A.edit('Make subclip', () => {
      A.p.media.push(s);
      delete m.mi;
      delete m.mo;
    });
    MD.makeStrip(s, () => P.thumbs());
    toast(`“${s.name}” added to the media list`);
    return s;
  };

  // ---- the desktop pane and the phone sheet
  let V = null;
  const pane = $('#src');
  const focus = on => pane.classList.toggle('on', (A.srcFocus = !!(on && V)));
  A.openSource = (m, at) => {
    if (!m) return;
    if (MD.missing.has(m.id)) return A.relink();
    A.pause();
    A.closeSourceView();
    V = viewer(m, at);
    if (mobile()) {
      const view = V;
      const d = dialog(
        'Choose part of the clip',
        view.el,
        [
          h('button', { class: 'b', onclick: () => view.clear() }, 'Use all of it'),
          h('button', { class: 'go', onclick: () => (d.close(), P.take(cur(m))) }, 'Add'),
        ],
        () => {
          view.close();
          if (V === view) V = null;
        },
      );
      d.el.classList.add('srcsheet');
      return requestAnimationFrame(view.draw);
    }
    const put = (mode, o) => A.takeSource(mode, o);
    pane.replaceChildren(
      h('div', { class: 'shd' }, h('b', { title: m.name }, m.name), btn('x', 'Close the source viewer', () => A.closeSourceView())),
      V.el,
      h(
        'div',
        { class: 'srow foot' },
        h('button', { class: 'go', title: 'Insert (,)', onclick: () => put('insert') }, 'Insert'),
        h('button', { class: 'b', title: 'Overwrite (.)', onclick: () => put('overwrite') }, 'Overwrite'),
        m.kind === 'video' &&
          m.hasAudio && [
            btn('film', 'Insert picture only', () => put('insert', { audio: false })),
            btn('audio-lines', 'Insert sound only', () => put('insert', { video: false })),
          ],
        h('span', { class: 'sp' }),
        m.kind !== 'image' && [
          btn('scissors', 'Make subclip', () => A.subclip(m), { title: 'Make a subclip from the chosen part' }),
          btn('rotate-ccw', 'Clear in and out', () => V.clear()),
        ],
      ),
    );
    $('#app').classList.add('src');
    A.layout();
    focus(true);
    V.draw();
  };
  // what the source viewer has open, with its chosen part
  A.sourceNow = () => V && { m: cur(V.m), span: span(cur(V.m)) };
  A.closeSourceView = () => {
    if (!V) return;
    V.close();
    V = null;
    focus(false);
    pane.replaceChildren();
    $('#app').classList.remove('src');
    A.layout();
  };
  // Three-point editing: with an in and an out on the timeline, the source fills exactly that range.
  A.takeSource = (mode, o = {}) => {
    if (!V) return;
    const m = cur(V.m),
      q = A.q,
      [a, b] = span(m),
      r = { ...o, step: true };
    V.pl.pause();
    if (m.kind === 'image') {
      if (S.in != null && S.out > S.in) r.dur = (S.out - S.in) / q.fps;
    } else {
      r.in = a;
      r.out = b;
      if (S.in != null && S.out > S.in) {
        const want = (S.out - S.in) / q.fps;
        r.out = Math.min(m.duration, a + want);
        if (r.out - a < want - 0.5 / q.fps) toast('The clip is shorter than the range marked on the timeline.');
      }
    }
    A.addMedia(m, mode, S.in ?? S.f, null, r);
    S.in = S.out = null;
    A.tl.draw();
    A.tl.follow();
  };
  const play = A.play;
  A.play = function (...a) {
    V?.pl.pause();
    return play.apply(this, a);
  };
  const open = A.open;
  A.open = function (...a) {
    A.closeSourceView();
    return open.apply(this, a);
  };
  pane.addEventListener('pointerdown', () => focus(true));
  addEventListener('pointerdown', e => !pane.contains(e.target) && !e.target.closest('#layer') && focus(false), true);
  const keys = {
    ' ': () => V.toggle(),
    k: () => V.pl.pause(),
    l: () => V.pl.playing || V.toggle(),
    i: () => V.mark(0),
    o: () => V.mark(1),
    'shift+i': () => V.goto(0),
    'shift+o': () => V.goto(1),
    'ctrl+shift+x': () => V.clear(),
    'ctrl+u': () => A.subclip(V.m),
    arrowleft: () => V.step(-1),
    arrowright: () => V.step(1),
    'shift+arrowleft': () => V.step(-5),
    'shift+arrowright': () => V.step(5),
    home: () => V.pl.seek(0),
    end: () => V.pl.seek(V.m.duration),
    escape: () => A.closeSourceView(),
  };
  addEventListener(
    'keydown',
    e => {
      if (!V || mobile() || $('#layer').children.length || e.target.matches?.('textarea,select,input:not([type=range])')) return;
      const k = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + e.key.toLowerCase(),
        f = { ',': () => A.takeSource('insert'), '.': () => A.takeSource('overwrite') }[k] || (A.srcFocus && keys[k]);
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      f();
    },
    true,
  );

  // ---- missing files
  const stem = n => n.toLowerCase().replace(/\.[^.]+$/, '');
  // The last moment of a file that the edit uses, in seconds.
  const usedTo = m =>
    Math.max(0, ...A.p.seqs.flatMap(s => s.clips.filter(c => c.m === m.id).map(c => c.in + M.srcSpan(c, s.fps))));
  // Why a file cannot stand in for a missing one, or null when it can.
  A.unlike = (m, n) => {
    if (n.kind !== m.kind) return `it is ${n.kind === 'audio' ? 'sound' : n.kind === 'image' ? 'a picture' : 'a video'}`;
    if (m.width && Math.abs(n.width / n.height - m.width / m.height) > 0.02) return `it has a different shape, ${n.width} × ${n.height}`;
    if (m.duration && Math.abs(n.duration - m.duration) > 0.25)
      return `it is ${secs(n.duration)} long and the original was ${secs(m.duration)}${usedTo(m) > n.duration + 0.1 ? ', so some clips would run out' : ''}`;
    return null;
  };
  A.offline = () => A.p.media.filter(m => MD.missing.has(m.id));
  // The missing item a picked file belongs to: same name, or a renamed copy of the same size and length.
  A.matchOffline = (f, n) => {
    const off = A.offline();
    return (
      off.find(m => m.name === f.name && !A.unlike(m, n)) ||
      off.find(m => m.size === f.size && !A.unlike(m, n)) ||
      off.find(m => stem(m.name) === stem(f.name) && !A.unlike(m, n))
    );
  };
  A.setMediaFile = async (m, f, n, rename) => {
    const id = MD.fileId(m),
      all = A.p.media.filter(o => MD.fileId(o) === id);
    MD.setFile(id, f);
    for (const o of all) {
      MD.missing.delete(o.id);
      MD.forget(o);
      const { thumb, ...rest } = n;
      if (n.base == null) delete o.base;
      Object.assign(o, rest, { src: { type: 'file' }, size: f.size, proxy: false });
      if (thumb) o.thumb = thumb;
      else if (rename) delete o.thumb;
      if (rename && o === m) o.name = f.name;
      MD.makeStrip(o, () => (A.tl.draw(), P.thumbs()));
      if (o.hasAudio) MD.makePeaks(o, () => A.tl.draw());
    }
    A.F.clear();
    await MD.store.put('files', { id, blob: f }).catch(() => toast('This file will need to be picked again next time.'));
  };
  A.relink = () => {
    const list = h('div', { class: 'rl' });
    const pick = (many, on) => {
      const f = $('#file');
      f.accept = '';
      f.multiple = many;
      f.value = '';
      f.onchange = () => {
        const fs = [...f.files];
        f.multiple = true;
        if (fs.length) on(fs);
      };
      f.click();
    };
    const link = async (m, f, n) => {
      await A.setMediaFile(m, f, n);
      A.commit('Relink ' + m.name, A.view());
    };
    const row = m =>
      h(
        'div',
        { class: 'li' },
        h('span', null, h('b', null, m.name), h('small', null, [m.kind === 'image' ? 'Picture' : secs(m.duration), m.width && `${m.width} × ${m.height}`].filter(Boolean).join(' · '))),
        h(
          'button',
          {
            class: 'b',
            'aria-label': 'Find ' + m.name,
            onclick: () =>
              pick(false, async ([f]) => {
                try {
                  const n = await MD.probe(f, { kind: MD.kindOf(f) }),
                    w = A.unlike(m, n);
                  if (w && !(await confirmBox('Use this file anyway?', `“${f.name}” does not look like the original: ${w}.`, 'Use it'))) return;
                  await link(m, f, n);
                } catch (e) {
                  toast(e.message);
                }
                draw();
              }),
          },
          'Find',
        ),
      );
    const draw = () => {
      const off = A.offline().filter((m, i, a) => a.findIndex(o => MD.fileId(o) === MD.fileId(m)) === i);
      if (!off.length) {
        d.close();
        return toast('Every file is back');
      }
      list.replaceChildren(...off.map(row));
    };
    const d = dialog(
      'Missing files',
      h('div', null, h('p', { class: 'note' }, 'Your edit is safe. Pick the original files and Latent matches them by name, size and length.'), list),
      [
        h('button', { class: 'b', onclick: () => d.close() }, 'Later'),
        h(
          'button',
          {
            class: 'go',
            onclick: () =>
              pick(true, async fs => {
                const no = [];
                for (const f of fs)
                  try {
                    const n = await MD.probe(f, { kind: MD.kindOf(f) }),
                      m = A.matchOffline(f, n);
                    m ? await link(m, f, n) : no.push(f.name);
                  } catch {
                    no.push(f.name);
                  }
                if (no.length) toast(`No match for ${no.slice(0, 3).join(', ')}${no.length > 3 ? ` and ${no.length - 3} more` : ''}. Use Find to choose a file yourself.`, null, 7000);
                draw();
              }),
          },
          'Choose files',
        ),
      ],
    );
    draw();
  };

  // ---- light editing copies, made one at a time in the background
  const Q = (A.proxies = { list: [], now: null, done: 0, f: 0 });
  Q.heavy = m =>
    m.kind === 'video' && !m.proxy && (m.codec === 'prores' || m.width * m.height > 2.3e6 || m.width * m.height * (m.fps || 30) > 1.3e8);
  Q.bar = h('div', { class: 'pxq', hidden: true });
  const show = () => {
    const made = A.p.media.some(m => m.proxy);
    Q.bar.hidden = !Q.now && !made;
    if (Q.now) {
      const n = Q.done + 1,
        all = Q.done + 1 + Q.list.length;
      Q.bar.replaceChildren(
        h('span', null, `Light copy ${n} of ${all}, ${Math.round(Q.f * 100)}%`),
        h('i', { style: { width: Q.f * 100 + '%' } }),
        btn('x', 'Stop making light copies', () => Q.stop()),
      );
    } else if (made)
      Q.bar.replaceChildren(
        h(
          'label',
          { class: 'ck' },
          h('input', {
            type: 'checkbox',
            checked: A.F.proxy,
            onchange: e => {
              A.F.proxy = e.target.checked;
              A.F.clear();
              A.request();
            },
          }),
          'Edit with light copies',
        ),
      );
  };
  Q.show = show;
  Q.stop = () => {
    Q.list = [];
    Q.ctl?.abort();
  };
  Q.add = async ms => {
    for (const m of ms) if (m.kind === 'video' && !m.proxy && Q.now !== m.id && !Q.list.includes(m.id)) Q.list.push(m.id);
    if (Q.now) return show();
    Q.done = 0;
    while (Q.list.length) {
      const id = (Q.now = Q.list.shift()),
        m = A.media(id);
      Q.f = 0;
      show();
      if (m)
        try {
          Q.ctl = new AbortController();
          await MD.makeProxy(
            m,
            f => {
              Q.f = f;
              show();
            },
            Q.ctl.signal,
          );
          for (const o of A.p.media) if (MD.fileId(o) === MD.fileId(m)) o.proxy = true;
          A.F.clear();
          A.save();
          A.request();
        } catch (e) {
          if (!Q.ctl.signal.aborted) toast(`${m.name}: ${e.message}`);
        }
      Q.done++;
    }
    Q.now = null;
    show();
    P.update();
  };
}
