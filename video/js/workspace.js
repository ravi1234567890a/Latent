// The pages at the bottom of the desktop editor. Each one remembers its own panel sizes and tabs.
import { $, h, icon, mobile } from './ui.js';

const SPACES = {
  media: { name: 'Media', icon: 'folder', left: 'media', right: 'clip', lw: 680, rw: 330, tl: 0.2 },
  cut: { name: 'Cut', icon: 'scissors', left: 'media', right: 'clip', lw: 420, rw: 0, tl: 0.34 },
  edit: { name: 'Edit', icon: 'film', left: 'media', right: 'clip', lw: 330, rw: 330, tl: 0.36 },
  captions: { name: 'Text', icon: 'type', left: 'captions', right: 'clip', lw: 440, rw: 330, tl: 0.26 },
  effects: { name: 'Effects', icon: 'wand-sparkles', left: 'effects', right: 'clip', lw: 320, rw: 400, tl: 0.3 },
  color: { name: 'Color', icon: 'palette', left: 'stills', right: 'color', lw: 230, rw: 460, tl: 0.42 },
  audio: { name: 'Audio', icon: 'audio-lines', left: 'mixer', right: 'sound', lw: 620, rw: 400, tl: 0.34 },
  deliver: { name: 'Deliver', icon: 'upload', left: 'deliver', right: 'queue', lw: 600, rw: 330, tl: 0.2 },
};
const KEY = 'latent-video-pages';
const BAR = 50; // height of the page bar at the bottom

export function mount(A, P) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {}
  let cur = SPACES[saved.cur] ? saved.cur : 'edit';
  const root = document.documentElement,
    app = $('#app');
  const size = () => ({ ...SPACES[cur], ...saved[cur] });
  const keep = o => {
    saved[cur] = { ...saved[cur], ...o };
    saved.cur = cur;
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {}
  };
  const room = () => app.clientWidth || innerWidth;
  // the picture always keeps at least 360px, whatever the panels ask for
  const apply = () => {
    if (mobile()) return;
    const s = size(),
      spare = room() - 360,
      k = Math.min(1, spare / Math.max(1, s.lw + s.rw)),
      tl = Math.min(innerHeight - 280 - BAR, Math.max(150, Math.round(innerHeight * s.tl)));
    root.style.setProperty('--lw', Math.round(s.lw * k) + 'px');
    root.style.setProperty('--rw', Math.round(s.rw * k) + 'px');
    root.style.setProperty('--tlh', tl + 'px');
    app.dataset.ws = cur;
    app.classList.toggle('noleft', !s.lw);
    app.classList.toggle('noright', !s.rw);
  };
  const bar = h('nav', { id: 'spaces', class: 'only-d', role: 'tablist', 'aria-label': 'Pages' });
  app.append(bar);
  const draw = () =>
    bar.replaceChildren(
      ...Object.entries(SPACES).map(([k, s]) =>
        h(
          'button',
          { role: 'tab', 'aria-selected': String(k === cur), onclick: () => A.space(k) },
          icon(s.icon),
          s.name,
        ),
      ),
    );
  A.page = () => (mobile() ? '' : cur);
  A.onPage = []; // called with the new page and the one before it
  A.space = k => {
    const was = cur;
    if (k !== 'edit' && k !== 'cut') A.closeSourceView?.();
    cur = k;
    keep({});
    apply();
    draw();
    A.S.tab = SPACES[k].left;
    A.S.itab = SPACES[k].right;
    for (const f of A.onPage) f(k, was);
    P.update();
    requestAnimationFrame(() => {
      A.layout();
      A.tl.fit();
    });
  };
  // drag the edge of a panel to resize it, double-click to go back to the usual size
  const edge = (id, side) => {
    const e = h('div', {
      id,
      class: 'vsplit only-d',
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': side === 'lw' ? 'Resize the library' : 'Resize the inspector',
      onpointerdown: d => {
        e.setPointerCapture(d.pointerId);
        const x0 = d.clientX,
          w0 = $(side === 'lw' ? '#left' : '#right').offsetWidth,
          other = $(side === 'lw' ? '#right' : '#left').offsetWidth;
        e.onpointermove = m => {
          const w = Math.min(
            room() - other - 360,
            Math.max(230, w0 + (side === 'lw' ? m.clientX - x0 : x0 - m.clientX)),
          );
          keep({ [side]: Math.round(w) });
          apply();
        };
        e.onpointerup = e.onpointercancel = () => {
          e.onpointermove = null;
        };
      },
      ondblclick: () => {
        keep({ [side]: SPACES[cur][side] });
        apply();
      },
    });
    app.append(e);
  };
  edge('vl', 'lw');
  edge('vr', 'rw');
  A.spaceHeight = px => keep({ tl: px / innerHeight });
  draw();
  addEventListener('resize', apply);
  A.S.tab = mobile() ? A.S.tab : SPACES[cur].left;
  A.S.itab = mobile() ? A.S.itab : SPACES[cur].right;
  apply();
}
