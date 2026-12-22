// Sound commands: voiceover recording, ducking and lining clips up by sound.
import * as M from './model.js';
import * as MD from './media.js';
import * as AI from './ai.js';
import { dsp } from './audio.js';
import { h, btn, icon, toast, dialog, progress, clock } from './ui.js';
const { end, clamp } = M,
  RATE = MD.RATE;

// first unlocked track of a kind with nothing between frames a and b, or a new one
export function freeTrack(q, kind, a, b, own = new Set(), from = 0) {
  const T = kind === 'audio' ? M.audioTracks(q) : M.videoTracks(q);
  return (
    T.slice(from).find(t => !t.lock && !M.clipsOn(q, t.id).some(c => !own.has(c.id) && c.s < b && end(c) > a)) ||
    M.addTrack(q, kind)
  );
}

export function mount(A, P) {
  const S = A.S;

  // ---- voiceover. The take is placed by the clock the picture plays on, so words land where they were spoken.
  let take = null;
  P.recording = () => !!take;
  P.record = () => (take ? take.stop() : begin());
  async function begin() {
    const t = (take = { stop: () => finish(t) });
    let mic, ctx, tick;
    const bar = h('i'),
      time = h('b', null, '3'),
      hear = h('input', {
        type: 'checkbox',
        checked: localStorage.getItem('latent-hear') === '1' || null,
        onchange: () => {
          localStorage.setItem('latent-hear', hear.checked ? '1' : '0');
          if (!t.done) A.au.quiet(!hear.checked);
        },
      }),
      hud = h(
        'div',
        { class: 'rechud', role: 'status' },
        time,
        h('span', { class: 'lv' }, bar),
        h('label', null, hear, 'Play sound (use headphones)'),
        btn('trash-2', 'Discard this take', () => finish(t, true)),
        h('button', { class: 'go', onclick: () => finish(t) }, icon('square'), 'Stop'),
      );
    t.clean = () => {
      t.done = true;
      clearInterval(tick);
      mic?.getTracks().forEach(x => x.stop());
      ctx?.close();
      hud.remove();
      A.au.quiet(false);
      S.recording = false;
      if (S.playing) A.pause();
      if (t.loop) S.loop = t.loop;
      if (take === t) take = null;
      P.layout();
    };
    try {
      // the browser's call processing pumps and thins a voice, so it stays off
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      take = null;
      return toast(
        e.name === 'NotFoundError'
          ? 'No microphone was found.'
          : 'The microphone is not available. Check that this site is allowed to use it.',
      );
    }
    if (t.done) return mic.getTracks().forEach(x => x.stop());
    const q = A.q,
      E = M.seqEnd(q);
    A.pause();
    t.q = q.id;
    t.at = S.f;
    t.loop = S.loop;
    S.loop = false;
    S.recording = true;
    ctx = new AudioContext();
    const an = ctx.createAnalyser(),
      d = new Float32Array(1024);
    ctx.createMediaStreamSource(mic).connect(an);
    document.body.append(hud);
    P.layout();
    const n0 = performance.now();
    tick = setInterval(() => {
      an.getFloatTimeDomainData(d.length === an.fftSize ? d : d.subarray(0, an.fftSize));
      const pk = d.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
      bar.style.transform = `scaleX(${clamp(1 + (20 * Math.log10(pk || 1e-6)) / 60, 0, 1)})`;
      bar.style.background = pk > 0.97 ? '#ff5a3c' : pk > 0.5 ? '#e0b34a' : '#8fae6b';
      if (t.rec) time.textContent = clock((performance.now() - t.t0) / 1000);
      else time.textContent = Math.max(1, Math.ceil(3 - (performance.now() - n0) / 1000));
    }, 60);
    await new Promise(r => setTimeout(r, 3000));
    if (t.done) return;
    const rec = (t.rec = new MediaRecorder(mic, { audioBitsPerSecond: 192000 })),
      parts = (t.parts = []);
    rec.ondataavailable = e => e.data.size && parts.push(e.data);
    await new Promise((r, no) => {
      rec.onstart = () => {
        t.t0 = performance.now();
        r();
      };
      rec.onerror = no;
      rec.start(1000);
      setTimeout(no, 3000);
    }).catch(() => {
      if (t.done) return;
      t.clean();
      toast('The microphone is not sending any sound. Check that it is connected and try again.');
    });
    if (t.done) return;
    t.lat = mic.getAudioTracks()[0]?.getSettings().latency || 0.01;
    A.au.quiet(!hear.checked);
    if (t.at < E - 1) {
      await A.play();
      // how far into the recording the playhead started to move
      if (S.playing && A.clk) {
        const now = performance.now();
        t.skip = (now - t.t0) / 1000 - ((A.clk.sound ? A.au.time : t.at / q.fps) - t.at / q.fps);
      }
    }
  }
  async function finish(t, drop) {
    if (t.done) return;
    const rec = t.rec;
    if (rec && rec.state !== 'inactive')
      await new Promise(r => {
        rec.onstop = r;
        rec.stop();
      });
    t.clean();
    const q = A.p.seqs.find(s => s.id === t.q);
    if (drop || !rec || !t.parts.length || !q) return q && A.seek(t.at);
    const type = t.parts[0].type || rec.mimeType || 'audio/webm',
      n = A.p.media.filter(m => /^Voiceover \d/.test(m.name)).length + 1,
      [m] = await A.importFiles([
        new File(t.parts, `Voiceover ${n}.${type.includes('mp4') ? 'm4a' : 'webm'}`, { type }),
      ]);
    if (!m) return;
    m.role = 'dialogue';
    m.kind = 'audio';
    const from = clamp((t.skip || 0) + t.lat, 0, Math.max(0, m.duration - 0.1));
    A.edit('Voiceover', () => {
      const cs = M.makeClips(A.p, q, m, t.at, { in: from });
      for (const c of cs) {
        delete c.kind;
        c.tr = freeTrack(q, 'audio', c.s, end(c)).id;
        q.clips.push(c);
      }
      if (A.q === q) S.sel = new Set(cs.map(c => c.id));
    });
    A.seek(t.at);
    P.layout();
    toast('Voiceover added');
  }

  // ---- ducking
  const ready = () => {
    const talk = A.q.clips.some(c => c.role === 'dialogue' && M.track(A.q, c.tr).kind === 'audio' && !c.off),
      mus = AI.duckable(A.q).length;
    if (!talk || !mus)
      toast(
        talk
          ? 'No music here yet. Add some, or set a clip to Music in Sound.'
          : 'No speech here yet. Set the clip with the voice to Dialogue in Sound.',
      );
    return talk && mus;
  };
  const listen = async () => {
    const pr = progress('Listening for speech');
    try {
      return await AI.speechLevels(A.p, A.q);
    } finally {
      pr.close();
    }
  };
  const say = n => (n ? `Music dips ${n} time${n > 1 ? 's' : ''} under speech` : 'No speech was heard over the music.');
  P.duckNow = async () => {
    if (!ready()) return;
    const E = await listen();
    A.edit('Duck music', () => AI.duck(A.q, E, A.q.duck));
  };
  P.duck = async () => {
    if (!ready()) return;
    let E;
    try {
      E = await listen();
    } catch (e) {
      return toast(e.message);
    }
    const q = A.q,
      set = { amt: -14, sens: 50, fade: 0.35, ...q.duck },
      before = A.view(),
      keep = JSON.stringify([q.duck, AI.duckable(q).map(c => c.k?.dk)]),
      note = h('p', { class: 'note', role: 'status' });
    let ok = false;
    const apply = () => {
      note.textContent = say(AI.duck(q, E, set));
      A.shot = null;
      A.tl.draw();
    };
    const row = (l, k, a, z, st, f) => {
      const out = h('output', null, f(set[k]));
      return h(
        'label',
        { class: 'duckrow' },
        h('span', null, l),
        out,
        h('input', {
          type: 'range',
          min: a,
          max: z,
          step: st,
          value: set[k],
          oninput: e => {
            set[k] = +e.target.value;
            out.textContent = f(set[k]);
            apply();
          },
        }),
      );
    };
    const done = () => {
      ok = true;
      d.close();
    };
    const d = dialog(
      'Duck music under speech',
      h(
        'div',
        null,
        note,
        row('Lower music by', 'amt', -36, -3, 1, v => `${-v} dB`),
        row('Sensitivity to speech', 'sens', 0, 100, 1, v => `${v}%`),
        row('Fade', 'fade', 0.05, 1.5, 0.05, v => `${v.toFixed(2)} s`),
      ),
      [
        h(
          'button',
          {
            class: 'b',
            onclick: () => {
              for (const c of AI.duckable(q)) if (c.k) delete c.k.dk;
              delete q.duck;
              A.commit('Remove ducking', before);
              done();
            },
          },
          'Remove ducking',
        ),
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              q.duck = set;
              A.commit('Duck music', before);
              done();
              toast(note.textContent);
            },
          },
          'Apply',
        ),
      ],
      () => {
        if (ok) return;
        const [ds, ks] = JSON.parse(keep);
        if (ds) q.duck = ds;
        AI.duckable(q).forEach((c, i) => {
          if (c.k) delete c.k.dk;
          if (ks[i]) (c.k ??= {}).dk = ks[i];
        });
        A.tl.draw();
      },
    );
    apply();
  };

  // ---- line up clips by sound: a coarse match on loudness, then an exact one on the waveform
  A.syncClips = async () => {
    const q = A.q,
      seen = new Set(),
      cs = A.sel
        .filter(
          c =>
            M.track(q, c.tr).kind === 'audio' && c.type === 'av' && !(c.link && seen.has(c.link)) && seen.add(c.link),
        )
        .sort((a, b) => a.s - b.s);
    if (cs.length < 2) return toast('Select two or more clips with sound to line them up.');
    if (cs.some(c => (c.p?.sp ?? 1) !== 1 || c.k?.sp?.length || c.reverse))
      return toast('Set the clips back to normal speed first, then line them up.');
    const pr = progress('Lining up clips by sound'),
      at = [0],
      bad = [];
    try {
      const pk = [];
      for (const c of cs) {
        const m = A.media(c.m);
        await MD.makePeaks(m, () => {});
        const a = Math.floor(c.in * MD.PPS);
        pk.push(MD.getPeaks(m).d.slice(a, a + Math.ceil((c.d / q.fps) * MD.PPS)));
      }
      for (let i = 1; i < cs.length; i++) {
        const o = (await dsp('xcorr', { a: pk[0], b: pk[i] })).offset / MD.PPS,
          lo = Math.max(0, o),
          hi = Math.min(cs[0].d / q.fps, o + cs[i].d / q.fps),
          len = Math.min(10, hi - lo);
        at.push(o);
        if (len < 0.5) {
          bad.push(i);
          continue;
        }
        // compare where the first clip is loudest inside the shared part
        let best = -1,
          from = lo;
        for (let t = lo; t <= hi - len + 1e-6; t += 0.5) {
          let s = 0;
          for (let k = Math.floor(t * MD.PPS), z = k + len * MD.PPS; k < z; k++) s += pk[0][k] || 0;
          if (s > best) {
            best = s;
            from = t;
          }
        }
        const mono = ([l, r]) => l.map((v, k) => v + r[k]),
          r = await dsp('align', {
            a: mono(await MD.pcm(A.media(cs[0].m), cs[0].in + from, len)),
            b: mono(await MD.pcm(A.media(cs[i].m), cs[i].in + from - o, len)),
            max: 4800,
          });
        if (r.score < 7) bad.push(i);
        at[i] = o + r.lag / RATE;
      }
    } catch (e) {
      pr.close();
      return toast(e.message);
    }
    pr.close();
    if (bad.length === cs.length - 1)
      return toast('These clips do not share enough sound to line up. Nothing was moved.', null, 6000);
    A.edit('Line up by sound', () => {
      const s0 = cs[0].s / q.fps,
        use = cs.map((c, i) => i).filter(i => !bad.includes(i)),
        want = use.map(i => (s0 + at[i]) * q.fps),
        push = Math.max(0, -Math.min(...want.map(Math.round)));
      const sets = use.map(i => [...M.linked(q, new Set([cs[i].id]))].map(id => q.clips.find(x => x.id === id)));
      use.forEach((i, n) => {
        const f = Math.round(want[n]),
          rest = (f - want[n]) / q.fps, // less than half a frame, taken up inside the sound clip
          mv = f + push - cs[i].s;
        for (const o of sets[n]) {
          o.s += mv;
          if (M.track(q, o.tr).kind !== 'audio') continue;
          o.in += rest;
          if (o.in < 0) {
            // nothing recorded that early, so the clip starts one frame later
            o.in += 1 / q.fps;
            o.s++;
            o.d--;
          }
        }
      });
      use.forEach((i, n) => {
        if (!n) return;
        for (const o of sets[n]) {
          const own = new Set([o.id]),
            t = M.track(q, o.tr);
          if (t.lock || M.clipsOn(q, t.id).some(c => c !== o && c.s < end(o) && end(c) > o.s))
            o.tr = freeTrack(q, t.kind, o.s, end(o), own).id;
        }
      });
    });
    const no = bad.map(i => cs[i].name).join(', ');
    toast(no ? `Lined up, except ${no}: its sound did not match.` : 'Clips lined up by sound.', null, no ? 7000 : 4200);
  };
}
