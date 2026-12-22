// Desktop workspaces: each one remembers its own panel sizes and tabs.
import { $, h, mobile } from './ui.js';

const SPACES = {
  edit: { name: 'Edit', left: 'media', right: 'clip', lw: 330, rw: 330, tl: 0.36 },
  color: { name: 'Color', left: 'media', right: 'color', lw: 0, rw: 430, tl: 0.24 },
  effects: { name: 'Effects', left: 'effects', right: 'clip', lw: 320, rw: 400, tl: 0.3 },
  audio: { name: 'Audio', left: 'audio', right: 'sound', lw: 300, rw: 390, tl: 0.5 },
  captions: { name: 'Text', left: 'captions', right: 'clip', lw: 440, rw: 330, tl: 0.26 },
};
const KEY = 'latent-video-spaces';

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
      tl = Math.min(innerHeight - 280, Math.max(150, Math.round(innerHeight * s.tl)));
    root.style.setProperty('--lw', Math.round(s.lw * k) + 'px');
    root.style.setProperty('--rw', Math.round(s.rw * k) + 'px');
    root.style.setProperty('--tlh', tl + 'px');
    app.dataset.ws = cur;
    app.classList.toggle('noleft', !s.lw);
  };
  const bar = h('div', { id: 'spaces', class: 'only-d', role: 'tablist', 'aria-label': 'Workspace' });
  const draw = () =>
    bar.replaceChildren(
      ...Object.entries(SPACES).map(([k, s]) =>
        h('button', { role: 'tab', 'aria-selected': String(k === cur), onclick: () => A.space(k) }, s.name),
      ),
    );
  A.space = k => {
    cur = k;
    keep({});
    apply();
    draw();
    A.S.tab = SPACES[k].left;
    A.S.itab = SPACES[k].right;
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
  A.spaceBar = () => (draw(), bar);
  addEventListener('resize', apply);
  A.S.tab = mobile() ? A.S.tab : SPACES[cur].left;
  A.S.itab = mobile() ? A.S.itab : SPACES[cur].right;
  apply();
}
