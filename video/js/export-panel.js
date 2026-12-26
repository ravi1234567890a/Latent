// The export dialog, the export queue, and files for other editors.
import { $, h, icon, toast, dialog, ask, select, field, check, bytes, clock } from './ui.js';
import * as M from './model.js';
import * as MD from './media.js';
import { fontSet } from './text.js';
import { FORMATS, PRESETS, sizeFor, mbpsFor, supported, exportSeq, framer, clearOld } from './export.js';

const KEY = 'latent-video-export';
const RANK = { mp4: 0, hevc: 1, av1: 2, mov: 3, webm: 4 };

export function mount(A, P) {
  let mem = {};
  try {
    mem = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {}
  const keep = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(mem));
    } catch {}
  };
  clearOld();

  // ---- queue: one export at a time, each from a copy of the project as it was when added
  const jobs = (A.exports = []);
  let running = false,
    wl = null,
    view = null; // the open queue dialog
  const pill = h('button', { id: 'xpill', hidden: true, onclick: () => P.exportQueue() });
  document.body.append(pill);
  const wake = async () => {
    try {
      if (running && !document.hidden && (!wl || wl.released)) wl = await navigator.wakeLock?.request('screen');
    } catch {}
  };
  document.addEventListener('visibilitychange', wake);
  addEventListener('beforeunload', e => {
    if (jobs.some(j => j.state === 'run' || j.state === 'wait')) e.preventDefault();
  });
  const paint = () => {
    const r = jobs.find(j => j.state === 'run'),
      left = jobs.filter(j => j.state === 'wait').length,
      ready = jobs.filter(j => j.state === 'done' && !j.saved).length;
    pill.hidden = !!view || !(r || ready);
    pill.textContent = r
      ? `Exporting ${Math.round(r.f * 100)}%` + (left ? `, ${left} waiting` : '')
      : `${ready} export${ready === 1 ? '' : 's'} ready to save`;
    view?.draw();
  };
  const run = async () => {
    if (running) return;
    running = true;
    wake();
    let j;
    while ((j = jobs.find(j => j.state === 'wait'))) {
      j.state = 'run';
      j.ac = new AbortController();
      j.t0 = performance.now();
      paint();
      try {
        j.blob = await exportSeq(j.p, j.q, j.o, {
          signal: j.ac.signal,
          setup: A.setup,
          burn: j.burn,
          onProgress: (f, l) => {
            j.f = f;
            j.left = l;
            if (performance.now() - (j.pt || 0) > 250) {
              j.pt = performance.now();
              paint();
            }
          },
        });
        j.state = 'done';
        j.ms = performance.now() - j.t0;
        A.lastExport = { blob: j.blob, ms: j.ms };
      } catch (e) {
        j.state = e.name === 'AbortError' ? 'off' : 'fail';
        if (j.state === 'fail') console.error(e);
        j.err = e.message || 'The export stopped.';
      }
      if (j.state === 'done') j.p = j.q = null; // the copy is only needed for a retry
      paint();
    }
    running = false;
    wl?.release?.().catch(() => {});
    wl = null;
  };
  const add = (o, burn, name) => {
    const p = structuredClone(A.p),
      base = A.fname('x').slice(0, -2) + (name ? ' - ' + name : ''),
      ext = FORMATS[o.format].ext;
    let file = `${base}.${ext}`,
      n = 2;
    while (jobs.some(j => j.file === file)) file = `${base} ${n++}.${ext}`;
    jobs.push({ id: M.uid(), p, q: p.seqs.find(s => s.id === A.q.id), o: { ...o }, burn, file, state: 'wait', f: 0 });
    run();
    paint();
  };
  const drop = j => {
    j.ac?.abort();
    if (j.url) URL.revokeObjectURL(j.url);
    j.blob?.drop?.();
    jobs.splice(jobs.indexOf(j), 1);
    paint();
  };
  // stands in for dialog() when a page shows the same thing in one of its panels
  const into = host => (title, body, foot, onclose) => {
    const el = h('div', null, h('div', { class: 'dlg in' }, h('h2', null, title), body, foot && h('div', { class: 'end' }, foot)));
    host.replaceChildren(el);
    return { el, close: onclose };
  };
  P.exportQueue = host => {
    if (view && !host) return;
    const rows = new Map(),
      list = h('div');
    const row = j => {
      const said = h('small', { role: 'status' }),
        bar = h('i'),
        prog = h('div', { class: 'prog' }, bar),
        acts = h('div', { style: { flex: 'none', display: 'flex', gap: '6px' } }),
        el = h('div', { class: 'xq' }, h('div', { class: 'r' }, h('div', null, j.file, said), acts), prog);
      let was;
      return {
        el,
        set() {
          bar.style.width = j.f * 100 + '%';
          prog.hidden = j.state !== 'run';
          said.textContent = {
            wait: 'Waiting',
            run: `${Math.round(j.f * 100)}%` + (j.left > 1 ? `, about ${clock(j.left)} left` : ''),
            done: `${j.saved ? 'Saved' : 'Ready'}, ${j.blob ? bytes(j.blob.size) : ''}`,
            fail: j.err,
            off: 'Cancelled',
          }[j.state];
          if (was === j.state) return;
          was = j.state;
          const b = (t, on, c = 'b') => h('button', { class: c, onclick: on }, t);
          acts.replaceChildren(
            ...{
              wait: () => [b('Remove', () => drop(j))],
              run: () => [b('Cancel', () => j.ac.abort())],
              fail: () => [b('Try again', () => again(j)), b('Remove', () => drop(j))],
              off: () => [b('Start again', () => again(j)), b('Remove', () => drop(j))],
              done: () => {
                const s = b(
                  'Save',
                  async () => {
                    s.disabled = true;
                    try {
                      await A.saveBlob(j.file, j.blob);
                      j.saved = true;
                      toast('Saved ' + j.file);
                    } catch {
                      toast('It was not saved. Try again.');
                    }
                    s.disabled = false;
                    paint();
                  },
                  'go',
                );
                return [s, b('Remove', () => drop(j))];
              },
            }[j.state](),
          );
          if (j.state === 'done') {
            const t = j.blob.type;
            j.url ??= URL.createObjectURL(j.blob);
            if (t.startsWith('video'))
              el.append(h('video', { src: j.url, controls: true, playsInline: true, preload: 'metadata' }));
            else if (t.startsWith('audio')) el.append(h('audio', { src: j.url, controls: true, preload: 'metadata' }));
            else if (t === 'image/gif') el.append(h('img', { src: j.url, alt: 'Exported GIF' }));
          }
        },
      };
    };
    const again = j => {
      Object.assign(j, { state: 'wait', f: 0, left: 0, err: null });
      run();
      paint();
    };
    const note = h('p', { class: 'note' });
    const draw = () => {
      for (const [j, r] of rows)
        if (!jobs.includes(j)) {
          r.el.remove();
          rows.delete(j);
        }
      for (const j of jobs) {
        let r = rows.get(j);
        if (!r) {
          rows.set(j, (r = row(j)));
          list.append(r.el);
        }
        r.set();
      }
      note.textContent = !jobs.length
        ? 'Nothing here yet.'
        : jobs.some(j => j.state === 'run')
          ? 'You can close this and keep editing. Changes you make now do not affect these exports. Keep the app open until they finish.'
          : 'Exports stay here until you close the app, so save the ones you need.';
    };
    const d = (host ? into(host) : dialog)(
      'Exports',
      h('div', null, note, list),
      host ? null : [h('button', { class: 'b', onclick: () => d.close() }, 'Close')],
      () => {
        view = null;
        paint();
      },
    );
    view = { draw };
    paint();
    return d;
  };

  // ---- files for other editors
  const send = async kind => {
    const X = await import('./interchange.js'),
      [fn, ext, mime] = {
        xml: [X.toXML, 'xml', 'text/xml'],
        otio: [X.toOTIO, 'otio', 'application/json'],
        edl: [X.toEDL, 'edl', 'text/plain'],
      }[kind],
      { text, notes } = fn(A.p, A.q),
      n = A.fname(ext);
    try {
      await A.saveBlob(n, new Blob([text], { type: mime }));
    } catch {
      return toast('It was not saved. Try again.');
    }
    const d = dialog(
      'Saved ' + n,
      h(
        'div',
        null,
        h(
          'p',
          { class: 'note' },
          'Import this file in the other editor, then point it at your original media files when it asks.',
        ),
        notes.length ? h('p', { class: 'note' }, 'Not included, or changed: ' + notes.join(', ') + '.') : null,
      ),
      [h('button', { class: 'go', onclick: () => d.close() }, 'OK')],
    );
  };

  // ---- the export dialog
  // With `host` the settings are drawn inside it, for the Deliver page, and stay open after exporting.
  P.exportDialog = async host => {
    const q = A.q,
      S = A.S,
      E = M.seqEnd(q),
      own = () => (mem.own ??= []);
    const o = {
      format: mem.format || 'mp4',
      from: S.in ?? 0,
      to: S.out ?? E,
      mode: mem.mode || 'fill',
      px: 0.5,
      py: 0.5,
      fps: q.fps,
      kbps: 256,
    };
    let pre = null,
      burn = q.caps.on !== false,
      sup = {},
      turn = 0,
      dead = false;
    const issues = M.preflight(A.p, q, { missing: MD.missing, fonts: fontSet, from: o.from, to: o.to }),
      bad = issues.some(i => i.lvl === 'error');

    // live preview of the output shape at the playhead
    const box = h('div', { class: 'xp' });
    let F = null,
      busy = false,
      dirty = false;
    const proj = structuredClone(A.p),
      seq = proj.seqs.find(s => s.id === q.id);
    const show = async () => {
      if (busy) return void (dirty = true);
      busy = true;
      try {
        do {
          dirty = false;
          const k = 480 / Math.max(o.w, o.h),
            po = { ...o, w: Math.round((o.w * k) / 2) * 2, h: Math.round((o.h * k) / 2) * 2 },
            key = [po.w, po.h, o.mode, o.px, o.py, o.safe, burn].join();
          if (F?.key !== key) {
            F?.close();
            F = null;
            F = await framer(proj, seq, po, A.setup, burn);
            F.key = key;
          }
          await F.draw(M.clamp(S.source ? o.from : S.f, o.from, Math.max(o.from, o.to - 1)));
          if (dead) break;
          const c = h('canvas', {
            width: po.w,
            height: po.h,
            class: other() && o.mode === 'fill' ? 'mv' : '',
            'aria-label': 'Preview of the export',
          });
          c.getContext('2d').drawImage(F.canvas, 0, 0);
          if (box.firstChild !== hold?.el) box.replaceChildren(c);
          else hold.el.getContext('2d').drawImage(F.canvas, 0, 0);
        } while (dirty && !dead);
      } catch (e) {
        console.warn(e);
        box.replaceChildren(h('p', { class: 'note' }, 'No preview here.'));
      }
      busy = false;
      if (dead) {
        F?.close();
        F = null;
      }
    };
    let hold = null; // dragging the picture chooses what the crop keeps
    box.onpointerdown = e => {
      const c = e.target;
      if (!c.classList.contains('mv')) return;
      hold = { el: c, x: e.clientX, y: e.clientY, px: o.px, py: o.py };
      box.setPointerCapture(e.pointerId);
    };
    box.onpointermove = e => {
      if (!hold) return;
      const s = Math.max(o.w / q.w, o.h / q.h),
        z = hold.el.clientWidth / o.w,
        sx = (q.w * s - o.w) * z,
        sy = (q.h * s - o.h) * z;
      if (sx > 1) o.px = M.clamp(hold.px - (e.clientX - hold.x) / sx, 0, 1);
      if (sy > 1) o.py = M.clamp(hold.py - (e.clientY - hold.y) / sy, 0, 1);
      show();
    };
    box.onpointerup = box.onpointercancel = () => (hold = null);

    const info = h('p', { class: 'note' }),
      tiles = h('div', { class: 'xl', role: 'group', 'aria-label': 'Export for' }),
      shape = h('div'),
      fmt = h('div'),
      extra = h('div');
    const other = () => Math.abs(o.w / o.h / (q.w / q.h) - 1) >= 0.01;
    const secs = () => (o.to - o.from) / q.fps;
    const mb = h('input', {
      type: 'number',
      min: 0.5,
      max: 200,
      step: 0.5,
      'aria-label': 'Megabits per second',
      style: { width: '84px' },
      onchange: () => {
        o.mbps = M.clamp(+mb.value || 8, 0.5, 200);
        o.fixed = true;
        calc();
      },
    });
    const calc = async () => {
      const t = ++turn;
      if (!o.fixed) o.mbps = mbpsFor(o.w, o.h, o.fps, o.format, pre.q);
      mb.value = o.mbps;
      const s = await supported(o.w, o.h, o.fps, o.mbps);
      if (t !== turn || dead) return;
      sup = s;
      if (!FORMATS[o.format] || !sup[o.format]) {
        const f = Object.keys(RANK).find(k => sup[k]);
        if (f && FORMATS[o.format]?.v !== undefined) {
          o.format = f;
          return calc();
        }
      }
      const Fm = FORMATS[o.format],
        ok = !!sup[o.format];
      fmt.replaceChildren(
        field(
          'Format',
          select(
            Object.entries(FORMATS)
              .filter(([k]) => k !== 'srt' && sup[k])
              .map(([k, f]) => [k, f.name]),
            o.format,
            v => {
              mem.format = o.format = v;
              calc();
            },
          ),
        ),
        ...(Fm.v ? [field('Quality', mb, 'Mbps')] : []),
      );
      const gif = o.format === 'gif',
        k = gif ? Math.min(1, 640 / Math.max(o.w, o.h)) : 1;
      info.textContent = !ok
        ? `This browser cannot encode video at ${o.w} × ${o.h}. Choose a smaller size.`
        : [
            Fm.v || gif
              ? `${Math.round(o.w * k)} × ${Math.round(o.h * k)}, ${gif ? (q.fps >= 20 ? 20 : 10) : o.fps} fps`
              : '',
            `${clock(secs())} long`,
            Fm.v ? `about ${bytes((secs() * (o.mbps * 1e6 + o.kbps * 1e3)) / 8)}` : '',
          ]
            .filter(Boolean)
            .join(', ') +
          '.' +
          (pre.max && secs() > pre.max ? ` ${pre.name} takes videos up to ${pre.max / 60} minutes.` : '');
      go.disabled = more.disabled = bad || !ok;
    };
    const pick = p => {
      pre = p;
      mem.pre = p.id;
      [o.w, o.h] = sizeFor(p, q);
      o.safe = !!p.safe;
      o.kbps = p.kbps || 256;
      o.fps = p.fps || q.fps;
      o.fixed = !!p.mbps;
      if (p.mbps) o.mbps = p.mbps;
      if (p.format) o.format = p.format;
      if (p.mode) o.mode = p.mode;
      draw();
      calc();
      show();
    };
    const draw = () => {
      tiles.replaceChildren(
        ...[...PRESETS, ...own()].map(p =>
          h(
            'button',
            { 'aria-pressed': String(p === pre), onclick: () => pick(p) },
            p.name,
            h('small', null, p.note || `${p.w} × ${p.h}`),
          ),
        ),
      );
      shape.replaceChildren(
        ...(other()
          ? [
              field(
                'Fit',
                select(
                  [
                    ['fill', 'Fill the frame and crop'],
                    ['blur', 'Whole picture, blurred edges'],
                    ['bars', 'Whole picture, black bars'],
                  ],
                  o.mode,
                  v => {
                    mem.mode = o.mode = v;
                    draw();
                    show();
                  },
                ),
              ),
              h(
                'p',
                { class: 'note' },
                o.mode === 'fill' ? 'Drag the preview to choose what stays in. ' : '',
                h(
                  'button',
                  {
                    onclick: () => {
                      d.close();
                      P.vertical(A.q);
                    },
                  },
                  'Follow faces instead',
                ),
              ),
            ]
          : []),
      );
      extra.replaceChildren(
        field(
          'Frame rate',
          select(
            [...new Set([q.fps, 24, 25, 30, 50, 60])].map(f => [f, f === q.fps ? `${f} (sequence)` : f]),
            o.fps,
            v => {
              o.fps = +v;
              calc();
            },
          ),
        ),
        ...(own().includes(pre)
          ? [
              h(
                'button',
                {
                  class: 'b',
                  onclick: () => {
                    mem.own = own().filter(p => p !== pre);
                    keep();
                    pick(PRESETS[0]);
                  },
                },
                'Delete this preset',
              ),
            ]
          : []),
        h(
          'button',
          {
            class: 'b',
            onclick: async () => {
              const name = await ask('Preset name', 'My preset');
              if (!name?.trim()) return;
              const p = {
                id: M.uid(),
                name: name.trim(),
                w: o.w,
                h: o.h,
                fps: o.fps,
                mbps: o.mbps,
                kbps: o.kbps,
                format: o.format,
                mode: o.mode,
                safe: o.safe,
              };
              own().push(p);
              keep();
              pick(p);
            },
          },
          'Save as preset',
        ),
      );
    };
    const queue = () => {
      keep();
      add(o, burn, pre.id === 'match' ? '' : pre.name);
    };
    const go = h(
        'button',
        {
          class: 'go',
          onclick: () => {
            queue();
            if (host) return;
            d.close();
            P.exportQueue();
          },
        },
        icon('download'),
        bad ? 'Fix the problems first' : 'Export',
      ),
      more = h(
        'button',
        {
          class: 'b',
          onclick: () => {
            queue();
            toast(`${pre.name} added to the exports. Choose another, or close this.`);
          },
        },
        'Add to queue',
      );
    const d = (host ? into(host) : dialog)(
      'Export',
      h(
        'div',
        null,
        tiles,
        h(
          'div',
          { class: 'xg' },
          h('div', null, box),
          h(
            'div',
            null,
            fmt,
            shape,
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
                      show();
                    },
                  ),
                )
              : null,
            q.caps.items.length
              ? check('Draw captions into the picture', burn, v => {
                  burn = v;
                  show();
                })
              : null,
            info,
            h('details', null, h('summary', null, 'More settings'), extra),
          ),
        ),
        h('h3', { style: { marginTop: '16px' } }, issues.length ? 'Checks' : 'Checks: nothing to fix'),
        issues.slice(0, 12).map(i =>
          h(
            'button',
            {
              class: 'chk ' + i.lvl,
              onclick: () => {
                if (!host) d.close();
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
        h('h3', { style: { marginTop: '16px' } }, 'Continue in another editor'),
        h(
          'div',
          { class: 'xl' },
          [
            ['xml', 'XML', 'Premiere, Resolve'],
            ['otio', 'OTIO', 'OpenTimelineIO'],
            ['edl', 'EDL', 'Cuts of one track'],
          ].map(([k, n, t]) => h('button', { onclick: () => send(k) }, n, h('small', null, t))),
          q.caps.items.length
            ? h(
                'button',
                {
                  onclick: () =>
                    A.saveBlob(A.fname('srt'), new Blob([M.toSRT(q.caps.items)], { type: 'text/plain' })).catch(() =>
                      toast('It was not saved. Try again.'),
                    ),
                },
                'SRT',
                h('small', null, 'Captions'),
              )
            : null,
        ),
      ),
      [
        jobs.length && !host
          ? h(
              'button',
              {
                class: 'b',
                onclick: () => {
                  d.close();
                  P.exportQueue();
                },
              },
              `Exports (${jobs.length})`,
            )
          : null,
        more,
        go,
      ],
      () => {
        dead = true;
        keep();
        if (!busy) F?.close();
      },
    );
    d.el.querySelector('.dlg').classList.add('xd');
    pick([...PRESETS, ...own()].find(p => p.id === mem.pre) || PRESETS[0]);
    return { close: d.close, show };
  };
}
