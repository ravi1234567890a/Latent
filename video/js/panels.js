// Every panel: library on the left, inspector on the right, plus the export, assistant and shortcut dialogs.
import * as M from './model.js';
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
  select,
  field,
  check,
  sec,
  clock,
  bytes,
} from './ui.js';
import { FX, BLENDS, BLEND_MENU, curveFn } from './gl.js';
import * as MD from './media.js';
import { TITLE, TITLES, ANIMS, CAPS, CAPSTYLES, fontSet } from './text.js';
import { FORMATS, PRESETS, supported, exportSeq } from './export.js';
import * as AI from './ai.js';
import { setParam, finishPath, COLOR } from './app.js';
import { dsp } from './audio.js';
import { buildPhone } from './phone.js';
import { MODS } from './mods.js';
const { end, val, uid, clamp, DEF, ANIM } = M;
const LT = [
    ['media', 'Media', 'film'],
    ['effects', 'Effects', 'wand-sparkles'],
    ['trans', 'Transitions', 'blend'],
    ['titles', 'Titles', 'type'],
    ['captions', 'Captions', 'captions'],
    ['audio', 'Audio', 'music'],
  ],
  RT = [
    ['clip', 'Clip'],
    ['color', 'Color'],
    ['sound', 'Sound'],
    ['history', 'History'],
  ];
export function buildPanels(A) {
  const S = A.S,
    P = {},
    L = $('#left'),
    R = $('#right'),
    upd = [];
  let tick = null;
  const esc = s => s;
  let ph;
  const tabs = (list, cur, on) =>
    mobile()
      ? ph.head()
      : h(
          'div',
          { class: 'tabs', role: 'tablist' },
          mobile() ? btn('chevron-down', 'Close panel', () => P.close()) : null,
          list.map(([k, l]) =>
            h('button', { role: 'tab', 'aria-selected': String(k === cur), onclick: () => on(k) }, l),
          ),
        );
  P.show = (k, focus) => {
    if (mobile()) return ph.show(k, focus);
    if (RT.some(t => t[0] === k)) {
      S.itab = k;
      if (focus) (sec.state ??= {})['c-' + focus] = true;
      right();
      if (mobile()) {
        L.classList.remove('open');
        R.classList.add('open');
        nav();
      }
      if (focus) setTimeout(() => R.querySelector(`[data-k="c-${focus}"]`)?.scrollIntoView({ block: 'start' }));
    } else {
      S.tab = k;
      left();
      if (mobile()) {
        R.classList.remove('open');
        L.classList.add('open');
        nav();
      }
    }
  };
  P.close = () => {
    if (mobile()) return ph.close();
    L.classList.remove('open');
    R.classList.remove('open');
    nav();
  };
  const nav = () => {
    if (mobile()) return ph.bar();
    const N = [
      ['media', 'Media', 'film'],
      ['clip', 'Edit', 'sliders-horizontal'],
      ['color', 'Color', 'palette'],
      ['sound', 'Sound', 'audio-lines'],
      ['titles', 'Text', 'type'],
      ['effects', 'Effects', 'wand-sparkles'],
      ['more', 'More', 'ellipsis'],
    ];
    const cur = L.classList.contains('open') ? S.tab : R.classList.contains('open') ? S.itab : null;
    $('#nav').replaceChildren(
      ...N.map(([k, l, i]) =>
        h(
          'button',
          {
            class: cur === k ? 'on' : '',
            'aria-label': l,
            onclick: e => {
              if (k === 'more') {
                const r = e.currentTarget.getBoundingClientRect();
                return menu(r.left, r.top - 360, [
                  ['Transitions', () => P.show('trans'), '', { icon: 'blend' }],
                  ['Captions', () => P.show('captions'), '', { icon: 'captions' }],
                  ['Audio', () => P.show('audio'), '', { icon: 'music' }],
                  ['History', () => P.show('history'), '', { icon: 'history' }],
                  ['Assistant', () => P.assistant(), '', { icon: 'sparkles' }],
                  ['Sequence settings', () => P.seqSettings(), '', { icon: 'settings' }],
                  ['Export this frame', () => A.frameOut(), '', { icon: 'camera' }],
                ]);
              }
              cur === k ? P.close() : P.show(k);
            },
          },
          icon(i),
          l,
        ),
      ),
    );
  };
  const keepScroll = (el, f) => {
    const t = el.querySelector('.body')?.scrollTop,
      k = el.dataset.k;
    f();
    const b = el.querySelector('.body');
    if (b && k === el.dataset.k) b.scrollTop = t || 0;
  };

  // ================= library
  const V = { left: {} };
  const drag = d => ({
    draggable: !matchMedia('(pointer:coarse)').matches,
    ondragstart: e => {
      A.drag = d;
      e.dataTransfer.setData('text/plain', 'latent');
      e.dataTransfer.effectAllowed = 'copy';
    },
    ondragend: () => {
      A.drag = null;
    },
  });
  function left() {
    const old = L.dataset.k;
    L.dataset.k = S.tab;
    const b = h('div', { class: 'body' });
    V.left[S.tab](b);
    L.replaceChildren(
      tabs(LT, S.tab, k => {
        S.tab = k;
        left();
        nav();
      }),
      b,
    );
    L.querySelector('.tabs [aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    void old;
  }
  P.take = m => {
    if (ph.rep) {
      const id = ph.rep;
      ph.close();
      return A.swap(id, m);
    }
    const o = ph.cur === 'overlay';
    ph.close();
    if (m.kind === 'audio') A.addSound(m);
    else o ? A.addOver(m) : A.putMain([m]);
  };
  const mediaUse = m =>
    A.p.seqs.reduce(
      (n, s) =>
        n +
        s.clips.filter(c => c.m === m.id && M.track(s, c.tr)?.kind === (m.kind === 'audio' ? 'audio' : 'video')).length,
      0,
    );
  const cardFor = (m, get, own) => {
    const im = h('div', { class: 'im', 'data-m': m.id }, m.kind === 'audio' ? icon('music') : '');
    if (m.thumb || m.poster) im.style.backgroundImage = `url("${m.thumb || m.poster}")`;
    const info = own
      ? [
          m.kind === 'image' ? `${m.width} × ${m.height}` : clock(m.duration),
          m.fps && `${m.fps} fps${m.vfr ? ', variable' : ''}`,
          own && mediaUse(m) ? `used ${mediaUse(m)}×` : '',
        ]
      : [clock(m.duration), m.lic];
    const act = () => get().then(x => (mobile() ? P.take(x) : A.addMedia(x)));
    return h(
      'div',
      {
        class: 'card' + (MD.missing.has(m.id) ? ' off' : ''),
        role: 'button',
        tabIndex: 0,
        'aria-label': m.name,
        title: m.credit || m.name,
        onclick: () => (mobile() ? get().then(x => P.take(x)) : get().then(x => A.openSource(x))),
        onkeydown: e => {
          if (e.key === 'Enter' && e.target === e.currentTarget) act();
        },
        oncontextmenu: e => {
          if (own) {
            e.preventDefault();
            mediaMenu(m, e);
          }
        },
        ...drag({
          media: () => {
            let x = A.media(m.id);
            if (!x) {
              x = structuredClone(m);
              A.p.media.push(x);
            }
            return x;
          },
          len: m.duration || 5,
        }),
      },
      im,
      h(
        'div',
        { class: 'c' },
        h('b', null, m.name),
        h('small', null, MD.missing.has(m.id) ? 'Offline. Import it again.' : info.filter(Boolean).join(' · ')),
      ),
      btn(
        'plus',
        'Add ' + m.name + ' to the timeline',
        e => {
          e.stopPropagation();
          act();
        },
        { class: 'add' },
      ),
    );
  };
  const mediaMenu = (m, e) =>
    menu(e.clientX, e.clientY, [
      ['Open in source monitor', () => A.openSource(m)],
      ['Insert at playhead', () => A.addMedia(m, 'insert')],
      [
        'Rename',
        async () => {
          const n = await ask('Rename', m.name);
          if (n)
            A.edit('Rename media', () => {
              m.name = n;
            });
        },
      ],
      [
        'Move to bin…',
        async () => {
          const n = await ask('Bin name (leave empty for none)', m.bin || '');
          if (n != null)
            A.edit('Move to bin', () => {
              m.bin = n.trim() || undefined;
            });
        },
      ],
      [
        'Replace file…',
        () => {
          const f = $('#file');
          f.accept = '';
          f.value = '';
          f.onchange = async () => {
            const x = f.files[0];
            if (!x) return;
            try {
              const n = { kind: m.kind };
              await MD.probe(x, n);
              MD.setFile(m.id, x);
              await MD.store.put('files', { id: m.id, blob: x }).catch(() => {});
              A.F.clear();
              A.edit('Replace file', () => {
                Object.assign(m, n, { name: x.name, src: { type: 'file' }, thumb: n.thumb, proxy: false });
              });
            } catch (e) {
              toast(e.message);
            }
          };
          f.click();
        },
      ],
      m.kind === 'video' && [
        m.proxy ? 'Proxy is ready' : 'Make a light editing copy (proxy)',
        async () => {
          const p = progress('Making a proxy');
          try {
            await MD.makeProxy(m, f => p.set('Encoding a 540p copy. Export still uses the original.', f));
            A.F.clear();
            A.commit('Proxy', A.view());
            toast('Proxy ready');
          } catch (e) {
            toast(e.message);
          }
          p.close();
        },
        '',
        { disabled: m.proxy },
      ],
      '-',
      [
        'Remove from project',
        async () => {
          if (
            mediaUse(m) &&
            !(await confirmBox(
              'Remove this file?',
              `“${m.name}” is used in ${mediaUse(m)} place${mediaUse(m) > 1 ? 's' : ''}. Those clips will be removed too. You can undo this.`,
              'Remove',
            ))
          )
            return;
          A.edit('Remove media', () => {
            A.p.media.splice(A.p.media.indexOf(m), 1);
            for (const s of A.p.seqs) s.clips = s.clips.filter(c => c.m !== m.id);
          });
        },
      ],
    ]);
  V.left.media = b => {
    const own = A.p.media,
      bins = [...new Set(own.map(m => m.bin).filter(Boolean))].sort(),
      qy = (V.mq || '').toLowerCase(),
      show = own.filter(m => (!V.bin || m.bin === V.bin) && (m.name + ' ' + (m.bin || '')).toLowerCase().includes(qy));
    b.append(
      h(
        'div',
        { class: 'bar nw' },
        h('button', { class: 'go', onclick: () => A.pick() }, icon('plus'), 'Import'),
        h('input', {
          type: 'search',
          placeholder: 'Search',
          'aria-label': 'Search media',
          value: V.mq || '',
          oninput: e => {
            V.mq = e.target.value;
            const g = b.querySelector('.own');
            const k = V.mq.toLowerCase();
            for (const c of g.children) c.hidden = !c.getAttribute('aria-label').toLowerCase().includes(k);
          },
        }),
      ),
    );
    if (bins.length)
      b.append(
        h(
          'div',
          { class: 'chips' },
          [null, ...bins].map(x =>
            h(
              'button',
              {
                'aria-pressed': String((V.bin || null) === x),
                onclick: () => {
                  V.bin = x;
                  left();
                },
              },
              x || 'All',
            ),
          ),
        ),
      );
    b.append(
      h(
        'div',
        { class: 'grid own' },
        show.map(m => cardFor(m, async () => m, true)),
      ),
    );
    if (!own.length)
      b.append(h('p', { class: 'empty' }, 'Import video, sound or pictures, or start with the free clips below.'));
    const mk = h(
      'div',
      { class: 'sec', style: { marginTop: '16px' } },
      h(
        'h3',
        null,
        'Sequences',
        h(
          'span',
          { class: 't' },
          btn('plus', 'New sequence', () =>
            A.edit('New sequence', () => {
              const q = M.newSeq('Sequence ' + (A.p.seqs.length + 1), A.q.w, A.q.h, A.q.fps);
              A.p.seqs.push(q);
              A.useSeq(q.id);
            }),
          ),
          btn('settings', 'Sequence settings', () => P.seqSettings()),
        ),
      ),
      A.p.seqs.map(s =>
        h(
          'div',
          {
            class: 'li',
            role: 'button',
            tabIndex: 0,
            onclick: () => A.useSeq(s.id),
            onkeydown: e => {
              if (e.key === 'Enter' && e.target === e.currentTarget) A.useSeq(s.id);
            },
            ...drag({
              make: (f, tr) => {
                if (s.id === A.q.id) return toast('A sequence cannot contain itself.');
                const d = Math.round((M.seqEnd(s) / s.fps) * A.q.fps);
                if (!d) return;
                A.edit('Add sequence', () => {
                  const l = uid();
                  for (const [t, k] of [
                    [M.track(A.q, tr)?.kind === 'video' ? tr : S.tv, 0],
                    [S.ta, 1],
                  ]) {
                    M.overwriteRegion(A.q, t, f, f + d);
                    A.q.clips.push({
                      id: uid(),
                      tr: t,
                      s: f,
                      d,
                      type: 'seq',
                      seq: s.id,
                      in: 0,
                      name: s.name,
                      link: l,
                      p: {},
                    });
                  }
                });
              },
              len: M.seqEnd(s) / s.fps,
            }),
          },
          h(
            'span',
            null,
            h('b', null, s.name + (s.id === A.p.active ? ' (open)' : '')),
            h('small', null, `${s.w} × ${s.h}, ${s.fps} fps, ${clock(M.seqEnd(s) / s.fps)}`),
          ),
          btn('ellipsis', 'Options for ' + s.name, e => {
            e.stopPropagation();
            menu(e.clientX, e.clientY, [
              [
                'Rename',
                async () => {
                  const n = await ask('Sequence name', s.name);
                  if (n)
                    A.edit('Rename sequence', () => {
                      s.name = n;
                    });
                },
              ],
              [
                'Duplicate',
                () =>
                  A.edit('Duplicate sequence', () => {
                    const n = structuredClone(s);
                    n.id = uid();
                    n.name += ' copy';
                    A.p.seqs.push(n);
                  }),
              ],
              ['Make a vertical version', () => P.vertical(s)],
              [
                'Delete',
                () =>
                  A.edit('Delete sequence', () => {
                    A.p.seqs.splice(A.p.seqs.indexOf(s), 1);
                    for (const q of A.p.seqs) q.clips = q.clips.filter(c => c.seq !== s.id);
                    if (A.p.active === s.id) A.p.active = A.p.seqs[0].id;
                  }),
                '',
                { disabled: A.p.seqs.length < 2 },
              ],
            ]);
          }),
        ),
      ),
    );
    b.append(mk);
    const ph = h('div', { class: 'sec', id: 'shared' });
    b.append(ph);
    P.sharedList(ph);
    b.append(
      h(
        'div',
        null,
        h('h3', null, 'Free footage'),
        h('p', { class: 'note' }, 'Real clips under open licences. Hover or open one to see its credit.'),
        h(
          'div',
          { class: 'grid' },
          A.samples.video.map(s => cardFor(s, () => A.loadSample(s))),
        ),
        h('button', { style: { marginTop: '10px' }, onclick: P.credits }, 'Credits and licences'),
      ),
    );
  };
  P.sharedList = async el => {
    el ??= $('#shared');
    if (!el) return;
    let l = [];
    try {
      l = (await MD.shared.all()).filter(x => x.blob).sort((a, b) => b.createdAt - a.createdAt);
    } catch {}
    el.replaceChildren(
      h('h3', null, 'From the photo editor'),
      l.length
        ? h(
            'div',
            { class: 'grid' },
            l.slice(0, 40).map(s => {
              const m = {
                id: 'sh-' + s.id,
                name: s.name || 'Photo',
                kind: s.kind || 'image',
                width: s.width,
                height: s.height,
                duration: s.duration || 0,
                thumb: s.thumb,
                src: { shared: s.id },
                hasAudio: s.kind !== 'image',
              };
              return cardFor(m, async () => {
                let x = A.media(m.id);
                if (!x) {
                  MD.setFile(m.id, s.blob);
                  x = { ...m, src: { type: 'file' } };
                  await MD.probe(s.blob, x);
                  await MD.store.put('files', { id: x.id, blob: s.blob }).catch(() => {});
                  A.p.media.push(x);
                }
                return x;
              });
            }),
          )
        : h('p', { class: 'note', style: { margin: 0 } }, 'Photos you send from the Photo workspace appear here.'),
    );
  };
  P.thumbs = () => {
    for (const e of L.querySelectorAll('[data-m]')) {
      const m = A.media(e.dataset.m);
      if (m?.thumb && !e.style.backgroundImage) e.style.backgroundImage = `url("${m.thumb}")`;
    }
  };
  P.credits = () =>
    dialog(
      'Credits and licences',
      h(
        'div',
        null,
        h(
          'table',
          null,
          h(
            'tbody',
            null,
            [...A.samples.video, ...A.samples.music].map(s =>
              h(
                'tr',
                null,
                h('td', null, h('b', null, s.name)),
                h('td', null, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.credit), ', ' + s.lic),
              ),
            ),
            [
              [
                'Sound effects',
                'SFX Kit by Wyzowl, and Alvana Audio ambience',
                'CC0',
                'https://github.com/wyzowl/sfx-kit',
              ],
              [
                'Film looks',
                'Film-Luts by Yahia Angelo, from G’MIC',
                'MIT',
                'https://github.com/YahiaAngelo/Film-Luts',
              ],
              ['Transitions', 'GL Transitions, by many authors', 'MIT', 'https://gl-transitions.com'],
              ['Media library', 'Mediabunny', 'MPL 2.0', 'https://mediabunny.dev'],
              ['Speech model', 'NVIDIA NeMo Conformer CTC small', 'CC BY 4.0', 'https://github.com/k2-fsa/sherpa-onnx'],
              ['People and faces', 'MediaPipe', 'Apache 2.0', 'https://github.com/google-ai-edge/mediapipe'],
              ['Fonts', 'Fontsource, open font licences', 'OFL and Apache', 'https://fontsource.org'],
              ['Icons', 'Lucide', 'ISC', 'https://lucide.dev'],
            ].map(([n, c, l, u]) =>
              h(
                'tr',
                null,
                h('td', null, h('b', null, n)),
                h('td', null, h('a', { href: u, target: '_blank', rel: 'noopener' }, c), ', ' + l),
              ),
            ),
          ),
        ),
      ),
      null,
    );
  const listSearch = (b, key, ph, render) => {
    const box = h('div');
    b.append(
      h(
        'div',
        { class: 'bar' },
        h('input', {
          type: 'search',
          placeholder: ph,
          'aria-label': ph,
          value: V[key] || '',
          oninput: e => {
            V[key] = e.target.value;
            render(box, V[key].toLowerCase());
          },
        }),
      ),
      box,
    );
    render(box, (V[key] || '').toLowerCase());
  };
  V.left.effects = b => {
    P.freshPreviews();
    b.append(
      h(
        'div',
        { class: 'bar' },
        h(
          'button',
          {
            class: 'b',
            onclick: () => A.addSpecial('adjust', { name: 'Adjustment layer' }),
            ...drag({ make: (f, tr) => A.addSpecial('adjust', { name: 'Adjustment layer' }, f, tr) }),
          },
          icon('layers'),
          'Adjustment layer',
        ),
        h(
          'button',
          {
            class: 'b',
            onclick: () => A.addSpecial('color', { name: 'Color matte', x: { color: '#20242c' } }),
            ...drag({
              make: (f, tr) => A.addSpecial('color', { name: 'Color matte', x: { color: '#20242c' } }, f, tr),
            }),
          },
          icon('square'),
          'Color matte',
        ),
      ),
    );
    listSearch(b, 'fxq', 'Search effects', (box, q) => {
      const g = {};
      for (const [k, d] of Object.entries(FX))
        if ((d[0] + d[1]).toLowerCase().includes(q)) (g[d[1]] ??= []).push([k, d]);
      const T = [
        ['Stabilize', 'image', () => A.steady()],
        ['Detect scene cuts', 'scissors', () => A.scenes()],
        ['Insert freeze frame', 'snowflake', () => A.hold()],
        ['Line up clips by sound', 'audio-lines', () => A.syncClips()],
        ['Vertical version with auto reframe', 'crosshair', () => P.vertical(A.q)],
      ].filter(t => t[0].toLowerCase().includes(q));
      box.replaceChildren(
        ...Object.entries(g).map(([n, l]) =>
          h(
            'div',
            { class: 'sec' },
            h('h3', null, n),
            h(
              'div',
              { class: 'pvg' },
              l.map(([k, d]) =>
                h(
                  'button',
                  { class: 'pvc', title: d[0], onclick: () => A.applyFx(k), ...drag({ fx: k }) },
                  P.preview('fx', k),
                  h('b', null, d[0]),
                ),
              ),
            ),
          ),
        ),
        T.length
          ? h(
              'div',
              { class: 'sec' },
              h('h3', null, 'Tools'),
              T.map(([l, i, f]) => h('button', { class: 'li', onclick: f }, icon(i), h('span', null, h('b', null, l)))),
            )
          : '',
        !T.length && !Object.keys(g).length ? h('p', { class: 'empty' }, 'No effect matches that.') : '',
      );
    });
  };
  const nice = n =>
    n
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, c => c.toUpperCase())
      .replace(/ [A-Z]/g, c => c.toLowerCase());
  V.left.trans = b => {
    P.freshPreviews();
    b.append(
      h('p', { class: 'note' }, 'Choose one to add it to the cut nearest the playhead, or drag it onto a clip edge.'),
    );
    const tags = [
      'wipe',
      'zoom',
      '3d',
      'slide',
      'light',
      'dissolve',
      'liquid',
      'retro',
      'paper',
      'glitch',
      'organic',
      'shape',
      'color',
    ];
    const ch = h('div', { class: 'chips' });
    b.append(ch);
    let draw;
    const chips = () =>
      ch.replaceChildren(
        ...[null, ...tags].map(t =>
          h(
            'button',
            {
              'aria-pressed': String((V.tt || null) === t),
              onclick: () => {
                V.tt = t;
                chips();
                draw();
              },
            },
            t ? t[0].toUpperCase() + t.slice(1) : 'All',
          ),
        ),
      );
    chips();
    listSearch(b, 'tq', 'Search ' + A.trans.length + ' transitions', (box, q) => {
      draw = () => {
        const first = [
          'Fade',
          'FadeColor',
          'WhipPan',
          'CrossZoom',
          'FilmBurn',
          'Directional',
          'DirectionalWipe',
          'ClockWipe',
        ];
        const l = A.trans
          .filter(
            t =>
              (!V.tt || t.tags.includes(V.tt)) &&
              (nice(t.name) + ' ' + t.description + ' ' + t.tags.join(' '))
                .toLowerCase()
                .includes((V.tq || '').toLowerCase()),
          )
          .sort(
            (a, b) =>
              (first.includes(a.name) ? first.indexOf(a.name) : 99) -
              (first.includes(b.name) ? first.indexOf(b.name) : 99),
          );
        let n = 60;
        const show = () => {
          box.replaceChildren(
            h(
              'div',
              { class: 'pvg' },
              l.slice(0, n).map(t =>
                h(
                  'button',
                  {
                    class: 'pvc',
                    title: `${nice(t.name)}: ${t.description}\nBy ${t.author}`,
                    onclick: () => A.applyTrans(t.name),
                    ...drag({ trans: t.name }),
                  },
                  P.preview('trans', t.name),
                  h('b', null, nice(t.name)),
                ),
              ),
            ),
            l.length > n
              ? h(
                  'button',
                  {
                    class: 'b',
                    style: { width: '100%', marginTop: '8px' },
                    onclick: () => {
                      n += 100;
                      show();
                    },
                  },
                  `Show more (${l.length - n})`,
                )
              : '',
            !l.length ? h('p', { class: 'empty' }, 'No transition matches that.') : '',
          );
        };
        show();
      };
      void q;
      draw();
    });
  };
  P.addTitle = i => {
    const [n, t, x, y] = TITLES[i],
      q = A.q,
      k = Math.min(q.w / 1920, q.h / 1080),
      T = { ...t, anim: t.anim };
    for (const f of ['size', 'w', 'h', 'bgPad']) if (T[f]) T[f] = Math.round(T[f] * k * (q.h > q.w ? 1.4 : 1));
    if (q.h > q.w && !T.shape) T.w = Math.round(q.w * 0.86);
    A.addSpecial('title', {
      name: n,
      dur: t.roll ? 8 : 4,
      p: { x: q.h > q.w ? 0 : Math.round((x * q.w) / 1920), y: Math.round((y * q.h) / 1080) },
      x: { text: T },
    });
    P.show('clip', 'text');
  };
  V.left.titles = b => {
    b.append(
      h(
        'p',
        { class: 'note' },
        'Added at the playhead on a free track. Everything about a title can be changed in the Clip panel.',
      ),
    );
    const g = h('div', { class: 'grid' });
    TITLES.forEach(([n, t], i) => {
      const s = h(
        'div',
        {
          class: 'im',
          style: t.shape
            ? {}
            : {
                color: '#fff',
                fontFamily: `"${t.font || 'Geist'}"`,
                fontWeight: t.weight,
                fontSize: '15px',
                whiteSpace: 'pre-line',
                textAlign: t.align || 'center',
                lineHeight: 1.2,
                background: t.bg ? t.bg.slice(0, 7) : '#111',
                padding: '6px',
              },
        },
        t.shape
          ? h('span', {
              style: {
                width: t.w > t.h * 4 ? '70%' : '34px',
                height: Math.min(34, Math.max(3, t.h / 10)) + 'px',
                background: t.color,
                borderRadius: t.shape === 'ellipse' ? '50%' : 0,
              },
            })
          : t.text.split('\n').slice(0, 2).join('\n'),
      );
      g.append(
        h(
          'button',
          { class: 'card', onclick: () => P.addTitle(i) },
          s,
          h('span', { class: 'c', style: { display: 'block' } }, h('b', null, n)),
        ),
      );
    });
    b.append(
      g,
      h(
        'div',
        { class: 'bar', style: { marginTop: '12px' } },
        h('button', { class: 'b', onclick: () => A.pick('.ttf,.otf,.woff,.woff2') }, icon('plus'), 'Add your own font'),
      ),
    );
    const miss = A.p.seqs
      .flatMap(s => s.clips)
      .filter(c => c.type === 'title' && c.text?.font && !fontSet.has(c.text.font));
    if (miss.length)
      b.append(
        h(
          'p',
          { class: 'note' },
          'Missing fonts: ' +
            [...new Set(miss.map(c => c.text.font))].join(', ') +
            '. Add the font files to bring those titles back.',
        ),
      );
  };

  // ----- captions and transcript
  const capStyle = f => {
    A.edit('Caption style', () => {
      Object.assign(A.q.caps.style, f);
      A.q.caps.on = true;
    });
  };
  P.transcribe = async () => {
    const q = A.q;
    if (!q.clips.some(c => M.track(q, c.tr).kind === 'audio' && !M.track(q, c.tr).mute))
      return toast('There is no sound on the timeline to transcribe.');
    if (
      q.caps.items.length &&
      !(await confirmBox(
        'Replace captions?',
        'This sequence already has captions. Transcribing replaces them. You can undo it.',
        'Replace',
      ))
    )
      return;
    const p = progress('Transcribing on this device');
    try {
      const w = await AI.transcribeSeq(A.p, q, (m, f) =>
        p.set(
          m === 'Loading speech model'
            ? 'Loading the speech model (46 MB, first time only)'
            : 'Listening to the timeline',
          f,
        ),
      );
      if (!w.length) toast('No speech was found.');
      else {
        A.edit('Transcribe', () => {
          q.caps.items = M.chunkWords(w, { max: q.caps.style.max || CAPS.max });
          q.caps.on = true;
        });
        toast(`${w.length} words. Check them, especially names.`);
      }
    } catch (e) {
      toast(e.message, null, 7000);
    }
    p.close();
  };
  V.left.captions = b => {
    const q = A.q,
      c = q.caps,
      st = { ...CAPS, ...c.style };
    b.append(
      h(
        'div',
        { class: 'bar' },
        h('button', { class: 'go', onclick: P.transcribe }, icon('mic'), 'Transcribe'),
        h('button', { class: 'b', onclick: () => A.pick('.srt,.vtt') }, 'Import'),
        h(
          'button',
          {
            class: 'b',
            disabled: !c.items.length,
            onclick: e => {
              menu(e.clientX, e.clientY, [
                [
                  'Subtitles (.srt)',
                  () =>
                    A.saveBlob(A.fname('srt'), new Blob([M.toSRT(c.items)], { type: 'text/plain' })).catch(() => {}),
                ],
                [
                  'Web captions (.vtt)',
                  () =>
                    A.saveBlob(A.fname('vtt'), new Blob([M.toVTT(c.items)], { type: 'text/plain' })).catch(() => {}),
                ],
                [
                  'Plain transcript (.txt)',
                  () =>
                    A.saveBlob(
                      A.fname('txt'),
                      new Blob([c.items.map(i => i.text).join(' ')], { type: 'text/plain' }),
                    ).catch(() => {}),
                ],
              ]);
            },
          },
          'Save',
        ),
        btn(
          'plus',
          'Add a caption at the playhead',
          () =>
            A.edit('Add caption', () => {
              const s = S.f / q.fps,
                nx = c.items.find(i => i.s > s),
                e = Math.min(s + 2, nx ? nx.s : 1e9);
              if (e - s < 0.2) return;
              const i = { id: uid(), s, e, text: 'New caption', words: M.spreadWords('New caption', s, e) };
              c.items.push(i);
              c.items.sort((a, b) => a.s - b.s);
            }),
          { class: 'b' },
        ),
      ),
    );
    if (!c.items.length)
      return b.append(
        h(
          'p',
          { class: 'note' },
          'Speech is turned into text on this device, in English, with a time for every word. Nothing is uploaded. Once there is a transcript you can cut the video by deleting words.',
        ),
      );
    b.append(
      h(
        'div',
        { class: 'chips' },
        [
          ['list', 'Captions'],
          ['words', 'Edit by text'],
          ['style', 'Style'],
        ].map(([k, l]) =>
          h(
            'button',
            {
              'aria-pressed': String((V.cm || 'list') === k),
              onclick: () => {
                V.cm = k;
                left();
              },
            },
            l,
          ),
        ),
      ),
    );
    const mode = V.cm || 'list';
    if (mode === 'list') {
      b.append(
        check('Show captions in the video', c.on !== false, v =>
          A.edit('Show captions', () => {
            c.on = v;
          }),
        ),
      );
      for (const i of c.items)
        b.append(
          h(
            'div',
            { class: 'cap', 'data-s': i.s, 'data-e': i.e },
            h(
              'button',
              {
                class: 'tc',
                onclick: () => {
                  A.seek(Math.ceil(i.s * q.fps));
                  A.tl.follow();
                },
              },
              clock(i.s),
            ),
            h('textarea', {
              rows: 1,
              value: i.text,
              'aria-label': 'Caption text',
              onchange: e =>
                A.edit('Edit caption', () => {
                  const t = e.target.value.trim();
                  if (!t) {
                    c.items.splice(c.items.indexOf(i), 1);
                    return;
                  }
                  const w = t.split(/\s+/);
                  i.words =
                    i.words?.length === w.length
                      ? i.words.map((o, n) => ({ ...o, w: w[n] }))
                      : M.spreadWords(t, i.s, i.e);
                  i.text = t;
                }),
            }),
            btn('trash-2', 'Delete caption', () =>
              A.edit('Delete caption', () => c.items.splice(c.items.indexOf(i), 1)),
            ),
          ),
        );
    }
    if (mode === 'words') {
      const all = c.items.flatMap(i => (i.words || []).map(w => ({ ...w, i })));
      let a = V.wa,
        z = V.wz;
      const sel = () => (a != null ? [Math.min(a, z ?? a), Math.max(a, z ?? a)] : null);
      const box = h('div', { class: 'words' }),
        bar = h('div', { class: 'bar' });
      const cut = (from, to, l) => {
        const f0 = Math.round(from * q.fps),
          f1 = Math.round(to * q.fps);
        V.wa = V.wz = a = z = null;
        A.edit(l, () => M.extract(q, f0, f1));
        A.seek(f0);
      };
      const paint = () => {
        const s = sel();
        [...box.children].forEach(e => {
          const n = +e.dataset.n;
          if (!isNaN(n)) e.classList.toggle('s', !!s && n >= s[0] && n <= s[1]);
        });
        bar.replaceChildren(
          ...(s
            ? [
                h(
                  'button',
                  {
                    class: 'go',
                    onclick: () =>
                      cut(
                        all[s[0]].s,
                        s[1] + 1 < all.length ? Math.min(all[s[1] + 1].s, all[s[1]].e + 0.35) : all[s[1]].e,
                        'Cut words',
                      ),
                  },
                  icon('scissors'),
                  `Cut ${s[1] - s[0] + 1} word${s[1] > s[0] ? 's' : ''} from the video`,
                ),
                h(
                  'button',
                  {
                    class: 'b',
                    onclick: () => {
                      V.wa = V.wz = a = z = null;
                      paint();
                    },
                  },
                  'Clear',
                ),
              ]
            : [
                h(
                  'button',
                  {
                    class: 'b',
                    onclick: () => {
                      const hit = all
                        .map((w, n) => [w, n])
                        .filter(([w]) => AI.FILLER.has(w.w.toLowerCase().replace(/[^a-z]/g, '')));
                      if (!hit.length) return toast('No filler words found.');
                      A.edit('Remove filler words', () => {
                        for (const [w, n] of hit.reverse())
                          M.extract(
                            q,
                            Math.round(w.s * q.fps),
                            Math.round(Math.min(w.e, all[n + 1]?.s ?? w.e) * q.fps),
                          );
                      });
                      toast(`${hit.length} filler word${hit.length > 1 ? 's' : ''} removed`);
                    },
                  },
                  'Remove filler words',
                ),
                h('button', { class: 'b', onclick: P.pauses }, 'Shorten pauses'),
              ]),
        );
      };
      b.append(
        h(
          'p',
          { class: 'note' },
          'Tap a word, then another, to select a phrase. Cutting it removes the picture and sound on every track.',
        ),
        bar,
        box,
      );
      all.forEach((w, n) => {
        const g = n ? w.s - all[n - 1].e : 0;
        if (g > 0.8)
          box.append(
            h(
              'span',
              {
                class: 'gap',
                title: 'Pause. Tap to cut it.',
                onclick: () => cut(all[n - 1].e + 0.1, w.s - 0.1, 'Cut pause'),
              },
              g.toFixed(1) + ' s',
            ),
            ' ',
          );
        box.append(
          h(
            'span',
            {
              'data-n': n,
              'data-s': w.s,
              'data-e': w.e,
              class: w.c < 0.55 ? 'low' : '',
              title: w.c < 0.55 ? 'Low confidence' : null,
              onclick: () => {
                if (a == null || z != null) {
                  a = V.wa = n;
                  z = V.wz = null;
                  A.seek(Math.round(w.s * q.fps));
                } else z = V.wz = n;
                paint();
              },
            },
            w.w,
          ),
          ' ',
        );
      });
      paint();
    }
    if (mode === 'style') {
      b.append(
        h(
          'div',
          { class: 'grid', style: { marginBottom: '12px' } },
          CAPSTYLES.map(([n, s]) =>
            h(
              'button',
              {
                class: 'card' + (CAPSTYLES.find(x => x[0] === n)[1].mode === st.mode ? ' sel' : ''),
                onclick: () => capStyle(s),
              },
              h(
                'div',
                {
                  class: 'im',
                  style: { fontFamily: `"${s.font}"`, fontWeight: s.weight, color: '#fff', fontSize: '15px' },
                },
                h(
                  'span',
                  {
                    style:
                      s.mode === 'box' ? { background: s.hi, padding: '0 5px', borderRadius: '3px' } : { color: s.hi },
                  },
                  s.upper ? 'WORD' : 'word',
                ),
              ),
              h('span', { class: 'c', style: { display: 'block' } }, h('b', null, n)),
            ),
          ),
        ),
      );
      const num = (l, k, a, z, stp = 1) =>
        slider(
          l,
          () => ({ ...CAPS, ...c.style })[k],
          v => {
            c.style[k] = v;
          },
          a,
          z,
          stp,
          CAPS[k],
        );
      b.append(
        field(
          'Font',
          select([...fontSet], st.font, v => capStyle({ font: v })),
        ),
        field(
          'Colors',
          h('input', {
            type: 'color',
            value: st.color,
            'aria-label': 'Text color',
            onchange: e => capStyle({ color: e.target.value }),
          }),
          h('input', {
            type: 'color',
            value: st.hi,
            'aria-label': 'Highlight color',
            onchange: e => capStyle({ hi: e.target.value }),
          }),
          h('input', {
            type: 'color',
            value: st.stroke,
            'aria-label': 'Outline color',
            onchange: e => capStyle({ stroke: e.target.value }),
          }),
        ),
        num('Size', 'size', 20, 200),
        num('Position', 'y', 5, 95),
        num('Outline', 'strokeW', 0, 30),
        num('Line length', 'max', 8, 60),
        check('Always one line', st.single, v => capStyle({ single: v })),
        check('Capital letters', st.upper, v => capStyle({ upper: v })),
        check('Dark background', !!st.bg, v => capStyle({ bg: v ? '#000000b0' : '' })),
        h(
          'button',
          {
            class: 'b',
            onclick: () =>
              A.edit('Regroup captions', () => {
                c.items = M.chunkWords(
                  c.items.flatMap(i => (i.words?.length ? i.words : M.spreadWords(i.text, i.s, i.e))),
                  { max: c.style.max || CAPS.max },
                );
              }),
          },
          'Regroup lines to this length',
        ),
      );
    }
  };
  P.pauses = async () => {
    const q = A.q;
    let min = 0.6;
    const d = dialog(
      'Shorten pauses',
      h(
        'div',
        null,
        h('p', { class: 'note' }, 'Quiet stretches in the dialogue are cut from every track, leaving a short breath.'),
        field(
          'Longer than',
          select(
            [
              [0.4, '0.4 seconds'],
              [0.6, '0.6 seconds'],
              [1, '1 second'],
              [2, '2 seconds'],
            ],
            min,
            v => {
              min = +v;
            },
          ),
        ),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: async () => {
              d.close();
              const p = progress('Finding pauses');
              try {
                const { mixdown } = await import('./audio.js');
                const talk = q.clips.some(c => c.role === 'dialogue'),
                  ch = await mixdown(A.p, q, 0, M.seqEnd(q) / q.fps, c => !talk || c.role === 'dialogue');
                const r = await AI.silences(ch, -40, min);
                if (!r.length) toast('No pauses that long.');
                else {
                  A.edit('Shorten pauses', () => {
                    for (const [a, b] of r.reverse()) M.extract(q, Math.round(a * q.fps), Math.round(b * q.fps));
                  });
                  toast(`${r.length} pause${r.length > 1 ? 's' : ''} removed`);
                }
              } catch (e) {
                toast(e.message);
              }
              p.close();
            },
          },
          'Remove them',
        ),
      ],
    );
  };

  // ----- sounds
  let prev;
  const hear = (src, b) => {
    const pk = src.at != null && MD.packs[src.path];
    if (src.at != null && !pk) return toast('Still loading the sounds. Try again in a moment.');
    const url = pk ? URL.createObjectURL(pk.slice(src.at, src.at + src.len, 'audio/mpeg')) : src.path;
    if (prev) {
      prev.a.pause();
      prev.b.replaceChildren(icon('play'));
      if (prev.b === b) {
        prev = null;
        return;
      }
    }
    const a = new Audio(url);
    prev = { a, b };
    b.replaceChildren(icon('pause'));
    a.onended = () => {
      b.replaceChildren(icon('play'));
      prev = null;
    };
    a.play().catch(() => {
      b.replaceChildren(icon('play'));
      prev = null;
    });
  };
  V.left.audio = async b => {
    b.append(
      h(
        'div',
        { class: 'chips' },
        [
          ['music', 'Music'],
          ['sfx', 'Sound effects'],
        ].map(([k, l]) =>
          h(
            'button',
            {
              'aria-pressed': String((V.am || 'music') === k),
              onclick: () => {
                V.am = k;
                left();
              },
            },
            l,
          ),
        ),
      ),
    );
    const row = (m, sub, get, len, o) => {
      const pl = btn('play', 'Listen to ' + m.name, e => {
        e.stopPropagation();
        hear(m.src, pl);
      });
      return h(
        'div',
        {
          class: 'li',
          title: m.desc || m.credit,
          ...drag({
            media: () => {
              const x = A.media(m.id) || (A.p.media.push(structuredClone(m)), A.p.media.at(-1));
              return x;
            },
            len,
          }),
        },
        pl,
        h('span', null, h('b', null, m.name), h('small', null, sub)),
        btn('plus', 'Add ' + m.name, async () => {
          const x = await get();
          if (mobile()) {
            ph.close();
            A.addSound(x, o);
          } else {
            A.addMedia(x);
            if (o) for (const c of A.sel) c.role = o;
          }
          toast(m.name + ' added', null, 1200);
        }),
      );
    };
    if ((V.am || 'music') === 'music') {
      for (const m of A.samples.music)
        b.append(
          row(
            m,
            `${m.genre}, ${m.bpm} bpm, ${clock(m.duration)}. ${m.credit}, ${m.lic}`,
            () => A.loadSample(m),
            m.duration,
          ),
        );
      b.append(
        h(
          'p',
          { class: 'note', style: { marginTop: '10px' } },
          'CC BY tracks need the credit shown. CC0 tracks do not.',
        ),
      );
    } else {
      A.sfx ??= await fetch('sfx/sfx.json').then(r => r.json());
      MD.pack('sfx/sfx.mp3').catch(e => toast(e.message));
      const cats = [...new Set(A.sfx.map(s => s.cat))];
      const ch = h('div', { class: 'chips' });
      b.append(ch);
      let draw = () => {};
      const chips = () =>
        ch.replaceChildren(
          ...[null, ...cats].map(t =>
            h(
              'button',
              {
                'aria-pressed': String((V.sc || null) === t),
                onclick: () => {
                  V.sc = t;
                  chips();
                  draw();
                },
              },
              t || 'All',
            ),
          ),
        );
      chips();
      listSearch(b, 'sq', `Search ${A.sfx.length} sounds`, box => {
        draw = () => {
          const q = (V.sq || '').toLowerCase(),
            l = A.sfx.filter(
              s => (!V.sc || s.cat === V.sc) && (s.name + s.cat + s.desc + s.tags.join(' ')).toLowerCase().includes(q),
            );
          box.replaceChildren(
            ...l.slice(0, 80).map(s => {
              const m = {
                id: 'x-' + s.id,
                name: s.name,
                kind: 'audio',
                src: { path: 'sfx/sfx.mp3', at: s.at, len: s.len },
                duration: s.dur,
                hasAudio: true,
                role: s.cat === 'Ambience' ? 'ambience' : 'sfx',
                desc: s.desc,
              };
              return row(m, `${s.dur.toFixed(1)} s, ${s.cat}`, () => A.loadSample(m), s.dur);
            }),
            l.length > 80 ? h('p', { class: 'note' }, `${l.length - 80} more. Search to narrow them.`) : '',
            !l.length ? h('p', { class: 'empty' }, 'No sound matches that.') : '',
          );
        };
        draw();
      });
    }
  };

  // ================= inspector
  let vals = []; // live value refreshers
  function slider(label, get, set, min, max, step, def, o = {}) {
    let before;
    const r = h('input', { type: 'range', min: 0, max: 1000, step: 1, 'aria-label': label }),
      n = h('input', { type: 'number', min: o.nmin ?? min, max: o.nmax ?? max, step, 'aria-label': label + ' value' }),
      g = o.log ? v => Math.log(v / min) / Math.log(max / min) : v => (v - min) / (max - min),
      inv = o.log ? u => min * (max / min) ** u : u => min + (max - min) * u,
      rd = v => {
        const k = Math.round(1 / step);
        return k > 1 ? Math.round(v * k) / k : Math.round(v / step) * step;
      };
    const sync = () => {
      const v = get();
      if (document.activeElement !== n) n.value = rd(v);
      r.value = clamp(g(v), 0, 1) * 1000;
      key?.sync();
    };
    const put = v => {
        before ??= A.view();
        set(v);
        A.live();
        sync();
      },
      done = () => {
        if (before) {
          const b = before;
          before = null;
          A.commit(label, b);
        }
      };
    r.oninput = () => {
      let v = rd(inv(r.value / 1000));
      if (def != null && Math.abs(g(v) - g(def)) < 0.012) v = def;
      put(v);
    };
    r.onchange = done;
    n.onchange = () => {
      const v = parseFloat(n.value);
      if (!isNaN(v)) {
        put(clamp(v, o.nmin ?? min, o.nmax ?? max));
        done();
      }
    };
    const key = o.key;
    const l = h(
      'label',
      {
        title: 'Double-click to reset ' + label.toLowerCase(),
        ondblclick: () => {
          put(def);
          done();
        },
      },
      label,
    );
    const row = h('div', { class: 'row' }, l, r, n, key ? key.el : h('span'));
    vals.push(sync);
    sync();
    return row;
  }
  const keyBtn = (o, name, c, label, def) => {
    const el = btn(
      'diamond',
      'Keyframe ' + label,
      e => {
        const lt = A.local(c),
          ks = o.k?.[name],
          hit = ks?.find(k => Math.abs(k.t - lt) < 0.5 / A.q.fps);
        if (e.shiftKey && ks?.length)
          return A.edit('Clear keyframes', () => {
            (o.p ??= {})[name] = val(o, name, lt, def);
            delete o.k[name];
          });
        A.edit(hit ? 'Remove keyframe' : 'Add keyframe', () => {
          if (hit) {
            const v = hit.v;
            ks.splice(ks.indexOf(hit), 1);
            if (!ks.length) {
              delete o.k[name];
              (o.p ??= {})[name] = v;
            }
          } else M.setKey(o, name, +lt.toFixed(4), val(o, name, lt, def));
        });
      },
      { class: 'k', title: 'Add or remove a keyframe here. Right-click for more.' },
    );
    el.oncontextmenu = e => {
      e.preventDefault();
      const ks = o.k?.[name];
      if (!ks?.length) return;
      const lt = A.local(c),
        hit = ks.find(k => Math.abs(k.t - lt) < 0.5 / A.q.fps),
        go = k => {
          if (k) {
            A.seek(c.s + Math.round(k.t * A.q.fps));
            A.tl.follow();
          }
        };
      menu(e.clientX, e.clientY, [
        ['Next keyframe', () => go(ks.find(k => k.t > lt + 0.01))],
        ['Previous keyframe', () => go([...ks].reverse().find(k => k.t < lt - 0.01))],
        '-',
        ...[
          ['ease', 'Ease in and out'],
          ['linear', 'Straight'],
          ['in', 'Ease in'],
          ['out', 'Ease out'],
          ['hold', 'Hold'],
        ].map(([k, l]) => [
          (hit?.e === k ? '✓ ' : '') + l,
          () =>
            A.edit('Keyframe easing', () => {
              (hit ? [hit] : ks).forEach(x => (x.e = k));
            }),
        ]),
        '-',
        [
          'Clear all keyframes',
          () =>
            A.edit('Clear keyframes', () => {
              (o.p ??= {})[name] = val(o, name, lt, def);
              delete o.k[name];
            }),
        ],
      ]);
    };
    return {
      el,
      sync() {
        const ks = o.k?.[name],
          lt = A.local(c);
        el.classList.toggle('on', !!ks?.length);
        el.classList.toggle('at', !!ks?.some(k => Math.abs(k.t - lt) < 0.5 / A.q.fps));
      },
    };
  };
  const kindSel = au => A.sel.filter(c => (M.track(A.q, c.tr).kind === 'audio') === au);
  const param = (c, name, label, min, max, step = 1, o = {}) => {
    const au = M.track(A.q, c.tr).kind === 'audio',
      cur = () => A.q.clips.find(x => x.id === c.id) || c;
    return slider(
      label,
      () => val(cur(), name, A.local(cur())),
      v => {
        for (const x of kindSel(au)) setParam(x, name, v, A.local(cur()));
      },
      min,
      max,
      step,
      DEF[name],
      { ...o, key: ANIM.has(name) && o.key !== false ? keyBtn(c, name, c, label) : null },
    );
  };
  P.values = () => {
    for (const f of vals) f();
    if (mobile()) ph.sync();
  };
  P.time = () => {
    if (!mobile() || R.classList.contains('open')) P.values();
    const t = S.f / A.q.fps;
    if (S.tab === 'captions')
      for (const e of L.querySelectorAll('[data-s]')) e.classList.toggle('now', t >= +e.dataset.s && t < +e.dataset.e);
  };
  function right() {
    vals = [];
    R.dataset.k = S.itab;
    const b = h('div', { class: 'body' });
    V[S.itab](b);
    if (mobile()) ph.dress(b);
    // an edit redraws the panel, so stay where the person was
    const at = R.dataset.at === S.itab + S.sel.size ? R.querySelector('.body')?.scrollTop : 0;
    R.replaceChildren(
      tabs(RT, S.itab, k => {
        S.itab = k;
        right();
        nav();
      }),
      b,
    );
    R.dataset.at = S.itab + S.sel.size;
    if (at) b.scrollTop = at;
    P.scopes(true);
  }
  const section = (k, t, kids, tools, open) => {
    const d = sec('c-' + k, t, kids, tools, open);
    d.dataset.k = 'c-' + k;
    return d;
  };
  const reset = (c, names, l) =>
    btn('rotate-ccw', 'Reset ' + l, () =>
      A.edit('Reset ' + l, () => {
        for (const x of kindSel(false))
          for (const n of names) {
            if (x.p) delete x.p[n];
            if (x.k) delete x.k[n];
          }
      }),
    );
  V.clip = b => {
    const c = A.vclip,
      q = A.q,
      a = A.aclip;
    if (S.source)
      return b.append(h('p', { class: 'empty' }, 'Source monitor. Mark in and out, then Insert or Overwrite.'));
    if (!c) {
      if (a)
        return b.append(
          h('p', { class: 'note' }, 'This is a sound clip.'),
          h('button', { class: 'b', onclick: () => P.show('sound') }, 'Open Sound'),
        );
      return b.append(h('p', { class: 'empty' }, 'Select a clip to see its settings.'));
    }
    b.append(
      h(
        'h3',
        null,
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name),
        h(
          'small',
          { style: { color: 'var(--dim)', fontWeight: 400 } },
          kindSel(false).length > 1 ? kindSel(false).length + ' clips' : M.tc(c.d, q.fps),
        ),
      ),
    );
    const text = c.type === 'title';
    if (text) b.append(titleSec(c));
    if (c.type === 'color')
      b.append(
        field(
          'Color',
          h('input', {
            type: 'color',
            value: c.color,
            'aria-label': 'Matte color',
            onchange: e =>
              A.edit('Matte color', () => {
                c.color = e.target.value;
              }),
          }),
        ),
      );
    if (c.type !== 'adjust')
      b.append(
        section(
          'motion',
          'Motion',
          [
            param(c, 'x', 'Position X', -q.w, q.w, 1, { nmin: -9999, nmax: 9999 }),
            param(c, 'y', 'Position Y', -q.h, q.h, 1, { nmin: -9999, nmax: 9999 }),
            param(c, 'scale', 'Scale', 0, 400, 0.1, { nmax: 5000 }),
            param(c, 'rot', 'Rotation', -180, 180, 0.1, { nmin: -3600, nmax: 3600 }),
            param(c, 'mb', 'Motion blur', 0, 100),
            c.type === 'av' &&
              field(
                'Fit',
                select(
                  [
                    [0, 'Show all'],
                    [1, 'Fill the frame'],
                    [2, 'Original size'],
                  ],
                  c.p?.fit | 0,
                  v =>
                    A.edit('Fit', () => {
                      for (const x of kindSel(false)) (x.p ??= {}).fit = +v;
                    }),
                ),
              ),
            h(
              'div',
              { class: 'bar', style: { marginTop: '6px' } },
              btn(
                'flip-horizontal-2',
                'Flip left to right',
                () =>
                  A.edit('Flip', () => {
                    (c.p ??= {}).flipH = !c.p.flipH;
                  }),
                { class: 'b' + (c.p?.flipH ? ' on' : '') },
              ),
              btn(
                'flip-horizontal-2',
                'Flip upside down',
                () =>
                  A.edit('Flip', () => {
                    (c.p ??= {}).flipV = !c.p.flipV;
                  }),
                { class: 'b' + (c.p?.flipV ? ' on' : '') },
              ),
              h(
                'button',
                {
                  class: 'b',
                  onclick: e =>
                    menu(
                      e.clientX,
                      e.clientY,
                      [
                        ['Slow push in', 1, 1.12],
                        ['Slow pull out', 1.12, 1],
                        ['Drift left to right', 1.1, 1.1, -0.04, 0.04],
                        ['Punch in', 1.25, 1.25],
                      ].map(([l, s0, s1, x0, x1]) => [
                        l,
                        () =>
                          A.edit(l, () => {
                            const D = c.d / q.fps,
                              s = val(c, 'scale', 0);
                            c.k ??= {};
                            if (s0 !== s1)
                              c.k.scale = [
                                { t: 0, v: s * s0, e: 'linear' },
                                { t: D, v: s * s1, e: 'linear' },
                              ];
                            else {
                              delete c.k.scale;
                              (c.p ??= {}).scale = Math.round(s * s0);
                            }
                            if (x0)
                              c.k.x = [
                                { t: 0, v: q.w * x0, e: 'linear' },
                                { t: D, v: q.w * x1, e: 'linear' },
                              ];
                          }),
                      ]),
                    ),
                },
                'Movement presets',
              ),
            ),
          ],
          [reset(c, ['x', 'y', 'scale', 'sx', 'sy', 'rot', 'ax', 'ay', 'mb', 'fit', 'flipH', 'flipV'], 'motion')],
        ),
      );
    b.append(
      section(
        'op',
        'Opacity and blending',
        [
          param(c, 'op', 'Opacity', 0, 100),
          field(
            'Blend',
            select(
              BLEND_MENU.map(i => [i, BLENDS[i]]),
              c.p?.blend | 0,
              v =>
                A.edit('Blend mode', () => {
                  for (const x of kindSel(false)) (x.p ??= {}).blend = +v;
                }),
            ),
          ),
        ],
        [reset(c, ['op', 'blend'], 'opacity')],
      ),
    );
    if (c.type === 'av' || c.type === 'seq') {
      const sp = c.p?.sp ?? 1,
        ramp = c.k?.sp?.length;
      b.append(
        section(
          'speed',
          'Speed and time',
          [
            slider(
              'Speed %',
              () => (A.vclip?.p?.sp ?? 1) * 100,
              () => {},
              5,
              1000,
              1,
              100,
              { log: true },
            ),
            h(
              'div',
              { class: 'bar' },
              [0.25, 0.5, 1, 2, 4].map(v =>
                h('button', { class: 'b' + (sp === v && !ramp ? ' on' : ''), onclick: () => A.speed(v) }, v + '×'),
              ),
            ),
            c.type === 'av' &&
              h(
                'div',
                { class: 'bar' },
                h(
                  'button',
                  {
                    class: 'b' + (ramp ? ' on' : ''),
                    onclick: e =>
                      menu(
                        e.clientX,
                        e.clientY,
                        ['Fast to slow', 'Slow to fast', 'Hero', 'Pulse']
                          .map(n => [n, () => A.ramp(n)])
                          .concat([['Remove ramp', () => A.speed(1), '', { disabled: !ramp }]]),
                      ),
                  },
                  'Speed ramp',
                ),
                ramp && h('button', { class: 'b', onclick: () => P.show('clip', 'keys') }, 'Edit the speed curve'),
                h(
                  'button',
                  {
                    class: 'b' + (c.reverse ? ' on' : ''),
                    onclick: () =>
                      A.edit('Reverse', () => {
                        const v = !c.reverse;
                        for (const x of q.clips)
                          if (x === c || (x.link && x.link === c.link && x.s === c.s)) x.reverse = v;
                      }),
                  },
                  'Reverse',
                ),
                h('button', { class: 'b', onclick: () => A.hold() }, 'Freeze frame'),
              ),
          ],
          null,
          true,
        ),
      );
      const sl = b.querySelector('[data-k="c-speed"] input[type=range]'),
        nm = b.querySelector('[data-k="c-speed"] input[type=number]');
      sl.oninput = () => {
        nm.value = Math.round(5 * 200 ** (sl.value / 1000));
      };
      sl.onchange = () => {
        let v = Math.round(5 * 200 ** (sl.value / 1000));
        if (Math.abs(v - 100) < 5) v = 100;
        A.speed(v / 100);
      };
      nm.onchange = () => A.speed(clamp(+nm.value || 100, 1, 3000) / 100);
      if (c.type === 'av' && A.media(c.m)?.kind === 'video')
        b.append(
          section(
            'stab',
            'Stabilizer',
            [
              c.stab
                ? check('Steady the shot', c.stab.on, v =>
                    A.edit('Stabilizer', () => {
                      c.stab.on = v;
                    }),
                  )
                : h(
                    'p',
                    { class: 'note' },
                    'Measures camera shake and cancels it. Works together with speed changes, with no nesting.',
                  ),
              h(
                'div',
                { class: 'bar' },
                [
                  ['Light', 20],
                  ['Normal', 50],
                  ['Locked down', 100],
                ].map(([l, v]) =>
                  h('button', { class: 'b' + (c.stab?.amount === v ? ' on' : ''), onclick: () => A.steady(v) }, l),
                ),
              ),
            ],
            null,
            !!c.stab,
          ),
        );
    }
    if (c.type !== 'adjust')
      b.append(
        section(
          'crop',
          'Crop and corners',
          [
            param(c, 'cl', 'Left', 0, 100, 0.1),
            param(c, 'cr', 'Right', 0, 100, 0.1),
            param(c, 'ct', 'Top', 0, 100, 0.1),
            param(c, 'cb', 'Bottom', 0, 100, 0.1),
            param(c, 'round', 'Round corners', 0, 100),
          ],
          [reset(c, ['cl', 'cr', 'ct', 'cb', 'round'], 'crop')],
          false,
        ),
      );
    for (const side of ['tin', 'tout'])
      if (c[side]) {
        const t = c[side],
          d = A.trans.find(x => x.name === t.type);
        b.append(
          section(
            'trans',
            (side === 'tin' ? 'Transition in: ' : 'Transition out: ') + nice(t.type),
            [
              slider(
                'Frames',
                () => c[side]?.d ?? 2,
                v => {
                  if (c[side]) c[side].d = v;
                },
                2,
                Math.max(4, Math.min(c.d, q.fps * 5)),
                1,
                Math.round(q.fps * 0.8),
              ),
              d &&
                Object.entries(d.paramsTypes)
                  .filter(([, ty]) => ['float', 'int', 'bool'].includes(ty))
                  .slice(0, 8)
                  .map(([k, ty]) => {
                    const dv = d.defaultParams[k];
                    if (ty === 'bool')
                      return check(nice(k), t.params?.[k] ?? dv, v =>
                        A.edit('Transition', () => {
                          (t.params ??= {})[k] = v ? 1 : 0;
                        }),
                      );
                    const m = Math.max(Math.abs(dv) * 3, ty === 'int' ? 10 : 1);
                    return slider(
                      nice(k),
                      () => c[side]?.params?.[k] ?? dv,
                      v => {
                        if (c[side]) (c[side].params ??= {})[k] = v;
                      },
                      dv < 0 ? -m : 0,
                      m,
                      ty === 'int' ? 1 : 0.01,
                      dv,
                    );
                  }),
            ],
            [
              btn('trash-2', 'Remove transition', () =>
                A.edit('Remove transition', () => {
                  delete c[side];
                  for (const o of q.clips) if (o.link && o.link === c.link) delete o[side];
                }),
              ),
            ],
          ),
        );
      }
    b.append(
      section(
        'masks',
        'Masks',
        [
          h(
            'div',
            { class: 'bar' },
            [
              ['circle', 'Ellipse', 'ellipse'],
              ['square', 'Rectangle', 'rect'],
              ['pen-tool', 'Draw', 'path'],
            ].map(([i, l, s]) =>
              h(
                'button',
                {
                  class: 'b',
                  onclick: () => {
                    A.edit('Add mask', () => {
                      const m = {
                        id: uid(),
                        shape: s,
                        to: 'clip',
                        p:
                          s === 'path'
                            ? { feather: 10 }
                            : { x: 0, y: 0, w: Math.round(q.h * 0.6), h: Math.round(q.h * 0.6), feather: 20 },
                      };
                      if (s === 'path') {
                        m.pts = [];
                        m.draw = true;
                        toast('Tap points on the picture. Tap the first point to close the shape.', null, 6000);
                      }
                      (c.masks ??= []).push(m);
                      S.mask = m.id;
                    });
                    A.overlay();
                  },
                },
                icon(i),
                l,
              ),
            ),
          ),
          (c.masks || []).map((m, i) => maskRow(c, m, i)),
        ],
        null,
        !!c.masks?.length,
      ),
    );
    b.append(
      section('fx', 'Effects', [
        (c.fx || []).map((e, i) => fxRow(c, e, i)),
        h('button', { class: 'b', onclick: () => P.show('effects') }, icon('plus'), 'Add an effect'),
        h('button', { style: { marginLeft: '6px' }, onclick: () => P.savePreset(c) }, 'Save as preset'),
        (V.presets ??= JSON.parse(localStorage.getItem('latent-video-presets') || '[]')).length
          ? field(
              'Presets',
              select([['', 'Apply a preset…'], ...V.presets.map((p, i) => [i, p.name])], '', v => {
                const p = V.presets[v];
                if (p)
                  A.edit('Preset ' + p.name, () => {
                    for (const x of kindSel(false)) {
                      for (const e of p.fx) (x.fx ??= []).push({ ...structuredClone(e), id: uid() });
                      Object.assign((x.p ??= {}), p.p);
                      for (const k of ['curves', 'hsl', 'lut']) if (p[k]) x[k] = structuredClone(p[k]);
                    }
                  });
              }),
            )
          : null,
      ]),
    );
  };
  P.savePreset = async c => {
    const n = await ask('Preset name', 'My preset');
    if (!n) return;
    const p = {
      name: n,
      fx: structuredClone(c.fx || []),
      p: Object.fromEntries(COLOR.filter(k => c.p?.[k] !== undefined).map(k => [k, c.p[k]])),
    };
    for (const k of ['curves', 'hsl', 'lut']) if (c[k]) p[k] = structuredClone(c[k]);
    V.presets.push(p);
    try {
      localStorage.setItem('latent-video-presets', JSON.stringify(V.presets));
      toast('Preset saved with its color and effects');
    } catch {}
    right();
  };
  const fxRow = (c, e, i) => {
    const d = FX[e.type];
    if (!d) return h('p', { class: 'note' }, 'An effect from a newer version: ' + e.type);
    const live = () => A.q.clips.find(x => x.id === c.id)?.fx?.find(x => x.id === e.id) || e;
    return h(
      'div',
      { style: { borderTop: '1px solid var(--line)', padding: '8px 0' } },
      h(
        'h3',
        null,
        d[0],
        h(
          'span',
          { class: 't' },
          btn(e.off ? 'eye-off' : 'eye', e.off ? 'Turn on' : 'Turn off', () =>
            A.edit('Toggle effect', () => {
              e.off = !e.off;
            }),
          ),
          btn(
            'chevron-up',
            'Move earlier',
            () =>
              A.edit('Reorder effects', () => {
                c.fx.splice(i, 1);
                c.fx.splice(i - 1, 0, e);
              }),
            { disabled: !i },
          ),
          btn('trash-2', 'Remove effect', () =>
            A.edit('Remove effect', () => {
              c.fx.splice(i, 1);
            }),
          ),
        ),
      ),
      P.fxTools?.(c, e),
      d[2].map(([n, l, a, z, df]) =>
        l.endsWith(' (0 or 1)')
          ? check(l.slice(0, -9), val(live(), n, A.local(c), df) > 0.5, v =>
              A.edit(l.slice(0, -9), () => setParam(live(), n, v ? 1 : 0, A.local(c))),
            )
          : slider(
              l,
              () => val(live(), n, A.local(c), df),
              v => setParam(live(), n, v, A.local(c)),
              a,
              z,
              z - a <= 1 ? 1 : z - a <= 12 ? 0.1 : 1,
              df,
              { key: keyBtn(e, n, c, l, df) },
            ),
      ),
      e.type === 'person'
        ? h('p', { class: 'note' }, 'Runs on this device for each frame, so preview is slower. Export is exact.')
        : null,
    );
  };
  const maskRow = (c, m, i) => {
    const live = () => A.q.clips.find(x => x.id === c.id)?.masks?.find(x => x.id === m.id) || m,
      on = S.mask === m.id,
      num = (n, l, a, z, df) =>
        slider(
          l,
          () => val(live(), n, A.local(c), df),
          v => setParam(live(), n, v, A.local(c)),
          a,
          z,
          1,
          df,
          { key: keyBtn(m, n, c, l, df) },
        );
    return h(
      'div',
      { style: { borderTop: '1px solid var(--line)', padding: '8px 0' } },
      h(
        'h3',
        null,
        h(
          'button',
          {
            class: on ? 'on' : '',
            onclick: () => {
              S.mask = on ? null : m.id;
              right();
              A.overlay();
            },
          },
          { ellipse: 'Ellipse', rect: 'Rectangle', path: 'Drawn shape' }[m.shape] + ' ' + (i + 1),
        ),
        h(
          'span',
          { class: 't' },
          btn(m.off ? 'eye-off' : 'eye', 'Turn mask on or off', () =>
            A.edit('Toggle mask', () => {
              m.off = !m.off;
            }),
          ),
          btn('trash-2', 'Delete mask', () =>
            A.edit('Delete mask', () => {
              c.masks.splice(i, 1);
              S.mask = null;
            }),
          ),
        ),
      ),
      m.draw &&
        h(
          'button',
          { class: 'go', onclick: () => (m.pts.length > 2 ? finishPath(m) : toast('Place at least three points.')) },
          'Close the shape',
        ),
      field(
        'Affects',
        select(
          [
            ['clip', 'Whole clip'],
            ['color', 'Color only'],
            ['fx', 'Effects only'],
          ],
          m.to || 'clip',
          v =>
            A.edit('Mask target', () => {
              m.to = v;
            }),
        ),
      ),
      i
        ? field(
            'Combine',
            select(
              [
                ['add', 'Add'],
                ['sub', 'Subtract'],
                ['and', 'Overlap only'],
              ],
              m.op || 'add',
              v =>
                A.edit('Combine masks', () => {
                  m.op = v;
                }),
            ),
          )
        : null,
      num('feather', 'Feather', 0, 400, 20),
      num('expand', 'Expand', -300, 300, 0),
      num('rot', 'Rotation', -180, 180, 0),
      check('Invert', m.inv, v =>
        A.edit('Invert mask', () => {
          m.inv = v;
        }),
      ),
      m.shape === 'path' &&
        !m.draw &&
        check('Smooth curves', m.smooth, v =>
          A.edit('Smooth mask', () => {
            m.smooth = v;
          }),
        ),
      c.type === 'av' &&
        A.media(c.m)?.kind === 'video' &&
        !m.draw && [
          h(
            'div',
            { class: 'bar' },
            [
              ['Track back', true],
              ['Track forward', false],
            ].map(([l, back]) =>
              h(
                'button',
                {
                  class: 'b',
                  onclick: async () => {
                    const p = progress('Tracking'),
                      work = structuredClone(m);
                    try {
                      const r = await AI.trackMask(
                        A.q,
                        A.media(c.m),
                        c,
                        work,
                        A.local(c),
                        f => p.set('Following the picture', f),
                        { back, rigid: V.rigid !== false },
                      );
                      const lm = live();
                      A.edit('Track mask', () => {
                        lm.k = work.k;
                      });
                      toast(
                        r.all
                          ? `Tracked, ${r.n} keyframes`
                          : `Followed it until ${r.to.toFixed(1)} s into the clip, then lost it. Fix the mask there and track again.`,
                      );
                    } catch (e) {
                      toast(e.message);
                    }
                    p.close();
                  },
                },
                icon('crosshair'),
                l,
              ),
            ),
          ),
          check('Follow size and rotation too', V.rigid !== false, v => (V.rigid = v)),
        ],
    );
  };
  const titleSec = c => {
    const T = { ...TITLE, ...c.text },
      set = (o, l = 'Edit title') =>
        A.edit(l, () => {
          for (const x of A.sel.filter(x => x.type === 'title')) x.text = { ...x.text, ...o };
        }),
      n = (k, l, a, z, s = 1) =>
        slider(
          l,
          () => ({ ...TITLE, ...(A.vclip?.text || c.text) })[k],
          v => {
            for (const x of A.sel.filter(x => x.type === 'title')) (x.text ??= {})[k] = v;
          },
          a,
          z,
          s,
          TITLE[k] ?? 0,
        );
    let bf;
    const col = (k, l) =>
      h('input', {
        type: 'color',
        value: (T[k] || '#000000').slice(0, 7),
        'aria-label': l,
        title: l,
        onchange: e => set({ [k]: e.target.value + (k === 'bg' ? 'e6' : '') }),
      });
    if (T.shape)
      return section('text', 'Shape', [
        field(
          'Shape',
          select(
            [
              ['rect', 'Rectangle'],
              ['ellipse', 'Ellipse'],
            ],
            T.shape,
            v => set({ shape: v }),
          ),
        ),
        field('Fill', col('color', 'Fill color')),
        n('w', 'Width', 2, A.q.w),
        n('h', 'Height', 2, A.q.h),
        n('round', 'Round corners', 0, 400),
        animRows(T, set, n),
      ]);
    return section('text', 'Text', [
      h('textarea', {
        rows: 3,
        value: T.text,
        'aria-label': 'Title text',
        style: { marginBottom: '8px' },
        onfocus: () => {
          bf = A.view();
        },
        oninput: e => {
          c.text = { ...c.text, text: e.target.value };
          A.live();
        },
        onchange: () => A.commit('Edit title', bf || A.view()),
      }),
      !fontSet.has(T.font) &&
        h(
          'p',
          { class: 'note' },
          `The font ${T.font} is not available, so a plain one is shown. Add the font file to fix it.`,
        ),
      field(
        'Font',
        select([...(fontSet.has(T.font) ? [] : [T.font]), ...fontSet], T.font, v => set({ font: v })),
      ),
      n('size', 'Size', 8, 500),
      n('weight', 'Weight', 100, 900, 100),
      field(
        'Color',
        col('color', 'Text color'),
        h(
          'button',
          { class: 'b' + (T.color2 ? ' on' : ''), onclick: () => set({ color2: T.color2 ? undefined : '#ff5a3c' }) },
          'Gradient',
        ),
        T.color2 && col('color2', 'Second color'),
      ),
      field(
        'Align',
        ['left', 'center', 'right'].map(a =>
          h(
            'button',
            { class: 'b' + (T.align === a ? ' on' : ''), onclick: () => set({ align: a }) },
            a[0].toUpperCase() + a.slice(1),
          ),
        ),
      ),
      n('ls', 'Letter space', -20, 80, 0.5),
      n('lh', 'Line height', 0.7, 3, 0.01),
      n('w', 'Wrap width', 0, A.q.w),
      n('strokeW', 'Outline', 0, 60),
      T.strokeW ? field('Outline color', col('stroke', 'Outline color')) : null,
      n('shadow', 'Shadow', 0, 100),
      field(
        'Background',
        h(
          'button',
          { class: 'b' + (T.bg ? ' on' : ''), onclick: () => set({ bg: T.bg ? '' : '#1b1b1ce6' }) },
          T.bg ? 'On' : 'Off',
        ),
        T.bg && col('bg', 'Background color'),
      ),
      T.bg ? [n('bgPad', 'Padding', 0, 200), n('bgRound', 'Corners', 0, 200)] : null,
      check('Capital letters', T.upper, v => set({ upper: v })),
      check('Roll like credits', !!T.roll, v => set({ roll: v })),
      animRows(T, set, n),
    ]);
  };
  const animRows = (T, set, n) => [
    field(
      'Comes in',
      select(ANIMS, T.anim, v => set({ anim: v })),
    ),
    field(
      'Goes out',
      select(
        ANIMS.filter(a => !['type', 'words'].includes(a[0])),
        T.animOut,
        v => set({ animOut: v }),
      ),
    ),
    n('animD', 'Seconds', 0.1, 3, 0.05),
  ];

  // ----- color: everything in one panel
  const setAll = (l, f) =>
    A.edit(l, () => {
      for (const x of kindSel(false)) f(x);
    });
  V.color = b => {
    const c = A.vclip;
    b.append(
      h('canvas', { class: 'scope', id: 'scope', width: 560, height: 295, 'aria-label': 'Video scope' }),
      h(
        'div',
        { class: 'chips', style: { marginTop: '8px' } },
        [
          ['wave', 'Waveform'],
          ['parade', 'Parade'],
          ['vector', 'Vectorscope'],
          ['hist', 'Histogram'],
        ].map(([k, l]) =>
          h(
            'button',
            {
              'aria-pressed': String((V.sm || 'wave') === k),
              onclick: e => {
                V.sm = k;
                for (const x of e.target.parentElement.children) x.setAttribute('aria-pressed', String(x === e.target));
                P.scopes(true);
              },
            },
            l,
          ),
        ),
      ),
    );
    if (!c || S.source) return b.append(h('p', { class: 'empty' }, 'Select a clip or adjustment layer to grade it.'));
    b.append(
      h(
        'div',
        { class: 'bar' },
        h(
          'button',
          {
            class: 'b',
            onclick: () => {
              const r = A.C.read(192, 108);
              const px = clipPixels(c) || r.px;
              const o = AI.autoColor(px);
              setAll('Auto color', x => Object.assign((x.p ??= {}), o));
            },
          },
          icon('wand-sparkles'),
          'Auto',
        ),
        h(
          'button',
          {
            class: 'b' + (V.ref ? ' on' : ''),
            onclick: () => {
              if (!V.ref) {
                V.ref = A.C.read(192, 108).px.slice();
                toast('Reference stored. Go to another clip and press Match.');
                right();
              } else {
                const o = AI.matchColor(clipPixels(c) || A.C.read(192, 108).px, V.ref);
                V.ref = null;
                setAll('Match color', x => Object.assign((x.p ??= {}), o));
              }
            },
          },
          V.ref ? 'Match to reference' : 'Use as reference',
        ),
        btn(
          c.colorOff ? 'eye-off' : 'eye',
          'Compare with and without color',
          () =>
            setAll('Toggle color', x => {
              x.colorOff = !x.colorOff;
            }),
          { class: 'b' },
        ),
        btn(
          'rotate-ccw',
          'Reset all color',
          () =>
            setAll('Reset color', x => {
              for (const n of COLOR) {
                if (x.p) delete x.p[n];
                if (x.k) delete x.k[n];
              }
              for (const k of ['curves', 'hsl', 'lut', 'colorOff']) delete x[k];
            }),
          { class: 'b' },
        ),
      ),
    );
    const p = (n, l, a = -100, z = 100, s = 1, o) => param(c, n, l, a, z, s, o);
    b.append(
      section(
        'basic',
        'Light and color',
        [
          p('temp', 'Temperature'),
          p('tint', 'Tint'),
          p('exp', 'Exposure', -4, 4, 0.01),
          p('con', 'Contrast'),
          p('hi', 'Highlights'),
          p('sh', 'Shadows'),
          p('wh', 'Whites'),
          p('bl', 'Blacks'),
          p('sat', 'Saturation', 0, 200),
          p('vib', 'Vibrance'),
        ],
        [reset(c, ['temp', 'tint', 'exp', 'con', 'hi', 'sh', 'wh', 'bl', 'sat', 'vib'], 'light and color')],
      ),
    );
    b.append(section('looks', 'Film looks', looks(c), null, true));
    b.append(section('curves', 'Curves', curves(c), null, false));
    b.append(
      section(
        'wheels',
        'Color wheels',
        wheels(c),
        [reset(c, ['lx', 'ly', 'll', 'mx', 'my', 'ml', 'gx', 'gy', 'gl'], 'wheels')],
        false,
      ),
    );
    b.append(section('hsl', 'Color mixer', hslUI(c), null, false));
    b.append(
      section(
        'finish',
        'Finish',
        [
          p('sharp', 'Sharpen', 0, 100),
          p('clar', 'Clarity'),
          p('fade', 'Faded film', 0, 100),
          p('grain', 'Grain', 0, 100),
          p('vig', 'Vignette'),
          p('vigMid', 'Vignette size', 0, 100),
          p('vigF', 'Vignette soft', 0, 100),
        ],
        [reset(c, ['sharp', 'clar', 'fade', 'grain', 'vig', 'vigMid', 'vigF'], 'finish')],
        false,
      ),
    );
    b.append(h('button', { class: 'b', onclick: () => P.savePreset(c) }, 'Save as preset'));
  };
  const clipPixels = c => {
    const o = A.C.last;
    void o;
    const keep = { off: c.colorOff };
    c.colorOff = true;
    try {
      A.C.render(A.q, S.f, A.env, 384, Math.round((384 * A.q.h) / A.q.w));
      return A.C.read(192, 108).px.slice();
    } finally {
      if (keep.off) c.colorOff = keep.off;
      else delete c.colorOff;
      A.request();
    }
  };
  // film looks: tiles show the current frame through each look
  // each look is one row of a lossless PNG: size cubed pixels, red fastest
  const lutPixels = async url => {
    const b = await createImageBitmap(await (await fetch(url)).blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      }),
      c = new OffscreenCanvas(b.width, b.height),
      x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(b, 0, 0);
    const p = x.getImageData(0, 0, b.width, b.height).data,
      d = new Uint8Array((p.length / 4) * 3);
    for (let i = 0, j = 0; i < p.length; i += 4) {
      d[j++] = p[i];
      d[j++] = p[i + 1];
      d[j++] = p[i + 2];
    }
    return d;
  };
  const lutData = {};
  const loadCat = async i => {
    const J = (A.lutIx ??= await fetch('luts/luts.json').then(r => r.json())),
      k = J.cats[i];
    if (!lutData[i]) {
      const d = await lutPixels('luts/' + k.file),
        n = J.size ** 3 * 3;
      lutData[i] = k.looks.map((name, j) => ({
        id: `${i}/${name}`,
        name,
        d: d.subarray(j * n, (j + 1) * n),
        n: J.size,
      }));
    }
    return lutData[i];
  };
  const useLut = l => {
    if (!A.C.luts[l.id]) A.C.setLut(l.id, l.n, l.d);
    A.cubes[l.id] = { n: l.n, d: l.d };
  };
  P.luts = async p => {
    const ids = new Set(
      p.seqs
        .flatMap(s => s.clips)
        .map(c => c.lut)
        .filter(Boolean),
    );
    for (const id of ids) {
      if (id.startsWith('my/')) {
        const u = p.cubes?.[id];
        if (u) useLut({ id, n: u.n, d: Uint8Array.from(atob(u.d), x => x.charCodeAt(0)) });
        continue;
      }
      try {
        const l = (await loadCat(+id.split('/')[0])).find(l => l.id === id);
        if (l) useLut(l);
      } catch {}
    }
  };
  P.addCube = (name, txt) => {
    let n = 0;
    const v = [];
    for (const s of txt.split('\n')) {
      const l = s.trim();
      if (l.startsWith('LUT_3D_SIZE')) n = +l.split(/\s+/)[1];
      else if (/^[-\d.]/.test(l)) v.push(...l.split(/\s+/).slice(0, 3).map(Number));
    }
    if (!n || v.length < n ** 3 * 3) return toast('That is not a 3D .cube look.');
    const N = Math.min(n, 33),
      d = new Uint8Array(N ** 3 * 3);
    for (let b = 0; b < N; b++)
      for (let g = 0; g < N; g++)
        for (let r = 0; r < N; r++) {
          const f = x => Math.round((x * (n - 1)) / (N - 1));
          for (let k = 0; k < 3; k++)
            d[((b * N + g) * N + r) * 3 + k] = clamp(v[((f(b) * n + f(g)) * n + f(r)) * 3 + k], 0, 1) * 255;
        }
    const id = 'my/' + name;
    useLut({ id, n: N, d });
    let s = '';
    for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
    A.edit('Import look', () => {
      (A.p.cubes ??= {})[id] = { n: N, d: btoa(s) };
      const c = A.vclip;
      if (c) c.lut = id;
    });
    toast('Look added: ' + name);
  };
  const looks = c => {
    const chips = h('div', { class: 'chips' }),
      g = h('div', { class: 'grid' }),
      box = h(
        'div',
        null,
        c.lut ? param(c, 'lutAmt', 'Strength', 0, 100) : null,
        chips,
        g,
        h(
          'div',
          { class: 'bar', style: { marginTop: '8px' } },
          c.lut
            ? h(
                'button',
                {
                  class: 'b',
                  onclick: () =>
                    setAll('Remove look', x => {
                      delete x.lut;
                    }),
                },
                'Remove look',
              )
            : null,
          h('button', { class: 'b', onclick: () => A.pick('.cube') }, 'Import .cube'),
        ),
      );
    const open = async i => {
      V.lc = i;
      const J = (A.lutIx ??= await fetch('luts/luts.json').then(r => r.json()));
      const mine = Object.keys(A.p.cubes || {});
      chips.replaceChildren(
        ...J.cats.map((k, j) => h('button', { 'aria-pressed': String(i === j), onclick: () => open(j) }, k.name)),
        mine.length ? h('button', { 'aria-pressed': String(i === 'my'), onclick: () => open('my') }, 'Mine') : '',
      );
      const l = i === 'my' ? mine.map(id => ({ id, name: id.slice(3), ...A.cubes[id] })) : await loadCat(i);
      const W = 96,
        H = Math.round((96 * A.q.h) / A.q.w),
        src = clipPixels2(c, W, H);
      g.replaceChildren(
        ...l.map(k => {
          const cv = h('canvas', { width: W, height: H });
          const go = () => {
            const im = new ImageData(W, H),
              N = k.n,
              D = k.d;
            for (let p = 0; p < W * H; p++) {
              const r = Math.round((src[p * 4] / 255) * (N - 1)),
                gg = Math.round((src[p * 4 + 1] / 255) * (N - 1)),
                b = Math.round((src[p * 4 + 2] / 255) * (N - 1)),
                o = ((b * N + gg) * N + r) * 3;
              const f = (ch, v, n0) => {
                const q = (v / 255) * (N - 1) - n0;
                void q;
                return D[o + ch];
              };
              im.data[p * 4] = f(0, src[p * 4], r);
              im.data[p * 4 + 1] = f(1, src[p * 4 + 1], gg);
              im.data[p * 4 + 2] = f(2, src[p * 4 + 2], b);
              im.data[p * 4 + 3] = 255;
            }
            cv.getContext('2d').putImageData(im, 0, 0);
          };
          go();
          return h(
            'button',
            {
              class: 'look' + (c.lut === k.id ? ' sel' : ''),
              title: k.name,
              onclick: () => {
                useLut(k);
                setAll('Look: ' + k.name, x => {
                  x.lut = k.id;
                });
              },
            },
            cv,
            h('span', null, k.name),
          );
        }),
      );
    };
    open(V.lc ?? (c.lut?.startsWith('my/') ? 'my' : c.lut ? +c.lut.split('/')[0] : 0)).catch(e => {
      g.textContent = 'The looks could not be loaded.';
      console.warn(e);
    });
    return box;
  };
  const clipPixels2 = (c, W, H) => {
    const l = c.lut;
    delete c.lut;
    try {
      A.C.render(A.q, S.f, A.env, 384, Math.round((384 * A.q.h) / A.q.w));
      return A.C.read(W, H).px.slice();
    } finally {
      if (l) c.lut = l;
      A.request();
    }
  };
  const curves = c => {
    const cv = h('canvas', { class: 'curve', width: 560, height: 448, 'aria-label': 'Tone curve' }),
      x = cv.getContext('2d'),
      W = 560,
      H = 448,
      chs = [
        ['m', 'All', '#ededee'],
        ['r', 'Red', '#ff6b5e'],
        ['g', 'Green', '#7fc36b'],
        ['b', 'Blue', '#6ba6ff'],
      ];
    let ch = V.cc || 'm',
      at = -1,
      bf = null;
    const get = () => {
        const k = A.vclip || c;
        return (
          k.curves?.[ch] || [
            [0, 0],
            [1, 1],
          ]
        );
      },
      put = p => {
        for (const k of kindSel(false)) {
          k.curves ??= {};
          k.curves[ch] = p;
        }
        A.live();
        draw();
      };
    const draw = () => {
      x.fillStyle = '#1b1b1c';
      x.fillRect(0, 0, W, H);
      x.strokeStyle = '#333336';
      x.lineWidth = 1;
      x.beginPath();
      for (let i = 1; i < 4; i++) {
        x.moveTo((W * i) / 4, 0);
        x.lineTo((W * i) / 4, H);
        x.moveTo(0, (H * i) / 4);
        x.lineTo(W, (H * i) / 4);
      }
      x.moveTo(0, H);
      x.lineTo(W, 0);
      x.stroke();
      for (const [k, , col] of chs) {
        const p = (A.vclip || c).curves?.[k];
        if (k !== ch && !p) continue;
        const f = curveFn(k === ch ? get() : p);
        x.globalAlpha = k === ch ? 1 : 0.35;
        x.strokeStyle = col;
        x.lineWidth = 3;
        x.beginPath();
        for (let i = 0; i <= 140; i++) x.lineTo((i / 140) * W, H - clamp(f(i / 140), 0, 1) * H);
        x.stroke();
      }
      x.globalAlpha = 1;
      get().forEach((p, i) => {
        x.beginPath();
        x.arc(p[0] * W, H - p[1] * H, i === at ? 11 : 8, 0, 7);
        x.fillStyle = chs.find(k => k[0] === ch)[2];
        x.fill();
      });
    };
    const pt = e => {
      const r = cv.getBoundingClientRect();
      return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)];
    };
    cv.onpointerdown = e => {
      cv.setPointerCapture(e.pointerId);
      bf = A.view();
      const p = pt(e),
        l = get().map(a => [...a]),
        n = l.findIndex(a => Math.hypot(a[0] - p[0], (a[1] - p[1]) * 0.8) < 0.06);
      if (n >= 0) at = n;
      else {
        l.push(p);
        l.sort((a, b) => a[0] - b[0]);
        at = l.indexOf(p);
        put(l);
      }
      draw();
    };
    cv.onpointermove = e => {
      if (at < 0 || !bf) return;
      const p = pt(e),
        l = get().map(a => [...a]);
      l[at] = [clamp(p[0], at ? l[at - 1][0] + 0.01 : 0, at < l.length - 1 ? l[at + 1][0] - 0.01 : 1), p[1]];
      put(l);
    };
    cv.onpointerup = () => {
      if (bf) {
        const b = bf;
        bf = null;
        at = -1;
        A.commit('Curves', b);
      }
    };
    cv.ondblclick = e => {
      const p = pt(e),
        l = get(),
        n = l.findIndex((a, i) => i && i < l.length - 1 && Math.hypot(a[0] - p[0], a[1] - p[1]) < 0.08);
      if (n > 0) {
        bf = null;
        const b = A.view();
        put(l.filter((_, i) => i !== n));
        A.commit('Curves', b);
      }
    };
    draw();
    vals.push(draw);
    return [
      h(
        'div',
        { class: 'bar' },
        chs.map(([k, l]) =>
          h(
            'button',
            {
              class: 'b' + (k === ch ? ' on' : ''),
              onclick: e => {
                ch = V.cc = k;
                for (const o of e.target.parentElement.children) o.classList.toggle('on', o === e.target);
                draw();
              },
            },
            l,
          ),
        ),
        btn('rotate-ccw', 'Reset this curve', () =>
          setAll('Reset curve', x => {
            if (x.curves) delete x.curves[ch];
          }),
        ),
      ),
      cv,
      h('p', { class: 'note', style: { margin: '6px 0 0' } }, 'Tap to add a point. Double-tap a point to remove it.'),
    ];
  };
  const wheels = c =>
    h(
      'div',
      { class: 'wheels' },
      [
        ['l', 'Shadows'],
        ['m', 'Midtones'],
        ['g', 'Highlights'],
      ].map(([w, l]) => {
        const cv = h('canvas', { width: 180, height: 180, 'aria-label': l + ' color' }),
          x = cv.getContext('2d'),
          g = n => val(A.vclip || c, w + n, A.local(c));
        const draw = () => {
          x.clearRect(0, 0, 180, 180);
          const cg = x.createConicGradient(0, 90, 90);
          for (let i = 0; i <= 12; i++) cg.addColorStop(i / 12, `hsl(${(360 - i * 30) % 360} 65% 52%)`);
          x.fillStyle = cg;
          x.beginPath();
          x.arc(90, 90, 86, 0, 7);
          x.fill();
          const r = x.createRadialGradient(90, 90, 0, 90, 90, 80);
          r.addColorStop(0, '#2a2a2cff');
          r.addColorStop(0.75, '#2a2a2ce0');
          r.addColorStop(1, '#2a2a2c40');
          x.fillStyle = r;
          x.beginPath();
          x.arc(90, 90, 87, 0, 7);
          x.fill();
          const X = 90 + g('x') * 0.8,
            Y = 90 + g('y') * 0.8;
          x.beginPath();
          x.arc(X, Y, 9, 0, 7);
          x.fillStyle = '#ededee';
          x.fill();
          x.strokeStyle = '#161617';
          x.lineWidth = 2;
          x.stroke();
        };
        let bf = null;
        const mv = e => {
          const r = cv.getBoundingClientRect();
          let a = (((e.clientX - r.left) / r.width) * 180 - 90) / 0.8,
            b = (((e.clientY - r.top) / r.height) * 180 - 90) / 0.8;
          const m = Math.hypot(a, b);
          if (m > 100) {
            a *= 100 / m;
            b *= 100 / m;
          }
          for (const k of kindSel(false)) {
            setParam(k, w + 'x', Math.round(a), A.local(c));
            setParam(k, w + 'y', Math.round(b), A.local(c));
          }
          A.live();
          draw();
        };
        cv.onpointerdown = e => {
          cv.setPointerCapture(e.pointerId);
          bf = A.view();
          mv(e);
        };
        cv.onpointermove = e => bf && mv(e);
        cv.onpointerup = () => {
          if (bf) {
            const b = bf;
            bf = null;
            A.commit(l + ' wheel', b);
          }
        };
        cv.ondblclick = () =>
          setAll('Reset wheel', k => {
            for (const n of 'xyl') if (k.p) delete k.p[w + n];
          });
        draw();
        vals.push(draw);
        return h(
          'div',
          null,
          h('label', null, l),
          cv,
          (() => {
            let before;
            const r = h('input', {
              type: 'range',
              min: -100,
              max: 100,
              value: g('l'),
              'aria-label': l + ' brightness',
              oninput: () => {
                before ??= A.view();
                for (const k of kindSel(false)) setParam(k, w + 'l', +r.value, A.local(c));
                A.live();
              },
              onchange: () => {
                const b = before;
                before = null;
                A.commit(l + ' brightness', b || A.view());
              },
            });
            vals.push(() => {
              r.value = g('l');
            });
            return r;
          })(),
        );
      }),
    );
  const HN = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'],
    HC = ['#e5534b', '#e08b3c', '#d9c03f', '#5fae57', '#4bb3b0', '#4f86d9', '#8a63d2', '#cf5aa8'];
  const hslUI = c => {
    const box = h('div'),
      draw = () => {
        const i = V.hi ?? 0;
        box.replaceChildren(
          h(
            'div',
            { class: 'bar' },
            HC.map((k, j) =>
              h('button', {
                'aria-label': HN[j],
                'aria-pressed': String(i === j),
                style: {
                  background: k,
                  width: '26px',
                  height: '26px',
                  padding: 0,
                  borderRadius: '50%',
                  outline: i === j ? '2px solid var(--ink)' : 'none',
                  outlineOffset: '2px',
                },
                onclick: () => {
                  V.hi = j;
                  draw();
                },
              }),
            ),
          ),
          ...['Hue', 'Saturation', 'Brightness'].map((l, n) =>
            slider(
              HN[i] + ' ' + l.toLowerCase(),
              () => (A.vclip || c).hsl?.[i]?.[n] || 0,
              v => {
                for (const k of kindSel(false)) {
                  k.hsl ??= Array.from({ length: 8 }, () => [0, 0, 0]);
                  (k.hsl[i] ??= [0, 0, 0])[n] = v;
                }
              },
              -100,
              100,
              1,
              0,
            ),
          ),
        );
      };
    draw();
    return box;
  };
  P.scopes = force => {
    const cv = $('#scope');
    if (!cv || !cv.offsetParent || (S.playing && !force && mobile())) return;
    const r = A.C.read(192, 108);
    if (!r) return;
    const x = cv.getContext('2d'),
      W = 560,
      H = 295,
      d = r.px,
      m = V.sm || 'wave',
      im = x.createImageData(W, H),
      D = im.data,
      add = (X, Y, R, G, B) => {
        const o = ((Y | 0) * W + (X | 0)) * 4;
        if (o < 0 || o >= D.length) return;
        D[o] = Math.min(255, D[o] + R);
        D[o + 1] = Math.min(255, D[o + 1] + G);
        D[o + 2] = Math.min(255, D[o + 2] + B);
        D[o + 3] = 255;
      };
    const y = v => 8 + (H - 17) * (1 - v / 255);
    if (m === 'hist') {
      const h4 = [0, 1, 2].map(() => new Float32Array(256));
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) h4[k][d[i + k]]++;
      const mx = Math.max(...h4.map(a => [...a].sort((p, q) => q - p)[3])) || 1;
      x.fillStyle = '#121213';
      x.fillRect(0, 0, W, H);
      x.globalCompositeOperation = 'lighter';
      ['#b8433a', '#4c9444', '#3f6dba'].forEach((c, k) => {
        x.fillStyle = c;
        x.beginPath();
        x.moveTo(0, H);
        for (let i = 0; i < 256; i++) x.lineTo((i / 255) * W, H - Math.min(1, h4[k][i] / mx) * (H - 12));
        x.lineTo(W, H);
        x.fill();
      });
      x.globalCompositeOperation = 'source-over';
      return;
    }
    for (let j = 0; j < 108; j++)
      for (let i = 0; i < 192; i++) {
        const o = (j * 192 + i) * 4,
          R = d[o],
          G = d[o + 1],
          B = d[o + 2];
        if (m === 'wave') {
          const X = (i / 192) * W;
          for (let k = 0; k < 2; k++) add(X + k, y(0.2126 * R + 0.7152 * G + 0.0722 * B), 34, 38, 34);
        } else if (m === 'parade') {
          const X = (i / 192) * (W / 3 - 8);
          add(X + 4, y(R), 80, 22, 18);
          add(X + W / 3 + 4, y(G), 20, 74, 20);
          add(X + (W * 2) / 3 + 4, y(B), 26, 38, 92);
        } else {
          const cb = -0.1146 * R - 0.3854 * G + 0.5 * B,
            cr = 0.5 * R - 0.4542 * G - 0.0458 * B;
          add(W / 2 + cb * 1.1, H / 2 - cr * 1.1, 20 + R / 6, 20 + G / 6, 20 + B / 6);
        }
      }
    x.putImageData(im, 0, 0);
    x.globalCompositeOperation = 'destination-over';
    x.fillStyle = '#121213';
    x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
    x.strokeStyle = '#ffffff24';
    x.fillStyle = '#8a8a8e';
    x.font = '18px sans-serif';
    if (m === 'vector') {
      x.beginPath();
      x.arc(W / 2, H / 2, 136, 0, 7);
      x.stroke();
      for (const [l, R, G, B] of [
        ['R', 191, 0, 0],
        ['Y', 191, 191, 0],
        ['G', 0, 191, 0],
        ['C', 0, 191, 191],
        ['B', 0, 0, 191],
        ['M', 191, 0, 191],
      ]) {
        const cb = -0.1146 * R - 0.3854 * G + 0.5 * B,
          cr = 0.5 * R - 0.4542 * G - 0.0458 * B;
        x.strokeRect(W / 2 + cb * 1.1 - 6, H / 2 - cr * 1.1 - 6, 12, 12);
        x.fillText(l, W / 2 + cb * 1.3 - 6, H / 2 - cr * 1.25 + 6);
      }
      x.beginPath();
      x.moveTo(W / 2, H / 2);
      x.lineTo(W / 2 - 74, H / 2 - 104);
      x.stroke();
    } else
      for (const v of [0, 25, 50, 75, 100]) {
        const Y = y(v * 2.55);
        x.beginPath();
        x.moveTo(0, Y);
        x.lineTo(W, Y);
        x.stroke();
        x.fillText(v, 4, clamp(Y - 3, 16, H));
      }
  };

  // ----- sound: clip, track and master in one panel
  V.sound = b => {
    const c = A.aclip,
      q = A.q;
    if (c) {
      const p = (n, l, a, z, s = 1, o) => param(c, n, l, a, z, s, o);
      b.append(
        h('h3', null, c.name),
        field(
          'This is',
          select(
            [
              ['dialogue', 'Dialogue'],
              ['music', 'Music'],
              ['sfx', 'Sound effect'],
              ['ambience', 'Ambience'],
            ],
            c.role || 'dialogue',
            v =>
              A.edit('Sound type', () => {
                for (const x of kindSel(true)) x.role = v;
              }),
          ),
        ),
        section('lvl', 'Level', [
          p('vol', 'Volume dB', -60, 24, 0.5),
          p('pan', 'Pan', -100, 100),
          p('fadeIn', 'Fade in s', 0, 10, 0.1),
          p('fadeOut', 'Fade out s', 0, 10, 0.1),
          h(
            'div',
            { class: 'bar', style: { marginTop: '6px' } },
            h(
              'button',
              {
                class: 'b',
                onclick: async () => {
                  const pr = progress('Measuring loudness');
                  try {
                    const T = { dialogue: -16, music: -20, sfx: -20, ambience: -28 },
                      list = kindSel(true),
                      res = [];
                    for (const x of list) {
                      const v0 = x.p?.vol || 0,
                        r = await AI.loudness(A.p, q, x.s / q.fps, end(x) / q.fps, k => k.id === x.id);
                      if (r.lufs > -70)
                        res.push([x, clamp(Math.round((v0 + (T[x.role] ?? -16) - r.lufs) * 2) / 2, -60, 24)]);
                    }
                    A.edit('Match loudness', () => {
                      for (const [x, v] of res) {
                        (x.p ??= {}).vol = v;
                        if (x.k) delete x.k.vol;
                      }
                    });
                    toast(res.length ? 'Loudness matched for this type of sound' : 'That clip is silent.');
                  } catch (e) {
                    toast(e.message);
                  }
                  pr.close();
                },
              },
              'Match loudness',
            ),
            h(
              'button',
              {
                class: 'b',
                onclick: async () => {
                  const pr = progress('Listening for speech');
                  try {
                    const before = A.view(),
                      n = await AI.duck(A.p, q);
                    if (n) {
                      A.commit('Duck music', before);
                      toast(`Music now dips under ${n} stretch${n > 1 ? 'es' : ''} of speech`);
                    } else toast('Set one clip to Dialogue and one to Music first.');
                  } catch (e) {
                    toast(e.message);
                  }
                  pr.close();
                },
              },
              'Duck music under speech',
            ),
          ),
        ]),
        section('voice', 'Clean up and tone', [
          p('dn', 'Noise removal', 0, 100, 1, { key: false }),
          p('comp', 'Even out', 0, 100, 1, { key: false }),
          p('hp', 'Low cut Hz', 20, 1000, 1, { log: true, key: false }),
          p('lp', 'High cut Hz', 500, 20000, 1, { log: true, key: false }),
          p('eqL', 'Bass dB', -18, 18, 0.5, { key: false }),
          p('eqM', 'Mid dB', -18, 18, 0.5, { key: false }),
          p('eqH', 'Treble dB', -18, 18, 0.5, { key: false }),
          p('rev', 'Reverb', 0, 100, 1, { key: false }),
          field(
            'Presets',
            select(
              [
                ['', 'Choose…'],
                ['voice', 'Clear voice'],
                ['phone', 'Telephone'],
                ['radio', 'Old radio'],
                ['room', 'Large room'],
                ['next', 'Next door'],
                ['none', 'No processing'],
              ],
              '',
              v => {
                const T = {
                  voice: { hp: 85, eqL: -2, eqM: 1.5, eqH: 3, comp: 45, dn: 35 },
                  phone: { hp: 420, lp: 3200, eqM: 6, comp: 60 },
                  radio: { hp: 300, lp: 4500, eqM: 4, comp: 80 },
                  room: { rev: 55, eqH: -2 },
                  next: { lp: 600, eqL: 3 },
                  none: {},
                }[v];
                if (T)
                  A.edit('Sound preset', () => {
                    for (const x of kindSel(true)) {
                      for (const k of ['hp', 'lp', 'eqL', 'eqM', 'eqH', 'comp', 'dn', 'rev']) delete x.p?.[k];
                      Object.assign((x.p ??= {}), T);
                    }
                  });
              },
            ),
          ),
        ]),
      );
    } else
      b.append(h('p', { class: 'note' }, 'Select a clip to shape its sound. The mixer below is for whole tracks.'));
    const strip = (t, name, isM) => {
      let bf;
      const v = h('input', {
          type: 'range',
          min: -60,
          max: 12,
          step: 0.5,
          value: t.vol || 0,
          'aria-label': name + ' volume',
          oninput: () => {
            bf ??= A.view();
            t.vol = +v.value;
            n.value = t.vol;
            A.live();
          },
          onchange: () => {
            const b = bf || A.view();
            bf = null;
            A.commit(name + ' volume', b);
          },
        }),
        n = h('input', {
          type: 'number',
          value: t.vol || 0,
          step: 0.5,
          'aria-label': name + ' volume in dB',
          onchange: () =>
            A.edit(name + ' volume', () => {
              t.vol = clamp(+n.value || 0, -60, 12);
            }),
        });
      return h(
        'div',
        { class: 'ch' },
        h('b', null, name),
        h('div', { class: 'fd' }, v, h('canvas', { width: 18, height: 120, 'data-vu': isM ? 'master' : t.id })),
        n,
        isM
          ? null
          : h(
              'div',
              null,
              h(
                'button',
                {
                  class: t.mute ? 'on' : '',
                  'aria-label': 'Mute ' + name,
                  onclick: () =>
                    A.edit('Mute', () => {
                      t.mute = !t.mute;
                    }),
                },
                'M',
              ),
              h(
                'button',
                {
                  class: t.solo ? 'on' : '',
                  'aria-label': 'Solo ' + name,
                  onclick: () =>
                    A.edit('Solo', () => {
                      t.solo = !t.solo;
                    }),
                },
                'S',
              ),
            ),
        isM
          ? null
          : h('input', {
              type: 'range',
              min: -100,
              max: 100,
              value: t.pan || 0,
              'aria-label': name + ' pan',
              title: 'Pan',
              style: { writingMode: 'horizontal-tb', direction: 'ltr', width: '100%', height: '24px' },
              onchange: e =>
                A.edit('Pan', () => {
                  t.pan = +e.target.value;
                }),
            }),
      );
    };
    b.append(
      section(
        'mix',
        'Mixer',
        [
          h(
            'div',
            { class: 'strip' },
            M.audioTracks(q).map(t => strip(t, t.name)),
            strip((q.master ??= { vol: 0 }), 'Master', true),
          ),
          h(
            'div',
            { class: 'bar', style: { marginTop: '10px' } },
            h(
              'button',
              {
                class: 'b',
                onclick: async () => {
                  const E = M.seqEnd(q);
                  if (!E) return;
                  const p = progress('Measuring the whole mix');
                  try {
                    const r = await AI.loudness(A.p, q, 0, E / q.fps);
                    p.close();
                    if (r === -Infinity) return toast('The mix is silent.');
                    dialog(
                      'Loudness',
                      h(
                        'div',
                        null,
                        h(
                          'p',
                          null,
                          `The mix measures ${r.lufs.toFixed(1)} LUFS with peaks at ${r.peak.toFixed(1)} dB.`,
                        ),
                        h(
                          'p',
                          { class: 'note' },
                          'YouTube and Spotify play at about -14 LUFS. Broadcast in Europe uses -23.',
                        ),
                      ),
                      [
                        ['-14 for online', -14],
                        ['-23 for broadcast', -23],
                      ].map(([l, t]) =>
                        h(
                          'button',
                          {
                            class: 'b',
                            onclick: e => {
                              e.target.closest('.dlg').querySelector('[aria-label=Close]').click();
                              A.edit('Mix loudness', () => {
                                q.master.vol = clamp(Math.round(((q.master.vol || 0) + t - r.lufs) * 2) / 2, -60, 12);
                              });
                            },
                          },
                          'Set to ' + l,
                        ),
                      ),
                    );
                  } catch (e) {
                    p.close();
                    toast(e.message);
                  }
                },
              },
              'Measure loudness',
            ),
            h(
              'button',
              {
                class: 'b',
                onclick: () =>
                  A.edit('Add track', () => {
                    M.addTrack(q, 'audio');
                  }),
              },
              'Add audio track',
            ),
            recBtn(),
          ),
        ],
        null,
        true,
      ),
    );
  };
  P.duck = async () => {
    const pr = progress('Listening for speech');
    try {
      const before = A.view(),
        n = await AI.duck(A.p, A.q);
      if (n) {
        A.commit('Duck music', before);
        toast(`Music now dips under ${n} stretch${n > 1 ? 'es' : ''} of speech`);
      } else toast('Set one clip to Dialogue and one to Music first.');
    } catch (e) {
      toast(e.message);
    }
    pr.close();
  };
  // Voiceover: records from the playhead while the video plays, then places the take there.
  let take = null;
  P.recording = () => !!take;
  P.record = async () => {
    if (take) return take.stop();
    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false } });
    } catch {
      return toast('The microphone is not available. Check that this site is allowed to use it.');
    }
    const at = S.f,
      parts = [],
      rec = new MediaRecorder(mic);
    rec.ondataavailable = e => parts.push(e.data);
    rec.onstop = async () => {
      take = null;
      A.S.recording = false;
      mic.getTracks().forEach(t => t.stop());
      A.pause();
      nav();
      const type = parts[0]?.type || 'audio/webm',
        ext = type.includes('mp4') ? 'm4a' : 'webm',
        name = `Voiceover ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.${ext}`,
        [m] = await A.importFiles([new File(parts, name, { type })]);
      if (!m) return;
      m.role = 'dialogue';
      A.seek(at);
      A.addSound(m, 'dialogue');
    };
    take = rec;
    A.S.recording = true;
    rec.start();
    A.play();
    nav();
  };
  const recBtn = () => {
    let rec;
    const b = h(
      'button',
      {
        class: 'b',
        onclick: async () => {
          if (rec) return rec.stop();
          let st;
          try {
            st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false } });
          } catch {
            return toast('The microphone is not available here.');
          }
          const at = S.f,
            ch = [];
          rec = new MediaRecorder(st);
          rec.ondataavailable = e => ch.push(e.data);
          rec.onstop = async () => {
            rec = null;
            b.replaceChildren(icon('mic'), 'Voiceover');
            b.classList.remove('on');
            st.getTracks().forEach(t => t.stop());
            A.pause();
            const bl = new Blob(ch, { type: ch[0]?.type || 'audio/webm' }),
              f = new File(
                [bl],
                `Voiceover ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.webm`,
                { type: bl.type },
              );
            const [m] = await A.importFiles([f]);
            if (m) {
              m.role = 'dialogue';
              S.f = at;
              A.addMedia(m);
              for (const c of A.sel) c.role = 'dialogue';
            }
          };
          rec.start();
          b.replaceChildren(icon('square'), 'Stop recording');
          b.classList.add('on');
          A.play();
        },
      },
      icon('mic'),
      'Voiceover',
    );
    return b;
  };
  P.meters = L2 => {
    for (const c of R.querySelectorAll('canvas[data-vu]')) {
      const x = c.getContext('2d'),
        v = L2 ? (c.dataset.vu === 'master' ? L2.master : L2.tracks[c.dataset.vu]) || [0, 0] : [0, 0];
      x.fillStyle = '#2f2f31';
      x.fillRect(0, 0, 18, 120);
      v.forEach((a, i) => {
        const d = clamp(1 + (20 * Math.log10(a || 1e-6)) / 60, 0, 1);
        x.fillStyle = d > 0.93 ? '#ff5a3c' : d > 0.8 ? '#e0b34a' : '#8fae6b';
        x.fillRect(1 + i * 9, 120 - d * 120, 7, d * 120);
      });
    }
  };
  V.history = b => {
    b.append(
      h('p', { class: 'note' }, 'Go back to any step. Undo also puts the playhead and selection back.'),
      ...A.hist.stack
        .map((s, i) =>
          h(
            'button',
            {
              class: 'li' + (i === A.hist.i ? ' on' : ''),
              style: { opacity: i > A.hist.i ? 0.5 : 1 },
              onclick: () => A.jump(i),
            },
            h('span', null, s.label),
          ),
        )
        .reverse(),
    );
  };

  // ================= dialogs
  P.seqSettings = () => {
    const q = A.q,
      SZ = [
        ['1920x1080', '1920 × 1080 landscape'],
        ['3840x2160', '3840 × 2160 4K'],
        ['1280x720', '1280 × 720'],
        ['1080x1920', '1080 × 1920 vertical'],
        ['1080x1080', '1080 × 1080 square'],
        ['1080x1350', '1080 × 1350 portrait'],
        ['2560x1080', '2560 × 1080 wide'],
      ],
      o = { w: q.w, h: q.h, fps: q.fps };
    if (!SZ.some(s => s[0] === `${q.w}x${q.h}`)) SZ.unshift([`${q.w}x${q.h}`, `${q.w} × ${q.h}`]);
    const wi = h('input', {
        type: 'number',
        value: q.w,
        min: 16,
        max: 7680,
        'aria-label': 'Width',
        style: { width: '90px' },
        onchange: e => {
          o.w = clamp(+e.target.value || q.w, 16, 7680) & ~1;
        },
      }),
      hi = h('input', {
        type: 'number',
        value: q.h,
        min: 16,
        max: 7680,
        'aria-label': 'Height',
        style: { width: '90px' },
        onchange: e => {
          o.h = clamp(+e.target.value || q.h, 16, 7680) & ~1;
        },
      });
    const d = dialog(
      'Sequence settings',
      h(
        'div',
        null,
        field(
          'Shape',
          select(SZ, `${q.w}x${q.h}`, v => {
            [o.w, o.h] = v.split('x').map(Number);
            wi.value = o.w;
            hi.value = o.h;
          }),
        ),
        field('Size', wi, '×', hi),
        field(
          'Frame rate',
          select(
            M.FPS.map(f => [f, f + ' fps']),
            q.fps,
            v => {
              o.fps = +v;
            },
          ),
        ),
        h('p', { class: 'note' }, 'Changing the frame rate keeps every clip at the same moment in time.'),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              d.close();
              A.edit('Sequence settings', () => {
                const k = o.fps / q.fps;
                if (k !== 1) {
                  for (const t of q.tracks) {
                    for (const c of M.clipsOn(q, t.id)) {
                      const a = Math.round(c.s * k),
                        b = Math.round(end(c) * k);
                      c.s = a;
                      c.d = Math.max(1, b - a);
                      for (const s of ['tin', 'tout']) if (c[s]) c[s].d = Math.max(2, Math.round(c[s].d * k));
                    }
                  }
                  for (const m of q.markers) m.f = Math.round(m.f * k);
                  S.f = Math.round(S.f * k);
                }
                Object.assign(q, o);
              });
              A.layout();
              A.tl.fit();
            },
          },
          'Apply',
        ),
      ],
    );
  };
  P.vertical = s => {
    let shape = '1080x1920';
    const d = dialog(
      'Reframe for another shape',
      h(
        'div',
        null,
        h(
          'p',
          { class: 'note' },
          'Makes a copy of this sequence and moves each shot to keep faces, or the main movement, in view. The original stays as it is.',
        ),
        field(
          'Shape',
          select(
            [
              ['1080x1920', 'Vertical 9:16'],
              ['1080x1350', 'Portrait 4:5'],
              ['1080x1080', 'Square 1:1'],
              ['1920x1080', 'Landscape 16:9'],
            ],
            shape,
            v => {
              shape = v;
            },
          ),
        ),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: async () => {
              d.close();
              const [w, hh] = shape.split('x').map(Number),
                n = structuredClone(s),
                p = progress('Reframing');
              n.id = uid();
              n.name = `${s.name} ${w > hh ? 'landscape' : w === hh ? 'square' : 'vertical'}`;
              n.w = w;
              n.h = hh;
              const cs = n.clips.filter(c => c.type === 'av' && M.track(n, c.tr).kind === 'video');
              let i = 0;
              try {
                for (const c of cs) {
                  const m = A.media(c.m),
                    r = await AI.reframe(m, c, n, w, hh, f =>
                      p.set(`Shot ${i + 1} of ${cs.length}`, (i + f) / cs.length),
                    );
                  (c.p ??= {}).fit = 1;
                  c.p.x = c.p.y = 0;
                  c.k ??= {};
                  delete c.k.x;
                  delete c.k.y;
                  if (r.kx) c.k.x = r.kx;
                  if (r.ky) c.k.y = r.ky;
                  i++;
                }
                for (const c of n.clips)
                  if (c.type === 'title') {
                    const k = Math.min(1, (w * 0.86) / (s.w * 0.5));
                    c.p.x = 0;
                    c.p.y = Math.round(((c.p.y || 0) * hh) / s.h);
                    if (c.text?.size) {
                      c.text.size = Math.round(c.text.size * k);
                      if (!c.text.shape) {
                        c.text.w = Math.round(w * 0.86);
                        c.text.align = 'center';
                      }
                    }
                  }
                A.edit('Reframe', () => {
                  A.p.seqs.push(n);
                  A.p.active = n.id;
                  S.sel.clear();
                });
                A.useSeq(n.id);
                toast(n.name + ' created');
              } catch (e) {
                toast(e.message);
                console.warn(e);
              }
              p.close();
            },
          },
          'Create',
        ),
      ],
    );
  };
  P.exportDialog = async () => {
    const q = A.q,
      E = M.seqEnd(q),
      o = { format: V.xf || 'mp4', pre: 0, mbps: 0, kbps: 256, from: S.in ?? 0, to: S.out ?? E, w: q.w, h: q.h };
    const sup = await supported(Math.min(q.w, 1920), Math.min(q.h, 1920), q.fps);
    if (!sup[o.format]) o.format = sup.webm ? 'webm' : 'gif';
    const issues = M.preflight(A.p, q, { missing: MD.missing, fonts: fontSet, from: o.from, to: o.to }),
      bad = issues.some(i => i.lvl === 'error');
    const info = h('p', { class: 'note' }),
      hd = h('span');
    let burn = q.caps.on !== false;
    const auto = () =>
      Math.max(
        1.5,
        +((o.w * o.h * q.fps * (o.format === 'hevc' || o.format === 'av1' ? 0.09 : 0.16)) / 1e6).toFixed(1),
      );
    const calc = () => {
      const p = PRESETS[o.pre][1],
        as = q.w / q.h;
      if (p.w) {
        o.w = p.w;
        o.h = p.hh;
      } else if (p.h) {
        const short = Math.min(q.w, q.h),
          k = p.h / short;
        o.w = Math.round((q.w * k) / 2) * 2;
        o.h = Math.round((q.h * k) / 2) * 2;
      } else {
        o.w = q.w;
        o.h = q.h;
      }
      o.mbps = p.mbps || auto();
      const F = FORMATS[o.format],
        s = (o.to - o.from) / q.fps,
        diff = p.w && Math.abs(p.w / p.hh - as) > 0.02;
      info.textContent =
        [
          F.v ? `${o.w} × ${o.h}, ${q.fps} fps` : '',
          `${clock(s)} long`,
          F.v ? `about ${bytes((s * (o.mbps * 1e6 + o.kbps * 1e3)) / 8)}` : '',
        ]
          .filter(Boolean)
          .join(', ') +
        '.' +
        (diff
          ? ' This shape differs from the sequence, so the picture will be stretched. Use “Make a vertical version” instead.'
          : '');
      go.disabled = bad || !!diff;
      mb.value = o.mbps;
    };
    const mb = h('input', {
      type: 'number',
      min: 0.5,
      max: 200,
      step: 0.5,
      'aria-label': 'Megabits per second',
      style: { width: '80px' },
      onchange: () => {
        o.mbps = clamp(+mb.value || 8, 0.5, 200);
      },
    });
    const go = h(
      'button',
      {
        class: 'go',
        onclick: async () => {
          V.xf = o.format;
          d.close();
          const ac = new AbortController(),
            p = progress('Exporting ' + A.p.name, () => ac.abort());
          const proj = structuredClone(A.p),
            seq = proj.seqs.find(s => s.id === q.id);
          let wl;
          try {
            wl = await navigator.wakeLock?.request('screen');
          } catch {}
          const t0 = performance.now();
          try {
            const blob = await exportSeq(proj, seq, o, {
              signal: ac.signal,
              setup: A.setup,
              burn,
              onProgress: (f, left) =>
                p.set(`${Math.round(f * 100)}%` + (left > 1 ? `, about ${clock(left)} left` : ''), f),
            });
            p.close();
            A.lastExport = { blob, ms: performance.now() - t0 };
            done(blob, FORMATS[o.format].ext);
          } catch (e) {
            p.close();
            if (e.name !== 'AbortError') {
              console.error(e);
              dialog('Export stopped', h('p', null, e.message), null);
            } else toast('Export cancelled');
          }
          wl?.release?.();
        },
      },
      icon('download'),
      bad ? 'Fix the problems first' : 'Export',
    );
    void hd;
    const d = dialog(
      'Export',
      h(
        'div',
        null,
        field(
          'Format',
          select(
            Object.entries(FORMATS)
              .filter(([k]) => sup[k])
              .map(([k, f]) => [k, f.name]),
            o.format,
            v => {
              o.format = v;
              calc();
            },
          ),
        ),
        field(
          'Size',
          select(
            PRESETS.map((p, i) => [i, p[0]]),
            0,
            v => {
              o.pre = +v;
              calc();
            },
          ),
        ),
        field('Quality', mb, 'Mbps'),
        S.in != null || S.out != null
          ? field(
              'Range',
              select(
                [
                  ['r', 'Between in and out'],
                  ['all', 'Whole sequence'],
                ],
                'r',
                v => {
                  o.from = v === 'r' ? (S.in ?? 0) : 0;
                  o.to = v === 'r' ? (S.out ?? E) : E;
                  calc();
                },
              ),
            )
          : null,
        q.caps.items.length
          ? check('Draw captions into the picture', burn, v => {
              burn = v;
            })
          : null,
        info,
        h('h3', null, issues.length ? 'Checks' : 'Checks: nothing to fix'),
        issues.slice(0, 12).map(i =>
          h(
            'button',
            {
              class: 'chk ' + i.lvl,
              onclick: () => {
                d.close();
                if (i.clip) A.select([i.clip]);
                A.seek(i.f);
                A.tl.follow();
              },
            },
            icon(i.lvl === 'error' ? 'circle-alert' : i.lvl === 'warn' ? 'triangle-alert' : 'info'),
            h('span', { style: { flex: '1', minWidth: 0 } }, i.msg),
            h('span', { class: 'tc' }, M.tc(i.f, q.fps)),
          ),
        ),
        issues.length > 12 ? h('p', { class: 'note' }, `And ${issues.length - 12} more.`) : null,
      ),
      [h('button', { class: 'b', onclick: () => d.close() }, 'Cancel'), go],
    );
    calc();
  };
  const done = (blob, ext) => {
    const url = URL.createObjectURL(blob),
      n = A.fname(ext),
      v = blob.type.startsWith('video')
        ? h('video', {
            src: url,
            controls: true,
            playsInline: true,
            style: { width: '100%', maxHeight: '50vh', background: '#000', borderRadius: '6px' },
          })
        : blob.type.startsWith('audio')
          ? h('audio', { src: url, controls: true, style: { width: '100%' } })
          : blob.type === 'image/gif'
            ? h('img', { src: url, alt: 'Exported GIF', style: { maxWidth: '100%' } })
            : null;
    const b = h(
      'button',
      {
        class: 'go',
        onclick: async () => {
          b.disabled = true;
          try {
            await A.saveBlob(n, blob);
            toast('Saved ' + n);
            d.close();
          } catch (e) {
            toast('It was not saved. Try again.');
          }
          b.disabled = false;
        },
      },
      icon('download'),
      'Save ' + n,
    );
    const d = dialog(
      'Your export is ready',
      h('div', null, v, h('p', { class: 'note', style: { margin: '10px 0 0' } }, bytes(blob.size))),
      [b],
      () => URL.revokeObjectURL(url),
    );
  };
  P.keys = () => {
    const T = [
      [
        'Play',
        [
          ['Space', 'Play or pause'],
          ['J K L', 'Back, stop, forward. Press again for faster'],
          ['← →', 'One frame. Shift for five'],
          ['↑ ↓', 'Previous or next cut'],
          ['I O', 'Mark in and out'],
          ['X', 'Mark the clip'],
          ['M', 'Marker'],
        ],
      ],
      [
        'Cut',
        [
          ['Ctrl K', 'Split. Shift for all tracks'],
          ['Q W', 'Trim start or end to the playhead and close the gap'],
          ['Del', 'Delete. Shift closes the gap'],
          ["; '", 'Lift or extract the marked range'],
          ['Alt ← →', 'Move clips one frame'],
          ['Ctrl drag', 'Insert instead of overwrite'],
          ['Alt drag', 'Duplicate'],
          ['1 to 9', 'Cut to that camera angle'],
        ],
      ],
      [
        'Tools',
        [
          ['V A B N R', 'Select, track select, ripple, roll, rate'],
          ['C Y U H Z', 'Razor, slip, slide, hand, zoom'],
          ['S', 'Snapping'],
          ['T', 'New title'],
        ],
      ],
      [
        'Edit',
        [
          ['Ctrl Z', 'Undo. Shift to redo'],
          ['Ctrl C V', 'Copy and paste. Shift V inserts'],
          ['Ctrl Alt V', 'Paste attributes'],
          ['Ctrl D', 'Dissolve at the nearest cut'],
          ['Ctrl L', 'Link or unlink'],
          ['Ctrl I M S', 'Import, export, save project file'],
        ],
      ],
    ];
    dialog(
      'Keyboard shortcuts',
      h(
        'div',
        null,
        T.map(([t, l]) =>
          h(
            'div',
            { class: 'sec' },
            h('h3', null, t),
            h(
              'table',
              null,
              h(
                'tbody',
                null,
                l.map(([k, d]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, d))),
              ),
            ),
          ),
        ),
      ),
      null,
    );
  };

  // ----- assistant: plain-language edits, through Claude in the hosted app or the person's own key elsewhere
  const useClaude = async () => {
    for (const c of [
      window.claude,
      (() => {
        try {
          return window.parent !== window && window.parent.claude;
        } catch {}
      })(),
    ])
      if (c?.use) {
        const s = await Promise.race([c.use('sample'), new Promise(r => setTimeout(() => r(null), 5000))]).catch(
          () => null,
        );
        if (s) return s;
      }
    return null;
  };
  const TOOLS = `Reply with JSON only: {"say": "one short sentence", "do": [actions]}. Times are seconds on the timeline. Actions: {"a":"split","t":3.2} {"a":"cut","from":1,"to":2} (removes the range on all tracks and closes the gap) {"a":"delete","clip":"id"} {"a":"set","clip":"id","param":"name","value":0} with params op(0-100) scale(100) x y rot temp tint con hi sh sat(100) vib exp(-4..4) vig grain fade sharp vol(dB) pan fadeIn fadeOut comp dn eqL eqM eqH {"a":"speed","clip":"id","value":2} {"a":"title","text":"..","t":0,"dur":3,"style":0} styles: ${TITLES.map((t, i) => i + '=' + t[0]).join(', ')} {"a":"transition","clip":"id","name":"Fade"} (into that clip) {"a":"effect","clip":"id","name":"key"} keys: ${Object.keys(FX).join(' ')} {"a":"marker","t":2,"name":".."} {"a":"rename","clip":"id","name":".."} {"a":"add","media":"id","t":0,"in":0,"out":4} {"a":"captions","style":"${CAPSTYLES.map(c => c[0]).join('|')}"} {"a":"run","tool":"transcribe|pauses|duck|auto_color|scene_cuts"}. If the request is a question, answer in say and leave do empty.`;
  P.assistant = async () => {
    const log = h('div'),
      inp = h('textarea', {
        rows: 3,
        placeholder:
          'For example: add a title that says Day One, warm up every shot, and fade the music out at the end',
        'aria-label': 'What should change?',
      }),
      key = h('input', {
        type: 'password',
        placeholder: 'Your Anthropic API key',
        autocomplete: 'off',
        value: V.key || '',
        oninput: e => {
          V.key = e.target.value.trim();
        },
      }),
      kb = h(
        'div',
        { hidden: true },
        h(
          'p',
          { class: 'note' },
          'Claude is not connected here. You can use your own Anthropic API key instead. It stays in this tab and is not saved. Pages published on claude.ai block outside requests, so a key only works in a copy you host yourself.',
        ),
        key,
      );
    const claude = useClaude();
    claude.then(s => {
      kb.hidden = !!s;
    });
    const go = h(
      'button',
      {
        class: 'go',
        onclick: async () => {
          const t = inp.value.trim();
          if (!t) return;
          go.disabled = true;
          go.textContent = 'Working…';
          try {
            const q = A.q,
              ctx = {
                sequence: { w: q.w, h: q.h, fps: q.fps, length: M.seqEnd(q) / q.fps, playhead: S.f / q.fps },
                clips: q.clips.map(c => ({
                  id: c.id,
                  track: M.track(q, c.tr).name,
                  name: c.name,
                  type: c.type,
                  role: c.role,
                  start: +(c.s / q.fps).toFixed(2),
                  dur: +(c.d / q.fps).toFixed(2),
                  selected: S.sel.has(c.id) || undefined,
                  params: c.p,
                  text: c.text?.text,
                })),
                media: A.p.media.map(m => ({ id: m.id, name: m.name, kind: m.kind, dur: m.duration })),
                captions: q.caps.items.slice(0, 200).map(i => [+i.s.toFixed(1), i.text]),
              },
              msg = `You edit a video timeline.\n${TOOLS}\n\nProject:\n${JSON.stringify(ctx)}\n\nRequest: ${t}`;
            const s = await claude;
            let out;
            if (s) out = (await s([{ role: 'user', content: msg }])).text;
            else {
              if (!V.key) throw new Error('Enter an API key first.');
              const r = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-api-key': V.key,
                  'anthropic-version': '2023-06-01',
                  'anthropic-dangerous-direct-browser-access': 'true',
                },
                body: JSON.stringify({
                  model: 'claude-sonnet-5-6',
                  max_tokens: 4000,
                  messages: [{ role: 'user', content: msg }],
                }),
              }).catch(() => {
                throw new Error('This page is not allowed to contact the service. Host your own copy to use a key.');
              });
              const j = await r.json();
              if (!r.ok) throw new Error(j.error?.message || 'The service refused the request.');
              out = j.content.map(c => c.text || '').join('');
            }
            const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
            const n = P.run(j.do || []);
            log.replaceChildren(
              h('p', null, j.say || 'Done.'),
              n ? h('p', { class: 'note' }, `${n} change${n > 1 ? 's' : ''} made. One undo takes them all back.`) : '',
            );
            inp.value = '';
          } catch (e) {
            log.replaceChildren(
              h(
                'p',
                null,
                e.code === 'rate_limited'
                  ? 'Too many requests just now. Try again in a minute.'
                  : e.code
                    ? 'Claude could not be used here: ' + (e.message || e.code)
                    : e instanceof SyntaxError
                      ? 'The answer could not be read. Try wording it differently.'
                      : e.message,
              ),
            );
          }
          go.disabled = false;
          go.textContent = 'Make the changes';
        },
      },
      'Make the changes',
    );
    dialog(
      'Assistant',
      h(
        'div',
        null,
        h(
          'p',
          { class: 'note' },
          'Describe an edit in your own words. It sees your clip names, times, settings and captions, never the picture or sound.',
        ),
        inp,
        kb,
        log,
      ),
      [go],
    );
  };
  P.run = list => {
    const q = A.q,
      F = t => Math.max(0, Math.round(+t * q.fps)),
      C = id => q.clips.find(c => c.id === id);
    let n = 0;
    const later = [];
    A.edit('Assistant', () => {
      for (const x of list.slice(0, 100))
        try {
          const c = C(x.clip);
          if (x.a === 'split') {
            const f = F(x.t),
              ids = new Set(q.clips.filter(c => c.s < f && end(c) > f).map(c => c.id));
            M.split(q, ids, f);
          } else if (x.a === 'cut') M.extract(q, F(x.from), F(x.to));
          else if (x.a === 'delete' && c) {
            const ids = M.linked(q, new Set([c.id]));
            q.clips = q.clips.filter(o => !ids.has(o.id));
          } else if (x.a === 'set' && c && x.param in DEF && isFinite(x.value)) {
            let t = c;
            if (
              ['vol', 'pan', 'fadeIn', 'fadeOut', 'comp', 'dn', 'eqL', 'eqM', 'eqH'].includes(x.param) &&
              M.track(q, c.tr).kind === 'video'
            )
              t = q.clips.find(o => o.link && o.link === c.link && M.track(q, o.tr).kind === 'audio') || c;
            (t.p ??= {})[x.param] = +x.value;
            if (t.k) delete t.k[x.param];
          } else if (x.a === 'speed' && c) M.setSpeed(q, c, clamp(+x.value || 1, 0.05, 20), true);
          else if (x.a === 'title') {
            const [nm, t, X, Y] = TITLES[x.style] || TITLES[0],
              d = Math.max(6, F(x.dur || 3)),
              s = F(x.t);
            q.clips.push({
              id: uid(),
              tr: A.freeTrack(s, d),
              s,
              d,
              type: 'title',
              in: 0,
              name: nm,
              text: { ...t, text: String(x.text) },
              p: { x: X, y: Y },
            });
          } else if (x.a === 'transition' && c && A.trans.some(t => t.name === x.name))
            c.tin = { type: x.name, d: Math.min(c.d, Math.round(q.fps * 0.8)) };
          else if (x.a === 'effect' && c && FX[x.name]) (c.fx ??= []).push({ id: uid(), type: x.name, p: {} });
          else if (x.a === 'marker') q.markers.push({ id: uid(), f: F(x.t), name: String(x.name || '') });
          else if (x.a === 'rename' && c) c.name = String(x.name);
          else if (x.a === 'add' && A.media(x.media)) {
            const cs = M.makeClips(A.p, q, A.media(x.media), F(x.t), { in: x.in, out: x.out });
            M.place(q, cs, S.tv, S.ta, 'overwrite');
          } else if (x.a === 'captions') {
            const s = CAPSTYLES.find(c => c[0] === x.style);
            if (s) Object.assign(q.caps.style, s[1]);
          } else if (x.a === 'run') {
            later.push(x.tool);
          } else continue;
          n++;
        } catch (e) {
          console.warn(x, e);
        }
    });
    for (const t of later)
      ({
        transcribe: P.transcribe,
        pauses: P.pauses,
        duck: async () => {
          const b = A.view();
          if (await AI.duck(A.p, A.q)) A.commit('Duck music', b);
        },
        scene_cuts: () => A.scenes(),
        auto_color: () => {
          P.show('color');
          [...R.querySelectorAll('button')].find(b => b.textContent === 'Auto')?.click();
        },
      })[t]?.();
    return n;
  };

  P.update = timeOnly => {
    if (timeOnly) return P.time();
    const f = document.activeElement;
    if (f && (L.contains(f) || R.contains(f)) && f.matches('textarea')) {
      clearTimeout(tick);
      tick = setTimeout(() => P.update(), 60);
      return;
    }
    if (mobile()) {
      if (L.classList.contains('open')) keepScroll(L, left);
      if (R.classList.contains('open')) keepScroll(R, right);
      nav();
    } else {
      keepScroll(L, left);
      keepScroll(R, right);
    }
    P.time();
  };
  P.left = left;
  P.right = right;
  P.layout = () => {
    P.close();
    left();
    right();
    nav();
  };
  void esc;
  void upd;
  void bytes;
  void dsp;
  ph = P.ph = buildPhone(A, P);
  P.views = V;
  P.tabs = { left: LT, right: RT };
  P.kit = {
    slider,
    param,
    keyBtn,
    section,
    reset,
    kindSel,
    setAll,
    drag,
    listSearch,
    cardFor,
    clipPixels,
    vals: () => vals,
  };
  for (const mount of MODS) mount(A, P, P.kit);
  left();
  right();
  nav();
  return P;
}
