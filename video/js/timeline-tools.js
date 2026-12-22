// Timeline tools: trim mode with a two-up view, extend edit, trim to the playhead, marker list and the camera angle view.
import * as M from './model.js';
import * as E from './edit-ops.js';
import { $, h, btn, dialog, select, field, toast, mobile } from './ui.js';
import { rig } from './export.js';
const { end } = M;
const COLORS = [
  ['#ffc24a', 'Yellow'],
  ['#ff5a3c', 'Red'],
  ['#8fae6b', 'Green'],
  ['#4f9fd8', 'Blue'],
  ['#b58be0', 'Violet'],
];

export function mount(A) {
  const S = A.S,
    media = id => A.media(id),
    clip = id => A.q.clips.find(c => c.id === id),
    pos = o => (o.edge === 'start' ? clip(o.id).s : end(clip(o.id)));
  S.edits = [];

  // ---- a second, private compositor that draws small pictures without disturbing the preview
  let R = null,
    busy = false,
    again = null;
  const Q = {},
    proj = {
      get media() {
        return A.p.media;
      },
      get seqs() {
        return A.p.seqs;
      },
    };
  const draw = async (q, f, cv) => {
    Object.assign(Q, q);
    R ??= rig(proj, Q, A.setup, false);
    const W = 480,
      H = Math.round((W * q.h) / q.w) & ~1,
      r = await R;
    await r.draw(f, W, H);
    cv.width = W;
    cv.height = H;
    cv.getContext('2d').drawImage(r.canvas, 0, 0, W, H);
  };
  // runs one drawing job at a time and keeps only the newest one waiting
  const queue = async job => {
    if (busy) {
      again = job;
      return;
    }
    busy = true;
    try {
      await job();
    } catch (e) {
      console.warn(e);
      R = null;
    }
    busy = false;
    const n = again;
    again = null;
    if (n) queue(n);
    else if (!S.edits.length && !grid) free();
  };
  const free = () => {
    if (busy || !R) return;
    R.then(r => r.close()).catch(() => {});
    R = null;
  };

  // ---- trim mode
  const A1 = h('canvas'),
    B1 = h('canvas'),
    count = h('output', { 'aria-live': 'polite' }, '0'),
    kinds = h('div', { class: 'seg', role: 'group', 'aria-label': 'Trim type' }),
    amount = h('input', {
      type: 'text',
      inputmode: 'numeric',
      placeholder: '+0',
      'aria-label': 'Frames to trim, for example -12',
      onkeydown: e => {
        if (e.key !== 'Enter') return;
        const n = parseInt(e.target.value, 10);
        e.target.value = '';
        if (n) A.trimBy(n);
      },
    }),
    two = h(
      'div',
      { id: 'twoup', hidden: true, role: 'region', 'aria-label': 'Trim' },
      h(
        'div',
        { class: 'pics' },
        h('figure', null, A1, h('figcaption', null, 'Out')),
        h('figure', null, B1, h('figcaption', null, 'In')),
      ),
      h(
        'div',
        { class: 'ctl' },
        btn(null, 'Trim back five frames', () => A.trimBy(-5), { text: '−5' }),
        btn(null, 'Trim back one frame', () => A.trimBy(-1), { text: '−1' }),
        amount,
        btn(null, 'Trim forward one frame', () => A.trimBy(1), { text: '+1' }),
        btn(null, 'Trim forward five frames', () => A.trimBy(5), { text: '+5' }),
        kinds,
        btn(null, 'Trim to the playhead', () => A.extendEdit(), {
          text: 'To playhead',
          title: 'Trim to the playhead (E)',
        }),
        count,
        btn('x', 'Close trim', () => A.clearEdits()),
      ),
    );
  $('#stage').append(two);
  let total = 0,
    kind = 'trim';
  const showTwo = () => {
    S.edits = S.edits.filter(o => clip(o.id));
    const o = S.edits[S.edits.length - 1];
    two.hidden = !o || S.playing || !!S.source;
    if (two.hidden) return;
    count.textContent = (total > 0 ? '+' : '') + total + (S.edits.length > 1 ? ` · ${S.edits.length} edits` : '');
    kinds.replaceChildren(
      ...[
        ['trim', 'Trim'],
        ['ripple', 'Ripple'],
        ['roll', 'Roll'],
      ].map(([k, l]) =>
        h('button', { type: 'button', 'aria-pressed': String(kind === k), onclick: () => ((kind = k), showTwo()) }, l),
      ),
    );
    const f = pos(o);
    queue(async () => {
      await draw(A.q, Math.max(0, f - 1), A1);
      await draw(A.q, f, B1);
    });
  };
  A.clearEdits = () => {
    if (!S.edits.length) return;
    S.edits = [];
    two.hidden = true;
    A.tl.draw();
    free();
  };
  A.pickEdit = (id, edge, add) => {
    const has = S.edits.some(o => o.id === id && o.edge === edge);
    if (add) S.edits = has ? S.edits.filter(o => !(o.id === id && o.edge === edge)) : [...S.edits, { id, edge }];
    else S.edits = [{ id, edge }];
    if (S.tool === 'ripple' || S.tool === 'roll') kind = S.tool;
    else if (S.edits.length === 1) kind = 'trim';
    total = 0;
    A.pause();
    if (S.edits.length) showTwo();
    else A.clearEdits();
    A.tl.draw();
  };
  // the cut nearest the playhead on the target track
  const nearest = () => {
    const at = tr =>
      M.clipsOn(A.q, tr)
        .flatMap(c => [
          { id: c.id, edge: 'end', f: end(c) },
          { id: c.id, edge: 'start', f: c.s },
        ])
        .sort((a, b) => Math.abs(a.f - S.f) - Math.abs(b.f - S.f))[0];
    const sel = A.vclip || A.aclip,
      t = [sel?.tr, S.tv, ...M.videoTracks(A.q).map(t => t.id), S.ta].filter(Boolean);
    return t
      .filter(id => !M.track(A.q, id)?.lock)
      .map(at)
      .find(Boolean);
  };
  A.trimMode = () => {
    if (S.edits.length) return A.clearEdits();
    const o = nearest();
    if (!o) return toast('Add a clip first.');
    const c = clip(o.id),
      joined = o.edge === 'end' ? M.nextClip(A.q, c) : M.prevClip(A.q, c);
    A.pickEdit(o.id, o.edge);
    if (joined) kind = 'roll';
    A.seek(pos(o));
    showTwo();
  };
  const apply = (list, k, dist) => {
    const done = new Set();
    let moved = 0;
    A.edit({ trim: 'Trim', ripple: 'Ripple trim', roll: 'Rolling edit' }[k], () => {
      for (const o of list) {
        const c = clip(o.id);
        if (!c || done.has(c.id + o.edge)) continue;
        for (const m of [c, ...M.mates(A.q, c)]) done.add(m.id + o.edge);
        const d = E.trim(A.q, c, o.edge, dist(o), k, media);
        if (d) moved = d;
      }
    });
    if (!moved) toast('This edit cannot move further. The clip has no more media, or the track is locked.', null, 2200);
    return moved;
  };
  A.trimBy = n => {
    if (!S.edits.length) return;
    total += apply(S.edits, kind, () => n);
    const o = S.edits[S.edits.length - 1];
    if (o && clip(o.id)) A.seek(pos(o));
    showTwo();
  };
  // move the picked edits, or the nearest cut, to the playhead
  A.extendEdit = () => {
    const f = S.f;
    if (S.edits.length) apply(S.edits, kind, o => f - pos(o));
    else {
      const o = nearest();
      if (!o) return;
      const c = clip(o.id);
      apply([o], (o.edge === 'end' ? M.nextClip(A.q, c) : M.prevClip(A.q, c)) ? 'roll' : 'trim', o => f - pos(o));
    }
    showTwo();
  };
  // Q and W: trim the clip under the playhead and close the gap. Music and overlays that run across are not cut.
  A.topTail = side => {
    const q = A.q,
      f = S.f,
      on = c => c.s < f && end(c) > f && M.unlocked(q, c),
      c = (A.vclip && on(A.vclip) && A.vclip) || q.clips.find(c => c.tr === S.tv && on(c)) || q.clips.find(on);
    if (!c) return toast('Move the playhead over a clip first.');
    A.edit('Ripple trim to playhead', () =>
      E.trim(q, c, side, side === 'start' ? f - c.s : f - end(c), 'ripple', media),
    );
    if (side === 'start') A.seek(c.s);
  };
  for (const n of ['select', 'closeSource']) {
    const was = A[n];
    A[n] = function (...a) {
      A.clearEdits();
      return was.apply(A, a);
    };
  }
  const refresh = A.refresh;
  A.refresh = function (...a) {
    const r = refresh.apply(A, a);
    if (S.edits.length) showTwo();
    if (grid) gridDraw();
    return r;
  };

  // ---- markers
  A.editMarker = m => {
    const x = { name: m.name || '', note: m.note || '', color: m.color || COLORS[0][0], d: m.d || 0 };
    const d = dialog(
      'Marker at ' + M.tc(m.f, A.q.fps),
      h(
        'div',
        null,
        field(
          'Name',
          h('input', { type: 'text', value: x.name, 'aria-label': 'Name', oninput: e => (x.name = e.target.value) }),
        ),
        field(
          'Length',
          h('input', {
            type: 'text',
            value: M.tc(x.d, A.q.fps),
            'aria-label': 'Length',
            onchange: e => {
              const n = M.parseTc(e.target.value, A.q.fps);
              if (n != null) x.d = Math.max(0, n);
              e.target.value = M.tc(x.d, A.q.fps);
            },
          }),
        ),
        field(
          'Color',
          select(COLORS, x.color, v => (x.color = v), { 'aria-label': 'Color' }),
        ),
        field(
          'Note',
          h('textarea', { rows: 3, value: x.note, 'aria-label': 'Note', oninput: e => (x.note = e.target.value) }),
        ),
      ),
      [
        h('button', { class: 'b', onclick: () => (d.close(), drop(m.id)) }, 'Delete'),
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              document.activeElement?.blur();
              d.close();
              A.edit('Edit marker', () => {
                const k = A.q.markers.find(k => k.id === m.id);
                if (k) Object.assign(k, x, { d: x.d || undefined, note: x.note || undefined });
              });
            },
          },
          'Save',
        ),
      ],
    );
  };
  const drop = id => A.edit('Delete marker', () => (A.q.markers = A.q.markers.filter(m => m.id !== id)));
  A.nextMarker = dir => {
    const l = A.q.markers.map(m => m.f).sort((a, b) => a - b),
      f = dir > 0 ? l.find(f => f > S.f) : l.reverse().find(f => f < S.f);
    if (f == null) return toast(dir > 0 ? 'No marker after this point.' : 'No marker before this point.', null, 1500);
    A.seek(f);
    A.tl.follow();
  };
  A.markers = () => {
    const list = h('div', { class: 'mklist' }),
      find = h('input', {
        type: 'search',
        placeholder: 'Search markers',
        'aria-label': 'Search markers',
        oninput: () => fill(),
      });
    const fill = () => {
      const w = find.value.toLowerCase(),
        l = [...A.q.markers]
          .sort((a, b) => a.f - b.f)
          .filter(m => ((m.name || '') + ' ' + (m.note || '')).toLowerCase().includes(w));
      list.replaceChildren(
        ...(l.length
          ? l.map(m =>
              h(
                'div',
                { class: 'mk' },
                h('i', { style: { background: m.color || COLORS[0][0] } }),
                h(
                  'button',
                  { class: 'go-to', onclick: () => (d.close(), A.seek(m.f), A.tl.follow()) },
                  h('b', null, m.name || 'Marker'),
                  h('span', null, M.tc(m.f, A.q.fps) + (m.d ? ' · ' + M.tc(m.d, A.q.fps) + ' long' : '')),
                  m.note && h('span', null, m.note),
                ),
                btn('settings', 'Edit marker', () => (d.close(), A.editMarker(m))),
                btn('trash-2', 'Delete marker', () => (drop(m.id), fill())),
              ),
            )
          : [
              h(
                'p',
                { class: 'note' },
                w ? 'No markers match.' : 'No markers yet. Press M to add one at the playhead.',
              ),
            ]),
      );
    };
    const d = dialog('Markers', h('div', null, find, list), [
      h('button', { class: 'b', disabled: !A.q.markers.length, onclick: () => chapters() }, 'Copy as chapters'),
      h('button', { class: 'go', onclick: () => (d.close(), A.marker()) }, 'Add or remove at playhead'),
    ]);
    fill();
  };
  const chapters = async () => {
    const t = f => {
      const s = Math.floor(f / A.q.fps),
        p = n => String(n).padStart(2, '0');
      return s >= 3600
        ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`
        : `${Math.floor(s / 60)}:${p(s % 60)}`;
    };
    const l = [...A.q.markers].sort((a, b) => a.f - b.f).map(m => `${t(m.f)} ${m.name || 'Chapter'}`);
    if (A.q.markers.every(m => t(m.f) !== '0:00')) l.unshift('0:00 Start');
    try {
      await navigator.clipboard.writeText(l.join('\n'));
      toast('Chapters copied, ready for a video description.');
    } catch {
      toast('This browser did not allow copying.');
    }
  };
  A.markerItems = f => {
    const near = A.q.markers.filter(m => Math.abs(m.f - f) * A.tl.ppf < 9);
    return [...near.map(m => ['Edit marker…', () => A.editMarker(m)]), ['All markers…', () => A.markers()]];
  };
  A.clipMarkItems = c => {
    if (c.type !== 'av' || c.hold != null || c.k?.sp?.length || !M.unlocked(A.q, c)) return [];
    const inside = S.f >= c.s && S.f < end(c),
      at = M.clipMarks(c, A.q.fps).find(([f]) => Math.abs(f - S.f) <= 1);
    return [
      at
        ? ['Remove clip marker', () => A.edit('Remove clip marker', () => (c.marks = c.marks.filter(k => k !== at[1])))]
        : [
            'Add clip marker at playhead',
            () =>
              A.edit('Add clip marker', () =>
                (c.marks ??= []).push({ id: M.uid(), t: M.srcTime(c, S.f - c.s, A.q.fps), name: '' }),
              ),
            '',
            { disabled: !inside },
          ],
    ];
  };

  // ---- camera angles
  let grid = null,
    cells = [],
    last = '';
  const angles = () =>
    M.videoTracks(A.q)
      .map((t, n) => ({ t, n }))
      .filter(({ t }) => M.clipsOn(A.q, t.id).some(c => c.type === 'av' || c.type === 'seq'));
  const only = t => ({
    ...A.q,
    tracks: [{ ...t, hide: false }],
    clips: A.q.clips.filter(c => c.tr === t.id).map(c => (c.off ? { ...c, off: false } : c)),
    caps: { ...A.q.caps, on: false },
  });
  const gridDraw = () => {
    if (!grid) return;
    const l = angles();
    if (cells.length !== l.length || cells.some((c, i) => c.id !== l[i].t.id)) {
      cells = l.map(({ t, n }) => {
        const cv = h('canvas'),
          b = h(
            'button',
            { type: 'button', 'aria-label': `Camera ${n + 1}, ${t.name}`, onclick: () => pick(n) },
            cv,
            h('span', null, `${n + 1}  ${t.name}`),
          );
        return { id: t.id, cv, b };
      });
      grid.firstChild.replaceChildren(...cells.map(c => c.b));
      grid.style.setProperty('--n', Math.ceil(Math.sqrt(cells.length)));
    }
    const live = [...M.videoTracks(A.q)]
      .reverse()
      .find(t => !t.hide && M.clipsOn(A.q, t.id).some(c => !c.off && c.s <= S.f && end(c) > S.f));
    for (const c of cells) c.b.setAttribute('aria-pressed', String(c.id === live?.id));
    const key = S.f + ':' + A.hist.i + ':' + A.q.id;
    if (key === last || busy) return;
    last = key;
    const now = cells.map((c, i) => [only(l[i].t), c.cv]),
      f = S.f;
    queue(async () => {
      for (const [q, cv] of now) if (grid) await draw(q, f, cv);
    });
  };
  const pick = n => {
    if (S.playing) A.angle(n);
    else A.edit('Change angle ' + (n + 1), () => M.switchAngle(A.q, S.f, n));
    last = '';
    gridDraw();
  };
  A.angles = () => {
    if (grid) {
      clearInterval(grid.timer);
      grid.remove();
      grid = null;
      cells = [];
      free();
      A.tools();
      return;
    }
    if (angles().length < 2)
      return toast(
        'Put each camera on its own video track first. Select the clips and choose “Line up by sound” to match them.',
        null,
        6000,
      );
    A.clearEdits();
    grid = h(
      'div',
      { id: 'angles', role: 'region', 'aria-label': 'Camera angles' },
      h('div', { class: 'cams' }),
      h(
        'div',
        { class: 'ctl' },
        h('span', null, 'Click a camera to change this shot. While playing, a click or a number key cuts to it.'),
        btn('x', 'Close camera angles', () => A.angles()),
      ),
    );
    $('#stage').append(grid);
    last = '';
    grid.timer = setInterval(gridDraw, 120);
    gridDraw();
    A.tools();
  };
  A.moreTools = () => [
    h('hr'),
    btn('chevrons-left-right', 'Trim mode (Shift+T)', () => A.trimMode()),
    btn('flag', 'Markers (Alt+M)', () => A.markers()),
    btn('grid-2x2', 'Camera angles (Shift+0)', () => A.angles(), { class: grid ? 'on' : '', pressed: !!grid }),
  ];

  // ---- keys. These run before the main shortcuts so that an open trim can use the arrow keys.
  const trim = n => () => S.edits.length && (A.trimBy(n), true),
    run = f => () => (f(), true);
  const K = {
    'ctrl+arrowleft': trim(-1),
    'ctrl+arrowright': trim(1),
    'ctrl+shift+arrowleft': trim(-5),
    'ctrl+shift+arrowright': trim(5),
    BracketLeft: trim(-1),
    BracketRight: trim(1),
    'shift+BracketLeft': trim(-5),
    'shift+BracketRight': trim(5),
    escape: () => (S.edits.length ? (A.clearEdits(), true) : grid ? (A.angles(), true) : false),
    e: run(() => A.extendEdit()),
    'shift+t': run(() => A.trimMode()),
    'alt+KeyM': run(() => A.markers()),
    'shift+m': run(() => A.nextMarker(1)),
    'ctrl+shift+m': run(() => A.nextMarker(-1)),
    'shift+Digit0': run(() => A.angles()),
  };
  addEventListener(
    'keydown',
    e => {
      if (mobile() || $('#layer').children.length || S.source) return;
      if (e.target.matches?.('textarea,select,input:not([type=range]):not([type=checkbox])')) return;
      const m = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : ''),
        f = K[m + e.key.toLowerCase()] || K[m + e.code];
      if (!f || !f()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
