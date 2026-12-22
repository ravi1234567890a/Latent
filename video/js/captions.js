// Captions: transcribing, correcting, word and line limits, styles, and editing the video by its words.
import * as M from './model.js';
import { h, btn, icon, toast, menu, confirmBox, progress, field, select, check, clock, ask } from './ui.js';
import { CAPS, CAPSTYLES, drawCaption, fontSet } from './text.js';
import { preview } from './titles.js';
import * as AI from './ai.js';

const uid = M.uid;
const bare = w => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const wordsOf = i => (i.words?.length ? i.words : M.spreadWords(i.text, i.s, i.e));
const UNSURE = 0.55;

// ----- pure functions on caption items, tested on their own
// New text for a caption. Words that did not change keep their times, so one fixed typo never shifts the rest.
export function retext(i, text) {
  const w = text.split(/\s+/).filter(Boolean),
    old = wordsOf(i);
  let a = 0,
    z = 0;
  while (a < w.length && a < old.length && bare(w[a]) === bare(old[a].w)) a++;
  while (z < w.length - a && z < old.length - a && bare(w[w.length - 1 - z]) === bare(old[old.length - 1 - z].w)) z++;
  const mid = w.slice(a, w.length - z),
    was = old.slice(a, old.length - z),
    s = was[0]?.s ?? old[a - 1]?.e ?? i.s,
    e = was.at(-1)?.e ?? old[a]?.s ?? i.e;
  let mw;
  if (mid.length === was.length) mw = mid.map((t, n) => ({ ...was[n], w: t, c: 1 }));
  else if (e - s > 0.04 * mid.length) mw = M.spreadWords(mid.join(' '), s, e);
  else {
    // no room between the neighbors: share the time of everything from the word before
    const p = Math.max(0, a - 1),
      from = old[p]?.s ?? i.s,
      all = M.spreadWords([...w.slice(p, a), ...mid].join(' '), from, Math.max(e, from + 0.1));
    i.words = [...old.slice(0, p), ...all, ...old.slice(old.length - z)];
    i.text = i.words.map(o => o.w).join(' ');
    return i;
  }
  const keep = (o, t) => ({ ...o, w: t });
  i.words = [
    ...old.slice(0, a).map((o, n) => keep(o, w[n])),
    ...mw,
    ...old.slice(old.length - z).map((o, n) => keep(o, w[w.length - z + n])),
  ];
  i.text = i.words.map(o => o.w).join(' ');
  return i;
}
// Words into captions. The limits are kept exactly: never more letters or words than asked for, unless one word is longer.
export function group(words, { max = 28, maxw = 0, gap = 0.7, dur = 4 } = {}) {
  const runs = [[]];
  for (const w of words) {
    const r = runs.at(-1),
      p = r.at(-1);
    if (p && (w.s - p.e > gap || /[.!?…]["')\]]?$/.test(p.w))) runs.push([]);
    runs.at(-1).push({ ...w });
  }
  const len = l => l.reduce((n, w) => n + w.w.length + 1, -1),
    fits = l => l.length === 1 || (len(l) <= max && (!maxw || l.length <= maxw) && l.at(-1).e - l[0].s <= dur),
    out = [];
  for (const r of runs) {
    const G = [];
    for (const w of r) {
      if (G.length && fits([...G.at(-1), w])) G.at(-1).push(w);
      else G.push([w]);
    }
    // no single word left behind at the end when the caption before can spare one
    const a = G.at(-2),
      b = G.at(-1);
    if (a && b.length === 1 && a.length > 2 && fits([a.at(-1), ...b])) b.unshift(a.pop());
    out.push(...G.filter(g => g.length));
  }
  const items = out.map(l => ({ id: uid(), s: l[0].s, e: l.at(-1).e, text: l.map(w => w.w).join(' '), words: l }));
  items.forEach((i, n) => (i.e = Math.max(i.s + 0.04, Math.min(i.e + 0.25, items[n + 1]?.s ?? Infinity))));
  return items;
}
export function splitAt(items, i, n) {
  const w = wordsOf(i);
  if (n < 1 || n >= w.length) return null;
  const b = { ...i, id: uid(), s: w[n].s, e: i.e, words: w.slice(n) };
  i.words = w.slice(0, n);
  i.e = Math.min(b.s, Math.max(i.words.at(-1).e, i.s + 0.04));
  for (const x of [i, b]) x.text = x.words.map(o => o.w).join(' ');
  items.splice(items.indexOf(i) + 1, 0, b);
  return b;
}
export function join(items, a, b) {
  a.words = [...wordsOf(a), ...wordsOf(b)];
  a.text = a.words.map(o => o.w).join(' ');
  a.e = Math.max(a.e, b.e);
  items.splice(items.indexOf(b), 1);
  return a;
}
// "the the": the first of a word said twice in a row
export const repeats = all =>
  all
    .map((w, n) => [w, n])
    .filter(([w, n]) => bare(w.w) && all[n + 1] && bare(all[n + 1].w) === bare(w.w) && all[n + 1].s - w.e < 0.8);
export function wordVTT(items) {
  const t = s => M.toVTT([{ s, e: s, text: '' }]).match(/[\d:.]+/)[0];
  return (
    'WEBVTT\n\n' +
    items
      .map(
        i =>
          `${t(i.s)} --> ${t(i.e)}\n${wordsOf(i)
            .map((w, n) => (n ? `<${t(w.s)}>` : '') + w.w)
            .join(' ')}\n`,
      )
      .join('\n')
  );
}

const KEY = 'latent-video-captions';
const mine = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};
const SAMPLE = 'Make every word count';
function stylePreview(s) {
  const words = M.spreadWords(SAMPLE, 0.25, 2.3),
    i = { s: 0.05, e: 2.7, text: SAMPLE, words },
    one = s.max < 12 ? group(words, { max: s.max }) : [i],
    q = { w: 1920, h: 1080, caps: { style: { ...s, y: 50, size: s.size * 2.4 } } };
  return preview(
    (x, t, w, h) => {
      const it = one.find(o => t >= o.s && t < o.e);
      if (it) drawCaption(x, q, it, t, w, h);
      else x.clearRect(0, 0, w, h);
    },
    3,
    1.3,
  );
}

export function mount(A, P, kit) {
  const S = A.S,
    V = P.views;
  let tab = 'list',
    a = null, // the selected words in Edit by text
    z = null,
    find = '',
    put = '',
    want = null; // where the cursor goes after the list is drawn again

  const regroup = q => {
    const st = { ...CAPS, ...q.caps.style };
    q.caps.items = group(q.caps.items.flatMap(wordsOf), { max: st.max, maxw: st.maxw });
  };
  const save = (ext, text) =>
    A.saveBlob(A.fname(ext), new Blob([text], { type: 'text/plain' })).catch(e => {
      if (e?.name !== 'AbortError') toast('The file could not be saved.');
    });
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
          m === 'Loading speech model' ? 'Loading the speech model (first time only)' : 'Listening to the timeline',
          f,
        ),
      );
      if (!w.length) toast('No speech was found.');
      else {
        const st = { ...CAPS, ...q.caps.style },
          low = w.filter(o => o.c < UNSURE).length;
        A.edit('Transcribe', () => {
          q.caps.items = group(w, { max: st.max, maxw: st.maxw });
          q.caps.on = true;
        });
        toast(`${w.length} words.` + (low ? ` ${low} may be wrong and are worth checking.` : ''));
      }
    } catch (e) {
      toast(e.message, null, 7000);
    }
    p.close();
  };

  V.left.captions = b => {
    const c = A.q.caps;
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
            onclick: e =>
              menu(e.clientX, e.clientY, [
                ['Subtitles (.srt)', () => save('srt', M.toSRT(c.items))],
                ['Web captions (.vtt)', () => save('vtt', M.toVTT(c.items))],
                ['Web captions with word times (.vtt)', () => save('vtt', wordVTT(c.items))],
                ['Plain transcript (.txt)', () => save('txt', c.items.map(i => i.text).join(' '))],
              ]),
          },
          'Save',
        ),
        btn('plus', 'Add a caption at the playhead', addHere, { class: 'b' }),
      ),
      h(
        'div',
        { class: 'chips', role: 'group', 'aria-label': 'Captions view' },
        [
          ['list', 'Captions'],
          ['words', 'Edit by text'],
          ['style', 'Style'],
        ].map(([k, l]) =>
          h(
            'button',
            {
              'aria-pressed': String(tab === k),
              onclick: () => {
                tab = k;
                P.update();
              },
            },
            l,
          ),
        ),
      ),
    );
    if (tab !== 'style' && !c.items.length)
      return b.append(
        h(
          'p',
          { class: 'note' },
          'Speech is turned into text on this device, in English, with a time for every word. Nothing is uploaded. Once there is a transcript you can cut the video by deleting words.',
        ),
      );
    ({ list, words, style })[tab](b);
  };
  const addHere = () => {
    const q = A.q,
      c = q.caps,
      s = S.f / q.fps,
      inside = c.items.some(i => s >= i.s && s < i.e),
      nx = c.items.find(i => i.s > s),
      e = Math.min(s + 2, nx ? nx.s : 1e9);
    if (inside || e - s < 0.2) return toast('There is already a caption here.');
    const i = { id: uid(), s, e, text: 'New caption', words: M.spreadWords('New caption', s, e) };
    tab = 'list';
    want = [i.id, 0, 11];
    A.edit('Add caption', () => {
      c.items.push(i);
      c.items.sort((x, y) => x.s - y.s);
    });
  };

  // ----- the list of captions
  const list = b => {
    const q = A.q,
      c = q.caps,
      low = c.items.flatMap(i => wordsOf(i).map((w, n) => [i, n, w])).filter(o => o[2].c < UNSURE);
    b.append(
      check('Show captions in the video', c.on !== false, v =>
        A.edit('Show captions', () => {
          c.on = v;
        }),
      ),
    );
    const hits = () => {
      if (!find.trim()) return 0;
      const r = new RegExp(find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      return c.items.reduce((n, i) => n + (i.text.match(r)?.length || 0), 0);
    };
    const go = h('button', {
        class: 'b',
        onclick: () => {
          const n = hits(),
            r = new RegExp(find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
          A.edit('Replace in captions', () => {
            for (const i of [...c.items]) {
              const t = i.text.replace(r, () => put);
              if (t === i.text) continue;
              if (t.trim()) retext(i, t);
              else c.items.splice(c.items.indexOf(i), 1);
            }
          });
          toast(`${n} replaced`);
        },
      }),
      upd = () => {
        const n = hits();
        go.disabled = !n;
        go.textContent = n ? `Replace ${n}` : 'Replace';
      };
    b.append(
      h(
        'div',
        { class: 'bar' },
        h('input', {
          type: 'search',
          placeholder: 'Find',
          'aria-label': 'Find in captions',
          value: find,
          style: { flex: '1 1 90px', minWidth: 0 },
          oninput: e => {
            find = e.target.value;
            upd();
          },
        }),
        h('input', {
          type: 'text',
          placeholder: 'Replace with',
          'aria-label': 'Replace with',
          value: put,
          style: { flex: '1 1 90px', minWidth: 0 },
          oninput: e => {
            put = e.target.value;
          },
        }),
        go,
      ),
    );
    upd();
    let at = -1;
    if (low.length)
      b.append(
        h(
          'div',
          { class: 'bar' },
          h(
            'button',
            {
              class: 'b',
              onclick: () => {
                at = (at + 1) % low.length;
                const [i, n] = low[at],
                  w = wordsOf(i),
                  from = w.slice(0, n).reduce((l, o) => l + o.w.length + 1, 0);
                focus(i.id, from, from + w[n].w.length);
                A.seek(Math.round(w[n].s * q.fps));
              },
            },
            icon('circle-alert'),
            `Check the next unsure word (${low.length})`,
          ),
        ),
      );
    const box = h('div');
    b.append(
      box,
      h(
        'p',
        { class: 'note' },
        'Press Enter inside a caption to split it there. Press Backspace at its start to join it to the one before.',
      ),
    );
    const focus = (id, s, e = s) => {
      const T = box.querySelector(`[data-id="${id}"] textarea`);
      if (!T) return;
      T.scrollIntoView({ block: 'center' });
      T.focus({ preventScroll: true });
      T.setSelectionRange(s, e);
    };
    const near = f => Math.round(f * q.fps) / q.fps;
    for (const i of c.items) {
      const n = c.items.indexOf(i),
        pre = c.items[n - 1],
        nx = c.items[n + 1];
      let done = false;
      // the panel is only drawn again when no text box has the focus, so let go of it first
      const change = (l, T, f) => {
        done = true;
        T.blur();
        A.edit(l, f);
      };
      const more = e =>
        menu(e.clientX, e.clientY, [
          [
            'Start at the playhead',
            () => {
              const t = near(S.f / q.fps);
              if (t >= i.e - 0.08 || (pre && t < pre.s + 0.08)) return toast('The playhead is outside this caption.');
              A.edit('Caption start', () => {
                i.words = fit(wordsOf(i), t, i.e);
                i.s = t;
                if (pre && pre.e > t) {
                  pre.words = fit(wordsOf(pre), pre.s, t);
                  pre.e = t;
                }
              });
            },
          ],
          [
            'End at the playhead',
            () => {
              const t = near(S.f / q.fps);
              if (t <= i.s + 0.08 || (nx && t > nx.e - 0.08)) return toast('The playhead is outside this caption.');
              A.edit('Caption end', () => {
                i.words = fit(wordsOf(i), i.s, t);
                i.e = t;
                if (nx && nx.s < t) {
                  nx.words = fit(wordsOf(nx), t, nx.e);
                  nx.s = t;
                }
              });
            },
          ],
          [
            'Split at the playhead',
            () => {
              const k = wordsOf(i).findIndex(w => (w.s + w.e) / 2 >= S.f / q.fps);
              if (k < 1) return toast('Move the playhead inside this caption first.');
              A.edit('Split caption', () => splitAt(c.items, i, k));
            },
          ],
          ['Join with the next one', () => A.edit('Join captions', () => join(c.items, i, nx)), '', { disabled: !nx }],
          '-',
          ['Delete', () => A.edit('Delete caption', () => c.items.splice(c.items.indexOf(i), 1))],
        ]);
      box.append(
        h(
          'div',
          { class: 'cap', 'data-s': i.s, 'data-e': i.e, 'data-id': i.id },
          h(
            'button',
            {
              class: 'tc',
              title: 'Go to this caption',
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
            enterKeyHint: 'enter',
            onkeydown: e => {
              const T = e.target,
                p = T.selectionStart;
              if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                const k = T.value.slice(0, p).trim().split(/\s+/).filter(Boolean).length,
                  all = T.value.trim().split(/\s+/).filter(Boolean).length;
                if (k > 0 && k < all)
                  change('Split caption', T, () => {
                    if (T.value.trim() !== i.text) retext(i, T.value);
                    const r = splitAt(c.items, i, k);
                    if (r) want = [r.id, 0];
                  });
                else if (nx) focus(nx.id, 0);
                else T.blur();
              } else if (e.key === 'Backspace' && !p && T.selectionEnd === 0 && pre) {
                e.preventDefault();
                want = [pre.id, pre.text.length];
                change('Join captions', T, () => {
                  if (T.value.trim() && T.value.trim() !== i.text) retext(i, T.value);
                  join(c.items, pre, i);
                });
              }
            },
            onchange: e => {
              if (done) return;
              const t = e.target.value.trim();
              if (t === i.text) return;
              A.edit('Edit caption', () => {
                if (t) retext(i, t);
                else c.items.splice(c.items.indexOf(i), 1);
              });
            },
          }),
          btn('ellipsis', 'More for this caption', more),
        ),
      );
    }
    if (want) {
      const w = want;
      want = null;
      requestAnimationFrame(() => focus(...w));
    }
  };
  // word times squeezed or stretched into a new start and end
  const fit = (w, s, e) => {
    const a = w[0].s,
      k = (e - s) / Math.max(0.05, w.at(-1).e - a);
    return w.map(o => ({ ...o, s: s + (o.s - a) * k, e: s + (o.e - a) * k }));
  };

  // ----- cutting the video by its words
  const words = b => {
    const q = A.q,
      c = q.caps,
      all = c.items.flatMap(i => {
        i.words = wordsOf(i);
        return i.words.map((w, n) => ({ ...w, i, n }));
      });
    if (a != null && a >= all.length) a = z = null;
    const sel = () => (a == null ? null : [Math.min(a, z ?? a), Math.max(a, z ?? a)]);
    const box = h('div', { class: 'words', tabIndex: 0, 'aria-label': 'Transcript' }),
      bar = h('div', { class: 'bar stick' }),
      spans = [];
    // a cut ends a moment before the next word, and takes a short pause after the last cut word with it
    const stop = n => (n + 1 < all.length ? Math.min(all[n + 1].s, all[n].e + 0.35) : all[n].e);
    const F = t => Math.round(t * q.fps);
    const cut = (from, to, l) => {
      a = z = null;
      A.edit(l, () => M.extract(q, F(from), F(to)));
      A.seek(F(from));
    };
    const cutMany = (hit, l, say) => {
      if (!hit.length) return;
      a = z = null;
      A.edit(l, () => {
        for (const [w, n] of [...hit].reverse()) M.extract(q, F(w.s), F(Math.min(w.e, all[n + 1]?.s ?? w.e)));
      });
      toast(say);
    };
    const cutSel = () => {
      const s = sel();
      if (s) cut(all[s[0]].s, stop(s[1]), 'Cut words');
    };
    const fill = all.map((w, n) => [w, n]).filter(([w]) => AI.FILLER.has(bare(w.w))),
      twice = repeats(all);
    const paint = () => {
      const s = sel(),
        f = bare(find);
      spans.forEach((e, n) => {
        e.classList.toggle('s', !!s && n >= s[0] && n <= s[1]);
        e.classList.toggle('hit', !!f && bare(all[n].w).includes(f));
      });
      const b1 = (l, on, cls = 'b', ic) => h('button', { class: cls, onclick: on }, ic && icon(ic), l);
      if (s) {
        const n = s[1] - s[0] + 1,
          one = all.slice(s[0], s[1] + 1),
          lit = one.every(w => w.hl);
        bar.replaceChildren(
          b1(`Cut ${n} word${n > 1 ? 's' : ''}`, cutSel, 'go', 'scissors'),
          b1('Correct', async () => {
            const t = await ask('Correct the text', one.map(w => w.w).join(' '), 'Text');
            if (t == null) return;
            A.edit('Correct words', () => {
              for (const i of new Set(one.map(w => w.i))) {
                const mine = one.filter(w => w.i === i),
                  l = i.words.map(w => w.w);
                // a phrase over several captions is written into the first one
                l.splice(mine[0].n, mine.length, i === one[0].i ? t : '');
                const x = l.join(' ').trim();
                if (x) retext(i, x);
                else c.items.splice(c.items.indexOf(i), 1);
              }
            });
          }),
          b1(lit ? 'Remove highlight' : 'Highlight', () =>
            A.edit('Highlight words', () => {
              for (const w of one) {
                if (lit) delete w.i.words[w.n].hl;
                else w.i.words[w.n].hl = true;
              }
            }),
          ),
          b1('Keep only this', () => {
            const from = F(all[s[0]].s),
              to = F(stop(s[1])),
              end = M.seqEnd(q);
            a = z = null;
            A.edit('Keep only these words', () => {
              M.extract(q, to, end);
              M.extract(q, 0, from);
            });
            A.seek(0);
          }),
          b1('Clear', () => {
            a = z = null;
            paint();
          }),
        );
      } else
        bar.replaceChildren(
          ...[
            fill.length &&
              b1(`Remove ${fill.length} filler word${fill.length > 1 ? 's' : ''}`, () =>
                cutMany(fill, 'Remove filler words', `Filler words removed: ${fill.length}`),
              ),
            twice.length &&
              b1(`Remove ${twice.length} repeated word${twice.length > 1 ? 's' : ''}`, () =>
                cutMany(twice, 'Remove repeated words', `Repeated words removed: ${twice.length}`),
              ),
            b1('Shorten pauses', P.pauses),
          ].filter(Boolean),
        );
    };
    let hit = -1;
    b.append(
      h('input', {
        type: 'search',
        placeholder: 'Find a word, then press Enter',
        'aria-label': 'Find a word',
        value: find,
        style: { width: '100%', marginBottom: '6px' },
        oninput: e => {
          find = e.target.value;
          hit = -1;
          paint();
        },
        onkeydown: e => {
          const f = bare(find);
          if (e.key !== 'Enter' || !f) return;
          const n = all.findIndex((w, k) => k > hit && bare(w.w).includes(f));
          hit = n < 0 ? all.findIndex(w => bare(w.w).includes(f)) : n;
          if (hit < 0) return toast('That word was not said.');
          a = hit;
          z = null;
          paint();
          spans[hit].scrollIntoView({ block: 'center' });
          A.seek(F(all[hit].s));
        },
      }),
      bar,
      h(
        'p',
        { class: 'note' },
        'Tap a word, then another, to select a phrase, or drag across it. Cutting removes the picture and sound on every track.',
      ),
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
      const e = h(
        'span',
        {
          'data-n': n,
          'data-s': w.s,
          'data-e': w.e,
          class: [w.c < UNSURE && 'low', w.hl && 'hl', AI.FILLER.has(bare(w.w)) && 'fill'].filter(Boolean).join(' '),
          title: w.c < UNSURE ? 'This word may be wrong' : null,
        },
        w.w,
      );
      spans.push(e);
      box.append(e, ' ');
    });
    const at = e => {
      const n = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-n]')?.dataset.n;
      return n == null ? null : +n;
    };
    let from = null,
      moved = false;
    box.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') return;
      from = at(e);
      moved = false;
      if (from != null) e.preventDefault();
      box.focus({ preventScroll: true });
    });
    box.addEventListener('pointermove', e => {
      const n = from == null || !e.buttons ? null : at(e);
      if (n == null || (n === from && !moved)) return;
      moved = true;
      a = from;
      z = n;
      paint();
    });
    box.addEventListener('click', e => {
      const n = at(e);
      from = null;
      if (moved) {
        moved = false;
        return;
      }
      if (n == null) return;
      if (e.shiftKey && a != null) z = n;
      else if (a == null || z != null) {
        a = n;
        z = null;
        A.seek(F(all[n].s));
      } else z = n;
      paint();
    });
    box.addEventListener('keydown', e => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && a != null) {
        e.preventDefault();
        e.stopPropagation();
        cutSel();
      } else if (e.key === 'Escape') {
        a = z = null;
        paint();
      }
    });
    paint();
  };

  // ----- how captions look
  const style = b => {
    const q = A.q,
      c = q.caps,
      st = { ...CAPS, ...c.style },
      set = (f, l = 'Caption style') =>
        A.edit(l, () => {
          Object.assign(c.style, f);
          c.on = true;
        });
    const own = mine();
    const pick = ([n, s]) =>
      A.edit('Caption style', () => {
        const was = c.style.max ?? CAPS.max,
          y = c.style.y;
        c.style = { ...s, name: n, ...(y != null && { y }) };
        c.style.max ??= CAPS.max;
        c.on = true;
        if (c.items.length && (c.style.max !== was || c.style.maxw)) regroup(q);
      });
    const card = (s, del) =>
      h(
        'div',
        { class: 'card' + (st.name === s[0] ? ' sel' : ''), style: { padding: 0 } },
        h(
          'button',
          { style: { display: 'block', width: '100%', padding: 0, textAlign: 'left' }, onclick: () => pick(s) },
          h('span', { class: 'im', style: { display: 'block' } }, stylePreview(s[1])),
          h('span', { class: 'c', style: { display: 'block' } }, h('b', null, s[0])),
        ),
        del && btn('trash-2', 'Delete the style ' + s[0], del, { class: 'add' }),
      );
    const store = l => {
      try {
        localStorage.setItem(KEY, JSON.stringify(l));
      } catch {
        toast('This browser did not allow saving the style.');
      }
      P.update();
    };
    b.append(
      h('div', { class: 'reels', style: { marginBottom: '12px' } }, [
        ...own.map(s => card(s, () => store(own.filter(o => o !== s)))),
        ...CAPSTYLES.map(s => card(s)),
      ]),
    );
    const num = (l, k, lo, hi, re) =>
      kit.slider(
        l,
        () => ({ ...CAPS, ...c.style })[k],
        v => {
          if (c.style[k] === v) return;
          c.style[k] = v;
          if (re && c.items.length) regroup(q);
        },
        lo,
        hi,
        1,
        CAPS[k],
      );
    const color = (k, l) =>
      h('input', {
        type: 'color',
        value: (st[k] || '#ffffff').slice(0, 7),
        'aria-label': l,
        title: l,
        onchange: e => set({ [k]: e.target.value }),
      });
    b.append(
      field(
        'Font',
        select([...(fontSet.has(st.font) ? [] : [st.font]), ...fontSet], st.font, v => set({ font: v })),
      ),
      field(
        'Colors',
        color('color', 'Text color'),
        color('hi', 'Spoken word color'),
        color('stroke', 'Outline color'),
        color('hl', 'Highlighted word color'),
      ),
      num('Size', 'size', 20, 200),
      num('Position', 'y', 5, 95),
      num('Outline', 'strokeW', 0, 30),
      h('p', { class: 'note' }, 'These three are kept exactly. Text that does not fit gets smaller.'),
      num('Letters at most', 'max', 4, 80, true),
      num('Words at most', 'maxw', 0, 12, true),
      field(
        'Lines at most',
        [1, 2, 3].map(n =>
          h(
            'button',
            {
              class: 'b' + ((st.single ? 1 : st.lines) === n ? ' on' : ''),
              onclick: () => set({ lines: n, single: n === 1 }),
            },
            String(n),
          ),
        ),
      ),
      field(
        'Comes in',
        select(
          [
            ['', 'Cut'],
            ['fade', 'Fade'],
            ['left', 'Slide'],
            ['up', 'Rise'],
          ],
          st.enter || '',
          v => set({ enter: v }),
        ),
      ),
      check('Capital letters', st.upper, v => set({ upper: v })),
      check('Dark background', !!st.bg, v => set({ bg: v ? '#000000b0' : '' })),
      check('Hide full stops and commas', !!st.nopunct, v => set({ nopunct: v })),
      h(
        'button',
        {
          class: 'b',
          onclick: async () => {
            const n = await ask('Save this style', 'My style');
            if (n) {
              const s = { ...st };
              delete s.name;
              store([...mine().filter(o => o[0] !== n), [n, s]]);
            }
          },
        },
        icon('plus'),
        'Save this style',
      ),
    );
  };
}
