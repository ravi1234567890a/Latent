// The Color page: node graph, palettes under the picture, a strip of clips, and stills to compare against.
// The node graph is also a section of the Color tab on the Edit page and a sheet on the phone.
import { $, h, btn, icon, toast, menu, ask, select, field } from './ui.js';
import * as M from './model.js';
import * as X from './export.js';
import { rangeFor } from './color.js';
import { BLENDS, BLEND_MENU } from './gl.js';
import {
  NODE,
  KEYDEF,
  nodesOf,
  stepsOf,
  windowsOf,
  nodeView,
  before,
  addNode,
  removeNode,
  setKind,
  takeGrade,
  putGrade,
} from './nodes.js';
const { val, uid, end } = M;
const NS = 'http://www.w3.org/2000/svg';

export function mount(A, P, kit) {
  const S = A.S,
    raw = c => c && A.raw(c),
    on = () => A.page?.() === 'color';
  const st = { l: 'wheels', r: 'curves', see: false, bw: false, tops: {} };

  // ---------- node commands
  const node = () => S.node || 0;
  const go = i => {
    S.node = i;
    S.mask = null;
    P.right();
    A.overlay();
    A.request();
  };
  const add = kind => {
    const c = raw(A.vclip);
    if (!c) return toast('Select a clip first.');
    if ((c.nodes?.length || 0) > 30) return toast('A clip can have up to 32 nodes.');
    A.edit(
      { serial: 'Add node', par: 'Add parallel node', lay: 'Add layer node', before: 'Add node before' }[kind],
      () => {
        const i = addNode(c, node(), kind);
        A.S.node = i;
      },
    );
  };
  const flip = () => {
    const c = raw(A.vclip);
    if (!c) return;
    A.edit('Turn node on or off', () => {
      const i = node();
      if (i) c.nodes[i - 1].off = !c.nodes[i - 1].off;
      else if (c.nodeOff) delete c.nodeOff;
      else c.nodeOff = true;
    });
  };
  const drop = () => {
    const c = raw(A.vclip);
    if (!c) return;
    if (!node()) {
      A.edit('Clear node', () => {
        const g = takeGrade(c),
          keep = { ...g, p: {}, k: {}, masks: g.masks.filter(m => m.to !== 'color') };
        for (const n of ['curves', 'hsl', 'huec', 'ranges', 'lut', 'key', 'nodeOff']) delete keep[n];
        putGrade(c, keep);
      });
      return;
    }
    A.edit('Delete node', () => {
      A.S.node = removeNode(c, node());
    });
  };
  Object.assign(A, { addNode: add, node: go });

  // ---------- node pictures
  // the clip with everything after node i left out
  const upto = (c, i) => {
    if (!i) return { ...c, nodes: undefined };
    const b = before(c, i);
    return { ...b, nodes: [...(b.nodes || []), { ...c.nodes[i - 1], join: undefined }] };
  };
  let drawn = '',
    timer = 0;
  const pictures = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const c = raw(A.vclip),
        list = [...document.querySelectorAll('.ng canvas[data-n]')].filter(e => e.offsetParent);
      if (!c || !list.length || S.playing || A.C.lost) return;
      const q = A.q,
        inside = S.f >= c.s && S.f < end(c),
        k = 160 / Math.max(q.w, q.h),
        w = Math.max(2, Math.round(q.w * k)),
        hh = Math.max(2, Math.round(q.h * k)),
        key = S.f + JSON.stringify(c);
      if (!inside || (key === drawn && list.every(e => e._ok))) return;
      drawn = key;
      const { matte, see } = A.C;
      A.C.matte = A.C.see = null;
      try {
        for (const e of list) {
          const u = upto(c, +e.dataset.n);
          A.C.render(
            { ...q, clips: [{ ...u, tin: null, tout: null }], caps: { items: [] } },
            S.f,
            A.env,
            w * 2,
            hh * 2,
          );
          const r = A.C.read(w, hh);
          e.width = w;
          e.height = hh;
          e.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.px), w, hh), 0, 0);
          e._ok = true;
        }
      } catch (e) {
        console.warn(e);
      }
      Object.assign(A.C, { matte, see });
      A.request();
    }, 160);
  };

  // ---------- the graph
  const W = 112,
    H = 80,
    GX = 30,
    GY = 10;
  const line = (d, cl) => {
    const e = document.createElementNS(NS, 'path');
    e.setAttribute('d', d);
    if (cl) e.setAttribute('class', cl);
    return e;
  };
  const wire = (a, b) => {
    const m = Math.max(12, (b[0] - a[0]) / 2);
    return line(`M${a[0]} ${a[1]}C${a[0] + m} ${a[1]} ${b[0] - m} ${b[1]} ${b[0]} ${b[1]}`);
  };
  const more = (c, i, e) => {
    const b = e.currentTarget.getBoundingClientRect?.() || { left: e.clientX, bottom: e.clientY };
    S.node = i;
    P.right();
    menu(e.type === 'contextmenu' ? e.clientX : b.left, e.type === 'contextmenu' ? e.clientY : b.bottom + 4, [
      ['Add node after', () => add('serial'), 'Alt+S'],
      ['Add parallel node', () => add('par'), 'Alt+P'],
      ['Add layer node', () => add('lay'), 'Alt+L'],
      ['Add node before', () => add('before'), 'Shift+S'],
      '-',
      [nodesOf(c)[i].off ? 'Turn on' : 'Turn off', flip, 'Alt+D'],
      [
        'Rename…',
        async () => {
          const n = await ask('Node name', name(c, i));
          if (n != null)
            A.edit('Rename node', () => {
              const o = raw(c);
              if (i) o.nodes[i - 1].name = n.trim();
              else o.nodeName = n.trim();
            });
        },
      ],
      '-',
      [i ? 'Delete node' : 'Clear this node', drop],
    ]);
  };
  const name = (c, i) => (i ? c.nodes[i - 1].name : c.nodeName) || '';
  const graph = v => {
    const c = raw(v) || v,
      steps = stepsOf(c),
      rows = Math.max(...steps.map(s => s.of.length)),
      tall = Math.max(H, rows * (H + GY) - GY),
      svg = document.createElementNS(NS, 'svg'),
      f = h('div', { class: 'ngf', style: { height: tall + 24 + 'px' } }, svg);
    let x = 26,
      n = 0,
      from = [[10, 12 + tall / 2]];
    const dot = (X, Y, cl, l) =>
      f.append(h('i', { class: 'ngd ' + cl, title: l, style: { left: X + 'px', top: Y + 'px' } }));
    dot(10, 12 + tall / 2, 'src', 'The clip');
    for (const s of steps) {
      const y0 = 12 + (tall - (s.of.length * (H + GY) - GY)) / 2,
        out = [];
      s.of.forEach((d, j) => {
        const i = n++,
          y = y0 + j * (H + GY),
          mid = y + H / 2,
          sel = i === node();
        for (const a of from) svg.append(wire(a, [x, mid]));
        out.push([x + W, mid]);
        f.append(
          h(
            'button',
            {
              class: 'nd' + (sel ? ' on' : '') + (d.off ? ' off' : ''),
              'aria-pressed': String(sel),
              'aria-label': `Node ${i + 1}${name(c, i) ? ', ' + name(c, i) : ''}${d.off ? ', off' : ''}`,
              style: { left: x + 'px', top: y + 'px', width: W + 'px', height: H + 'px' },
              onclick: () => go(i),
              ondblclick: () => (go(i), flip()),
              oncontextmenu: e => (e.preventDefault(), more(c, i, e)),
            },
            h('canvas', { 'data-n': i, width: 160, height: 90 }),
            h(
              'span',
              null,
              h('b', null, i + 1),
              h('em', null, name(c, i)),
              d.key && icon('crosshair'),
              windowsOf(c, d.id).length ? icon('circle-dot') : null,
              d.off && icon('eye-off'),
            ),
          ),
        );
      });
      x += W;
      if (s.of.length > 1) {
        const mx = x + GX,
          my = 12 + tall / 2;
        for (const a of out) svg.append(wire(a, [mx, my]));
        const at = n - 1;
        f.append(
          h(
            'button',
            {
              class: 'ngm',
              title:
                s.kind === 'par'
                  ? 'Parallel: the changes add up. Click for layers.'
                  : 'Layers: lower nodes cover upper ones. Click for parallel.',
              'aria-label': s.kind === 'par' ? 'Parallel mixer' : 'Layer mixer',
              style: { left: mx + 'px', top: my + 'px' },
              onclick: () =>
                A.edit(s.kind === 'par' ? 'Mix as layers' : 'Mix as parallel', () =>
                  setKind(c, at, s.kind === 'par' ? 'lay' : 'par'),
                ),
            },
            icon(s.kind === 'par' ? 'plus' : 'layers'),
          ),
        );
        from = [[mx + 12, my]];
        x = mx + 12 + GX;
      } else {
        from = out;
        x += GX;
      }
    }
    for (const a of from) svg.append(wire(a, [x, 12 + tall / 2]));
    dot(x, 12 + tall / 2, 'out', 'The result');
    f.style.width = x + 14 + 'px';
    svg.setAttribute('width', x + 14);
    svg.setAttribute('height', tall + 24);
    const box = h('div', { class: 'ng', tabindex: -1 }, f);
    box.scrollLeft = st.sx || 0;
    box.onscroll = () => (st.sx = box.scrollLeft);
    requestAnimationFrame(() => {
      box.scrollLeft = st.sx || 0;
      const e = box.querySelector('.nd.on');
      if (e && (e.offsetLeft < box.scrollLeft || e.offsetLeft + W > box.scrollLeft + box.clientWidth))
        box.scrollLeft = e.offsetLeft - (box.clientWidth - W) / 2;
      pictures();
    });
    return box;
  };
  const tool = (ic, l, f, o = {}) =>
    h('button', { class: 'b' + (o.on ? ' on' : ''), title: o.t || l, onclick: f, ...(o.a || {}) }, icon(ic), l);
  const nodeUI = v => {
    const c = raw(v) || v,
      i = Math.min(node(), c.nodes?.length || 0),
      d = nodesOf(c)[i],
      g = nodeView(c, i),
      step = stepsOf(c).find(s => s.of.some(o => o.id === d.id));
    const see = tool(
      'eye',
      'Highlight',
      () => {
        st.see = !st.see;
        see.classList.toggle('on', st.see);
        see.setAttribute('aria-pressed', String(st.see));
        A.request();
      },
      { on: st.see, t: 'Show only what this node touches (Shift+H)', a: { 'aria-pressed': String(st.see) } },
    );
    A.C.see = () => {
      if (!st.see || !see.isConnected || !see.offsetParent) return null;
      const o = raw(A.vclip);
      return o ? { id: nodesOf(o)[Math.min(node(), o.nodes?.length || 0)].id, bw: st.bw } : null;
    };
    const has = c.nodes?.length || c.key || c.nodeOff;
    return [
      h(
        'div',
        { class: 'bar' },
        tool('plus', 'Serial', () => add('serial'), { t: 'Add a node after this one (Alt+S)' }),
        tool('unfold-horizontal', 'Parallel', () => add('par'), {
          t: 'Add a node beside this one; the changes add up (Alt+P)',
        }),
        tool('layers', 'Layer', () => add('lay'), { t: 'Add a node that covers this one (Alt+L)' }),
        tool('arrow-left-to-line', 'Before', () => add('before'), { t: 'Add a node in front of this one (Shift+S)' }),
      ),
      graph(c),
      h(
        'div',
        { class: 'bar' },
        see,
        tool(d.off ? 'eye-off' : 'eye', d.off ? 'Off' : 'On', flip, { t: 'Turn this node on or off (Alt+D)' }),
        btn('ellipsis', 'More for this node', e => more(c, i, e), { class: 'b' }),
        btn('trash-2', i ? 'Delete node' : 'Clear this node', drop, { class: 'b' }),
      ),
      has && kit.param(g, 'nmix', 'Strength', 0, 100),
      step.kind === 'lay' && d.join
        ? field(
            'Layer mode',
            select(
              BLEND_MENU.map(b => [b, BLENDS[b]]),
              d.blend || 0,
              b =>
                A.edit('Layer mode', () => {
                  if (+b) c.nodes[i - 1].blend = +b;
                  else delete c.nodes[i - 1].blend;
                }),
            ),
          )
        : null,
    ];
  };
  kit.color.nodes = v => h('div', { class: 'nodes' }, nodeUI(v));
  // which node the phone's color sheets change
  kit.color.nodeChips = v => {
    const c = raw(v);
    if (!c?.nodes?.length) return null;
    return h(
      'div',
      { class: 'chips nch' },
      nodesOf(c).map((d, i) =>
        h(
          'button',
          { 'aria-pressed': String(i === node()), onclick: () => go(i) },
          'Node ' + (i + 1) + (name(c, i) ? ': ' + name(c, i) : ''),
        ),
      ),
    );
  };

  // ---------- palettes
  // the key of a node: which colors it changes
  const none = {
    p: {},
    k: {},
    curves: null,
    hsl: null,
    huec: null,
    ranges: [],
    lut: null,
    key: undefined,
    off: false,
    nodeOff: false,
  };
  const keyUI = g => {
    const live = () => A.gclip?.key || g.key || {},
      num = (n, l, a, z, step = 1) =>
        kit.slider(
          l,
          () => val(live(), n, A.local(A.vclip || g), KEYDEF[n]),
          v => {
            for (const k of kit.gsel()) kit.setParam((k.key ??= { p: {} }), n, v, A.local(A.vclip || g));
          },
          a,
          z,
          step,
          KEYDEF[n],
          g.key ? { key: kit.keyBtn(g.key, n, raw(g) || g, l, KEYDEF[n]) } : {},
        ),
      tap = more =>
        tool(more ? 'plus' : 'crosshair', more ? 'Add a color' : 'Pick a color', () =>
          kit.color.pick(
            g,
            () => none,
            rgb =>
              A.edit(more ? 'Add to key' : 'Pick key', () => {
                for (const k of kit.gsel()) {
                  const y = (k.key ??= { p: {} });
                  if (y.k) for (const n of ['h', 'hw', 's0', 's1', 'l0', 'l1']) delete y.k[n];
                  y.p = { ...y.p, ...rangeFor(rgb, more ? y.p : null) };
                  delete y.off;
                }
              }),
            more ? 'Tap another part to take in as well.' : 'Tap the color this node should change.',
          ),
        );
    return [
      h(
        'div',
        { class: 'bar' },
        tap(false),
        g.key && tap(true),
        g.key &&
          tool(
            'contrast',
            'Invert',
            () => A.edit('Invert key', () => kit.gsel().forEach(k => k.key && (k.key.inv = !k.key.inv))),
            {
              on: g.key.inv,
            },
          ),
        g.key &&
          tool(g.key.off ? 'eye-off' : 'eye', g.key.off ? 'Off' : 'On', () =>
            A.edit('Turn key on or off', () => kit.gsel().forEach(k => k.key && (k.key.off = !k.key.off))),
          ),
        g.key &&
          tool(
            'circle',
            'Matte',
            () => {
              st.bw = !st.bw;
              st.see = st.bw || st.see;
              P.right();
              A.request();
            },
            { on: st.bw && st.see, t: 'Show the matte in black and white' },
          ),
        g.key &&
          btn('trash-2', 'Remove the key', () => A.edit('Remove key', () => kit.gsel().forEach(k => delete k.key)), {
            class: 'b',
          }),
      ),
      !g.key
        ? h(
            'p',
            { class: 'note' },
            'Pick a color in the picture and this node only changes that color, such as skin, sky or grass.',
          )
        : h(
            'div',
            { class: 'two' },
            num('h', 'Hue', 0, 360),
            num('hw', 'Hue width', 1, 180),
            num('hs', 'Hue softness', 0, 90),
            num('s0', 'Saturation from', 0, 100),
            num('s1', 'Saturation to', 0, 100),
            num('ss', 'Saturation soft', 0, 50),
            num('l0', 'Light from', 0, 100),
            num('l1', 'Light to', 0, 100),
            num('ls', 'Light soft', 0, 50),
            num('clo', 'Clean black', 0, 100),
            num('chi', 'Clean white', 0, 100),
            num('blur', 'Edge blur', 0, 60, 0.5),
          ),
    ];
  };
  const windowUI = g => {
    const c = raw(g),
      id = nodesOf(c)[g[NODE] || 0].id,
      make = (ic, l, shape) =>
        tool(ic, l, () => {
          A.edit('Add window', () => {
            const s = Math.round(A.q.h * 0.6),
              m = {
                id: uid(),
                shape,
                to: id,
                p: shape === 'path' ? { feather: 20 } : { x: 0, y: 0, w: s, h: s, feather: 60 },
              };
            if (shape === 'path') {
              m.pts = [];
              m.draw = true;
              toast('Tap points on the picture. Tap the first point to close the shape.', null, 6000);
            }
            (c.masks ??= []).push(m);
            S.mask = m.id;
          });
          A.overlay();
        });
    return [
      h(
        'div',
        { class: 'bar' },
        make('circle', 'Ellipse', 'ellipse'),
        make('square', 'Rectangle', 'rect'),
        make('pen-tool', 'Draw', 'path'),
      ),
      windowsOf(c, id).length
        ? (c.masks || []).map((m, i) => m.to === id && kit.maskRow(c, m, i))
        : h(
            'p',
            { class: 'note' },
            'A window limits this node to one part of the picture. Drag it on the picture, soften its edge, and track it to follow someone.',
          ),
    ];
  };
  const lin = (g, l) =>
    h(
      'div',
      { class: 'two' },
      l.map(a => kit.param(g, ...a)),
    );
  const LEFT = {
    wheels: [
      'Wheels',
      g => [
        kit.color.wheels(g),
        lin(g, [
          ['temp', 'Temperature', -100, 100],
          ['tint', 'Tint', -100, 100],
          ['con', 'Contrast', -100, 100],
          ['piv', 'Pivot', 5, 95],
          ['sat', 'Saturation', 0, 200],
          ['hue', 'Hue', -180, 180],
        ]),
      ],
    ],
    light: [
      'Light',
      g => [
        !g[NODE] && kit.color.logField(raw(g)),
        lin(g, [
          ['exp', 'Exposure', -4, 4, 0.01],
          ['vib', 'Vibrance', -100, 100],
          ['hi', 'Highlights', -100, 100],
          ['sh', 'Shadows', -100, 100],
          ['wh', 'Whites', -100, 100],
          ['bl', 'Blacks', -100, 100],
        ]),
      ],
    ],
    looks: ['Looks', g => kit.color.looks(g)],
    finish: [
      'Finish',
      g =>
        lin(g, [
          ['sharp', 'Sharpen', 0, 100],
          ['clar', 'Clarity', -100, 100],
          ['fade', 'Faded film', 0, 100],
          ['grain', 'Grain', 0, 100],
          ['vig', 'Vignette', -100, 100],
          ['vigMid', 'Vignette size', 0, 100],
          ['vigF', 'Vignette soft', 0, 100],
        ]),
    ],
  };
  const RIGHT = {
    curves: ['Curves', g => kit.color.curves(g)],
    hue: ['Hue curves', g => kit.color.hueUI(g)],
    key: ['Key', keyUI],
    windows: ['Windows', windowUI],
    mixer: ['Mixer', g => kit.color.hslUI(g)],
    ranges: ['Color ranges', g => kit.color.rangeUI(g)],
  };
  const palette = (side, map, g) => {
    const b = h('div', { class: 'body', onscroll: () => (st.tops[st[side]] = b.scrollTop) });
    b.append(...[map[st[side]][1](g)].flat(9).filter(Boolean));
    requestAnimationFrame(() => (b.scrollTop = st.tops[st[side]] || 0));
    return h(
      'section',
      { class: 'pal' },
      h(
        'div',
        { class: 'tabs', role: 'tablist' },
        Object.entries(map).map(([k, [l]]) =>
          h(
            'button',
            {
              role: 'tab',
              'aria-selected': String(k === st[side]),
              onclick: () => {
                st[side] = k;
                S.mask = null;
                P.right();
                A.overlay();
              },
            },
            l,
          ),
        ),
      ),
      b,
    );
  };
  const deck = h('section', { id: 'deck', class: 'only-d', 'aria-label': 'Color tools' }),
    strip = h('div', { class: 'cstrip', role: 'listbox', 'aria-label': 'Clips' }),
    pals = h('div', { class: 'pals' });
  deck.append(strip, pals);
  $('#app').append(deck);
  const paint = R => {
    A.C.matte = null;
    const g = A.gclip,
      empty = t => h('p', { class: 'empty' }, t);
    R.replaceChildren(
      h('div', { class: 'tabs' }, h('button', { 'aria-selected': 'true' }, 'Nodes')),
      h('div', { class: 'body' }, g ? nodeUI(g) : empty('Select a clip in the strip below to grade it.')),
    );
    const sc = h('section', { class: 'pal scp' });
    sc.append(h('div', { class: 'body' }, kit.color.scopeBox()));
    pals.replaceChildren(
      ...(g
        ? [palette('l', LEFT, g), palette('r', RIGHT, g)]
        : [h('section', { class: 'pal' }, empty('Nothing selected.'))]),
      sc,
    );
    kit.color.dressScope(sc);
    if (g) sc.lastChild.append(kit.color.colorBar(g));
    clips();
    requestAnimationFrame(() => P.scopes(true));
  };

  // ---------- clip strip
  const shots = new Map(); // clip id -> { key, el }
  let room = null,
    busy = false,
    later = 0;
  const list = () => {
    const kinds = new Set(M.videoTracks(A.q).map(t => t.id));
    return A.q.clips
      .filter(c => kinds.has(c.tr) && c.type !== 'title' && !c.off)
      .sort(
        (a, b) =>
          a.s - b.s ||
          M.videoTracks(A.q).findIndex(t => t.id === a.tr) - M.videoTracks(A.q).findIndex(t => t.id === b.tr),
      );
  };
  const graded = c => {
    const g = takeGrade(c);
    return !!(
      c.nodes ||
      c.curves ||
      c.lut ||
      c.hsl ||
      c.huec ||
      c.ranges?.length ||
      Object.keys(g.p).length ||
      Object.keys(g.k).length
    );
  };
  const clips = () => {
    const now = A.vclip?.id;
    strip.replaceChildren(
      ...list().map((c, i) => {
        const m = A.media(c.m),
          s = shots.get(c.id),
          pic = h('span', { class: 'im' });
        if (s?.el) pic.append(s.el);
        else if (m?.thumb || m?.poster) pic.style.backgroundImage = `url("${m.thumb || m.poster}")`;
        else if (c.type === 'color') pic.style.background = c.color;
        else pic.append(icon(c.type === 'adjust' ? 'sliders-horizontal' : 'film'));
        return h(
          'button',
          {
            role: 'option',
            class: c.id === now ? 'on' : '',
            'aria-selected': String(c.id === now),
            title: c.name,
            onclick: () => {
              if (S.f < c.s || S.f >= end(c)) A.seek(Math.floor(c.s + c.d / 2));
              A.select([...M.linked(A.q, new Set([c.id]))]);
            },
            oncontextmenu: e => {
              e.preventDefault();
              const from = raw(A.vclip);
              menu(e.clientX, e.clientY, [
                [
                  'Use the current clip’s grade here',
                  () => A.edit('Copy grade', () => putGrade(raw(c), takeGrade(from))),
                  '',
                  { disabled: !from || from.id === c.id },
                ],
                [
                  'Remove all color',
                  () => A.edit('Remove color', () => putGrade(raw(c), { p: {}, k: {}, masks: [] })),
                  '',
                  { disabled: !graded(c) },
                ],
              ]);
            },
          },
          pic,
          h(
            'span',
            { class: 'cn' },
            h('b', null, i + 1),
            h('em', null, c.name),
            graded(c) && h('i', { title: 'Has color work' }),
          ),
        );
      }),
    );
    clearTimeout(later);
    later = setTimeout(renderShots, 700);
  };
  const bye = () => {
    room?.close();
    room = null;
  };
  const renderShots = async () => {
    if (busy || !on() || S.playing) return;
    const key = c => JSON.stringify([c.m, c.in, c.d, c.p?.sp, takeGrade(c)]),
      todo = list().filter(c => c.type === 'av' && shots.get(c.id)?.key !== key(c) && A.media(c.m));
    if (!todo.length) return;
    busy = true;
    try {
      room = await kit.color.studio();
      for (const c of todo.slice(0, 80)) {
        if (!on() || S.playing) break;
        const px = await room.draw(c, Math.floor(c.s + c.d / 2)),
          full = h('canvas', { width: 320, height: 180 }),
          el = h('canvas', { width: 160, height: 90 });
        full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), 320, 180), 0, 0);
        el.getContext('2d').drawImage(full, 0, 0, 160, 90);
        shots.set(c.id, { key: key(c), el });
      }
    } catch (e) {
      console.warn(e);
    }
    bye();
    busy = false;
    if (on()) {
      const at = strip.scrollLeft;
      clips();
      strip.scrollLeft = at;
    }
  };

  // ---------- stills
  let wipe = null;
  const place = () => {
    if (wipe)
      Object.assign(wipe.el.style, {
        left: A.box.x + 'px',
        top: A.box.y + 'px',
        width: A.box.w + 'px',
        height: A.box.h + 'px',
      });
  };
  const layout = A.layout;
  A.layout = function (...a) {
    const r = layout.apply(this, a);
    place();
    return r;
  };
  const unwipe = () => {
    if (!wipe) return;
    URL.revokeObjectURL(wipe.url);
    wipe.el.remove();
    wipe = null;
  };
  const compare = async s => {
    const same = wipe?.id === s.id;
    unwipe();
    if (same) return P.left();
    const q = A.p.seqs.find(x => x.id === s.seq) || A.q,
      t = toast('Preparing the still…', null, 9000);
    try {
      const b = await X.still(
          A.p,
          { ...q, clips: [structuredClone(s.clip)], caps: { items: [] } },
          s.f,
          A.setup,
          q.w,
          q.h,
        ),
        url = URL.createObjectURL(b);
      unwipe();
      const img = h('img', { src: url, alt: 'Still ' + s.name, draggable: false }),
        bar = h('div', {
          class: 'wl',
          role: 'slider',
          tabIndex: 0,
          'aria-label': 'Move the split',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
        }),
        el = h(
          'div',
          { id: 'wipe' },
          img,
          bar,
          btn('x', 'Stop comparing', () => (unwipe(), P.left()), { class: 'b wx' }),
        );
      const set = v => {
        v = Math.max(0, Math.min(100, v));
        img.style.clipPath = `inset(0 ${100 - v}% 0 0)`;
        bar.style.left = v + '%';
        bar.setAttribute('aria-valuenow', Math.round(v));
        bar._v = v;
      };
      bar.onpointerdown = e => {
        e.preventDefault();
        bar.setPointerCapture(e.pointerId);
        bar.onpointermove = m => {
          const r = el.getBoundingClientRect();
          set(((m.clientX - r.left) / r.width) * 100);
        };
        bar.onpointerup = bar.onpointercancel = () => (bar.onpointermove = null);
      };
      bar.onkeydown = e => {
        const d = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        set(bar._v + d);
      };
      set(50);
      wipe = { id: s.id, el, url };
      $('#stage').append(el);
      place();
      P.left();
    } catch (e) {
      console.warn(e);
      toast('This still cannot be shown. Its clip may be missing.');
    }
    t?.remove();
  };
  const grab = () => {
    const c = raw(A.vclip);
    if (!c) return toast('Select a clip first.');
    if (S.f < c.s || S.f >= end(c)) A.seek(Math.floor(c.s + c.d / 2));
    const { see } = A.C;
    A.C.see = null;
    A.C.render(A.q, S.f, A.env, A.C.canvas.width, A.C.canvas.height);
    const k = 200 / Math.max(A.q.w, A.q.h),
      w = Math.round(A.q.w * k),
      hh = Math.round(A.q.h * k),
      r = A.C.read(w, hh),
      cv = h('canvas', { width: w, height: hh });
    A.C.see = see;
    cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.px), w, hh), 0, 0);
    A.edit('Grab still', () => {
      const l = (A.p.stills ??= []),
        n = Math.max(0, ...l.map(s => +s.name.match(/^Still (\d+)/)?.[1] || 0)) + 1;
      l.unshift({
        id: uid(),
        name: 'Still ' + n,
        seq: A.q.id,
        f: S.f,
        thumb: cv.toDataURL('image/jpeg', 0.72),
        clip: { ...structuredClone(c), tin: undefined, tout: undefined },
      });
      if (l.length > 60) l.pop();
    });
    A.request();
  };
  P.views.left.stills = b => {
    const l = A.p.stills || [];
    b.append(
      h(
        'div',
        { class: 'bar' },
        tool('camera', 'Grab still', grab, { t: 'Keep this frame and its grade (Ctrl+Alt+G)' }),
      ),
      l.length
        ? h(
            'div',
            { class: 'stills' },
            l.map(s => {
              const use = () => {
                const list = kit.kindSel(false);
                if (!list.length) return toast('Select a clip first.');
                A.edit('Apply still’s grade', () => list.forEach(c => putGrade(c, takeGrade(s.clip))));
              };
              return h(
                'div',
                { class: 'still' + (wipe?.id === s.id ? ' on' : '') },
                h(
                  'button',
                  {
                    class: 'pic',
                    title: 'Compare with this still',
                    'aria-pressed': String(wipe?.id === s.id),
                    onclick: () => compare(s),
                  },
                  h('img', { src: s.thumb, alt: s.name }),
                ),
                h(
                  'div',
                  { class: 'r' },
                  h('span', null, s.name),
                  btn('clipboard-paste', 'Use the grade of ' + s.name, use, {
                    title: 'Use this grade on the selected clips',
                  }),
                  btn('trash-2', 'Delete ' + s.name, () => {
                    if (wipe?.id === s.id) unwipe();
                    A.edit('Delete still', () => {
                      A.p.stills = A.p.stills.filter(x => x.id !== s.id);
                    });
                  }),
                ),
              );
            }),
          )
        : h(
            'p',
            { class: 'note' },
            'Grab a still to keep a frame with its grade. Click a still to compare it with the picture, or use its grade on another clip.',
          ),
    );
  };

  // ---------- page life
  const enter = () => {
    P.deck = paint;
    follow();
  };
  A.onPage.push((k, was) => {
    if (k === 'color') enter();
    else if (was === 'color') {
      P.deck = null;
      unwipe();
      S.mask = null;
    }
  });
  // the graded clip is the one under the playhead
  const follow = () => {
    if (!on() || S.playing || S.mask) return;
    const c = A.vclip;
    if (c && c.type !== 'title' && S.f >= c.s && S.f < end(c)) return;
    const u = list()
      .filter(o => S.f >= o.s && S.f < end(o))
      .at(-1);
    if (u && u.id !== c?.id) A.select([...M.linked(A.q, new Set([u.id]))]);
  };
  const time = P.time;
  let wait = 0;
  P.time = () => {
    time();
    if (!S.playing) pictures();
    if (!on()) return;
    clearTimeout(wait);
    wait = setTimeout(follow, 120);
  };
  const values = P.values;
  P.values = () => {
    values();
    pictures();
  };
  const KEYS = {
    'alt+KeyS': () => add('serial'),
    'alt+KeyP': () => add('par'),
    'alt+KeyL': () => add('lay'),
    'shift+KeyS': () => add('before'),
    'alt+KeyD': flip,
    'shift+KeyH': () => {
      st.see = !st.see;
      P.right();
      A.request();
    },
    'ctrl+alt+KeyG': grab,
  };
  addEventListener(
    'keydown',
    e => {
      if (
        !on() ||
        $('#layer').children.length ||
        e.target.matches?.('textarea,select,input:not([type=range]):not([type=checkbox])')
      )
        return;
      const f =
        KEYS[
          (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + e.code
        ];
      if (!f) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      f();
    },
    true,
  );
  addEventListener('resize', () => {
    const want = on() ? paint : null;
    if (P.deck !== want) {
      P.deck = want;
      P.right();
    }
  });
  if (on()) P.deck = paint;
}
