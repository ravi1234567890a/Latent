// Small shared helpers.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const clone = (o) => structuredClone(o);
export const debounce = (f, ms) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => f(...a), ms);
  };
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// h('div.cls#id', {props}, children) builds DOM without innerHTML, so names and metadata are never treated as markup.
export function h(sel, props, ...kids) {
  if (props instanceof Node || typeof props === 'string' || typeof props === 'number' || Array.isArray(props)) {
    kids.unshift(props);
    props = null;
  }
  const [, tag, rest] = sel.match(/^([a-z0-9-]*)(.*)$/i);
  const e = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? e.classList.add(m[2]) : (e.id = m[2]);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('aria-') && typeof v === 'boolean') {
      e.setAttribute(k, String(v));
      continue;
    }
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object')
      for (const [a, b] of Object.entries(v)) a.startsWith('--') ? e.style.setProperty(a, b) : (e.style[a] = b);
    else if (k === 'data') Object.assign(e.dataset, v);
    else if (k in e && !['list', 'form'].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c);
  return e;
}

import { ICONS } from './icons.js';
export function icon(name, size = 18) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.75,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    s.setAttribute(k, v);
  s.innerHTML = ICONS[name] || ''; // static Lucide paths shipped with the app
  return s;
}
export const btn = (ic, label, onclick, cls = '') =>
  h('button.ib' + cls, { type: 'button', title: label, 'aria-label': label, onclick }, icon(ic));
export const tbtn = (label, onclick, cls = '', ic) =>
  h('button.tb' + cls, { type: 'button', onclick }, ic && icon(ic, 16), h('span', label));

export function toast(msg, ms = 2800, action) {
  let box = $('#toasts') || document.body.appendChild(h('div#toasts', { role: 'status' }));
  const t = h(
    'div.toast',
    h('span', msg),
    action &&
      h(
        'button',
        {
          onclick: () => {
            action.fn();
            t.remove();
          },
        },
        action.label,
      ),
  );
  box.append(t);
  if (box.showPopover) {
    box.popover = 'manual'; // the top layer, so a message is not hidden behind an open dialog
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  setTimeout(() => t.remove(), action ? 7000 : ms);
  return t;
}
// Background job line with progress and cancel.
export function job(label) {
  let box = $('#jobs') || document.body.appendChild(h('div#jobs'));
  const bar = h('i'),
    txt = h('span', label),
    ctl = new AbortController();
  const el = h(
    'div.job',
    txt,
    h('b', bar),
    h(
      'button',
      {
        onclick: () => {
          ctl.abort();
          el.remove();
        },
        'aria-label': 'Cancel',
      },
      icon('x', 14),
    ),
  );
  box.append(el);
  return {
    signal: ctl.signal,
    set(p, t) {
      if (p != null) bar.style.width = Math.round(p * 100) + '%';
      if (t) txt.textContent = t;
    },
    done() {
      el.remove();
    },
  };
}
export function dialog(title, body, actions = [], opts = {}) {
  const id = 'dlg-' + uid();
  const d = h(
    'dialog.dlg' + (opts.wide ? '.wide' : ''),
    { 'aria-labelledby': id },
    h(
      'header',
      h('h2', { id }, title),
      btn('x', 'Close', () => d.close()),
    ),
    h('div.dlg-b', body),
    actions.length > 0 &&
      h(
        'footer',
        actions.map((a) =>
          tbtn(
            a.label,
            async () => {
              if ((await a.fn?.(d)) !== false) d.close();
            },
            a.primary ? '.pri' : '',
          ),
        ),
      ),
  );
  d.addEventListener('close', () => {
    d.remove();
    opts.onclose?.();
  });
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  dragToClose(d);
  document.body.append(d);
  d.showModal();
  return d;
}
// Phone sheets close when their title bar is pulled down.
function dragToClose(d) {
  const bar = d.firstChild;
  let y0 = null,
    t0 = 0;
  const end = (e) => {
    if (y0 == null) return;
    const dy = e.clientY - y0,
      fast = dy > 40 && performance.now() - t0 < 250;
    y0 = null;
    d.style.transform = '';
    if (e.type === 'pointerup' && (fast || dy > Math.min(140, d.offsetHeight * 0.35))) d.close();
  };
  bar.addEventListener('pointerdown', (e) => {
    if (innerWidth >= 900 || e.target.closest('button')) return;
    y0 = e.clientY;
    t0 = performance.now();
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener('pointermove', (e) => {
    if (y0 != null) d.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`;
  });
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}
export const confirmDlg = (title, msg, label = 'Delete') =>
  new Promise((r) => {
    let ok = false;
    dialog(
      title,
      h('p', msg),
      [
        { label: 'Cancel' },
        {
          label,
          primary: true,
          fn: () => {
            ok = true;
          },
        },
      ],
      { onclose: () => r(ok) },
    );
  });
export const promptDlg = (title, value = '', label = 'Save') =>
  new Promise((r) => {
    let out = null;
    const i = h('input', { type: 'text', value, 'aria-label': title });
    const d = dialog(
      title,
      i,
      [
        { label: 'Cancel' },
        {
          label,
          primary: true,
          fn: () => {
            out = i.value.trim();
          },
        },
      ],
      { onclose: () => r(out) },
    );
    i.onkeydown = (e) => {
      if (e.key === 'Enter') {
        out = i.value.trim();
        d.close();
      }
    };
    i.focus();
    i.select();
  });
// On phones a menu opens as a sheet at the bottom, within reach of a thumb. Inside a dialog it joins that dialog, because the rest of the page is inert.
export function menu(anchor, items) {
  $('.menu')?.remove();
  const sheet = innerWidth < 900,
    back = anchor instanceof Element ? anchor : document.activeElement;
  const scrim = sheet && h('div.scrim', { onclick: () => m.remove() });
  const m = h(
    'div.menu' + (sheet ? '.sheet' : ''),
    { role: 'menu', 'aria-label': (anchor instanceof Element && anchor.getAttribute('aria-label')) || 'Menu' },
    items.filter(Boolean).map((it) =>
      it === '-'
        ? h('hr')
        : it.head
          ? h('div.mh', it.head)
          : h(
              'button',
              {
                type: 'button',
                role: it.on == null ? 'menuitem' : 'menuitemcheckbox',
                'aria-checked': it.on == null ? null : !!it.on,
                disabled: it.disabled,
                onclick: () => {
                  m.remove();
                  it.fn();
                },
              },
              it.icon ? icon(it.icon, 16) : h('i.nic'),
              h('span', it.label),
              it.key && h('kbd', it.key),
              it.on && icon('check', 14),
            ),
    ),
  );
  // A tap that was already under way when the menu opened (the one that opened it) does not close it.
  const opened = performance.now();
  const outside = (e) => e.timeStamp <= opened || m.contains(e.target) || e.target === scrim || m.remove();
  m.remove = () => {
    removeEventListener('pointerdown', outside, true);
    const had = m.contains(document.activeElement);
    if (scrim) scrim.remove();
    Element.prototype.remove.call(m);
    if (back?.hasAttribute?.('aria-expanded')) back.setAttribute('aria-expanded', 'false');
    if (had && back?.isConnected) back.focus({ preventScroll: true });
  };
  m.addEventListener('keydown', (e) => {
    e.stopPropagation(); // letters typed here are not shortcuts for the photo behind
    const l = $$('button:enabled', m),
      i = l.indexOf(document.activeElement),
      to = { ArrowDown: i + 1, ArrowUp: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[e.key];
    if (to != null) l.at(to % l.length)?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') m.remove();
    else return;
    e.preventDefault();
  });
  ($$('dialog[open]').at(-1) || document.body).append(...[scrim, m].filter(Boolean));
  if (!sheet) {
    const r = anchor.getBoundingClientRect
      ? anchor.getBoundingClientRect()
      : { left: anchor.x, bottom: anchor.y, top: anchor.y, right: anchor.x };
    const mw = m.offsetWidth,
      mh = m.offsetHeight;
    m.style.left = clamp(r.left, 8, innerWidth - mw - 8) + 'px';
    m.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + 'px';
  }
  if (anchor instanceof Element) {
    anchor.setAttribute('aria-haspopup', 'menu');
    anchor.setAttribute('aria-expanded', 'true');
  }
  $('button:enabled', m)?.focus({ preventScroll: true });
  // Listen straight away: a timer here can run late on a busy page, and a quick tap outside was then ignored.
  addEventListener('pointerdown', outside, true);
  return m;
}
// Height of the on-screen keyboard, so sheets and messages can sit above it.
if (globalThis.visualViewport) {
  const kb = () => {
    const v = visualViewport,
      k = v.scale > 1.01 ? 0 : Math.round(innerHeight - v.height - v.offsetTop);
    document.documentElement.style.setProperty('--kb', (k > 80 ? k : 0) + 'px');
  };
  visualViewport.addEventListener('resize', kb);
  visualViewport.addEventListener('scroll', kb);
}
export const canvas = (w, h2) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h2));
  return c;
};
export const toBlob = (c, type = 'image/jpeg', q = 0.85) =>
  new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('Could not encode the image'))), type, q));
export async function b64file(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load ' + url);
  const s = atob((await r.json()).data),
    u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
const scripts = {};
export const loadScript = (src) =>
  (scripts[src] ||= new Promise((r, j) => {
    const s = h('script', {
      src,
      onload: r,
      onerror: () => {
        delete scripts[src];
        j(new Error('Could not load ' + src));
      },
    });
    document.head.append(s);
  }));
const jsons = {};
export const loadJSON = (u) =>
  (jsons[u] ||= fetch(u)
    .then((r) => {
      if (!r.ok) throw new Error('Could not load ' + u);
      return r.json();
    })
    .catch((e) => {
      delete jsons[u]; // so the next use tries again
      throw e;
    }));
export const fmtShutter = (t) => (!t ? '' : t >= 0.4 ? +t.toFixed(1) + ' s' : '1/' + Math.round(1 / t) + ' s');
export const hash = (s) => {
  let a = 5381;
  for (let i = 0; i < s.length; i++) a = ((a * 33) ^ s.charCodeAt(i)) >>> 0;
  return a.toString(36);
};

// The one look for a place with nothing in it yet: icon, what it is, what to do.
export const emptyState = (name, title, text, ...actions) =>
  h('div.empty', h('span.art', icon(name, 28)), h('h3', title), text && h('p', text), actions);
