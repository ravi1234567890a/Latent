// node video/tests/edit-ops.mjs   Timeline edits: fixed cases, then random edits that must never break the sequence.
import * as M from '../js/model.js';
import * as E from '../js/edit-ops.js';
let bad = 0;
const ok = (name, v) => {
  if (!v) bad++;
  console.log(v ? 'PASS' : 'FAIL', name);
};
const { end } = M;
const med = { a: { id: 'a', kind: 'video', duration: 20 }, m: { id: 'm', kind: 'audio', duration: 200 } };
const media = id => med[id];
const av = (q, tr, s, d, o = {}) => {
  const c = { id: M.uid(), tr: q.tracks[tr].id, s, d, type: 'av', m: 'a', in: 5, name: 'c', p: {}, ...o };
  q.clips.push(c);
  return c;
};
const clash = q => q.tracks.some(t => M.clipsOn(q, t.id).some((c, i, l) => i && c.s < end(l[i - 1])));
const base = () => {
  const q = M.newSeq();
  const v1 = av(q, 0, 0, 100, { link: 'x' }),
    a1 = av(q, 3, 0, 100, { link: 'x' }),
    v2 = av(q, 0, 100, 100, { link: 'y' }),
    a2 = av(q, 3, 100, 100, { link: 'y' });
  return { q, v1, a1, v2, a2 };
};

{
  const { q, v1, v2, a2 } = base();
  q.tracks[3].lock = true;
  const was = JSON.stringify(M.clipsOn(q, q.tracks[3].id));
  M.split(q, new Set(q.clips.map(c => c.id)), 50);
  E.trim(q, v2, 'start', 10, 'trim', media);
  M.rippleDelete(q, new Set([v2.id, a2.id]));
  M.remove(q, new Set([a2.id]));
  M.place(
    q,
    [{ id: 'n', kind: 'audio', s: 20, d: 30, type: 'av', m: 'a', in: 0, p: {} }],
    q.tracks[0].id,
    q.tracks[3].id,
    'overwrite',
  );
  ok('a locked track is never changed', JSON.stringify(M.clipsOn(q, q.tracks[3].id)) === was);
  ok(
    'a clip aimed at a locked track goes to a free one',
    q.clips.some(c => c.id === 'n' && c.tr === q.tracks[4].id),
  );
}
{
  const { q, v1, a1, v2, a2 } = base();
  E.trim(q, a2, 'start', -20, 'roll', media, true); // J cut
  ok('J cut made', a2.s === 80 && end(a1) === 80 && v2.s === 100 && E.syncOffset(q, a2) === 0);
  E.trim(q, v1, 'end', -30, 'ripple', media);
  ok('ripple keeps a J cut in sync', v2.s === 70 && a2.s === 50 && end(a1) === 50 && !E.syncOffset(q, v2) && !clash(q));
  E.trim(q, v2, 'start', 10, 'ripple', media);
  ok('ripple trim at the start keeps sync', v2.s === 70 && !E.syncOffset(q, v2) && !clash(q));
}
{
  const { q, v1, v2 } = base();
  const music = av(q, 4, 0, 160, { m: 'm' }),
    sting = av(q, 4, 160, 20, { m: 'm' }),
    title = av(q, 1, 120, 40, { type: 'title' });
  E.trim(q, v1, 'end', -40, 'ripple', media);
  ok('ripple moves overlays with the picture', title.s === 80 && v2.s === 60 && sting.s === 120);
  ok('a sound that would collide changes track', sting.tr !== music.tr && !clash(q) && music.d === 160);
}
{
  const { q, v1, v2 } = base();
  const music = av(q, 4, 100, 100, { m: 'm' });
  q.tracks[4].nosync = true;
  E.trim(q, v1, 'end', -40, 'ripple', media);
  ok('sync lock off keeps a track still', music.s === 100 && v2.s === 60);
  M.insertGap(q, 10, 30);
  ok('sync lock off: insert leaves it too', music.s === 100 && music.d === 100);
}
{
  const { q, v1, v2 } = base();
  const o = av(q, 1, 20, 20),
    o2 = av(q, 1, 60, 20);
  M.rippleDelete(q, new Set([o.id]));
  ok('ripple deleting an overlay leaves the main track whole', v1.s === 0 && v2.s === 100 && !clash(q) && o2.s === 60);
}
{
  const { q, v1 } = base();
  q.markers.push({ id: 'k', f: 50 });
  q.caps.items = [
    { id: 'c', s: 0.1, e: 0.4, text: 'gone' },
    { id: 'd', s: 1.5, e: 2, text: 'stays' },
  ];
  E.trim(q, v1, 'start', 15, 'ripple', media);
  ok(
    'captions and markers follow a start trim',
    q.markers[0].f === 35 && Math.abs(q.caps.items.find(i => i.text === 'stays').s - 1) < 1e-6,
  );
}
{
  const { q, v1, v2, a2 } = base();
  v2.s = 130;
  a2.s = 130;
  ok('slide stops at the clip before', E.slide(q, v2, -60, media) === -30 && v2.s === 100 && a2.s === 100 && !clash(q));
  ok(
    'slip stops at the end of the media',
    Math.abs(E.slip(q, v1, -1e6, media)) === M.headroom(q, { ...v1, in: 5 }, med.a).right,
  );
  const i = v1.in;
  E.slip(q, v1, 30, media);
  ok('slip right shows earlier media', Math.abs(i - v1.in - 1) < 1e-6);
}
{
  const { q, a2 } = base();
  a2.s += 7;
  ok('out of sync is measured', E.syncOffset(q, a2) === 7);
  ok('moves back', E.resync(q, a2, false, media) && a2.s === 100 && E.syncOffset(q, a2) === 0);
  a2.s += 7;
  ok('slips back', E.resync(q, a2, true, media) && a2.s === 107 && E.syncOffset(q, a2) === 0);
}
{
  const { q, v1 } = base();
  const b = av(q, 1, 0, 200);
  M.cutToAngle(q, 60, 1);
  M.switchAngle(q, 30, 1);
  const on = f =>
    q.tracks.slice(0, 3).findIndex(t => q.clips.some(c => c.tr === t.id && !c.off && c.s <= f && end(c) > f));
  ok('changing one shot leaves the others', on(30) === 1 && on(70) === 1 && on(150) === 1);
  M.switchAngle(q, 70, 0);
  ok('and back', on(30) === 1 && on(70) === 0 && on(150) === 1 && !clash(q) && b.d <= 200);
  v1.marks = [{ id: 'k', t: 5.5 }];
  ok('clip markers follow the source', M.clipMarks(v1, 30)[0]?.[0] === v1.s + 15);
}
// random edits
let seed = 7;
const rnd = n => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
let fails = 0,
  first = '';
for (let run = 0; run < 400; run++) {
  const { q } = base();
  av(q, 1, 30 + rnd(60), 40);
  av(q, 4, rnd(50), 150, { m: 'm' });
  av(q, 4, 210, 40, { m: 'm' });
  if (rnd(3) === 0) q.tracks[4].lock = true;
  if (rnd(3) === 0) q.tracks[1].nosync = true;
  for (let i = 0; i < 12; i++) {
    const c = q.clips[rnd(q.clips.length)];
    if (!c) break;
    const locked = JSON.stringify(q.clips.filter(c => !M.unlocked(q, c))),
      n = rnd(121) - 60,
      op = rnd(9),
      edge = rnd(2) ? 'start' : 'end';
    if (op < 3) E.trim(q, c, edge, n, ['trim', 'ripple', 'roll'][op], media);
    else if (op === 3) E.slip(q, c, n, media);
    else if (op === 4) E.slide(q, c, n, media);
    else if (op === 5) M.rippleDelete(q, M.linked(q, new Set([c.id])));
    else if (op === 6) M.split(q, M.linked(q, new Set([c.id])), c.s + 1 + rnd(Math.max(1, c.d - 1)));
    else if (op === 7) M.setSpeed(q, c, [0.5, 2, 1.5][rnd(3)], true);
    else M.insertGap(q, rnd(200), 20);
    const why = clash(q)
      ? 'overlap'
      : q.clips.some(c => c.d < 1 || c.s < 0 || !Number.isInteger(c.s) || c.in < -1e-6)
        ? 'bad clip'
        : locked !== JSON.stringify(q.clips.filter(c => !M.unlocked(q, c)))
          ? 'locked track changed'
          : q.clips.some(c => c.type === 'av' && c.in + M.srcSpan(c, 30) > med[c.m].duration + 0.05)
            ? 'past the media'
            : q.clips.some(c => op < 7 && E.syncOffset(q, c))
              ? 'lost sync'
              : '';
    if (why) {
      fails++;
      first ||= `run ${run} step ${i} op ${op} ${edge} ${n}: ${why}`;
      break;
    }
  }
}
ok('400 random edit runs keep the sequence sound ' + first + (fails ? ` (${fails})` : ''), !fails);
process.exit(bad ? 1 : 0);
