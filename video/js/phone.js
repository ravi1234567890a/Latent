// The phone editor: a toolbar that follows the selection, one focused sheet at a time, and pinching on the picture.
import * as M from './model.js';
import { $, h, btn, icon, toast, menu, mobile, clock } from './ui.js';
import * as MD from './media.js';
import { setParam } from './app.js';
const { end, uid, clamp, val } = M;
export function buildPhone(A, P) {
  const S = A.S,
    L = $('#left'),
    R = $('#right'),
    N = $('#nav'),
    H = { chip: {} };
  // ---- what each sheet shows: the panel it comes from, which sections, and which sliders inside them
  const SHEETS = {
    media: { side: 'left', t: 'Add video or photos', tab: 'media' },
    overlay: { side: 'left', t: 'Add an overlay', tab: 'media' },
    replace: { side: 'left', t: 'Replace with', tab: 'media' },
    audio: { side: 'left', t: 'Audio', tab: 'audio' },
    titles: { side: 'left', t: 'Add text', tab: 'titles' },
    captions: { side: 'left', t: 'Captions', tab: 'captions' },
    effects: { side: 'left', t: 'Effects', tab: 'effects' },
    trans: { side: 'left', t: 'Transition', tab: 'trans' },
    adjust: { t: 'Adjust', tab: 'color', secs: ['basic'], tools: 1 },
    looks: { t: 'Filters', tab: 'color', secs: ['looks'], strip: 1 },
    wheels: { t: 'Color wheels', tab: 'color', secs: ['wheels'] },
    curves: { t: 'Curves', tab: 'color', secs: ['curves'] },
    hsl: { t: 'Color mixer', tab: 'color', secs: ['hsl'] },
    finish: { t: 'Finish', tab: 'color', secs: ['finish'] },
    nodes: { t: 'Color nodes', tab: 'color', secs: ['nodes'], full: 1 },
    speed: { t: 'Speed', tab: 'clip', secs: ['speed'] },
    motion: { t: 'Position and size', tab: 'clip', secs: ['motion'] },
    crop: { t: 'Crop', tab: 'clip', secs: ['crop'] },
    op: { t: 'Opacity and blend', tab: 'clip', secs: ['op'] },
    stab: { t: 'Steady', tab: 'clip', secs: ['stab'] },
    masks: { t: 'Masks', tab: 'clip', secs: ['masks'], full: 1 },
    fx: { t: 'Effects on this clip', tab: 'clip', secs: ['fx'], full: 1 },
    keys: { t: 'Keyframes', tab: 'clip', secs: ['keys'], full: 1 },
    tset: { t: 'Transition', tab: 'clip', secs: ['trans'] },
    text: {
      t: 'Edit text',
      tab: 'clip',
      secs: ['text'],
      pick: e => !e.matches('.row') && !/Comes in|Goes out|^Moves|^Keeps moving/.test(e.textContent),
      focus: 'textarea',
    },
    tstyle: {
      t: 'Text style',
      tab: 'clip',
      secs: ['text'],
      pick: e => e.matches('.row') && !/^Seconds/.test(e.textContent),
    },
    tanim: {
      t: 'Text animation',
      tab: 'clip',
      secs: ['text'],
      pick: e => /Comes in|Goes out|^Moves|^Keeps moving|^Seconds/.test(e.textContent),
      rows: 1,
    },
    vol: { t: 'Volume', tab: 'sound', secs: ['lvl'] },
    clean: { t: 'Clean up sound', tab: 'sound', secs: ['voice'] },
    rack: { t: 'Sound studio', tab: 'sound', secs: ['rack'], full: 1 },
    parts: { t: 'Separate and tune', tab: 'sound', secs: ['parts'], full: 1 },
    mix: { t: 'Mixer', tab: 'sound', secs: ['mix'], full: 1 },
    history: { t: 'History', tab: 'history', full: 1 },
  };
  const ALIAS = { clip: 'fx', color: 'adjust', sound: 'vol' },
    FOC = { text: 'text', speed: 'speed', trans: 'tset', keys: 'keys', masks: 'masks', stab: 'stab' };
  H.show = (k, focus) => H.open((focus && FOC[focus]) || ALIAS[k] || k);
  H.open = k => {
    const s = SHEETS[k];
    if (!s) return;
    if (s.side !== 'left' && s.tab !== 'history' && k !== 'mix' && k !== 'rack') {
      const au = s.tab === 'sound',
        has = au ? A.aclip : A.vclip;
      if (!has) {
        const u = A.under(au);
        if (!u) return toast(au ? 'There is no sound under the playhead.' : 'Add a clip first.');
        A.select([...M.linked(A.q, new Set([u.id]))]);
        if (au && !A.aclip) return toast('This clip has no sound.');
      }
    }
    H.cur = k;
    if (k !== 'replace') H.rep = null;
    if (s.side === 'left') {
      S.tab = s.tab;
      R.classList.remove('open');
      P.left();
      L.classList.add('open');
    } else {
      S.itab = s.tab;
      L.classList.remove('open');
      P.right();
      R.classList.add('open');
    }
    for (const e of [L, R]) e.classList.toggle('full', !!(s.full || s.side === 'left'));
    H.bar();
    if (s.focus)
      setTimeout(() => {
        const t = R.querySelector(s.focus);
        t?.focus({ preventScroll: true });
        t?.select?.();
      }, 30);
  };
  H.close = () => {
    H.cur = null;
    H.rep = null;
    S.cut = null;
    S.mask = null;
    L.classList.remove('open');
    R.classList.remove('open');
    document.activeElement?.blur?.();
    H.bar();
    A.overlay();
  };
  H.head = () => {
    const s = SHEETS[H.cur];
    return h(
      'div',
      { class: 'shead' },
      h('b', null, s?.t || ''),
      s?.tools &&
        [
          ['blend', 'Color wheels', 'wheels'],
          ['chart-spline', 'Curves', 'curves'],
          ['palette', 'Color mixer', 'hsl'],
          ['sparkles', 'Finish', 'finish'],
        ].map(([i, l, k]) => btn(i, l, () => H.open(k))),
      ['wheels', 'curves', 'hsl', 'finish'].includes(H.cur) &&
        btn('chevron-left', 'Back to adjust', () => H.open('adjust')),
      H.cur === 'trans' &&
        S.cut &&
        A.q.clips.find(c => c.id === S.cut)?.tin && [
          h(
            'button',
            {
              onclick: () => {
                const c = A.q.clips.find(c => c.id === S.cut);
                A.select([c.id]);
                H.open('tset');
              },
            },
            'Length',
          ),
          h(
            'button',
            {
              onclick: () =>
                A.edit('Remove transition', () => {
                  const c = A.q.clips.find(c => c.id === S.cut);
                  for (const o of A.q.clips) if (o === c || (o.link && o.link === c.link)) delete o.tin;
                }),
            },
            'Remove',
          ),
        ],
      btn('check', 'Done', H.close, { class: 'done' }),
    );
  };
  // keep only what this sheet is about, and turn a stack of sliders into chips with one large slider
  H.dress = b => {
    const s = SHEETS[H.cur];
    if (!s || s.side === 'left' || !s.secs) return;
    b.classList.add('focus');
    b.classList.toggle('strip', !!s.strip);
    for (const e of [...b.children]) if (!s.secs.includes((e.dataset.k || '').slice(2))) e.remove();
    if (!b.children.length) {
      b.append(h('p', { class: 'empty' }, 'Nothing to change on this clip.'));
      return;
    }
    if (H.cur === 'adjust') {
      const src = P.colorBar?.();
      if (src) b.prepend(src);
    }
    if (s.tab === 'color' && H.cur !== 'nodes') {
      const n = P.kit.color.nodeChips?.(A.vclip);
      if (n) b.prepend(n);
    }
    for (const o of [...b.querySelectorAll('details.sec')]) {
      let d = o;
      if (s.full || s.side) o.open = true;
      else {
        o.querySelector('summary')?.remove();
        d = h('div', { class: 'sec' });
        d.dataset.k = o.dataset.k;
        d.append(...o.childNodes);
        o.replaceWith(d);
      }
      if (s.pick) for (const e of [...d.children]) if (!s.pick(e)) e.remove();
      const rows = [...d.children].filter(e => e.matches('.row'));
      if (rows.length > 1 && !s.rows && !s.full) {
        const at = Math.min(H.chip[H.cur] ?? 0, rows.length - 1),
          chips = h('div', { class: 'pick' }),
          show = i => {
            H.chip[H.cur] = i;
            rows.forEach((r, n) => {
              r.hidden = n !== i;
            });
            [...chips.children].forEach((c, n) => c.setAttribute('aria-pressed', String(n === i)));
          };
        rows.forEach((r, i) => {
          const l = r.querySelector('label').textContent,
            n = r.querySelector('input[type=number]'),
            v = h('b'),
            c = h(
              'button',
              {
                type: 'button',
                onclick: () => {
                  show(i);
                  c.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
                },
              },
              v,
              l,
            );
          r.classList.add('big');
          chips.append(c);
          c._n = n;
          c._v = v;
        });
        rows[0].before(chips);
        show(at);
        H.chips = chips;
        H.sync();
        setTimeout(() => chips.children[at]?.scrollIntoView({ inline: 'center', block: 'nearest' }));
      } else
        rows.forEach(r => {
          r.classList.add('big');
          r.classList.toggle('named', rows.length > 1);
        });
    }
  };
  H.sync = () => {
    for (const c of H.chips?.children || []) {
      c._v.textContent = c._n.value;
      c.classList.toggle('ch', +c._n.value !== +c._n.defaultValue && c._n.dataset.d !== c._n.value);
    }
  };
  // ---- toolbar
  const say = (l, f) => () => {
      f();
    },
    T = {
      split: ['scissors', 'Split', () => A.split()],
      del: ['trash-2', 'Delete', () => A.pdel()],
      dup: ['copy', 'Duplicate', () => A.pdup()],
      speed: ['gauge', 'Speed', () => H.open('speed')],
      vol: ['volume-2', 'Volume', () => H.open('vol')],
      looks: ['palette', 'Filters', () => H.open('looks')],
      adjust: ['sliders-horizontal', 'Adjust', () => H.open('adjust')],
      nodes: ['share-2', 'Nodes', () => H.open('nodes')],
      crop: ['crop', 'Crop', () => H.open('crop')],
      motion: ['move', 'Transform', () => H.open('motion')],
      fx: ['wand-sparkles', 'Effects', () => H.open(A.vclip?.fx?.length ? 'fx' : 'effects')],
      keys: ['diamond', 'Keyframes', () => H.open('keys')],
      masks: ['circle-dot', 'Mask', () => H.open('masks')],
      cut: [
        'person-standing',
        'Cutout',
        () => {
          if (A.vclip?.fx?.some(f => f.type === 'person')) return H.open('fx');
          A.applyFx('person', A.vclip);
        },
      ],
      stab: ['vibrate', 'Steady', () => H.open('stab')],
      rev: ['rewind', 'Reverse', () => A.reverse()],
      hold: ['snowflake', 'Freeze', () => A.hold()],
      op: ['blend', 'Opacity', () => H.open('op')],
      rep: [
        'replace',
        'Replace',
        () => {
          const c = A.vclip;
          if (!c) return;
          H.open('replace');
          H.rep = c.id;
        },
      ],
      ext: ['audio-waveform', 'Extract audio', () => A.link()],
      style: ['clipboard-paste', 'Copy style', e => A.copyStyle(e)],
      anim: ['activity', 'Movement', e => A.moves(e)],
      up: ['picture-in-picture-2', 'Overlay', () => A.lift()],
      ref: ['ratio', 'Reframe', () => P.vertical(A.q)],
      rate: [
        'gauge',
        'Speed',
        e => {
          const r = e.currentTarget.getBoundingClientRect(),
            sp = A.aclip?.p?.sp ?? 1;
          menu(
            r.left,
            r.top - 8,
            [0.5, 0.75, 1, 1.25, 1.5, 2].map(v => [(v === sp ? '✓ ' : '') + v + '×', () => A.speed(v, false)]),
          );
        },
      ],
      fade: [
        'chevrons-left-right',
        'Fade',
        () => {
          H.chip.vol = 2;
          H.open('vol');
        },
      ],
      clean: ['ear', 'Clean up', () => H.open('clean')],
      studio: ['audio-lines', 'Studio', () => A.rack('clip')],
      parts: ['split', 'Separate', () => H.open('parts')],
      duck: ['waves', 'Duck', () => P.duck()],
      beats: ['music', 'Beats', () => A.beats()],
      text: ['text-cursor-input', 'Edit', () => H.open('text')],
      tstyle: ['type', 'Style', () => H.open('tstyle')],
      tanim: ['activity', 'Animate', () => H.open('tanim')],
      scenes: ['split', 'Find cuts', () => A.scenes()],
    },
    M0 = [
      ['film', 'Media', () => H.open('media')],
      ['music', 'Audio', () => H.open('audio')],
      ['type', 'Text', () => H.open('titles')],
      ['picture-in-picture-2', 'Overlay', () => H.open('overlay')],
      ['captions', 'Captions', () => H.open('captions')],
      ['wand-sparkles', 'Effects', () => H.open('effects')],
      ['palette', 'Filters', () => H.open('looks')],
      ['sliders-horizontal', 'Adjust', () => H.open('adjust')],
      ['ratio', 'Format', e => A.formats(e)],
      ['mic', 'Voiceover', () => P.record()],
      ['audio-lines', 'Studio', () => A.rack('master')],
      ['layers', 'Mixer', () => H.open('mix')],
      ['sparkles', 'Assistant', () => P.assistant()],
      ['history', 'History', () => H.open('history')],
      ['camera', 'Save frame', () => A.frameOut()],
    ];
  H.bar = () => {
    if (!mobile()) return;
    const c = A.vclip,
      a = A.aclip;
    let k, l;
    if (S.recording) {
      N.dataset.k = 'rec';
      N.replaceChildren(btn('square', 'Stop recording', () => P.record(), { class: 'rec', text: true }));
      return;
    }
    if (S.source) {
      k = 'src';
      l = [];
    } else if (c) {
      const main = A.isMain(c),
        m = A.media(c.m),
        vid = c.type === 'av' && m?.kind === 'video';
      k = c.type + main + vid + !!a;
      l =
        c.type === 'title'
          ? [c.text?.shape ? 'text' : 'text', 'tstyle', 'tanim', 'split', 'dup', 'op', 'keys', 'masks', 'del']
          : [
              'split',
              c.type !== 'color' && c.type !== 'adjust' && 'speed',
              a && 'vol',
              'looks',
              'adjust',
              'nodes',
              c.type !== 'adjust' && 'crop',
              c.type !== 'adjust' && 'motion',
              c.type !== 'adjust' && 'anim',
              'fx',
              'keys',
              'masks',
              vid && 'cut',
              vid && 'stab',
              vid && 'rev',
              vid && 'hold',
              c.type === 'av' && 'rep',
              !main && 'op',
              main && 'up',
              'dup',
              a && 'ext',
              'style',
              vid && 'scenes',
              'del',
            ];
    } else if (a) {
      k = 'au' + a.role;
      l = [
        'split',
        'vol',
        'fade',
        'rate',
        'clean',
        'studio',
        'parts',
        a.role === 'music' && 'duck',
        a.role === 'music' && 'beats',
        'dup',
        'del',
      ];
    } else {
      k = 'none';
      l = null;
    }
    const old = N.dataset.k === k ? N.querySelector('.tb')?.scrollLeft || 0 : 0;
    N.dataset.k = k;
    const mk = ([i, t, f]) => btn(i, t, f, { text: true });
    const row = h('div', { class: 'tb' }, l ? l.filter(Boolean).map(x => mk(T[x])) : M0.map(mk));
    N.replaceChildren(
      l && !S.source
        ? btn(
            'chevron-left',
            'Back to all tools',
            () => {
              A.select([]);
              H.close();
            },
            { class: 'back' },
          )
        : '',
      row,
    );
    row.scrollLeft = old;
    void say;
  };
  // ---- pinch and turn the selected clip on the picture
  const st = $('#stage'),
    pt = new Map();
  let G = null;
  const cap = (n, f) => st.addEventListener(n, f, true);
  cap('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    pt.set(e.pointerId, [e.clientX, e.clientY]);
    if (pt.size === 2 && !S.source) {
      let c = A.vclip;
      if (!c) {
        const u = A.under();
        if (u) {
          A.select([...M.linked(A.q, new Set([u.id]))]);
          c = A.vclip;
        }
      }
      if (!c || c.type === 'adjust') return;
      e.stopPropagation();
      A.dropDrag?.();
      const lt = A.local(c),
        [a, b] = [...pt.values()];
      G = {
        c: c.id,
        lt,
        before: A.view(),
        d: Math.hypot(a[0] - b[0], a[1] - b[1]),
        an: Math.atan2(b[1] - a[1], b[0] - a[0]),
        mx: (a[0] + b[0]) / 2,
        my: (a[1] + b[1]) / 2,
        s: val(c, 'scale', lt),
        r: val(c, 'rot', lt),
        x: val(c, 'x', lt),
        y: val(c, 'y', lt),
      };
    }
  });
  cap('pointermove', e => {
    if (!pt.has(e.pointerId)) return;
    pt.set(e.pointerId, [e.clientX, e.clientY]);
    if (!G) return;
    e.stopPropagation();
    if (pt.size < 2) return;
    const c = A.q.clips.find(c => c.id === G.c),
      [a, b] = [...pt.values()];
    if (!c) return;
    let k = Math.hypot(a[0] - b[0], a[1] - b[1]) / G.d,
      r = ((Math.atan2(b[1] - a[1], b[0] - a[0]) - G.an) * 180) / Math.PI;
    r = ((((G.r + r + 180) % 360) + 360) % 360) - 180;
    if (!G.t && Math.abs(r - G.r) < 7) r = G.r;
    else {
      G.t = true;
      if (Math.abs(r) < 3) r = 0;
    }
    let s = clamp(G.s * k, 2, 2000);
    if (Math.abs(s - 100) < 2) s = 100;
    setParam(c, 'scale', Math.round(s * 10) / 10, G.lt);
    setParam(c, 'rot', Math.round(r * 10) / 10, G.lt);
    setParam(c, 'x', Math.round(G.x + ((a[0] + b[0]) / 2 - G.mx) / A.box.k), G.lt);
    setParam(c, 'y', Math.round(G.y + ((a[1] + b[1]) / 2 - G.my) / A.box.k), G.lt);
    G.ch = true;
    A.live();
    P.values();
  });
  const up = e => {
    if (!pt.delete(e.pointerId) || !G) return;
    e.stopPropagation();
    if (!pt.size) {
      const g = G;
      G = null;
      if (g.ch) A.commit('Resize on the picture', g.before);
    }
  };
  cap('pointerup', up);
  cap('pointercancel', up);
  H.playhead = () => {};
  return H;
  void icon;
  void menu;
  void clock;
  void MD;
  void end;
  void uid;
}
// ---- commands the phone layout needs
export function phoneCommands(A) {
  const S = A.S,
    main = () => M.videoTracks(A.q)[0],
    vids = () => A.sel.filter(c => M.track(A.q, c.tr).kind === 'video');
  A.isMain = c => !!c && c.tr === main()?.id && !S.source;
  A.under = au => {
    const q = A.q,
      f = S.f,
      L = au ? M.audioTracks(q) : [main(), ...M.videoTracks(q).slice(1)];
    for (const t of L) {
      const c = M.clipsOn(q, t.id).find(c => c.s <= f && end(c) > f);
      if (c) return c;
    }
    const l = M.clipsOn(q, L[0].id);
    return l.at(-1);
  };
  A.pdel = () => {
    if (!S.sel.size) return;
    A.edit('Delete', () => {
      const m = new Set(
        vids()
          .filter(A.isMain)
          .flatMap(c => [...M.linked(A.q, new Set([c.id]))]),
      );
      A.q.clips = A.q.clips.filter(c => !S.sel.has(c.id) || m.has(c.id));
      if (m.size) {
        const ms = A.q.clips.filter(c => m.has(c.id) && A.isMain(c)).sort((a, b) => b.s - a.s);
        for (const c of ms) {
          A.q.clips = A.q.clips.filter(o => o !== c && !(m.has(o.id) && o.link && o.link === c.link));
          M.rippleShift(A.q, end(c), -c.d);
        }
        A.q.clips = A.q.clips.filter(c => !m.has(c.id));
        M.untangle(A.q);
      }
      S.sel.clear();
    });
    A.panels.close();
    const E = M.seqEnd(A.q);
    if (S.f > E) A.seek(E);
  };
  A.pdup = () => {
    const c = A.vclip || A.aclip;
    if (!c) return;
    const q = A.q,
      set = [...M.linked(q, new Set([c.id]))].map(i => q.clips.find(o => o.id === i));
    A.edit('Duplicate', () => {
      const l = uid(),
        at = end(c),
        n = set.map(o => {
          const k = structuredClone(o);
          k.id = uid();
          if (k.link) k.link = l;
          k.s = o.s + c.d;
          delete k.tin;
          return k;
        });
      if (A.isMain(c)) M.rippleShift(q, at, c.d);
      else {
        const free = !M.clipsOn(q, c.tr).some(o => o.s < at + c.d && end(o) > at);
        if (!free)
          for (const k of n)
            k.tr =
              (M.track(q, k.tr).kind === 'video' ? M.videoTracks(q).slice(1) : M.audioTracks(q)).find(
                t => !M.clipsOn(q, t.id).some(o => o.s < end(k) && end(o) > k.s),
              )?.id || M.addTrack(q, M.track(q, k.tr).kind).id;
      }
      q.clips.push(...n);
      S.sel = new Set(n.map(k => k.id));
    });
    A.seek(end(c));
  };
  // new shots go on the main track at the cut nearest the playhead, and everything after moves along
  A.putMain = ms => {
    const q = A.q,
      t = main(),
      cs = M.clipsOn(q, t.id),
      first = !cs.length;
    let at = 0;
    if (cs.length) {
      const pts = [0, ...cs.map(end)];
      at = pts.reduce((a, b) => (Math.abs(b - S.f) < Math.abs(a - S.f) ? b : a));
    }
    const at0 = at;
    const ids = A.edit(ms.length > 1 ? `Add ${ms.length} clips` : 'Add clip', () => {
      const v = ms.find(m => m.width);
      if (first && v && !q.clips.some(c => c.type !== 'title')) {
        const a = v.width / v.height;
        [q.w, q.h] = a < 0.7 ? [1080, 1920] : a < 0.9 ? [1080, 1350] : a < 1.2 ? [1080, 1080] : [1920, 1080];
        if (v.fps) q.fps = M.FPS.reduce((a, b) => (Math.abs(b - v.fps) < Math.abs(a - v.fps) ? b : a));
      }
      const out = [];
      for (const m of ms) {
        if (m.kind === 'audio') continue;
        const k = M.makeClips(A.p, q, m, at),
          d = k[0].d;
        if (!first) M.rippleShift(q, at, d);
        const au = k.find(c => c !== k[0]);
        const ta = au
          ? (
              M.audioTracks(q).find(t => !t.lock && !M.clipsOn(q, t.id).some(c => c.s < at + d && end(c) > at)) ||
              M.addTrack(q, 'audio')
            ).id
          : M.audioTracks(q)[0].id;
        M.place(q, k, t.id, ta, 'overwrite');
        out.push(k[0].id);
        at += d;
      }
      S.sel.clear();
      return out;
    });
    for (const m of ms.filter(m => m.kind === 'audio')) A.addSound(m);
    A.select([]);
    A.layout();
    if (first) A.tl.fit();
    A.seek(first ? 0 : at0 + 1);
    A.tl.flash(ids);
    return ids;
  };
  A.addOver = m => {
    const f = S.f,
      tr = A.freeTrack(f, Math.max(1, Math.round(((m.mo ?? m.duration) - (m.mi ?? 0) || 5) * A.q.fps)));
    const cs = A.addMedia(m, 'overwrite', f, tr);
    A.edit('Overlay', () => {
      (cs[0].p ??= {}).scale = 60;
    });
    S.f = f;
    A.refresh(true);
    A.select([...M.linked(A.q, new Set([cs[0].id]))]);
  };
  A.addSound = (m, role) => {
    const f = S.f,
      cs = A.addMedia(m);
    if (role) for (const c of cs) c.role = role;
    const E = M.clipsOn(A.q, main().id).at(-1),
      c = cs[0];
    if (E && m.duration > 20 && end(c) > end(E) && f < end(E)) {
      c.d = end(E) - c.s;
      (c.p ??= {}).fadeOut = 1.5;
      A.save();
    }
    S.f = f;
    A.refresh(true);
    return cs;
  };
  A.lift = () => {
    const c = A.vclip;
    if (!A.isMain(c)) return;
    const q = A.q;
    A.edit('Make overlay', () => {
      const s = c.s,
        d = c.d;
      c.tr = '-';
      const tr = A.freeTrack(s, d);
      c.tr = tr;
      (c.p ??= {}).scale = 60;
      delete c.tin;
      delete c.tout;
      M.rippleShift(q, s + d, -d, new Set([...M.linked(q, new Set([c.id]))]));
    });
  };
  A.reverse = () => {
    const c = A.vclip;
    if (!c) return;
    A.edit('Reverse', () => {
      const v = !c.reverse;
      for (const x of A.q.clips) if (x === c || (x.link && x.link === c.link && x.s === c.s)) x.reverse = v;
    });
    toast(c.reverse ? 'Playing backwards' : 'Playing forwards', null, 1300);
  };
  A.swap = (id, m) => {
    const c = A.q.clips.find(o => o.id === id);
    if (!c) return;
    A.edit('Replace clip', () => {
      const q = A.q;
      q.clips = q.clips.filter(o => o === c || !(o.link && o.link === c.link));
      const n = M.makeClips(A.p, q, m, c.s),
        sp = c.p?.sp ?? 1;
      c.m = m.id;
      c.name = m.name;
      c.in = m.mi ?? 0;
      delete c.hold;
      delete c.stab;
      delete c.reverse;
      if (c.k) delete c.k.sp;
      if (m.kind !== 'image') {
        const max = Math.max(1, Math.floor((((m.mo ?? m.duration) - c.in) / sp) * q.fps));
        if (max < c.d) {
          const e0 = end(c),
            d = c.d - max;
          c.d = max;
          if (A.isMain(c)) M.rippleShift(q, e0, -d);
        }
      }
      const a = n.find(x => M.track(q, x.tr)?.kind === 'audio' || x.kind === 'audio');
      if (a && m.kind === 'video') {
        a.d = c.d;
        a.link = c.link = uid();
        if (sp !== 1) (a.p ??= {}).sp = sp;
        M.place(
          q,
          [a],
          main().id,
          (
            M.audioTracks(q).find(t => !M.clipsOn(q, t.id).some(o => o.s < end(c) && end(o) > c.s)) ||
            M.addTrack(q, 'audio')
          ).id,
          'overwrite',
        );
      } else delete c.link;
    });
    A.F.clear();
    A.request();
  };
  A.moves = e => {
    const c = A.vclip,
      r = e.currentTarget.getBoundingClientRect();
    if (!c) return;
    const q = A.q,
      D = c.d / q.fps,
      s = val(c, 'scale', 0),
      put = (l, k) => [
        l,
        () => {
          A.edit(l, () => {
            c.k ??= {};
            for (const n of ['scale', 'x', 'y', 'rot', 'op']) delete c.k[n];
            Object.assign(c.k, k);
          });
          A.S.f = c.s;
          A.play(true);
        },
      ],
      kf = (...p) => p.map(([t, v, e = 'ease']) => ({ t: Math.min(D, t), v, e })),
      a = Math.min(0.5, D / 3);
    menu(r.left, r.top - 8, [
      put('Slow push in', { scale: kf([0, s, 'linear'], [D, s * 1.15]) }),
      put('Slow pull out', { scale: kf([0, s * 1.15, 'linear'], [D, s]) }),
      put('Drift sideways', {
        scale: [{ t: 0, v: s * 1.12, e: 'hold' }],
        x: kf([0, -q.w * 0.05, 'linear'], [D, q.w * 0.05]),
      }),
      put('Pop in', { scale: kf([0, s * 0.6], [a * 0.7, s * 1.06], [a, s]), op: kf([0, 0], [a * 0.4, 100]) }),
      put('Slide in from left', { x: kf([0, -q.w], [a, 0]) }),
      put('Slide in from below', { y: kf([0, q.h], [a, 0]) }),
      put('Spin in', { rot: kf([0, -90], [a, 0]), scale: kf([0, s * 0.4], [a, s]), op: kf([0, 0], [a * 0.5, 100]) }),
      put('Fade in and out', { op: kf([0, 0], [a, 100], [D - a, 100], [D, 0]) }),
      put('Beat pulse', {
        scale: Array.from({ length: Math.min(60, Math.floor(D / 0.5) * 2) }, (_, i) => ({
          t: Math.floor(i / 2) * 0.5 + (i % 2 ? 0.22 : 0),
          v: i % 2 ? s : s * 1.07,
          e: 'ease',
        })),
      }),
      '-',
      put('No movement', {}),
    ]);
  };
  A.copyStyle = e => {
    const c = A.vclip,
      r = e.currentTarget.getBoundingClientRect();
    menu(r.left, r.top - 8, [
      [
        'Copy this clip’s style',
        () => {
          A.copy();
          toast('Style copied. Select another clip and choose Paste style.');
        },
      ],
      ['Paste style…', () => A.pasteAttrs(), '', { disabled: !A.clip }],
      [
        'Use on every main clip',
        () => {
          A.edit('Style on every clip', () => {
            for (const o of M.clipsOn(A.q, main().id)) {
              if (o === c) continue;
              o.p ??= {};
              for (const n of A.COLOR)
                if (c.p?.[n] !== undefined) o.p[n] = c.p[n];
                else delete o.p[n];
              for (const n of ['lut', 'curves', 'hsl', 'huec', 'ranges', 'nodes', 'key', 'nodeOff'])
                if (c[n]) o[n] = structuredClone(c[n]);
                else delete o[n];
            }
          });
          toast('Color and filter copied to every main clip');
        },
      ],
    ]);
  };
  A.shape = (w, hh, fill = 1) => {
    const q = A.q;
    if (q.w === w && q.h === hh) return;
    A.edit('Format', () => {
      const kx = w / q.w,
        ky = hh / q.h,
        k = Math.min(kx, ky);
      for (const c of q.clips) {
        if (M.track(q, c.tr).kind !== 'video') continue;
        if (c.type === 'title') {
          const T = c.text || {};
          (c.p ??= {}).x = Math.round((c.p.x || 0) * kx);
          c.p.y = Math.round((c.p.y || 0) * ky);
          if (!T.shape) {
            const z = clamp(w / q.w, 0.55, 1.4);
            T.size = Math.round((T.size || 90) * z);
            if (T.w) T.w = Math.round(Math.min(w * 0.9, T.w * kx));
          }
        } else if (A.isMain(c)) (c.p ??= {}).fit = fill;
        for (const n of ['x', 'y']) {
          if (c.k?.[n]) for (const p of c.k[n]) p.v = Math.round(p.v * (n === 'x' ? kx : ky));
          if (c.type !== 'title' && c.p?.[n]) c.p[n] = Math.round(c.p[n] * (n === 'x' ? kx : ky));
        }
      }
      q.w = w;
      q.h = hh;
      void k;
    });
    A.layout();
  };
  A.formats = e => {
    const r = e.currentTarget.getBoundingClientRect(),
      q = A.q,
      f = (l, w, h) => [(q.w === w && q.h === h ? '✓ ' : '') + l, () => A.shape(w, h)];
    menu(r.left, r.top - 8, [
      f('9:16  Reels, Shorts, TikTok', 1080, 1920),
      f('16:9  YouTube', 1920, 1080),
      f('1:1  Square', 1080, 1080),
      f('4:5  Feed post', 1080, 1350),
      f('21:9  Cinema', 2560, 1080),
      '-',
      ['Follow faces and movement…', () => A.panels.vertical(q)],
      ['Size and frame rate…', () => A.panels.seqSettings()],
    ]);
  };
  // beats: rises in the energy of the music become markers that cuts snap to
  A.beats = async () => {
    const c = A.aclip,
      q = A.q,
      m = c && A.media(c.m);
    if (!m) return;
    toast('Finding the beat…', null, 1200);
    await MD.makePeaks(m, () => {});
    const d = MD.getPeaks(m)?.d;
    if (!d) return;
    const a = Math.floor(c.in * MD.PPS),
      n = Math.floor((c.d / q.fps) * (c.p?.sp ?? 1) * MD.PPS),
      e = new Float32Array(n);
    for (let i = 1; i < n; i++) e[i] = Math.max(0, (d[a + i] || 0) - ((d[a + i - 1] || 0) + (d[a + i - 2] || 0)) / 2);
    let best = 0,
      per = 25;
    for (let p = 15; p <= 50; p += 0.25) {
      let s = 0;
      for (let i = 0; i + p < n; i++) s += e[i] * (e[Math.round(i + p)] || 0);
      s *= 1 - Math.abs(Math.log2(p / 25)) * 0.25;
      if (s > best) {
        best = s;
        per = p;
      }
    }
    let ph = 0,
      bs = -1;
    for (let o = 0; o < per; o++) {
      let s = 0;
      for (let i = o; i < n; i += per) s += Math.max(e[Math.round(i)] || 0, e[Math.round(i) + 1] || 0);
      if (s > bs) {
        bs = s;
        ph = o;
      }
    }
    A.edit('Beat markers', () => {
      q.markers = q.markers.filter(x => !x.beat);
      for (let i = ph; i < n; i += per)
        q.markers.push({
          id: uid(),
          f: Math.round(c.s + (i / MD.PPS / (c.p?.sp ?? 1)) * q.fps),
          name: '',
          beat: true,
          color: '#8a8a8e',
        });
      q.markers.sort((a, b) => a.f - b.f);
    });
    toast(`${Math.round(((60 * MD.PPS) / per) * (c.p?.sp ?? 1))} beats a minute. Trims now snap to the beat.`);
  };
}
// ---- start screen
export function buildHome(A) {
  const when = t => {
    const d = (Date.now() - t) / 864e5;
    return d < 1 && new Date(t).getDate() === new Date().getDate()
      ? 'Today, ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : new Date(t).toLocaleDateString([], { dateStyle: 'medium' });
  };
  const el = h('section', { id: 'home', hidden: true, 'aria-label': 'Start' });
  $('#app').after(el);
  const fresh = n => {
    const p = M.newProject(n);
    return A.open(p);
  };
  const today = () => 'Edit ' + new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
  const begin = files =>
    A.openWith(async () => {
      await fresh(today());
      const ms = await A.importFiles(files);
      if (ms.length) A.putMain(ms);
    });
  A.openWith = async f => {
    el.classList.add('busy');
    try {
      await f();
      el.hidden = true;
      $('#app').inert = false;
      A.layout();
      A.tl.size?.();
      A.tl.fit();
    } catch (e) {
      console.error(e);
      toast(e.message);
    }
    el.classList.remove('busy');
  };
  const pick = () => {
    const f = $('#file');
    f.accept = 'video/*,image/*,audio/*,.mkv,.mov';
    f.value = '';
    f.onchange = () => f.files.length && begin([...f.files]);
    f.click();
  };
  A.home = async () => {
    A.pause();
    A.panels.close();
    await A.flush();
    el.hidden = false;
    $('#app').inert = true;
    const all = (await MD.store.all('projects').catch(() => [])).sort((a, b) => b.modified - a.modified),
      card = r => {
        let p;
        try {
          p = JSON.parse(r.json);
        } catch {
          return '';
        }
        const q = p.seqs.find(s => s.id === p.active) || p.seqs[0],
          c = q.clips
            .filter(c => c.type === 'av')
            .map(c => p.media.find(m => m.id === c.m))
            .find(m => m?.thumb || m?.poster),
          len = clock(M.seqEnd(q) / q.fps);
        const row = h(
          'div',
          { class: 'proj' },
          h(
            'button',
            { class: 'open', onclick: () => A.openWith(() => A.open(p)) },
            h(
              'span',
              { class: 'th', style: c ? { backgroundImage: `url("${c.thumb || c.poster}")` } : {} },
              c ? '' : icon('film'),
              h('em', null, len),
            ),
            h('span', { class: 'tx' }, h('b', null, r.name), h('small', null, when(r.modified))),
          ),
          btn('ellipsis', 'Options for ' + r.name, e => {
            const b = e.currentTarget.getBoundingClientRect();
            menu(b.right - 200, b.bottom, [
              [
                'Earlier versions',
                async () => {
                  await A.openWith(() => A.open(p));
                  A.versions();
                },
              ],
              [
                'Duplicate',
                async () => {
                  const n = { ...p, id: uid(), name: p.name + ' copy', modified: Date.now() };
                  await MD.store.put('projects', {
                    id: n.id,
                    name: n.name,
                    modified: n.modified,
                    json: JSON.stringify(n),
                  });
                  A.home();
                },
              ],
              [
                'Delete',
                async () => {
                  await A.trash(r);
                  row.remove();
                  toast(
                    r.name + ' deleted',
                    [
                      'Undo',
                      async () => {
                        await MD.store.put('projects', r);
                        A.home();
                      },
                    ],
                    8000,
                  );
                },
              ],
            ]);
          }),
        );
        return row;
      };
    const demo = A.samples.video[0];
    el.replaceChildren(
      h(
        'div',
        { class: 'in' },
        h(
          'button',
          {
            class: 'tophoto',
            onclick: () =>
              window.parent.studio ? window.parent.studio.goto('photo') : (location.href = '../index.html'),
          },
          icon('image'),
          'Photo',
        ),
        h(
          'button',
          { class: 'new', onclick: pick },
          h('i', null, icon('plus')),
          h(
            'span',
            null,
            h('b', null, 'New project'),
            h('small', null, 'Choose videos, photos or music. They are placed in order and stay on this device.'),
          ),
        ),
        h(
          'div',
          { class: 'alt' },
          h(
            'button',
            { class: 'b', onclick: () => A.openWith(() => fresh(today())) },
            icon('file-plus'),
            'Empty project',
          ),
          h(
            'button',
            {
              class: 'b',
              onclick: () => {
                const f = $('#file');
                f.accept = '.json,application/json';
                f.value = '';
                f.onchange = () => f.files[0] && A.openWith(() => A.openFile(f.files[0]));
                f.click();
              },
            },
            icon('folder'),
            'Open project file',
          ),
        ),
        all.length ? h('h2', null, 'Your projects') : '',
        all.length ? h('div', { class: 'projs' }, all.map(card)) : '',
        h('h2', null, 'Try it with real footage'),
        h(
          'button',
          {
            class: 'demo',
            'data-demo': '1',
            style: {
              backgroundImage: `linear-gradient(#0000 40%,#000c),url("${demo.poster.replace('.jpg', '-l.jpg')}")`,
            },
            onclick: () => A.openWith(async () => A.open(await A.demo())),
          },
          h(
            'span',
            null,
            h('b', null, 'Open the finished demo'),
            h('small', null, 'Big Buck Bunny, by the Blender Foundation, cut with music, titles and transitions'),
          ),
        ),
        h('p', { class: 'note' }, 'Everything runs in this browser. Your files are not uploaded.'),
      ),
    );
  };
  return el;
}
