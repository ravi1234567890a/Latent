// The sound studio: effect chains on clips, tracks, buses and the mix, the mixing console, loudness meters, separate
// levels for the parts of a recording, and the assistant that balances a mix. The sound itself is made in dsp.worker.js.
import { h, icon, btn, menu, dialog, progress, toast, select, field, check, ask, mobile } from './ui.js';
import * as M from './model.js';
import * as AI from './ai.js';

const { SND, sndDef, uid } = M;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  toDb = a => 20 * Math.log10(a || 1e-9),
  show = d => (d > -60 ? d.toFixed(1) : '-∞');

const PRESETS = {
  eq: {
    'Clear voice': { c1: 1, f1: 85, g3: -3, f3: 320, g5: 3, f5: 4200, g6: 2.5, f6: 10000 },
    'Warm voice': { c1: 1, f1: 70, g2: 2.5, f2: 160, g5: -2, f5: 3500 },
    'Less mud': { g3: -5, f3: 300, q3: 1.2 },
    Brighter: { g6: 5, f6: 7500 },
    'More bass': { g2: 5, f2: 100 },
    Telephone: { c1: 1, f1: 420, c7: 1, f7: 3200, g4: 6, f4: 1600 },
    'Room for a voice': { g4: -4, f4: 2200, q4: 0.7 },
  },
  ess: {
    Gentle: { amt: 35, range: 6 },
    Strong: { amt: 75, range: 15 },
    'Lower voice': { freq: 4300 },
    'Higher voice': { freq: 6800 },
  },
  comp: {
    Voice: { th: -24, ratio: 3, gain: 5, att: 6, rel: 120 },
    Gentle: { th: -20, ratio: 1.8, gain: 2, att: 20, rel: 250 },
    'Hold the mix together': { th: -14, ratio: 2, gain: 1.5, att: 30, rel: 300, knee: 12 },
    'Punchy drums': { th: -20, ratio: 5, gain: 5, att: 25, rel: 80, knee: 3 },
    'Very even': { th: -34, ratio: 8, gain: 12, att: 2, rel: 90 },
  },
  gate: { Gentle: { th: -50, range: 12 }, Tight: { th: -38, range: 50, hold: 40, rel: 80 } },
  lim: {
    'Online video': { gain: 3, ceil: -1 },
    Broadcast: { gain: 0, ceil: -2 },
    Loud: { gain: 8, ceil: -1, rel: 60 },
  },
  verb: {
    'Small room': { mix: 18, decay: 0.5, size: 15, pre: 3 },
    'Studio plate': { mix: 25, decay: 1.4, size: 35, pre: 20, damp: 25 },
    Hall: { mix: 32, decay: 2.6, size: 75, pre: 30, damp: 50 },
    Cathedral: { mix: 45, decay: 6, size: 100, pre: 50, damp: 60 },
  },
  delay: {
    Slapback: { time: 110, fb: 8, mix: 35 },
    Echo: { time: 420, fb: 45, mix: 30 },
    'Side to side': { time: 300, fb: 50, mix: 35, ping: 1 },
    'Dark echo': { time: 550, fb: 60, tone: 1500 },
  },
  wide: { Wider: { width: 140 }, 'Very wide': { width: 185 }, Narrow: { width: 50 }, Mono: { width: 0 } },
  warm: { Tape: { drive: 18 }, Tube: { drive: 38 }, Crunch: { drive: 80, mix: 70 } },
};
const P0 = (t, n, more) => [t, { ...PRESETS[t][n], ...more }];
const CHAINS = {
  'Podcast voice': [
    ['gate', { th: -52, range: 14 }],
    P0('eq', 'Clear voice'),
    ['ess', {}],
    P0('comp', 'Voice'),
    ['lim', {}],
  ],
  'Film dialogue': [['eq', { c1: 1, f1: 80, g3: -2, f3: 300, g5: 2 }], P0('ess', 'Gentle'), P0('comp', 'Gentle')],
  'Singing voice': [
    ['eq', { c1: 1, f1: 95, g3: -2.5, f3: 350, g6: 3, f6: 10000 }],
    ['ess', {}],
    P0('comp', 'Voice', { ratio: 4 }),
    P0('verb', 'Studio plate'),
  ],
  'Music behind a voice': [P0('eq', 'Room for a voice'), P0('comp', 'Gentle')],
  'Finish the mix': [
    ['eq', { c1: 1, f1: 28, g6: 1.5, f6: 10000 }],
    P0('comp', 'Hold the mix together'),
    P0('lim', 'Online video', { gain: 1 }),
  ],
  Telephone: [P0('eq', 'Telephone'), P0('comp', 'Very even'), ['warm', { drive: 45 }]],
  'Next room': [['eq', { c7: 1, f7: 600, g2: 3 }], P0('verb', 'Small room')],
};
const BANDS = [
  ['Low cut', 1, 'highpass'],
  ['Low shelf', 2, 'lowshelf'],
  ['Band 1', 3, 'peaking'],
  ['Band 2', 4, 'peaking'],
  ['Band 3', 5, 'peaking'],
  ['High shelf', 6, 'highshelf'],
  ['High cut', 7, 'lowpass'],
];
const HUE = ['#8e8e93', '#d9a03f', '#d9c03f', '#7fc36b', '#4bb3b0', '#6f9fe0', '#8e8e93'];
export const TARGETS = [
  [-14, 'Online video, -14'],
  [-16, 'Podcast, -16'],
  [-23, 'Broadcast in Europe, -23'],
  [-24, 'Broadcast in the US, -24'],
  [-27, 'Film streaming, -27'],
];

// ---------------------------------------------------------------- equalizer curve
let ctx, filters;
const N = 160,
  FR = Float32Array.from({ length: N }, (_, i) => 20 * 1000 ** (i / (N - 1)));
const xOf = (f, w) => (Math.log(f / 20) / Math.log(1000)) * w;
export function curveOf(p) {
  ctx ??= new OfflineAudioContext(1, 1, 48000);
  filters ??= BANDS.map(([, , t]) => Object.assign(ctx.createBiquadFilter(), { type: t }));
  const out = new Float32Array(N).fill(p.out || 0),
    mag = new Float32Array(N),
    ph = new Float32Array(N);
  BANDS.forEach(([, k, t], i) => {
    const cut = t.endsWith('pass');
    if (cut ? !p['c' + k] : !p['g' + k]) return;
    const b = filters[i];
    b.frequency.value = p['f' + k];
    b.gain.value = p['g' + k] || 0;
    b.Q.value = cut ? -3.01 : p['q' + k] || 1;
    b.getFrequencyResponse(FR, mag, ph);
    for (let j = 0; j < N; j++) out[j] += toDb(mag[j]);
  });
  return out;
}
function fit(c, high) {
  const d = devicePixelRatio || 1,
    w = c.clientWidth || 200,
    H = c.clientHeight || high;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(H * d)) {
    c.width = Math.round(w * d);
    c.height = Math.round(H * d);
  }
  const x = c.getContext('2d');
  x.setTransform(d, 0, 0, d, 0, 0);
  x.clearRect(0, 0, w, H);
  return [x, w, H];
}
function trace(x, w, H, p, span, color, fill) {
  const y = d => H / 2 - (d / span) * (H / 2),
    r = curveOf(p);
  x.beginPath();
  r.forEach((d, i) => x.lineTo((i / (N - 1)) * w, clamp(y(d), -4, H + 4)));
  x.strokeStyle = color;
  x.lineWidth = 1.75;
  x.stroke();
  if (!fill) return;
  x.lineTo(w, H / 2);
  x.lineTo(0, H / 2);
  x.fillStyle = fill;
  x.fill();
}

export function mount(A, P, kit) {
  const V = P.views,
    S = A.S,
    { slider, section, param, kindSel } = kit;
  // ---------- what the effects are on: the selected clip, a track, a bus or the whole mix
  const buses = () => A.q.buses || [];
  const host = () => {
    const k = S.snd ?? 'clip';
    if (k === 'master') return { k, name: 'Main', o: (A.q.master ??= { vol: 0 }) };
    if (k === 'clip') return A.aclip ? { k, name: A.aclip.name, o: A.aclip } : null;
    const o = A.q.tracks.find(t => t.id === k) || buses().find(b => b.id === k);
    if (o) return { k, name: o.name, o };
    S.snd = 'clip';
    return host();
  };
  const find = id => host()?.o.snd?.find(e => e.id === id);
  const make = (type, p = {}) => ({ id: uid(), type, p: { ...p } });
  const change = (label, f) => {
    const t = host();
    if (t) A.edit(label, () => f((t.o.snd ??= []), t.o));
  };
  A.rack = (k, type) => {
    S.snd = k;
    if (type) V.fxo = host()?.o.snd?.find(e => e.type === type)?.id ?? V.fxo;
    if (mobile()) return P.ph.open('rack');
    S.itab = 'sound';
    P.right();
  };

  // ---------- equalizer
  const eqBox = id => {
    const get = k => find(id)?.p[k] ?? DEF[k],
      DEF = sndDef('eq'),
      all = () => ({ ...DEF, ...find(id)?.p }),
      SPAN = 20,
      cv = h('canvas', {
        class: 'eqg',
        role: 'img',
        'aria-label': 'Equalizer curve. The sliders below change the same bands.',
      }),
      box = h('div', { class: 'eqb' });
    let sel = V.eqb ?? 3,
      before = null;
    const put = o => {
      before ??= A.view();
      Object.assign(find(id).p, o);
      A.live();
      draw();
    };
    const done = () => {
      if (!before) return;
      const b = before;
      before = null;
      A.commit('Equalizer', b);
    };
    const bins = new Float32Array(2048);
    const draw = () => {
      if (!find(id)) return;
      const [x, w, H] = fit(cv, 170),
        p = all(),
        y = d => H / 2 - (d / SPAN) * (H / 2);
      x.font = '10px Geist, sans-serif';
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
        x.fillStyle = '#ffffff0d';
        x.fillRect(xOf(f, w), 0, 1, H);
        x.fillStyle = '#ffffff70';
        if (f !== 50 && f !== 500 && f !== 5000) x.fillText(f >= 1000 ? f / 1000 + 'k' : f, xOf(f, w) + 3, H - 4);
      }
      for (const d of [-12, 0, 12]) {
        x.fillStyle = d ? '#ffffff0d' : '#ffffff26';
        x.fillRect(0, y(d), w, 1);
        x.fillStyle = '#ffffff70';
        x.fillText((d > 0 ? '+' : '') + d, 4, y(d) - 3);
      }
      // what is playing, behind the curve
      const an = S.playing && A.au.mix?.tap?.(host().k === 'clip' ? host().o.tr : host().k);
      if (an) {
        an.getFloatFrequencyData(bins);
        x.beginPath();
        x.moveTo(0, H);
        for (let i = 0; i < w; i += 2) {
          const a = Math.max(1, Math.floor((20 * 1000 ** (i / w) * 4096) / 48000)),
            z = Math.max(a + 1, Math.floor((20 * 1000 ** ((i + 2) / w) * 4096) / 48000));
          let m = -120;
          for (let j = a; j < z && j < 2048; j++) m = Math.max(m, bins[j]);
          x.lineTo(i, H - clamp((m + 95) / 80, 0, 1) * H);
        }
        x.lineTo(w, H);
        x.fillStyle = '#ffffff1c';
        x.fill();
      }
      trace(x, w, H, p, SPAN, '#ededee', '#ffffff17');
      BANDS.forEach(([, k], i) => {
        const cut = i === 0 || i === 6,
          on = cut ? p['c' + k] : p['g' + k];
        x.beginPath();
        x.arc(xOf(p['f' + k], w), clamp(y(cut ? 0 : p['g' + k]), 8, H - 8), i === sel ? 8 : 6, 0, 7);
        x.fillStyle = on ? HUE[i] : '#242425';
        x.fill();
        x.strokeStyle = i === sel ? '#fff' : HUE[i];
        x.lineWidth = i === sel ? 2 : 1.5;
        x.stroke();
      });
    };
    const at = e => {
      const r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top, r.width, r.height];
    };
    cv.onpointerdown = e => {
      const [px, py, w, H] = at(e),
        p = all();
      let best = 34;
      BANDS.forEach(([, k], i) => {
        const cut = i === 0 || i === 6,
          d = Math.hypot(xOf(p['f' + k], w) - px, H / 2 - ((cut ? 0 : p['g' + k]) / SPAN) * (H / 2) - py);
        if (d < best) {
          best = d;
          sel = i;
        }
      });
      if (best === 34) return;
      V.eqb = sel;
      cv.setPointerCapture(e.pointerId);
      const [, k] = BANDS[sel],
        cut = sel === 0 || sel === 6,
        [, , , lo, hi] = [0, 0, 0, ...SND.eq.p.find(a => a[0] === 'f' + k).slice(2, 4)],
        dx = xOf(p['f' + k], w) - px,
        dy = cut ? 0 : H / 2 - (p['g' + k] / SPAN) * (H / 2) - py;
      let moved = false;
      cv.onpointermove = m => {
        const [mx, my] = at(m);
        if (!moved && Math.hypot(mx - px, my - py) < 3) return;
        moved = true;
        const g = ((H / 2 - my - dy) / (H / 2)) * SPAN,
          o = { ['f' + k]: Math.round(clamp(20 * 1000 ** ((mx + dx) / w), lo, hi)) };
        if (cut) o['c' + k] = 1;
        else o['g' + k] = Math.abs(g) < 0.4 ? 0 : Math.round(clamp(g, -SPAN, SPAN) * 10) / 10;
        put(o);
      };
      cv.onpointerup = cv.onpointercancel = () => {
        cv.onpointermove = cv.onpointerup = cv.onpointercancel = null;
        if (moved) done();
        else bands();
      };
      draw();
    };
    cv.ondblclick = () => {
      const k = BANDS[sel][1];
      put(sel === 0 || sel === 6 ? { ['c' + k]: 0 } : { ['g' + k]: 0 });
      done();
    };
    cv.onwheel = e => {
      const k = BANDS[sel][1];
      if (!('q' + k in DEF)) return;
      e.preventDefault();
      put({ ['q' + k]: Math.round(clamp(get('q' + k) * (e.deltaY > 0 ? 0.88 : 1.14), 0.2, 12) * 10) / 10 });
      clearTimeout(cv.t);
      cv.t = setTimeout(done, 500);
    };
    const bands = () => {
      const k = BANDS[sel][1];
      box.replaceChildren(
        h(
          'div',
          { class: 'seg', role: 'group', 'aria-label': 'Band' },
          BANDS.map(([n], i) =>
            h(
              'button',
              {
                'aria-pressed': String(i === sel),
                'aria-label': n,
                title: n,
                onclick: () => {
                  V.eqb = sel = i;
                  bands();
                },
              },
              ['Cut', 'Low', '1', '2', '3', 'High', 'Cut'][i],
            ),
          ),
        ),
        ...knobs(id, 'eq', a => +a[0].slice(1) === k || a[0] === 'out', draw),
      );
      draw();
    };
    bands();
    cv.draw = draw;
    requestAnimationFrame(draw);
    return [cv, box];
  };

  // ---------- compressor curve
  const compBox = id => {
    const cv = h('canvas', { class: 'cmg', role: 'img', 'aria-label': 'How loud goes in and how loud comes out' });
    cv.draw = () => {
      const e = find(id);
      if (!e) return;
      const [x, w, H] = fit(cv, 110),
        p = { ...sndDef('comp'), ...e.p },
        X = d => ((d + 60) / 60) * w,
        Y = d => H - ((d + 60) / 66) * H,
        gr = A.au.mix?.gr?.(host().k === 'clip' ? host().o.id : host().k, id) || 0;
      x.fillStyle = '#ffffff0d';
      for (const d of [-48, -36, -24, -12]) {
        x.fillRect(X(d), 0, 1, H);
        x.fillRect(0, Y(d), w, 1);
      }
      x.fillStyle = '#ff5a3c55';
      x.fillRect(X(p.th), 0, 1, H);
      x.beginPath();
      for (let d = -60; d <= 0; d += 0.5) {
        const o = d - p.th,
          k = 1 - 1 / p.ratio,
          r = 2 * o <= -p.knee ? 0 : 2 * o < p.knee ? ((o + p.knee / 2) ** 2 / (2 * p.knee)) * k : o * k;
        x.lineTo(X(d), Y(d - r + p.gain));
      }
      x.strokeStyle = '#ededee';
      x.lineWidth = 1.75;
      x.stroke();
      x.fillStyle = '#ff5a3c';
      x.fillRect(w - 6, 0, 6, (Math.min(24, gr) / 24) * H);
    };
    requestAnimationFrame(cv.draw);
    return cv;
  };

  const knobs = (id, type, only, after) =>
    SND[type].p
      .filter(a => !only || only(a))
      .map(([k, l, a, z, st, def, o = {}]) =>
        a === 0 && z === 1
          ? check(l, !!(find(id)?.p[k] ?? def), v =>
              A.edit(SND[type].name, () => {
                find(id).p[k] = +v;
              }),
            )
          : slider(
              l + (o.unit && o.unit !== ':1' ? ' ' + o.unit : ''),
              () => find(id)?.p[k] ?? def,
              v => {
                find(id).p[k] = v;
                after?.();
              },
              a,
              z,
              st,
              def,
              { log: o.log },
            ),
      );
  const card = (e, i, n) => {
    const s = SND[e.type],
      open = V.fxo === e.id,
      bar = h('i'),
      toggle = () => {
        V.fxo = open ? null : e.id;
        P.right();
      };
    return h(
      'div',
      { class: 'fxc' + (open ? ' open' : '') + (e.off ? ' off' : ''), 'data-fx': e.id },
      h(
        'div',
        { class: 'fxh' },
        btn(
          e.off ? 'circle' : 'circle-dot',
          (e.off ? 'Turn on ' : 'Turn off ') + s.name,
          () => change(e.off ? 'Turn on effect' : 'Turn off effect', l => (l[i].off = !l[i].off)),
          { class: 'pw', pressed: !e.off },
        ),
        h('button', { class: 'fxn', 'aria-expanded': String(open), onclick: toggle }, s.name),
        ['comp', 'gate', 'ess', 'lim'].includes(e.type) &&
          h('span', { class: 'gr', title: 'How much it turns down now', 'data-gr': e.id }, bar),
        btn('ellipsis', s.name + ' options', x => {
          const r = x.currentTarget.getBoundingClientRect();
          menu(
            r.right - 180,
            r.bottom + 4,
            [
              i > 0 && ['Move up', () => change('Move effect', l => l.splice(i - 1, 0, l.splice(i, 1)[0]))],
              i < n - 1 && ['Move down', () => change('Move effect', l => l.splice(i + 1, 0, l.splice(i, 1)[0]))],
              ['Duplicate', () => change('Duplicate effect', l => l.splice(i + 1, 0, make(e.type, e.p)))],
              ['Reset', () => change('Reset effect', l => (l[i].p = {}))],
              '-',
              ['Remove', () => change('Remove effect', l => l.splice(i, 1))],
            ].filter(Boolean),
          );
        }),
      ),
      open &&
        h(
          'div',
          { class: 'fxb' },
          e.type === 'eq' ? eqBox(e.id) : [e.type === 'comp' && compBox(e.id), ...knobs(e.id, e.type)],
          h(
            'div',
            { class: 'chips' },
            Object.keys(PRESETS[e.type]).map(k =>
              h('button', { onclick: () => change(s.name + ': ' + k, l => (l[i].p = { ...PRESETS[e.type][k] })) }, k),
            ),
          ),
        ),
    );
  };
  const addFx = e => {
    const r = e.currentTarget.getBoundingClientRect();
    menu(r.left, r.bottom + 4, [
      ...Object.entries(SND).map(([k, s]) => [
        s.name,
        () =>
          change('Add ' + s.name.toLowerCase(), l => {
            const x = make(k);
            // a limiter belongs at the end, so other effects go in front of it
            const at = k !== 'lim' && l.at(-1)?.type === 'lim' ? l.length - 1 : l.length;
            l.splice(at, 0, x);
            V.fxo = x.id;
          }),
      ]),
    ]);
  };
  const addChain = e => {
    const r = e.currentTarget.getBoundingClientRect(),
      own = A.p.chains || [];
    const put = (n, list) =>
      change(n, (l, o) => {
        o.snd = list.map(([t, p]) => make(t, p));
        V.fxo = null;
      });
    menu(
      r.left,
      r.bottom + 4,
      [
        ...Object.entries(CHAINS).map(([n, l]) => [n, () => put(n, l)]),
        own.length && '-',
        ...own.map(c => [c.name, () => put(c.name, c.list)]),
        host()?.o.snd?.length && '-',
        host()?.o.snd?.length && [
          'Save this chain…',
          async () => {
            const n = await ask('Save effect chain', host().name, 'Name');
            if (n)
              A.edit('Save effect chain', () =>
                (A.p.chains ??= []).push({ name: n, list: host().o.snd.map(x => [x.type, { ...x.p }]) }),
              );
          },
        ],
      ].filter(Boolean),
    );
  };
  const rack = () => {
    const t = host(),
      opts = [
        ['clip', 'Clip' + (A.aclip ? ': ' + A.aclip.name : '')],
        ...M.audioTracks(A.q).map(x => [x.id, 'Track ' + x.name]),
        ...buses().map(x => [x.id, x.name]),
        ['master', 'Main, the whole mix'],
      ],
      l = t?.o.snd || [];
    return [
      field(
        'Effects on',
        select(
          opts,
          S.snd ?? 'clip',
          v => {
            S.snd = v;
            P.right();
          },
          { 'aria-label': 'Effects on' },
        ),
      ),
      t
        ? [
            l.length
              ? h(
                  'div',
                  { class: 'rack' },
                  l.map((e, i) => SND[e.type] && card(e, i, l.length)),
                )
              : h('p', { class: 'note' }, 'No effects here yet. Add one, or start from a ready-made chain.'),
            h(
              'div',
              { class: 'bar' },
              h('button', { class: 'b', onclick: addFx }, icon('plus'), 'Add effect'),
              h('button', { class: 'b', onclick: addChain }, icon('layers'), 'Chains'),
              l.length > 0 &&
                btn(
                  t.o.sndOff ? 'volume-x' : 'ear',
                  t.o.sndOff ? 'Turn the chain back on' : 'Listen without the chain',
                  () => A.edit('Compare effects', () => (t.o.sndOff = !t.o.sndOff)),
                  { class: 'b', pressed: t.o.sndOff },
                ),
              t.k === 'clip' &&
                l.length > 0 &&
                h(
                  'button',
                  {
                    class: 'b',
                    onclick: () => {
                      const all = A.q.clips.filter(c => c.tr === t.o.tr && c.id !== t.o.id);
                      A.edit('Copy effects to the track', () => {
                        for (const c of all) c.snd = l.map(e => ({ ...make(e.type, e.p), off: e.off }));
                      });
                      toast(
                        all.length
                          ? `Copied to ${all.length} more clips on this track`
                          : 'No other clip is on this track.',
                      );
                    },
                  },
                  'Copy to the whole track',
                ),
            ),
          ]
        : h('p', { class: 'note' }, 'Select a clip with sound, or choose a track or the main mix above.'),
    ];
  };

  // choosing a clip brings the effects panel back to that clip
  const choose = A.select;
  A.select = function (ids) {
    S.snd = 'clip';
    choose.call(this, ids);
  };

  // ---------- parts of a recording, and pitch
  const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const parts = c => {
    const p = (k, l, a = -40, z = 12, s = 0.5) => param(c, k, l, a, z, s, { key: false }),
      all = (label, f) =>
        A.edit(label, () => {
          for (const x of kindSel(true)) f(x);
        });
    return [
      h('h4', null, 'Voice and background'),
      p('sepV', 'Voice dB'),
      p('sepB', 'Background dB'),
      h('h4', null, 'Parts of the music'),
      p('stV', 'Vocals dB'),
      p('stD', 'Drums dB'),
      p('stB', 'Bass dB'),
      p('stO', 'Other dB'),
      h(
        'p',
        { class: 'note' },
        'Splits a song by its frequencies and by what sits in the center. It works best on stereo music, and some sound can leak between parts.',
      ),
      h('h4', null, 'Pitch'),
      p('pit', 'Semitones', -12, 12, 0.1),
      p('tune', 'Pitch correction', 0, 100, 1),
      field(
        'In the key of',
        select(
          NOTES.map((n, i) => [i, n]),
          c.key ?? 0,
          v => all('Key', x => (x.key = +v)),
          { 'aria-label': 'Key' },
        ),
        select(
          [
            ['chrom', 'Any note'],
            ['major', 'Major'],
            ['minor', 'Minor'],
          ],
          c.scale || 'chrom',
          v => all('Scale', x => (x.scale = v)),
          { 'aria-label': 'Scale' },
        ),
      ),
    ];
  };
  const sound = V.sound;
  V.sound = b => {
    sound(b);
    const secs = [section('rack', 'Effects', rack(), null, true)];
    if (A.aclip) secs.push(section('parts', 'Separate and tune', parts(A.aclip), null, false));
    const before = [...b.children].find(e => /c-(voice|mix)/.test(e.dataset?.k || ''));
    before ? before.before(...secs) : b.append(...secs);
  };

  // ---------- the console
  const strip = (t, kind, k) => {
    const name = kind === 'main' ? 'Main' : t.name;
    let bf;
    const live = f => e => {
        bf ??= A.view();
        f(e);
        A.live();
      },
      end = l => () => {
        const b = bf || A.view();
        bf = null;
        A.commit(name + ' ' + l, b);
      };
    const num = h('input', {
        type: 'number',
        value: t.vol || 0,
        step: 0.5,
        'aria-label': name + ' volume in dB',
        onchange: () =>
          A.edit(name + ' volume', () => (t.vol = clamp(+num.value || 0, -60, kind === 'main' ? 24 : 12))),
      }),
      fader = h('input', {
        type: 'range',
        min: -60,
        max: 12,
        step: 0.5,
        value: t.vol || 0,
        'aria-label': name + ' volume',
        title: 'Double-click for 0 dB',
        oninput: live(() => {
          t.vol = Math.abs(fader.value) < 0.8 ? 0 : +fader.value;
          num.value = t.vol;
        }),
        onchange: end('volume'),
        ondblclick: () => A.edit(name + ' volume', () => (t.vol = 0)),
      }),
      snd = t.snd || [],
      eq = snd.find(e => e.type === 'eq'),
      cv = h('canvas');
    const pick = type => A.rack(k, type);
    requestAnimationFrame(() => {
      if (!cv.clientWidth) return;
      const [x, w, H] = fit(cv, 30);
      x.fillStyle = '#ffffff1f';
      x.fillRect(0, H / 2, w, 1);
      if (eq && !eq.off) trace(x, w, H, { ...sndDef('eq'), ...eq.p }, 18, '#ededee', '#ffffff17');
    });
    return h(
      'div',
      { class: 'ch ' + kind + ((S.snd ?? 'clip') === k ? ' on' : '') },
      h(
        'button',
        {
          class: 'nm',
          title: 'Effects and tone of ' + name,
          'aria-pressed': String(kind === 'track' ? V.tt === k : S.snd === k),
          onclick: () => {
            V.tt = kind === 'track' && V.tt !== k ? k : null;
            S.snd = k;
            if (!mobile()) S.itab = 'sound';
            P.update();
          },
        },
        name,
      ),
      h(
        'button',
        {
          class: 'eqm',
          'aria-label': 'Equalizer of ' + name,
          onclick: () => {
            if (!eq) A.edit('Add equalizer', () => (t.snd ??= []).unshift(make('eq')));
            pick('eq');
          },
        },
        cv,
      ),
      h(
        'div',
        { class: 'slots' },
        snd
          .filter(e => e.type !== 'eq' && SND[e.type])
          .slice(0, 2)
          .map(e =>
            h(
              'button',
              { class: e.off ? 'off' : '', title: SND[e.type].name, onclick: () => pick(e.type) },
              SND[e.type].name,
            ),
          ),
        h('button', { class: 'add', 'aria-label': 'Add an effect to ' + name, onclick: () => pick() }, icon('plus')),
      ),
      kind === 'main'
        ? h('div', { class: 'pn' })
        : h('input', {
            class: 'pn',
            type: 'range',
            min: -100,
            max: 100,
            value: t.pan || 0,
            'aria-label': name + ' pan',
            title: 'Pan. Double-click for the center.',
            oninput: live(e => (t.pan = Math.abs(e.target.value) < 6 ? 0 : +e.target.value)),
            onchange: end('pan'),
            ondblclick: () => A.edit(name + ' pan', () => (t.pan = 0)),
          }),
      h('output', { 'data-pk': k, 'aria-label': name + ' peak in dB' }, '-∞'),
      h('div', { class: 'fd' }, fader, h('canvas', { 'data-vu': k })),
      num,
      kind === 'main'
        ? h('div', { class: 'ms' })
        : h(
            'div',
            { class: 'ms' },
            h(
              'button',
              {
                class: t.mute ? 'on' : '',
                'aria-pressed': String(!!t.mute),
                'aria-label': 'Mute ' + name,
                onclick: () => A.edit('Mute', () => (t.mute = !t.mute)),
              },
              'M',
            ),
            kind === 'track' &&
              h(
                'button',
                {
                  class: t.solo ? 'on so' : '',
                  'aria-pressed': String(!!t.solo),
                  'aria-label': 'Solo ' + name,
                  onclick: () => A.edit('Solo', () => (t.solo = !t.solo)),
                },
                'S',
              ),
            kind === 'bus' &&
              btn('ellipsis', name + ' options', e => {
                const r = e.currentTarget.getBoundingClientRect();
                menu(r.left, r.top, [
                  [
                    'Rename…',
                    async () => {
                      const n = await ask('Rename bus', name);
                      if (n) A.edit('Rename bus', () => (t.name = n));
                    },
                  ],
                  [
                    'Delete',
                    () =>
                      A.edit('Delete bus', () => {
                        A.q.buses = buses().filter(x => x.id !== t.id);
                        for (const x of A.q.tracks) if (x.out === t.id) delete x.out;
                      }),
                  ],
                ]);
              }),
          ),
      kind === 'track'
        ? select(
            [['', 'Main'], ...buses().map(x => [x.id, x.name]), ['new', 'New bus…']],
            t.out || '',
            v =>
              A.edit('Send track to', () => {
                if (v === 'new') v = newBus().id;
                if (v) t.out = v;
                else delete t.out;
              }),
            { 'aria-label': name + ' goes to', title: 'Where this track goes' },
          )
        : h('span', { class: 'to' }, kind === 'bus' ? 'To Main' : 'Output'),
    );
  };
  const newBus = () => {
    const l = (A.q.buses ??= []),
      b = { id: uid(), name: 'Bus ' + (l.length + 1), vol: 0, pan: 0 };
    l.push(b);
    return b;
  };
  P.strips = () => {
    const box = h(
      'div',
      { class: 'strip', tabindex: 0, role: 'group', 'aria-label': 'Mixer', onscroll: () => (V.mx = box.scrollLeft) },
      M.audioTracks(A.q).map(t => strip(t, 'track', t.id)),
      buses().map(b => strip(b, 'bus', b.id)),
      strip((A.q.master ??= { vol: 0 }), 'main', 'master'),
    );
    requestAnimationFrame(() => (box.scrollLeft = V.mx || 0));
    return box;
  };
  const goal = () => A.q.goal ?? -14;
  P.loudBox = () =>
    h(
      'div',
      { class: 'lufs', 'aria-label': 'Loudness' },
      [
        ['i', 'Whole', 'LUFS since you pressed play'],
        ['s', 'Short', 'LUFS over 3 seconds'],
        ['m', 'Now', 'LUFS over 0.4 seconds'],
        ['tp', 'True peak', 'dB, the highest since you pressed play'],
        ['range', 'Range', 'LU between the quiet and the loud parts'],
      ].map(([k, l, t]) => h('div', { title: t, class: 'l-' + k }, h('span', null, l), h('b', { 'data-l': k }, '-'))),
      h('canvas', { 'data-lh': 1, 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'cor', title: 'Left means the sides cancel out in mono, right means they add up' },
        h('span', null, 'Mono fit'),
        h('i', null, h('b')),
      ),
      select(TARGETS, goal(), v => A.edit('Loudness target', () => (A.q.goal = +v)), {
        'aria-label': 'Loudness target',
      }),
    );
  P.mixBar = () =>
    h(
      'div',
      { class: 'bar' },
      h('button', { class: 'b', onclick: () => P.autoMix() }, icon('sparkles'), 'Balance the mix'),
      h('button', { class: 'b', onclick: () => P.measure() }, 'Measure loudness'),
      h('button', { class: 'b', onclick: () => A.edit('Add bus', newBus) }, 'Add bus'),
      h('button', { class: 'b', onclick: () => A.edit('Add track', () => M.addTrack(A.q, 'audio')) }, 'Add track'),
      h('button', { class: 'b', onclick: () => P.record() }, icon('mic'), 'Voiceover'),
    );
  V.left.mixer = b => {
    b.classList.add('console');
    b.append(h('div', { class: 'desk' }, P.strips(), P.loudBox()), P.mixBar());
  };

  // ---------- meters
  const hold = {},
    past = [];
  P.meters = L => {
    if (L && !hold.on) {
      for (const k in hold) delete hold[k];
      past.length = 0;
    }
    hold.on = !!L;
    for (const c of document.querySelectorAll('canvas[data-vu]')) {
      if (!c.offsetParent) continue;
      const k = c.dataset.vu,
        [x, w, H] = fit(c, 120),
        v = (L && (k === 'master' ? L.master : L.tracks[k])) || [0, 0],
        top = (hold['p' + k] = Math.max(hold['p' + k] || 0, ...v)),
        bw = (w - 2) / 2,
        Y = a => H - clamp(1 + toDb(a) / 60, 0, 1) * H;
      v.forEach((a, i) => {
        const s = (hold[k + i] = Math.max(a, (hold[k + i] || 0) * 0.9)),
          y = Y(s);
        x.fillStyle = '#111112';
        x.fillRect(i * (bw + 2), 0, bw, H);
        for (const [lo, hi, col] of [
          [-60, -18, '#5f9d62'],
          [-18, -6, '#d9b445'],
          [-6, 0, '#ff5a3c'],
        ]) {
          const a0 = H - (1 + lo / 60) * H,
            z0 = Math.max(y, H - (1 + hi / 60) * H);
          if (z0 < a0) {
            x.fillStyle = col;
            x.fillRect(i * (bw + 2), z0, bw, a0 - z0);
          }
        }
      });
      x.fillStyle = '#00000066';
      for (let d = 6; d < 60; d += 6) x.fillRect(0, (d / 60) * H, w, 1);
      if (top > 0.001) {
        x.fillStyle = '#ededee';
        x.fillRect(0, clamp(Y(top), 0, H - 1.5), w, 1.5);
      }
      const o = c.closest('.ch')?.querySelector('[data-pk]');
      if (o) {
        o.textContent = show(toDb(top));
        o.classList.toggle('hot', toDb(top) > -0.3);
      }
    }
    const R = L?.loud;
    if (R && R !== hold.r) {
      hold.r = R;
      past.push(R.s);
      if (past.length > 300) past.shift();
    }
    for (const b of document.querySelectorAll('.lufs')) {
      if (!b.offsetParent || !hold.r) continue;
      const r = hold.r;
      for (const e of b.querySelectorAll('[data-l]')) {
        const v = r[e.dataset.l];
        e.textContent = v > -70 ? v.toFixed(1) : '-';
      }
      b.querySelector('.l-i').dataset.near =
        r.i > -70 ? (Math.abs(r.i - goal()) <= 1 ? 'yes' : r.i > goal() ? 'over' : 'under') : '';
      b.querySelector('.l-tp').dataset.near = r.tp > -1 ? 'over' : '';
      b.querySelector('.cor b').style.left = (clamp(r.cor, -1, 1) + 1) * 50 + '%';
      const c = b.querySelector('canvas'),
        [x, w, H] = fit(c, 50),
        y = d => H - clamp((d + 50) / 50, 0, 1) * H;
      x.fillStyle = '#ff5a3c66';
      x.fillRect(0, y(goal()), w, 1);
      x.beginPath();
      past.forEach((d, i) => x.lineTo(w - (past.length - 1 - i) * (w / 300), y(d)));
      x.strokeStyle = '#ededee';
      x.lineWidth = 1.25;
      x.stroke();
    }
    const t = L && host();
    for (const e of document.querySelectorAll('[data-gr]')) {
      const g = t ? A.au.mix?.gr?.(t.k === 'clip' ? t.o.id : t.k, e.dataset.gr) || 0 : 0;
      e.firstChild.style.width = clamp(g / 18, 0, 1) * 100 + '%';
    }
    for (const c of document.querySelectorAll('.eqg,.cmg')) if (c.offsetParent && (L || c.was)) c.draw((c.was = !!L));
  };

  // ---------- measure, and balance the mix
  P.measure = async () => {
    const q = A.q,
      E = M.seqEnd(q);
    if (!E) return toast('Add some clips first.');
    const p = progress('Measuring the whole mix');
    let r;
    try {
      r = await AI.loudness(A.p, q, 0, E / q.fps);
    } catch (e) {
      p.close();
      return toast(e.message);
    }
    p.close();
    if (r === -Infinity) return toast('The mix is silent.');
    let to = goal();
    const d = dialog(
      'Loudness',
      h(
        'div',
        null,
        h('p', null, `The mix measures ${r.lufs.toFixed(1)} LUFS with true peaks at ${r.peak.toFixed(1)} dB.`),
        field(
          'Set it to',
          select(TARGETS, to, v => (to = +v), { 'aria-label': 'Loudness target' }),
        ),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              d.close();
              A.q.goal = to;
              P.mixTo(to, r.lufs);
            },
          },
          'Set the loudness',
        ),
      ],
    );
  };
  const WANT = { dialogue: -16, music: -20, sfx: -20, ambience: -28 },
    KIND = {
      dialogue: ['voice', 'voices'],
      music: ['piece of music', 'pieces of music'],
      sfx: ['sound effect', 'sound effects'],
      ambience: ['background', 'backgrounds'],
    };
  P.autoMix = () => {
    if (!A.q.clips.some(c => c.type === 'av' && M.track(A.q, c.tr).kind === 'audio'))
      return toast('Add a clip with sound first.');
    const o = { fx: true, duck: true, goal: goal() };
    const d = dialog(
      'Balance the mix',
      h(
        'div',
        null,
        h(
          'p',
          { class: 'note' },
          'Listens to every clip on this device, works out which are voices, music or effects, and sets their levels. You can undo it in one step.',
        ),
        check('Clean up voices with an equalizer, de-esser and compressor', o.fx, v => (o.fx = v)),
        check('Lower the music while someone speaks', o.duck, v => (o.duck = v)),
        field(
          'Loudness',
          select(TARGETS, o.goal, v => (o.goal = +v), { 'aria-label': 'Loudness target' }),
        ),
      ),
      [
        h(
          'button',
          {
            class: 'go',
            onclick: () => {
              d.close();
              balance(o);
            },
          },
          'Balance',
        ),
      ],
    );
  };
  async function balance(o) {
    let stop = false;
    const pr = progress('Balancing the mix', () => (stop = true)),
      q = structuredClone(A.q),
      list = q.clips.filter(c => c.type === 'av' && !c.off && M.track(q, c.tr).kind === 'audio'),
      n = {};
    try {
      for (const [i, c] of list.entries()) {
        pr.set('Listening to ' + c.name, i / (list.length + 2));
        const k = await AI.soundKind(A.p, q, c);
        if (stop) return;
        if (!k) continue;
        c.role = k;
        n[k] = (n[k] || 0) + 1;
        const l = await AI.clipLoudness(A.p, q, c);
        if (l > -70) AI.shiftVol(c, clamp(Math.round((WANT[k] - l) * 2) / 2, -40, 24));
        if (k === 'dialogue' && o.fx && !c.snd?.length) {
          c.snd = CHAINS['Film dialogue'].map(([t, p]) => make(t, p));
          // the chain changes the level a little, so measure once more with it in place
          const l2 = await AI.clipLoudness(A.p, q, c);
          if (l2 > -70) AI.shiftVol(c, clamp(Math.round((WANT[k] - l2) * 2) / 2, -12, 12));
        }
      }
      if (!Object.keys(n).length) {
        pr.close();
        return toast('Every clip is silent.');
      }
      let ducked = 0;
      if (o.duck && n.dialogue && AI.duckable(q).length) ducked = AI.duck(q, await AI.speechLevels(A.p, q), q.duck);
      pr.set('Setting the loudness', 0.9);
      const r = await P.reach(q, o.goal);
      if (stop) return;
      pr.close();
      A.edit('Balance the mix', () => {
        const by = new Map(q.clips.map(c => [c.id, c]));
        for (const c of A.q.clips) {
          const x = by.get(c.id);
          if (x) for (const k of ['role', 'p', 'k', 'snd']) x[k] === undefined ? delete c[k] : (c[k] = x[k]);
        }
        (A.q.master ??= {}).vol = r.vol;
        A.q.goal = o.goal;
      });
      const found = Object.entries(n).map(([k, v]) => v + ' ' + KIND[k][+(v > 1)]);
      dialog(
        'The mix is balanced',
        h(
          'div',
          null,
          h('p', null, `Found ${found.join(', ')}. The mix now measures ${r.now.toFixed(1)} LUFS.`),
          ducked > 0 && h('p', null, `The music goes down ${ducked === 1 ? 'once' : ducked + ' times'} for speech.`),
          h(
            'p',
            { class: 'note' },
            'If a clip was taken for the wrong kind, change "This is" in its Sound panel and match its loudness.',
          ),
        ),
        [],
      );
    } catch (e) {
      pr.close();
      toast(e.message);
    }
  }
}
