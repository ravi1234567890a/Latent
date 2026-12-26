// The video assistant's built-in commands: plain words become the same actions a model would return.
// Works with no server, key or download. q: {clips, length, playhead, tracks by clip in c.kind/c.role}.

const COLOR = [
  ['warmer', /\bwarm(er|th| up)?\b/, /less warm|too warm|\bcool(er)?\b|\bcold(er)?\b/, 'temp', 18, -100, 100, 0],
  ['brighter', /bright(er|en)|lighten|\blighter\b/, /dark(er|en)\b|less bright|too bright/, 'exp', 0.4, -4, 4, 0],
  ['more contrast', /(more|add|boost|increase) contrast|punch(y|ier)/, /(less|lower|reduce) contrast|flat(ter)?\b/, 'con', 18, -100, 100, 0],
  ['richer color', /(more|add|boost) (colou?r|saturation)|vivid|vibrant|saturate\b/, /less (colou?r|saturation)|muted|desaturate/, 'sat', 18, 0, 200, 100],
];
const NUMBER = '(\\d+(?:\\.\\d+)?)';
const seconds = (m, s) => (m ? +m * 60 : 0) + +s;
const TIME = `(?:(\\d+):)?${NUMBER}\\s*(?:s\\b|sec(?:ond)?s?\\b)?`;

export function sayLocal(text, q) {
  const said = [],
    out = [];
  // Words in quotes are kept exactly; the rest is matched in lower case.
  const quoted = [];
  const t = String(text)
    .replace(/["“]([^"”]+)["”]/g, (_, s) => `"${quoted.push(s) - 1}"`)
    // "and" that joins one idea must not split the sentence.
    .replace(/black and white/gi, 'black & white')
    .replace(/(between [\d:.]+\s*(?:s|sec|seconds)?) and /gi, '$1 to ');
  const parts = t
    .split(/[,;!?]|\.(?!\d)|\band then\b|\bthen\b|\band\b|\bplus\b/i)
    .map((x) => x.trim())
    .filter(Boolean);
  const video = q.clips.filter((c) => c.kind === 'video' && c.type !== 'title');
  const audio = q.clips.filter((c) => c.kind === 'audio');
  const music = audio.filter((c) => c.role === 'music');
  // Which clips a sentence is about.
  const pick = (s, list) => {
    const n = s.match(/clip (?:number )?(\d+)/);
    if (n) return [...list].sort((a, b) => a.start - b.start).slice(n[1] - 1, +n[1]);
    if (/\b(first|opening)\b/.test(s)) return [...list].sort((a, b) => a.start - b.start).slice(0, 1);
    if (/\b(last|final|ending) (clip|shot)/.test(s)) return [...list].sort((a, b) => a.start - b.start).slice(-1);
    if (/\b(all|every|each|whole|everything)\b/.test(s)) return list;
    const sel = list.filter((c) => c.selected);
    if (sel.length) return sel;
    if (/\b(this|the) (clip|shot)\b/.test(s))
      return list.filter((c) => c.start <= q.playhead && c.start + c.dur > q.playhead).slice(-1);
    return list;
  };
  const add = (what, actions) => {
    if (!actions.length) return;
    said.push(what);
    out.push(...actions);
  };
  for (const raw of parts) {
    const s = raw.toLowerCase();
    let m;
    const k = /\b(a (little|bit|touch)|slightly|subtle)\b/.test(s) ? 0.5 : /\b(a lot|much|very|really|way)\b/.test(s) ? 1.7 : 1;
    if ((m = raw.match(/\b(?:title|text|heading)\b.*?(?:"(\d+)"|(?:saying|that says|reading|called)\s+(.+?))(?=\s+at\s+\d|$)/i))) {
      const words = m[1] != null ? quoted[m[1]] : m[2],
        at = s.match(new RegExp(`\\bat ${TIME}`));
      const start = at ? seconds(at[1], at[2]) : /\b(end|outro)\b/.test(s) ? Math.max(0, q.length - 3) : /\b(start|beginning|intro)\b/.test(s) ? 0 : q.playhead;
      add('added a title', [{ a: 'title', text: words, t: start, dur: 3, style: /lower third/.test(s) ? 1 : 0 }]);
      continue;
    }
    if ((m = s.match(new RegExp(`\\b(?:cut|remove|delete) (?:out )?(?:from |between )${TIME} ?(?:to|-|until|and) ?${TIME}`)))) {
      const from = seconds(m[1], m[2]),
        to = seconds(m[3], m[4]);
      if (to > from) add(`cut ${from}s to ${to}s`, [{ a: 'cut', from, to }]);
      continue;
    }
    if (/\b(split|razor)\b/.test(s)) {
      m = s.match(new RegExp(`\\bat ${TIME}`));
      add('split', [{ a: 'split', t: m ? seconds(m[1], m[2]) : q.playhead }]);
      continue;
    }
    if (/\bmarker\b/.test(s)) {
      m = s.match(new RegExp(`\\bat ${TIME}`));
      add('added a marker', [{ a: 'marker', t: m ? seconds(m[1], m[2]) : q.playhead, name: '' }]);
      continue;
    }
    if (/\b(delete|remove)\b.*\b(clip|shot)\b/.test(s)) {
      // Deleting needs a clear target: a number, first, last, this or a selection.
      if (/\b(all|every|each)\b/.test(s)) continue;
      const list = pick(s, video);
      if (list.length === 1 || list.every((c) => c.selected)) add('deleted', list.map((c) => ({ a: 'delete', clip: c.id })));
      continue;
    }
    if (/\b(pauses|silences?|dead air)\b/.test(s) && /remove|cut|delete|trim/.test(s)) {
      add('looking for pauses', [{ a: 'run', tool: 'pauses' }]);
      continue;
    }
    if (/\b(captions?|subtitles?|transcri\w+)\b/.test(s)) {
      add('making captions', [{ a: 'run', tool: 'transcribe' }]);
      continue;
    }
    if (/\bduck/.test(s) || /(lower|quieter) .*music .*(speech|talk|voice|speak)/.test(s)) {
      add('ducking the music under speech', [{ a: 'run', tool: 'duck' }]);
      continue;
    }
    if (/scene (cuts|changes)/.test(s)) {
      add('finding scene cuts', [{ a: 'run', tool: 'scene_cuts' }]);
      continue;
    }
    if (/auto.?colou?r|(fix|correct) (the )?colou?r/.test(s)) {
      add('auto color', [{ a: 'run', tool: 'auto_color' }]);
      continue;
    }
    if (/\bfade/.test(s)) {
      const sound = /music|audio|sound|song/.test(s),
        list = sound ? (/music|song/.test(s) && music.length ? music : audio) : video;
      const dur = +(s.match(new RegExp(`${NUMBER}\\s*(?:s\\b|sec)`))?.[1] || 2);
      const sorted = [...list].sort((a, b) => a.start - b.start);
      const inn = /fade.?in|\b(start|beginning)\b/.test(s),
        outt = /fade.?out|\bend\b/.test(s);
      if (sorted.length && (inn || outt)) {
        const last = sorted.reduce((a, c) => (c.start + c.dur > a.start + a.dur ? c : a));
        // Sound has its own fade settings; picture fades are a Fade transition on the clip's edge.
        const make = (c, out) =>
          sound ? { a: 'set', clip: c.id, param: out ? 'fadeOut' : 'fadeIn', value: dur } : { a: 'transition', clip: c.id, name: 'Fade', out, dur };
        const acts = [];
        if (inn) acts.push(make(sorted[0], false));
        if (outt) acts.push(make(last, true));
        add(sound ? 'faded the sound' : 'faded the picture', acts);
      }
      continue;
    }
    if (/\b(mute|silence)\b/.test(s)) {
      const list = /music|song/.test(s) ? music : pick(s, audio);
      add('muted', list.map((c) => ({ a: 'set', clip: c.id, param: 'vol', value: -60 })));
      continue;
    }
    if (/\b(louder|quieter|softer|volume)\b/.test(s)) {
      const list = /music|song/.test(s) ? music : pick(s, audio),
        d = (/quieter|softer|lower|down|reduce|less/.test(s) ? -6 : 6) * k;
      add(d < 0 ? 'quieter' : 'louder', list.map((c) => ({ a: 'set', clip: c.id, param: 'vol', value: Math.max(-60, Math.min(24, (c.params?.vol || 0) + d)) })));
      continue;
    }
    if (/slow.?mo|slow (it |this |the )?(down|motion)|\bslower\b|speed|faster|\b\d(\.\d+)?x\b|times (faster|as fast)/.test(s)) {
      const n = s.match(new RegExp(`${NUMBER}\\s*(?:x\\b|times|%)`));
      let v = n ? +n[1] : /slow/.test(s) ? 0.5 : 2;
      if (n && s.includes('%')) v = +n[1] / 100;
      if (n && /slow/.test(s) && v > 1) v = 1 / v;
      let list = pick(s, video);
      // Changing every clip's speed by accident is hard to notice, so it has to be asked for.
      if (!(list.length === 1 || /\b(all|every|each|whole|everything)\b/.test(s) || list.every((c) => c.selected)))
        list = video.filter((c) => c.start <= q.playhead && c.start + c.dur > q.playhead).slice(-1);
      add(v < 1 ? 'slowed down' : 'sped up', list.map((c) => ({ a: 'speed', clip: c.id, value: v })));
      continue;
    }
    if (/cross.?(fade|dissolve)|dissolve|transitions?/.test(s)) {
      const list = [...video].sort((a, b) => a.start - b.start).slice(1);
      add('added fades between shots', list.map((c) => ({ a: 'transition', clip: c.id, name: 'Fade' })));
      continue;
    }
    if (/black (and|&) white|\bb&w\b|monochrome/.test(s)) {
      add('black and white', pick(s, video).map((c) => ({ a: 'set', clip: c.id, param: 'sat', value: 0 })));
      continue;
    }
    if (/vignette|film grain|\bgrain(y)?\b/.test(s)) {
      const grain = /grain/.test(s),
        off = /\b(no|remove|less)\b/.test(s);
      add(grain ? 'grain' : 'vignette', pick(s, video).map((c) => ({ a: 'set', clip: c.id, param: grain ? 'grain' : 'vig', value: off ? 0 : grain ? 30 * k : -30 * k })));
      continue;
    }
    for (const [name, up, down, param, step, lo, hi, zero] of COLOR) {
      const less = down.test(s),
        more = !less && up.test(s);
      if (!less && !more) continue;
      const d = (less ? -step : step) * k;
      add(
        less ? name.replace(/^warmer/, 'cooler').replace(/^brighter/, 'darker').replace(/^more/, 'less').replace(/^richer/, 'muted') : name,
        pick(s, video).map((c) => ({ a: 'set', clip: c.id, param, value: Math.max(lo, Math.min(hi, (c.params?.[param] ?? zero) + d)) })),
      );
    }
  }
  if (!out.length) return null;
  const list = [...new Set(said)];
  return { say: `Done: ${list.join(', ')}.`, do: out };
}
