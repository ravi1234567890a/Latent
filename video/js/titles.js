// Title templates with moving previews, restyling, and the user's own templates.
import { h, btn, icon, ask, toast, check } from './ui.js';
import { TITLE, TITLES, drawTitle, titleLayout, fontSet } from './text.js';

document.head.append(
  h('link', { rel: 'stylesheet', href: new URL('../css/text.css', import.meta.url).href }),
);

// ----- moving previews: only the ones on screen play, and they wait while the video plays
const still = matchMedia('(prefers-reduced-motion: reduce)');
const live = new Set();
let busy = () => false,
  raf = 0,
  last = 0;
const tick = now => {
  raf = 0;
  for (const c of live) if (!c.isConnected) live.delete(c);
  if (!live.size) return;
  raf = requestAnimationFrame(tick);
  if (now - last < 40 || busy()) return;
  last = now;
  for (const c of live) c.play(((now - c.t0) / 1000) % c.len);
};
const seen = new IntersectionObserver(es => {
  for (const e of es) {
    if (!e.isIntersecting) live.delete(e.target);
    else if (still.matches) e.target.play(e.target.rest);
    else {
      e.target.t0 ??= performance.now();
      live.add(e.target);
      if (!raf) raf = requestAnimationFrame(tick);
    }
  }
});
export function preview(draw, len, rest = len / 2) {
  // draw(context, seconds, width, height) paints one moment
  const c = h('canvas', { width: 320, height: 180, 'aria-hidden': 'true' }),
    x = c.getContext('2d');
  Object.assign(c, { len, rest, play: t => draw(x, t, c.width, c.height) });
  c.play(rest);
  seen.observe(c);
  return c;
}
function titlePreview(text) {
  const T = { ...TITLE, ...text },
    c = { type: 'title', d: Math.round((T.roll ? 6 : T.count?.step ? 5 : 3.6) * 30), text };
  let q, ox;
  return preview(
    (x, t, w) => {
      if (!q) {
        const side = T.side ? T.side.w * T.size + T.bgPad : 0,
          m = T.shape ? { W: T.w, H: T.h } : titleLayout(x, T),
          P = T.bg ? T.bgPad : 0,
          W = m.W + 2 * P + side,
          vw = T.roll ? m.W * 1.6 : Math.max(W * 1.16, ((m.H + 1.4 * P) * 1.25 * 16) / 9, 200);
        q = { w: vw, h: (vw * 9) / 16, fps: 30 };
        ox = T.align === 'left' ? (side - m.W) / 2 : T.align === 'right' ? (side + m.W) / 2 : side / 2;
      }
      drawTitle(x, c, t, q, w / q.w, ox);
    },
    c.d / 30,
    T.count?.step ? 0.4 : c.d / 60,
  );
}

const KEY = 'latent-video-titles';
const mine = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};
const keep = l => {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    toast('This browser did not allow saving the template.');
  }
};
// the first templates were made before groups existed
const GROUP = {
  'Lower third': 'Lower thirds',
  'Serif opener': 'Openers',
  'Chapter card': 'Openers',
  Typewriter: 'Letters',
  'Social hook': 'Social',
  Arcade: 'Social',
  'End credits': 'Credits and shapes',
  Rectangle: 'Credits and shapes',
  Ellipse: 'Credits and shapes',
  Line: 'Credits and shapes',
};
const groupOf = t => t[4] || GROUP[t[0]] || 'Basic';

function fitted(t, q) {
  // sizes are written for 1920 by 1080
  const tall = q.h > q.w,
    k = Math.min(q.w / 1920, q.h / 1080) * (tall ? 1.4 : 1),
    T = structuredClone(t),
    f = (o, n) => {
      for (const p of n) if (o[p]) o[p] = Math.round(o[p] * k * 10) / 10;
    };
  f(T, ['size', 'w', 'h', 'bgPad', 'bgRound', 'ls', 'strokeW', 'round']);
  for (const l of T.lines || []) f(l, ['ls', 'hollow']);
  if (tall && !T.shape && !T.w) T.w = Math.round(q.w * (T.bg ? 0.78 : 0.86));
  if (tall && !T.shape) {
    // a single long word has nowhere to wrap, so it gets smaller instead
    const x = document.createElement('canvas').getContext('2d'),
      W = titleLayout(x, { ...TITLE, ...T }).W;
    if (W > T.w) {
      const s = T.w / W;
      for (const p of ['size', 'ls', 'bgPad', 'strokeW']) if (T[p]) T[p] = Math.round(T[p] * s * 10) / 10;
    }
  }
  return T;
}

export function mount(A, P) {
  busy = () => A.S.playing;
  let group = 'All',
    restyle = false;
  const add = ([n, t, x = 0, y = 0]) => {
    const q = A.q,
      T = fitted(t, q),
      sel = A.sel.filter(c => c.type === 'title' && !c.text?.shape && !T.shape);
    if (restyle && sel.length) {
      A.edit('Change title style', () => {
        for (const c of sel) c.text = { ...structuredClone(T), text: T.count ? T.text : c.text?.text || T.text };
      });
      return;
    }
    A.addSpecial('title', {
      name: n,
      dur: t.roll ? 8 : t.count?.step ? Math.abs(t.count.to - t.count.from) * t.count.step + 1.5 : 4,
      p: {
        x: q.h > q.w ? (T.align === 'left' && !T.shape ? Math.round(-q.w * 0.36) : 0) : Math.round((x * q.w) / 1920),
        y: Math.round((y * q.h) / 1080),
      },
      x: { text: T },
    });
    // letters that arrive one by one need a little longer before there is something to see
    if (T.unit && T.unit !== 'all') A.seek(A.sel[0].s + Math.round(q.fps * 1.6));
    P.show('clip', 'text');
  };
  P.addTitle = i => add(TITLES[i]);

  P.views.left.titles = b => {
    const own = mine(),
      sel = A.sel.find(c => c.type === 'title' && !c.text?.shape),
      groups = ['All', ...new Set(TITLES.map(groupOf)), ...(own.length ? ['Mine'] : [])];
    if (!groups.includes(group)) group = 'All';
    if (sel)
      b.append(
        check('Change the selected title instead of adding one', restyle, v => (restyle = v)),
        h(
          'div',
          { class: 'bar' },
          h(
            'button',
            {
              class: 'b',
              onclick: async () => {
                const n = await ask('Save as a template', sel.name);
                if (!n) return;
                const s = Math.min(A.q.w / 1920, A.q.h / 1080),
                  T = structuredClone(sel.text);
                if (A.q.h > A.q.w) delete T.w;
                for (const p of ['size', 'w', 'bgPad', 'bgRound', 'ls', 'strokeW'])
                  if (T[p]) T[p] /= s * (A.q.h > A.q.w ? 1.4 : 1);
                keep([...mine(), [n, T, 0, 0]]);
                group = 'Mine';
                P.update();
              },
            },
            icon('plus'),
            'Save this title as a template',
          ),
        ),
      );
    const grid = h('div', { class: 'reels' });
    const fill = () => {
      const list =
        group === 'Mine' ? own : [...TITLES.filter(t => group === 'All' || groupOf(t) === group), ...(group === 'All' ? own : [])];
      grid.replaceChildren(
        ...list.map(t => {
          const card = h(
            'div',
            { class: 'card', style: { padding: 0 } },
            h(
              'button',
              { style: { display: 'block', width: '100%', padding: 0, textAlign: 'left' }, onclick: () => add(t) },
              h('span', { class: 'im', style: { display: 'block' } }, titlePreview(t[1])),
              h('span', { class: 'c', style: { display: 'block' } }, h('b', null, t[0])),
            ),
          );
          if (own.includes(t))
            card.append(
              btn(
                'trash-2',
                'Delete the template ' + t[0],
                () => {
                  keep(own.filter(o => o !== t));
                  P.update();
                },
                { class: 'add' },
              ),
            );
          return card;
        }),
      );
    };
    const chips = h(
      'div',
      { class: 'chips scroll', role: 'group', 'aria-label': 'Kinds of title' },
      groups.map(g =>
        h(
          'button',
          {
            'aria-pressed': String(g === group),
            onclick: e => {
              group = g;
              for (const c of chips.children) c.setAttribute('aria-pressed', String(c === e.currentTarget));
              fill();
            },
          },
          g,
        ),
      ),
    );
    b.append(chips, grid);
    fill();
    b.append(
      h(
        'div',
        { class: 'bar', style: { marginTop: '12px' } },
        h('button', { class: 'b', onclick: () => A.pick('.ttf,.otf,.woff,.woff2') }, icon('plus'), 'Add your own font'),
      ),
    );
    const miss = new Set(
      A.p.seqs
        .flatMap(s => s.clips)
        .filter(c => c.type === 'title' && c.text?.font && !fontSet.has(c.text.font))
        .map(c => c.text.font),
    );
    if (miss.size)
      b.append(
        h('p', { class: 'note' }, `Missing fonts: ${[...miss].join(', ')}. Add the font files to bring those titles back.`),
      );
  };
}
