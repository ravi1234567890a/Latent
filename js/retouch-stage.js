// The Retouch tool on the photo: painting, moving and choosing repairs, and the outlines drawn over them.
import { D, G, overlay, refresh, setBusy, srcAt, draw } from './stage.js';
import { commit, engine } from './core.js';
import { emit } from './store.js';
import { uid, toast } from './util.js';
import { outline, shift } from './area.js';

const done = (t) => commit(D.rec, t);
const round = (p) => p.map((v) => +v.toFixed(4));
const NAMES = { remove: 'Remove', heal: 'Heal', clone: 'Clone', redeye: 'Fix red eye' };
export const isNew = (q) => q?.mode === 'remove' && !!q.ai; // the newer Remove has areas, retries and refining

// ---------- drawing ----------
const pathOf = (loops, toScr) =>
  loops
    .map(
      (l) =>
        'M' +
        l
          .map((p) =>
            toScr(...p)
              .map((v) => v.toFixed(1))
              .join(' '),
          )
          .join('L') +
        'Z',
    )
    .join('');
function line(o, sv, d, color = '#fff') {
  // a dark line under a light one shows up on any photo
  o.push(
    sv('path', { d, fill: 'none', stroke: '#000a', 'stroke-width': 3.5 }),
    sv('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.5 }),
  );
}
export function retouchOverlay(o, { sv, hnd, toScr }) {
  const L = Math.max(D.s.w, D.s.h),
    c = 'var(--accent)';
  if (D.found) {
    // people waiting for a decision
    D.found.forEach((f, i) => {
      const d = pathOf(outline(f, D.s.w, D.s.h), toScr);
      o.push(
        sv('path', {
          d,
          class: 'hd',
          'data-h': 'fd' + i,
          fill: f.on ? '#ff453a66' : '#fff2',
          stroke: f.on ? '#fff' : '#fff9',
          'stroke-width': 1.5,
        }),
      );
    });
    return;
  }
  if (D.retouch.mode === 'portrait') {
    (D.retouch.faces || []).forEach((f, i) => {
      const a = toScr(f.box[0], f.box[1]),
        b = toScr(f.box[0] + f.box[2], f.box[1] + f.box[3]),
        x = (a[0] + b[0]) / 2,
        y = Math.max(a[1], b[1]) + 18,
        on = D.retouch.who === i;
      if (D.retouch.faces.length > 1 && D.retouch.pins !== false)
        o.push(
          sv(
            'g',
            { class: 'hd', 'data-h': 'pf' + i },
            sv('circle', { cx: x, cy: y, r: 22, fill: 'transparent' }),
            sv('circle', { cx: x, cy: y, r: 11, fill: on ? c : '#fffd', stroke: '#0009' }),
            sv('text', { x, y: y + 4, 'text-anchor': 'middle', 'font-size': 12, fill: '#1b1b1c' }, String(i + 1)),
          ),
        );
    });
    return;
  }
  if (D.retouch.pins === false) return;
  D.rec.p.heals.forEach((q, i) => {
    if (q.hide || q.mode === 'portrait' || (q.mode === 'patch' && !q.box)) return;
    const pts = q.box
        ? [[q.box[0] + q.box[2] / 2, q.box[1] + q.box[3] / 2]]
        : q.area?.only
          ? [[q.area.box[0] + q.area.box[2] / 2, q.area.box[1] + q.area.box[3] / 2]]
          : q.pts,
      at = pts[pts.length >> 1],
      [x, y] = toScr(...at),
      on = D.heal === i,
      r = Math.max(5, (q.r || 0.01) * L * G.sc);
    if (on) {
      if (isNew(q) || q.pts?.length > 1) line(o, sv, pathOf(outline(q, D.s.w, D.s.h), toScr));
      else
        o.push(
          sv('circle', { cx: x, cy: y, r, fill: 'none', stroke: '#000a', 'stroke-width': 3.5 }),
          sv('circle', { cx: x, cy: y, r, fill: 'none', stroke: '#fff', 'stroke-width': 1.5 }),
        );
      if (q.dx != null) {
        const [a, b] = toScr(at[0] + q.dx, at[1] + q.dy);
        o.push(sv('line', { x1: x, y1: y, x2: a, y2: b, stroke: '#fff' }));
        if (q.pts.length > 1)
          o.push(
            sv('path', {
              d: pathOf(outline({ ...q, pts: q.pts.map((p) => [p[0] + q.dx, p[1] + q.dy]) }, D.s.w, D.s.h), toScr),
              fill: 'none',
              stroke: '#fff',
              'stroke-dasharray': '4 3',
              'stroke-width': 1.5,
            }),
          );
        else o.push(sv('circle', { cx: a, cy: b, r, fill: 'none', stroke: '#fff', 'stroke-dasharray': '4 3', 'stroke-width': 2 }));
        o.push(hnd(a, b, 'hs', 6));
      }
    }
    o.push(
      sv(
        'g',
        { class: 'hd', 'data-h': 'hp' + i },
        sv('circle', { cx: x, cy: y, r: 16, fill: 'transparent' }),
        sv('circle', { cx: x, cy: y, r: on ? 7 : 5, fill: on ? c : '#fffc', stroke: '#0009' }),
      ),
    );
  });
}

// ---------- dust view ----------
// Black, with anything that stands out from its smooth surroundings in white.
export function dustView(from, to, scale) {
  const { width: w, height: h } = from;
  to.width = w;
  to.height = h;
  const x = to.getContext('2d', { willReadFrequently: true });
  x.drawImage(from, 0, 0);
  const id = x.getImageData(0, 0, w, h),
    d = id.data,
    L = new Float32Array(w * h),
    r = Math.max(3, Math.round(9 * scale)),
    // running averages, across and then down
    soft = (a, r) => {
      let o = a;
      for (const [n, len, step, jump] of [
        [h, w, 1, w],
        [w, h, w, 1],
      ]) {
        const t = new Float32Array(o.length);
        for (let l = 0; l < n; l++) {
          let s = 0,
            c = 0;
          for (let i = -r; i < len; i++) {
            if (i + r < len) ((s += o[l * jump + (i + r) * step]), c++);
            if (i - r > 0) ((s -= o[l * jump + (i - r - 1) * step]), c--);
            if (i >= 0) t[l * jump + i * step] = s / c;
          }
        }
        o = t;
      }
      return o;
    };
  for (let i = 0; i < L.length; i++) L[i] = (d[i * 4] + 2 * d[i * 4 + 1] + d[i * 4 + 2]) / 4;
  const fine = soft(L, Math.max(1, Math.round(scale))),
    wide = soft(soft(L, r), r),
    v = D.retouch.dustAt / 100,
    least = 6 * (1 - v) ** 2 + 0.4,
    gain = 12 + 60 * v * v;
  for (let i = 0; i < L.length; i++) {
    const e = ((wide[i] - fine[i]) / (wide[i] + 24)) * 140; // a spot in a dark sky counts as much as one in a bright sky
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = Math.max(0, Math.abs(e) - least) * gain * (e > 0 ? 1 : 0.35);
  }
  x.putImageData(id, 0, 0);
}

// ---------- pointer ----------
export function retouchPointer({ x, y, hd, S, r }) {
  const R = D.retouch,
    p = D.rec.p,
    L = Math.max(D.s.w, D.s.h);
  if (D.found) {
    if (hd?.startsWith('fd')) {
      const f = D.found[+hd.slice(2)];
      return {
        up(_, __, m) {
          if (m) return;
          f.on = !f.on;
          overlay();
          emit('heals');
        },
      };
    }
    return {};
  }
  if (R.mode === 'portrait') {
    if (hd?.startsWith('pf')) {
      R.who = +hd.slice(2);
      overlay();
      emit('heals');
      return {};
    }
    return null;
  }
  const refining = R.edit !== 'new' && isNew(p.heals[D.heal]);
  if (hd?.startsWith('hp') && !refining) {
    const i = +hd.slice(2);
    if (D.heal !== i) {
      D.heal = i;
      R.edit = 'new';
      overlay();
      emit('heals');
      return {};
    }
    const q = p.heals[i];
    if (!q.pts) return {};
    const o = structuredClone(q);
    return {
      move(a, b) {
        const t = srcAt(a, b);
        shift(q, o, t[0] - S[0], t[1] - S[1]);
        overlay();
      },
      up(_, __, m) {
        if (!m) return;
        if (q.mode !== 'clone') delete q.dx;
        done('Move spot');
        refresh();
      },
    };
  }
  if (hd === 'hs') {
    const q = p.heals[D.heal],
      d = [q.dx, q.dy];
    return {
      move(a, b) {
        const t = srcAt(a, b);
        q.dx = d[0] + t[0] - S[0];
        q.dy = d[1] + t[1] - S[1];
        overlay();
      },
      up() {
        done('Move source');
        refresh();
      },
    };
  }
  const l = [round(S)],
    finder = R.mode === 'remove' && R.pick === 'object' && !refining,
    tip = finder ? Math.min(r, 0.006) : r;
  D.live = { pts: l, r: tip, color: refining && R.edit === 'cut' ? '#ff453a' : '#fff' };
  overlay();
  return {
    cancel() {
      D.live = null;
    },
    move(a, b) {
      if (R.mode === 'redeye') return;
      const t = srcAt(a, b),
        z = l.at(-1);
      if (Math.hypot((t[0] - z[0]) * D.s.w, (t[1] - z[1]) * D.s.h) > tip * L * 0.15) {
        l.push(round(t));
        overlay();
      }
    },
    async up() {
      const rec = D.rec,
        s = D.s;
      if (R.mode === 'gen') {
        D.live = null;
        emit('generate', { pts: l, r });
        draw();
        return;
      }
      if (refining) {
        D.live = null;
        const q = p.heals[D.heal];
        q.more = [...(q.more || []), { pts: l, r, ...(R.edit === 'cut' ? { cut: 1 } : {}) }];
        setBusy('Removing');
        await refresh();
        done(R.edit === 'cut' ? 'Shrink removal' : 'Extend removal');
        emit('heals');
        return;
      }
      const q = { id: uid(), mode: R.mode, pts: l, r, feather: R.feather, opacity: R.mode === 'remove' ? 100 : R.opacity };
      if (R.mode === 'remove') Object.assign(q, { ai: 1, v: 0 });
      if (R.mode === 'redeye') Object.assign(q, { v: 2, opacity: 100 }, R.pet && { pet: 1, label: 'Pet eye' });
      if (finder) {
        setBusy('Finding the object');
        let area = null;
        try {
          const { findObject } = await import('./retouch-find.js');
          area = await findObject(s, l, tip);
        } catch (e) {
          toast(e.message, 5000);
        }
        setBusy('');
        if (D.rec !== rec || D.s !== s) return;
        if (!area) {
          D.live = null;
          overlay();
          toast('No clear object there. Draw a loop around it, or switch to Paint.', 5000);
          return;
        }
        q.area = { ...area, only: 1 }; // the scribble only pointed at it
      }
      D.live = null;
      rec.p.heals.push(q);
      D.heal = rec.p.heals.length - 1;
      R.edit = 'new';
      setBusy(R.mode === 'remove' ? 'Removing' : R.mode === 'redeye' ? 'Fixing the eye' : 'Healing');
      await refresh();
      if (D.rec !== rec) return;
      done(NAMES[R.mode]);
      emit('heals');
    },
  };
}

// Delete takes away the chosen repair. It must not reach the app-wide shortcut, which deletes the photo.
addEventListener(
  'keydown',
  (e) => {
    if (D.tool !== 'retouch' || D.heal == null || !D.rec || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range') return;
    if (document.querySelector('dialog[open]') || !document.querySelector('.pb[data-tool=retouch]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    removeSpot();
  },
  true,
);
export async function removeSpot() {
  D.rec.p.heals.splice(D.heal, 1);
  D.heal = null;
  D.retouch.edit = 'new';
  refresh();
  await done('Delete spot');
  emit('heals');
}
export async function searchPeople() {
  const s = D.s;
  setBusy('Looking for people');
  try {
    const { findPeople } = await import('./retouch-find.js'),
      f = await findPeople(engine(), s);
    if (D.s !== s) return;
    if (!f.length) toast('No people found in this photo.');
    else {
      D.found = f;
      D.heal = null;
    }
  } catch (e) {
    toast(e.message, 5000);
  } finally {
    setBusy('');
  }
  overlay();
  emit('heals');
}
export async function removeFound() {
  const rec = D.rec,
    f = D.found.filter((q) => q.on);
  D.found = null;
  // far ones first, so that near ones are filled from a cleaner photo
  for (const q of f.sort((a, b) => a.area.box[3] - b.area.box[3]))
    rec.p.heals.push({
      id: uid(),
      mode: 'remove',
      ai: 1,
      v: 0,
      label: 'Person',
      pts: [[+(q.area.box[0] + q.area.box[2] / 2).toFixed(4), +(q.area.box[1] + q.area.box[3] / 2).toFixed(4)]],
      r: 0.01,
      area: { ...q.area, only: 1 },
      feather: 0,
      opacity: 100,
    });
  setBusy(f.length > 1 ? `Removing ${f.length} people` : 'Removing');
  await refresh();
  if (D.rec !== rec) return;
  done(f.length > 1 ? 'Remove people' : 'Remove person');
  emit('heals');
}
