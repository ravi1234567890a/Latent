// Small DOM helpers shared by every panel.
import ICONS from './icons.js';
export const $ = s => document.querySelector(s);
export function h(tag, p, ...kids) {
  const e = document.createElement(tag);
  for (const k in p || {}) {
    const v = p[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k in e && !k.includes('-') && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(k => k != null && k !== false));
  return e;
}
export function icon(n) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[n] || '';
  return s;
}
export const btn = (ic, label, on, o = {}) =>
  h(
    'button',
    {
      type: 'button',
      title: o.title || label,
      'aria-label': label,
      class: o.class,
      onclick: on,
      disabled: o.disabled,
      'aria-pressed': o.pressed == null ? null : String(!!o.pressed),
    },
    ic && icon(ic),
    o.text && h('span', null, o.text === true ? label : o.text),
  );
export const mobile = () => matchMedia('(max-width:860px)').matches;
export const touch = () => matchMedia('(pointer:coarse)').matches;
export function toast(msg, act, ms = 4200) {
  const d = h(
    'div',
    null,
    h('span', null, msg),
    act &&
      h(
        'button',
        {
          onclick: () => {
            act[1]();
            d.remove();
          },
        },
        act[0],
      ),
  );
  const T = $('#toasts');
  while (T.children.length > 2) T.firstChild.remove();
  T.append(d);
  setTimeout(() => d.remove(), ms);
  return d;
}
export function dialog(title, body, foot, onclose) {
  const prev = document.activeElement;
  const close = () => {
    sc.remove();
    removeEventListener('keydown', k, true);
    onclose?.();
    prev?.focus?.();
  };
  const k = e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  const sc = h(
    'div',
    {
      class: 'scrim',
      onpointerdown: e => {
        if (e.target === sc) close();
      },
    },
    h(
      'div',
      { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', null, title, btn('x', 'Close', close)),
      body,
      foot && h('div', { class: 'end' }, foot),
    ),
  );
  $('#layer').append(sc);
  addEventListener('keydown', k, true);
  setTimeout(() => sc.querySelector('input:not([type=hidden]),select,textarea,.go')?.focus?.({ preventScroll: true }));
  return { close, el: sc };
}
export function menu(x, y, items) {
  const close = () => {
    m.remove();
    bg.remove();
    removeEventListener('keydown', k, true);
  };
  const k = e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  const bg = h('div', {
    style: { position: 'absolute', inset: 0 },
    onpointerdown: e => {
      e.preventDefault();
      close();
    },
    oncontextmenu: e => e.preventDefault(),
  });
  const m = h(
    'div',
    { class: 'menu', role: 'menu' },
    items.filter(Boolean).map(i =>
      i === '-'
        ? h('hr')
        : h(
            'button',
            {
              role: 'menuitem',
              disabled: i[3]?.disabled,
              onclick: () => {
                close();
                i[1]();
              },
            },
            i[3]?.icon && icon(i[3].icon),
            i[0],
            i[2] && h('kbd', null, i[2]),
          ),
    ),
  );
  $('#layer').append(bg, m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
  addEventListener('keydown', k, true);
  m.querySelector('button')?.focus({ preventScroll: true });
}
export const ask = (title, value = '', label = 'Name') =>
  new Promise(r => {
    let v = null;
    const i = h('input', {
      type: 'text',
      value,
      'aria-label': label,
      onkeydown: e => {
        if (e.key === 'Enter') {
          v = i.value;
          d.close();
        }
      },
    });
    const d = dialog(
      title,
      h('div', null, i),
      [
        h('button', { class: 'b', onclick: () => d.close() }, 'Cancel'),
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              v = i.value;
              d.close();
            },
          },
          'OK',
        ),
      ],
      () => r(v),
    );
    setTimeout(() => i.select());
  });
export const confirmBox = (title, text, yes = 'OK') =>
  new Promise(r => {
    let v = false;
    const d = dialog(
      title,
      h('p', { class: 'note' }, text),
      [
        h('button', { class: 'b', onclick: () => d.close() }, 'Cancel'),
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              v = true;
              d.close();
            },
          },
          yes,
        ),
      ],
      () => r(v),
    );
  });
export function progress(title, cancel) {
  const t = h('p', { class: 'note' }, 'Starting…'),
    b = h('i');
  let open = true;
  const d = dialog(
    title,
    h('div', null, t, h('div', { class: 'prog' }, b)),
    [
      cancel &&
        h(
          'button',
          {
            class: 'b',
            onclick: () => {
              cancel();
              d.close();
            },
          },
          'Cancel',
        ),
      h('button', { class: 'b', onclick: () => d.close() }, 'Keep working'),
    ],
    () => {
      open = false;
    },
  );
  return {
    set(m, f) {
      if (m) t.textContent = m;
      if (f != null) b.style.width = Math.round(Math.min(1, Math.max(0, f)) * 100) + '%';
    },
    close() {
      if (open) d.close();
    },
  };
}
export const select = (opts, v, on, p = {}) =>
  h(
    'select',
    { ...p, onchange: e => on(e.target.value) },
    opts.map(o => {
      const [a, b] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: a, selected: String(a) === String(v) }, b);
    }),
  );
export const field = (label, ...c) => h('div', { class: 'f' }, h('label', null, label), h('div', { class: 'r' }, c));
export const check = (label, v, on) =>
  h('label', { class: 'ck' }, h('input', { type: 'checkbox', checked: v, onchange: e => on(e.target.checked) }), label);
export const sec = (key, title, kids, tools, open = true) => {
  const m = (sec.state ??= {});
  const d = h(
    'details',
    { class: 'sec', ontoggle: e => (m[key] = e.target.open) },
    h('summary', null, title, tools && h('span', { class: 'r', onclick: e => e.preventDefault() }, tools)),
    kids,
  );
  d.open = m[key] ?? open;
  return d;
};
export const bytes = n =>
  n > 1e9
    ? (n / 1e9).toFixed(2) + ' GB'
    : n > 1e6
      ? (n / 1e6).toFixed(1) + ' MB'
      : Math.max(1, Math.round(n / 1e3)) + ' KB';
export const clock = s => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
