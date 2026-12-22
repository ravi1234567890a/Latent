// Saving: autosave, recovery after a crash, undo history across reloads, earlier versions, clean-up.
import * as M from './model.js';
import { store } from './media.js';
import { $, h, btn, toast, dialog, ask, confirmBox, clock } from './ui.js';

const TAB = M.uid(),
  RESCUE = 'latent-video-rescue:',
  LAST = 'latent-video-last',
  TRASH = 'latent-video-trash',
  HIST = 'hist:',
  MIN = 6e4,
  DAY = 864e5;
const ls = {
  get: k => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  },
  del: k => {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};
const parse = s => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const versionsOf = pid => store.range('versions', pid + '@', pid + '@\uffff');

// Which versions to drop: keep every named one, one a minute for the last hour, one per ten minutes
// for a day, one an hour for a week and one a day before that.
export function thin(list, now = Date.now()) {
  const seen = new Set(),
    drop = [];
  for (const v of [...list].sort((a, b) => b.t - a.t)) {
    if (v.name) continue;
    const age = now - v.t,
      step = age < 60 * MIN ? MIN : age < DAY ? 10 * MIN : age < 7 * DAY ? 60 * MIN : DAY,
      slot = step + ':' + Math.floor(v.t / step);
    if (seen.has(slot)) drop.push(v);
    else seen.add(slot);
  }
  return drop;
}

// A page that is closed mid-save leaves a copy in localStorage, which is written at once. Put any such
// copy that is newer than the stored project back where it belongs.
async function rescue() {
  let keys = [];
  try {
    keys = Object.keys(localStorage).filter(k => k.startsWith(RESCUE));
  } catch {}
  for (const k of keys) {
    const r = parse(ls.get(k));
    try {
      if (r?.json && parse(r.json)) {
        const old = await store.get('projects', r.id);
        if (!old || (old.at || 0) < r.at) {
          await store.put('projects', r);
          ls.set(LAST, r.id);
        }
      }
      ls.del(k);
    } catch (e) {
      console.warn('recovery', e);
    }
  }
}
// The project to show at start. A damaged one falls back to its newest readable version.
export async function loadLast() {
  await rescue();
  const id = ls.get(LAST);
  if (!id) return null;
  const r = await store.get('projects', id);
  if (!r) return null; // deleted
  const p = parse(r.json);
  if (p?.seqs?.length) return p;
  for (const v of (await versionsOf(id)).sort((a, b) => b.t - a.t)) {
    const o = parse(v.json);
    if (o?.seqs?.length) return o;
  }
  return null;
}

export function saving(A) {
  let timer = 0,
    first = 0,
    pending = false,
    queue = Promise.resolve(),
    stale = 0,
    known = 0, // time stamp of the stored copy this tab last read or wrote
    knownM = 0,
    lastV = 0,
    lastM = 0,
    histT = 0,
    histM = '',
    base = null,
    warned = false,
    asked = false;
  const status = t => {
    const e = $('#save');
    if (e) e.textContent = t;
  };
  const record = () => ({
    id: A.p.id,
    name: A.p.name,
    modified: A.p.modified,
    at: Date.now(),
    tab: TAB,
    f: A.S.source ? A.back?.f || 0 : A.S.f,
    json: JSON.stringify(A.p),
  });
  const facts = p => {
    const q = p.seqs.find(s => s.id === p.active) || p.seqs[0];
    return { clips: p.seqs.reduce((n, s) => n + s.clips.length, 0), len: M.seqEnd(q) / q.fps };
  };
  const version = (json, t, extra) => {
    const p = parse(json);
    return store.put('versions', { id: `${p.id}@${t}`, pid: p.id, t, json, ...facts(p), ...extra });
  };
  const trim = async (pid, hard) => {
    const all = await versionsOf(pid),
      drop = hard
        ? all
            .filter(v => !v.name)
            .sort((a, b) => a.t - b.t)
            .slice(0, Math.ceil(all.length / 2))
        : thin(all);
    for (const v of drop) await store.del('versions', v.id);
  };
  const chan = 'BroadcastChannel' in window ? new BroadcastChannel('latent-video') : null;

  async function write(r, edited) {
    const go = async () => {
      const old = await store.get('projects', r.id);
      // Another tab saved this project since we read it: keep its work as a version before replacing it.
      if (old && old.tab !== TAB && known && old.at > known && old.modified !== knownM) {
        await version(old.json, Date.now(), { name: 'Changes from another tab' });
        toast('This project was also changed in another tab. That copy is in Earlier versions.', null, 9000);
      }
      await store.put('projects', r);
      known = r.at;
      knownM = r.modified;
    };
    try {
      await go();
    } catch (e) {
      if (e?.name !== 'QuotaExceededError') throw e;
      await store.del('versions', HIST + r.id);
      await trim(r.id, true); // out of space: old versions go before the current edit does
      await go();
    }
    ls.set(LAST, r.id);
    if (parse(ls.get(RESCUE + r.id))?.at <= r.at) ls.del(RESCUE + r.id);
    chan?.postMessage({ id: r.id, at: r.at, modified: r.modified });
    if (edited && r.modified !== lastM && r.at - lastV > MIN) {
      try {
        if (base) await version(base, parse(base).modified || r.at - 1);
        base = null;
        lastV = r.at;
        lastM = r.modified;
        await version(r.json, r.at);
        await trim(r.id);
      } catch (e) {
        console.warn('version', e);
      }
    }
  }
  A.save = () => {
    if (!A.p.media.length && !A.q.clips.length && A.hist.stack.length < 2) return;
    pending = true;
    first ||= Date.now();
    status('Saving…');
    clearTimeout(timer);
    // Waits for a pause between edits, but never longer than two seconds.
    timer = setTimeout(A.flush, Math.max(0, Math.min(350, first + 2000 - Date.now())));
  };
  A.flush = () => {
    clearTimeout(timer);
    if (!pending) return queue;
    pending = false;
    first = 0;
    const r = record(),
      edited = A.hist.stack.length > 1;
    queue = queue
      .then(() => write(r, edited))
      .then(
        () => {
          if (!pending) status('Saved on this device');
          if (edited && !asked) {
            asked = true;
            navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear this data
          }
        },
        e => {
          console.warn('save', e);
          status('Not saved. Use Save project file.');
          if (!warned) {
            warned = true;
            toast(
              'This browser is not keeping data. Save a project file before you leave.',
              ['Save file', () => A.saveFile()],
              9000,
            );
          }
        },
      );
    clearTimeout(histT);
    histT = setTimeout(keepHistory, 800);
    return queue;
  };

  // ---- undo history, kept so that it survives a reload
  const LIMIT = matchMedia('(pointer:coarse)').matches ? 3e6 : 8e6;
  function keepHistory() {
    clearTimeout(histT);
    const H = A.hist,
      sig = A.p.id + H.i + ':' + H.stack.length + ':' + A.p.modified;
    if (sig === histM) return Promise.resolve();
    histM = sig;
    let a = H.i,
      n = H.stack[a].json.length;
    while (a > 0 && H.i - a < 100 && n + H.stack[a - 1].json.length < LIMIT) n += H.stack[--a].json.length;
    return store
      .put('versions', { id: HIST + A.p.id, i: H.i - a, modified: A.p.modified, stack: H.stack.slice(a, H.i + 21) })
      .catch(e => console.warn('history', e));
  }
  // Called by open() once the project is in place.
  A.reopened = async () => {
    const p = A.p,
      [r, k] = await Promise.all([store.get('projects', p.id), store.get('versions', HIST + p.id)]).catch(() => []);
    if (A.p !== p) return;
    known = r?.at || 0;
    knownM = r?.modified;
    stale = 0;
    lastV = 0;
    lastM = p.modified;
    base = r?.json || null;
    if (k?.stack?.[k.i] && r?.modified === p.modified && A.hist.stack.length === 1) {
      const now = A.hist.stack[0];
      A.hist.stack = k.stack;
      A.hist.i = k.i;
      // The page closed before the newest edits reached the history: add them as one step.
      if (k.modified !== p.modified) {
        A.hist.stack = [...k.stack.slice(0, k.i + 1), { ...now, label: 'Last edits', view: { f: r.f } }];
        A.hist.i++;
      }
    }
    if (r?.f && r.modified === p.modified) A.S.f = M.clamp(r.f, 0, M.seqEnd(A.q));
  };

  // ---- leaving and coming back
  const leave = () => {
    if (!A.p || !A.hist) return;
    if (pending) {
      const r = record();
      ls.set(RESCUE + r.id, JSON.stringify(r));
      A.flush();
    }
    keepHistory();
  };
  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return leave();
    if (!stale || pending || !A.ready) return;
    const r = await store.get('projects', A.p.id).catch(() => null),
      p = parse(r?.json);
    if (!p || pending || r.id !== A.p.id || r.at <= known) return;
    await A.open(p);
    toast('Updated with the changes from your other tab');
  });
  if (chan)
    chan.onmessage = ({ data }) => {
      if (data.id === A.p?.id && data.modified !== knownM) stale = data.at;
    };

  // ---- deleting. Versions and imported files go at the next start, so Undo can still bring a project back.
  A.trash = async r => {
    const t = parse(ls.get(TRASH)) || [];
    t.push({ id: r.id, media: (parse(r.json)?.media || []).filter(m => !m.src?.path).map(m => m.id) });
    ls.set(TRASH, JSON.stringify(t));
    await store.del('projects', r.id);
    ls.del(RESCUE + r.id);
  };
  A.sweep = async () => {
    const t = parse(ls.get(TRASH)) || [];
    if (!t.length) return;
    const live = await store.all('projects'),
      ids = new Set(live.map(p => p.id)),
      gone = t.filter(x => !ids.has(x.id));
    for (const x of gone) {
      for (const v of await versionsOf(x.id)) await store.del('versions', v.id);
      await store.del('versions', HIST + x.id);
    }
    const left = [...live, ...(await store.all('versions'))].map(r => r.json || JSON.stringify(r.stack || ''));
    for (const id of new Set(gone.flatMap(x => x.media)))
      if (!left.some(j => j.includes(id))) for (const k of [id, id + '#p']) await store.del('files', k);
    ls.del(TRASH);
  };

  // ---- earlier versions
  const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  A.restoreVersion = async v => {
    const p = parse(v.json);
    if (!p) return toast('That version cannot be read.');
    A.pause();
    A.closeSource();
    await A.flush();
    await version(JSON.stringify(A.p), Date.now(), { name: 'Before going back' });
    const before = A.view();
    A.F.clear();
    A.p = p;
    if (!p.seqs.some(s => s.id === p.active)) p.active = p.seqs[0].id;
    A.S.sel.clear();
    A.S.in = A.S.out = null;
    A.S.f = Math.min(A.S.f, M.seqEnd(A.q));
    A.commit('Go back to ' + when(v.t), before);
    A.layout();
    A.tl.fit();
    toast('Went back to ' + when(v.t), ['Undo', () => A.undo()], 6000);
  };
  A.keepVersion = async () => {
    const name = await ask('Name this version', '');
    if (name == null) return;
    try {
      await version(JSON.stringify(A.p), Date.now(), { name: name.trim() || 'Saved version' });
      toast('Version saved');
    } catch {
      toast('The version was not saved. The browser may be out of space.');
    }
  };
  A.versions = async () => {
    await A.flush();
    const vs = (await versionsOf(A.p.id).catch(() => [])).sort((a, b) => b.t - a.t);
    const d = dialog(
      'Earlier versions',
      h(
        'div',
        null,
        h(
          'div',
          { class: 'bar' },
          h(
            'button',
            {
              class: 'go',
              onclick: () => {
                d.close();
                A.keepVersion();
              },
            },
            'Save this version',
          ),
        ),
        vs.length
          ? vs.map(v => {
              const row = h(
                'div',
                { class: 'li' },
                h(
                  'span',
                  {
                    role: 'button',
                    tabIndex: 0,
                    onclick: () => {
                      d.close();
                      A.restoreVersion(v);
                    },
                    onkeydown: e => e.key === 'Enter' && e.target.click(),
                  },
                  h('b', null, v.name || when(v.t)),
                  h(
                    'small',
                    null,
                    [
                      v.name && when(v.t),
                      v.clips != null && `${v.clips} clip${v.clips === 1 ? '' : 's'}, ${clock(v.len)}`,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                ),
                btn('trash-2', 'Delete this version', async () => {
                  await store.del('versions', v.id);
                  row.remove();
                }),
              );
              return row;
            })
          : h('p', null, 'Versions are kept as you edit. There are none yet.'),
      ),
    );
  };

  A.projects = async () => {
    await A.flush();
    const all = (await store.all('projects').catch(() => [])).sort((a, b) => b.modified - a.modified);
    const act = (label, f, cls = 'b') =>
      h(
        'button',
        {
          class: cls,
          onclick: () => {
            d.close();
            f();
          },
        },
        label,
      );
    const d = dialog(
      'Projects',
      h(
        'div',
        null,
        h(
          'div',
          { class: 'bar' },
          act('New project', () => A.open(M.newProject()), 'go'),
          act('Open project file', () => A.pick('.json,application/json')),
          act('Save project file', () => A.saveFile()),
          act('Earlier versions', () => A.versions()),
          act('Open the demo', () => A.demo().then(p => A.open(p))),
        ),
        all.map(r =>
          h(
            'div',
            { class: 'li' },
            h(
              'span',
              {
                role: 'button',
                tabIndex: 0,
                onclick: () => {
                  d.close();
                  const p = parse(r.json);
                  p ? A.open(p) : toast('That project cannot be read.');
                },
                onkeydown: e => e.key === 'Enter' && e.target.click(),
              },
              h('b', null, r.name + (r.id === A.p.id ? ' (open)' : '')),
              h('small', null, when(r.modified)),
            ),
            r.id !== A.p.id &&
              btn('trash-2', 'Delete ' + r.name, async e => {
                const el = e.currentTarget.parentElement;
                if (
                  await confirmBox(
                    'Delete project?',
                    `“${r.name}” will be removed from this browser. This cannot be undone.`,
                    'Delete',
                  )
                ) {
                  await A.trash(r);
                  el.remove();
                }
              }),
          ),
        ),
      ),
    );
  };
}
