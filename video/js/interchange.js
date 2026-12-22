// Timelines for other editors: Final Cut XML (Premiere, Resolve, Final Cut 7), OpenTimelineIO and CMX 3600 EDL.
// No DOM in here. Each writer returns { text, notes }, where notes says in plain words what the format leaves out.
import { seqEnd, end, val, srcSpan, videoTracks, audioTracks, clipsOn, tc, DEF } from './model.js';

const esc = s =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const whole = f => Math.round(f);
const isNtsc = f => Math.abs(f - whole(f)) > 0.01;
export const fileName = m => (m.src?.path ? m.src.path.split('/').pop() : m.name);
// average speed of a clip, which stands in for a speed ramp
const speed = (c, fps) => (c.hold != null ? 1 : Math.max(0.01, srcSpan(c, fps) / (c.d / fps)));

// A transition with only the spare media that really exists on each side of the cut.
function joins(p, q, tr) {
  const cs = clipsOn(q, tr.id),
    left = c => (c.type === 'av' && c.hold == null ? Math.floor((c.in / speed(c, q.fps)) * q.fps) : 1e9),
    right = c => {
      const m = c.type === 'av' && c.hold == null && p.media.find(m => m.id === c.m);
      return m && m.kind !== 'image' && m.duration
        ? Math.max(0, Math.floor(((m.duration - c.in - srcSpan(c, q.fps)) / speed(c, q.fps)) * q.fps))
        : 1e9;
    };
  return cs.map((c, i) => {
    const pv = cs[i - 1] && end(cs[i - 1]) === c.s ? cs[i - 1] : null,
      nx = cs[i + 1]?.s === end(c) ? cs[i + 1] : null,
      r = { c, pv, nx, name: c.tin?.type };
    if (c.tin) {
      const h = Math.floor(c.tin.d / 2);
      r.pre = pv ? Math.min(h, left(c)) : 0;
      r.post = pv ? Math.min(c.tin.d - h, right(pv)) : c.tin.d;
    }
    if (c.tout && !nx?.tin) r.out = c.tout.d;
    return r;
  });
}
function lost(p, q, extra = []) {
  const n = new Set(extra),
    seen = new Set();
  const walk = s => {
    if (!s || seen.has(s.id)) return;
    seen.add(s.id);
    for (const c of s.clips) {
      if (c.type === 'seq') walk(p.seqs.find(x => x.id === c.seq));
      if (c.type === 'adjust') n.add('adjustment layers');
      if (c.fx?.some(f => !f.off)) n.add('effects');
      if (c.masks?.length) n.add('masks');
      if (c.stab) n.add('stabilizing');
      if (c.k?.sp?.length) n.add('speed ramps (they become one average speed)');
      if (
        c.lut ||
        c.curves ||
        c.hsl ||
        [
          'temp',
          'tint',
          'exp',
          'con',
          'hi',
          'sh',
          'wh',
          'bl',
          'sat',
          'vib',
          'fade',
          'lx',
          'ly',
          'll',
          'mx',
          'my',
          'ml',
          'gx',
          'gy',
          'gl',
        ].some(k => c.k?.[k]?.length || (c.p?.[k] ?? DEF[k]) !== DEF[k])
      )
        n.add('color');
      if (['eqL', 'eqM', 'eqH', 'hp', 'lp', 'comp', 'rev', 'dn'].some(k => (c.p?.[k] ?? DEF[k]) !== DEF[k]))
        n.add('sound processing');
    }
    if (s.caps?.items?.length) n.add('captions (save those as SRT)');
  };
  walk(q);
  return [...n];
}

export function toXML(p, q0) {
  const files = new Set(),
    seqs = new Set();
  const param = (id, name, v, keys, min, max) =>
    `<parameter><parameterid>${id}</parameterid><name>${name}</name>${min != null ? `<valuemin>${min}</valuemin><valuemax>${max}</valuemax>` : ''}<value>${v}</value>${(keys || []).map(k => `<keyframe><when>${k.t}</when><value>${k.v}</value></keyframe>`).join('')}</parameter>`;
  const filter = (name, id, cat, type, media, ps) =>
    `<filter><effect><name>${name}</name><effectid>${id}</effectid><effectcategory>${cat}</effectcategory><effecttype>${type}</effecttype><mediatype>${media}</mediatype>${ps}</effect></filter>`;
  const sequence = (q, depth = 0) => {
    const rt = f => `<rate><timebase>${whole(f)}</timebase><ntsc>${isNtsc(f) ? 'TRUE' : 'FALSE'}</ntsc></rate>`,
      rate = rt(q.fps),
      fps = q.fps,
      vt = videoTracks(q),
      at = audioTracks(q);
    if (seqs.has(q.id)) return `<sequence id="seq-${q.id}"/>`;
    seqs.add(q.id);
    const place = new Map();
    for (const list of [vt, at])
      list.forEach((t, i) =>
        clipsOn(q, t.id)
          .filter(c => c.type !== 'adjust' && c.type !== 'title' && c.type !== 'color')
          .forEach((c, j) => place.set(c.id, { kind: t.kind, tr: i + 1, n: j + 1, link: c.link })),
      );
    const file = m => {
      const id = 'file-' + m.id;
      if (files.has(id)) return `<file id="${id}"/>`;
      files.add(id);
      const f = m.fps || fps,
        n = fileName(m);
      return `<file id="${id}"><name>${esc(n)}</name><pathurl>file://localhost/${encodeURIComponent(n)}</pathurl>${rt(f)}<duration>${Math.round((m.duration || 3600) * f)}</duration><media>${m.kind !== 'audio' ? `<video><samplecharacteristics>${rt(f)}<width>${m.width}</width><height>${m.height}</height></samplecharacteristics></video>` : ''}${m.hasAudio ? '<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>' : ''}</media></file>`;
    };
    const trans = (a, b, align, kind) =>
      `<transitionitem>${rate}<start>${a}</start><end>${b}</end><alignment>${align}</alignment>${
        kind === 'video'
          ? '<effect><name>Cross Dissolve</name><effectid>Cross Dissolve</effectid><effectcategory>Dissolve</effectcategory><effecttype>transition</effecttype><mediatype>video</mediatype><wipecode>0</wipecode><wipeaccuracy>100</wipeaccuracy><startratio>0</startratio><endratio>1</endratio><reverse>FALSE</reverse></effect>'
          : '<effect><name>Cross Fade (+3dB)</name><effectid>KGAudioTransCrossFade3dB</effectid><effecttype>transition</effecttype><mediatype>audio</mediatype></effect>'
      }</transitionitem>`;
    const looks = (c, kind, at0, w, hh) => {
      // position, size, turn, opacity or volume, with their keyframes
      const ks = n => c.k?.[n]?.length && c.k[n],
        conv = (n, f) => (ks(n) || []).map(k => ({ t: Math.round(at0 + k.t * fps), v: f(k.v) })),
        v0 = n => val(c, n, 0),
        r4 = v => +v.toFixed(4);
      if (kind === 'audio') {
        const g = v => r4(Math.min(3.98107, v <= -60 ? 0 : 10 ** (v / 20))),
          fi = Math.round((c.p?.fadeIn || 0) * fps),
          fo = Math.round((c.p?.fadeOut || 0) * fps);
        let keys = conv('vol', g);
        if (!keys.length && (fi || fo)) {
          const G = g(v0('vol'));
          keys = [
            ...(fi
              ? [
                  { t: at0, v: 0 },
                  { t: at0 + fi, v: G },
                ]
              : []),
            ...(fo
              ? [
                  { t: at0 + Math.max(fi + 1, c.d - fo), v: G },
                  { t: at0 + c.d, v: 0 },
                ]
              : []),
          ];
        }
        return keys.length || v0('vol')
          ? filter(
              'Audio Levels',
              'audiolevels',
              'audiolevels',
              'audiolevels',
              'audio',
              param('level', 'Level', keys[0]?.v ?? g(v0('vol')), keys, 0, 3.98107),
            )
          : '';
      }
      const fit = v0('fit'),
        base = fit === 2 ? 1 : (fit === 1 ? Math.max : Math.min)(q.w / w, q.h / hh),
        S = v => r4(v * base),
        cx = v => r4(v / w),
        cy = v => r4(v / hh),
        pos = (x, y) => `<horiz>${cx(x)}</horiz><vert>${cy(y)}</vert>`;
      let out = '';
      const xy = [...new Set([...(ks('x') || []), ...(ks('y') || [])].map(k => k.t))].sort((a, b) => a - b);
      if (
        Math.abs(S(v0('scale')) - 100) > 0.01 ||
        v0('x') ||
        v0('y') ||
        v0('rot') ||
        ks('scale') ||
        ks('rot') ||
        xy.length
      )
        out += filter(
          'Basic Motion',
          'basic',
          'motion',
          'motion',
          'video',
          param('scale', 'Scale', S(v0('scale')), conv('scale', S), 0, 1000) +
            param('rotation', 'Rotation', r4(v0('rot')), conv('rot', r4), -8640, 8640) +
            param(
              'center',
              'Center',
              pos(v0('x'), v0('y')),
              xy.map(t => ({ t: Math.round(at0 + t * fps), v: pos(val(c, 'x', t), val(c, 'y', t)) })),
            ),
        );
      if (v0('op') !== 100 || ks('op'))
        out += filter(
          'Opacity',
          'opacity',
          'motion',
          'motion',
          'video',
          param('opacity', 'Opacity', v0('op'), conv('op', r4), 0, 100),
        );
      return out;
    };
    const track = t => {
      let x = '';
      for (const j of joins(p, q, t)) {
        const c = j.c,
          m = c.type === 'av' && p.media.find(m => m.id === c.m),
          n = c.type === 'seq' && depth < 5 && p.seqs.find(s => s.id === c.seq),
          made = t.kind === 'video' && (c.type === 'title' || c.type === 'color');
        if (!m && !n && !made) continue;
        const nj = j.nx?.tin ? joins(p, q, t).find(o => o.c === j.nx) : null,
          sp = made ? 1 : speed(c, fps),
          still = m?.kind === 'image' || made,
          len = m && !still ? Math.round((m.duration / sp) * fps) : n ? Math.round((seqEnd(n) / n.fps) * fps) : 86400,
          src = c.hold != null ? c.hold : c.in,
          i0 = still
            ? 3600
            : c.reverse
              ? Math.max(0, len - Math.round(((src + srcSpan(c, fps)) / sp) * fps))
              : Math.round((src / sp) * fps),
          a = i0 - (j.pre || 0),
          b = i0 + c.d + (nj ? nj.post : 0);
        if (c.tin) x += trans(c.s - j.pre, c.s + j.post, j.pv ? 'center' : 'start-black', t.kind);
        const body =
          `<name>${esc(c.name)}</name><enabled>${c.off ? 'FALSE' : 'TRUE'}</enabled><duration>${len}</duration>${rate}` +
          `<start>${c.tin ? -1 : c.s}</start><end>${nj || j.out ? -1 : end(c)}</end><in>${a}</in><out>${b}</out>`;
        const motion = looks(c, t.kind, i0, m?.width || n?.w || q.w, m?.height || n?.h || q.h);
        if (made) {
          const T = c.text || {},
            hex = /^#([0-9a-f]{6})/i.exec(T.color || c.color || c.p?.color || '#ffffff')?.[1] || 'ffffff',
            rgb = [0, 2, 4].map(o => parseInt(hex.substr(o, 2), 16)),
            col = `<alpha>255</alpha><red>${rgb[0]}</red><green>${rgb[1]}</green><blue>${rgb[2]}</blue>`,
            ps =
              c.type === 'title'
                ? param('str', 'Text', esc(T.text ?? c.name)) +
                  param('fontname', 'Font', esc(T.font || 'Arial')) +
                  param('fontsize', 'Size', Math.round(((T.size || 80) * 480) / q.h)) +
                  param('fontcolor', 'Font Color', col)
                : param('fillcolor', 'Color', col);
          x += `<generatoritem id="clip-${c.id}">${body}<effect><name>${c.type === 'title' ? 'Text' : 'Color'}</name><effectid>${c.type === 'title' ? 'Text' : 'Color'}</effectid><effectcategory>${c.type === 'title' ? 'Text' : 'Matte'}</effectcategory><effecttype>generator</effecttype><mediatype>video</mediatype>${ps}</effect>${motion}</generatoritem>`;
        } else {
          const remap =
            Math.abs(sp - 1) > 1e-3 || c.reverse
              ? filter(
                  'Time Remap',
                  'timeremap',
                  'motion',
                  'motion',
                  'video',
                  param('variablespeed', 'variablespeed', 0, null, 0, 1) +
                    param('speed', 'speed', +(sp * 100 * (c.reverse ? -1 : 1)).toFixed(3), null, -100000, 100000) +
                    param('reverse', 'reverse', c.reverse ? 'TRUE' : 'FALSE') +
                    param('frameblending', 'frameblending', 'FALSE'),
                )
              : '';
          const mates = c.link ? [...place].filter(([, o]) => o.link === c.link) : [];
          const links =
            mates.length > 1
              ? mates
                  .map(
                    ([id, o]) =>
                      `<link><linkclipref>clip-${id}</linkclipref><mediatype>${o.kind}</mediatype><trackindex>${o.tr}</trackindex><clipindex>${o.n}</clipindex></link>`,
                  )
                  .join('')
              : '';
          x += `<clipitem id="clip-${c.id}">${body}${m ? file(m) : sequence(n, depth + 1)}${t.kind === 'audio' ? '<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>' : ''}${remap}${motion}${links}</clipitem>`;
        }
        if (j.out) x += trans(end(c) - j.out, end(c), 'end-black', t.kind);
      }
      return `<track>${x}<enabled>${t.hide || t.mute ? 'FALSE' : 'TRUE'}</enabled><locked>${t.lock ? 'TRUE' : 'FALSE'}</locked></track>`;
    };
    return `<sequence id="seq-${q.id}"><name>${esc(q.name)}</name><duration>${seqEnd(q)}</duration>${rate}<timecode>${rate}<string>${isNtsc(fps) && whole(fps) !== 24 ? '00;00;00;00' : '00:00:00:00'}</string><frame>0</frame><displayformat>${isNtsc(fps) && whole(fps) !== 24 ? 'DF' : 'NDF'}</displayformat></timecode><media><video><format><samplecharacteristics>${rate}<width>${q.w}</width><height>${q.h}</height><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>${vt.map(track).join('')}</video><audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>${at.map(track).join('')}</audio></media>${(q.markers || []).map(m => `<marker><name>${esc(m.name)}</name><comment>${esc(m.note)}</comment><in>${m.f}</in><out>-1</out></marker>`).join('')}</sequence>`;
  };
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="4">${sequence(q0)}</xmeml>\n`,
    other = q0.clips.some(c => (c.tin && c.tin.type !== 'Fade') || (c.tout && c.tout.type !== 'Fade'));
  return { text, notes: lost(p, q0, other ? ['special transitions (they become cross dissolves)'] : []) };
}

export function toOTIO(p, q0) {
  const build = (q, depth) => {
    const fps = q.fps,
      rt = (v, rate = fps) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value: Math.round(v) }),
      range = (a, d) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rt(a), duration: rt(d) });
    const tracks = [...videoTracks(q), ...audioTracks(q)].map(t => {
      const kids = [];
      let at = 0;
      const tr = (a, b) => ({
        OTIO_SCHEMA: 'Transition.1',
        name: 'Dissolve',
        transition_type: 'SMPTE_Dissolve',
        in_offset: rt(a),
        out_offset: rt(b),
        metadata: {},
      });
      for (const j of joins(p, q, t)) {
        const c = j.c;
        if (c.s > at)
          kids.push({
            OTIO_SCHEMA: 'Gap.1',
            name: '',
            source_range: range(0, c.s - at),
            effects: [],
            markers: [],
            metadata: {},
            enabled: true,
          });
        if (c.tin && (j.pre || j.post)) kids.push(tr(j.pre, j.post));
        const m = c.type === 'av' && p.media.find(m => m.id === c.m),
          n = c.type === 'seq' && depth < 5 && p.seqs.find(s => s.id === c.seq),
          sp = speed(c, fps),
          effects = [];
        if (c.hold != null)
          effects.push({
            OTIO_SCHEMA: 'FreezeFrame.1',
            name: 'Freeze',
            effect_name: 'FreezeFrame',
            time_scalar: 0,
            metadata: {},
          });
        else if (Math.abs(sp - 1) > 1e-3 || c.reverse)
          effects.push({
            OTIO_SCHEMA: 'LinearTimeWarp.1',
            name: 'Speed',
            effect_name: 'LinearTimeWarp',
            time_scalar: +(c.reverse ? -sp : sp).toFixed(5),
            metadata: {},
          });
        const common = {
          name: c.name || '',
          source_range: range((c.hold ?? c.in ?? 0) * fps, c.d),
          effects,
          markers: [],
          enabled: !c.off,
          metadata: {
            latent: {
              type: c.type,
              link: c.link || null,
              ...(c.text ? { text: c.text } : {}),
              p: c.p || {},
              k: c.k || {},
            },
          },
        };
        if (n) kids.push({ ...build(n, depth + 1), ...common });
        else
          kids.push({
            OTIO_SCHEMA: 'Clip.2',
            ...common,
            media_references: {
              DEFAULT_MEDIA: m
                ? {
                    OTIO_SCHEMA: 'ExternalReference.1',
                    name: fileName(m),
                    target_url: encodeURIComponent(fileName(m)),
                    available_range: m.duration ? range(0, m.duration * fps) : null,
                    available_image_bounds: null,
                    metadata: {},
                  }
                : {
                    OTIO_SCHEMA: 'MissingReference.1',
                    name: c.type,
                    available_range: null,
                    available_image_bounds: null,
                    metadata: {},
                  },
            },
            active_media_reference_key: 'DEFAULT_MEDIA',
          });
        if (j.out) kids.push(tr(j.out, 0));
        at = end(c);
      }
      return {
        OTIO_SCHEMA: 'Track.1',
        name: t.name,
        kind: t.kind === 'audio' ? 'Audio' : 'Video',
        children: kids,
        source_range: null,
        effects: [],
        markers: [],
        enabled: !(t.hide || t.mute),
        metadata: {},
      };
    });
    return {
      OTIO_SCHEMA: 'Stack.1',
      name: q.name,
      children: tracks,
      source_range: null,
      effects: [],
      enabled: true,
      metadata: {},
      markers: (q.markers || []).map(m => ({
        OTIO_SCHEMA: 'Marker.2',
        name: m.name || '',
        color: 'RED',
        comment: m.note || '',
        marked_range: range(m.f, 0),
        metadata: {},
      })),
    };
  };
  const text = JSON.stringify(
    { OTIO_SCHEMA: 'Timeline.1', name: q0.name, global_start_time: null, metadata: {}, tracks: build(q0, 0) },
    null,
    1,
  );
  return {
    text,
    notes: lost(p, q0, [
      'position, size and volume',
      ...(q0.clips.some(c => c.type === 'title') ? ['titles (they come in as empty clips)'] : []),
    ]),
  };
}

export function toEDL(p, q) {
  const fps = q.fps,
    REC = Math.round(whole(fps) * 3600 * (isNtsc(fps) && whole(fps) !== 24 ? fps / whole(fps) : 1)),
    T = f => tc(f, fps).replace(';', ':'),
    vt = videoTracks(q).filter(t => !t.hide && clipsOn(q, t.id).some(c => c.type === 'av')),
    t = vt[0],
    df = isNtsc(fps) && whole(fps) !== 24;
  let n = 0;
  const L = [`TITLE: ${(q.name || 'Untitled').slice(0, 70)}`, `FCM: ${df ? 'DROP FRAME' : 'NON-DROP FRAME'}`, ''];
  const row = (kind, tr, si, so, ri, ro) =>
    `${String(n).padStart(3, '0')}  AX       ${kind.padEnd(5)} ${tr.padEnd(8)} ${T(si)} ${T(so)} ${T(REC + ri)} ${T(REC + ro)}`;
  const J = t ? joins(p, q, t).filter(j => !j.c.off && j.c.type === 'av' && p.media.some(m => m.id === j.c.m)) : [];
  J.forEach((j, i) => {
    const c = j.c,
      sp = speed(c, fps),
      nx = J[i + 1],
      mix = c.tin && j.pv && J[i - 1]?.c === j.pv && j.pre + j.post > 0,
      cut = nx && nx.c.tin && nx.pv === c ? nx.pre : 0, // the next dissolve starts this early
      a = c.s - (mix ? j.pre : 0),
      b = end(c) - cut,
      s0 = Math.round((c.hold ?? c.in) * fps - (mix ? j.pre * sp : 0)),
      len = Math.max(1, Math.round((b - a) * sp)),
      name = x => fileName(p.media.find(m => m.id === x.m));
    n++;
    if (mix) {
      const o = j.pv,
        po = Math.round(o.in * fps + (o.d - j.pre) * speed(o, fps));
      L.push(
        row('V', 'C', po, po, a, a),
        row('V', 'D    ' + String(j.pre + j.post).padStart(3, '0'), s0, s0 + len, a, b),
      );
      L.push('* FROM CLIP NAME: ' + name(o), '* TO CLIP NAME: ' + name(c));
    } else L.push(row('V', 'C', s0, s0 + len, a, b), '* FROM CLIP NAME: ' + name(c));
    if (c.hold != null || Math.abs(sp - 1) > 1e-3 || c.reverse)
      L.push(
        `M2   AX       ${(c.hold != null ? 0 : (c.reverse ? -1 : 1) * sp * fps).toFixed(1).padStart(5, '0')}                ${T(s0)}`,
      );
    L.push('');
  });
  return {
    text: L.join('\r\n') + '\r\n',
    notes: lost(p, q, [
      'sound',
      'titles',
      'position and size',
      ...(vt.length > 1 ? [`video tracks other than ${t.name}`] : []),
    ]),
  };
}
