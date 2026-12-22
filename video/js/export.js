// Export. Uses the same compositor and mixer as playback, always from the original files.
import { MB, Frames } from './media.js';
import { Compositor, visibleClips } from './gl.js';
import { TextLayer } from './text.js';
import { renderMix } from './audio.js';
import { seqEnd, toSRT, end } from './model.js';

export const PRESETS = [
  ['Match sequence', {}],
  ['YouTube 4K', { h: 2160, mbps: 45 }],
  ['YouTube 1080p', { h: 1080, mbps: 12 }],
  ['Fast draft 540p', { h: 540, mbps: 2.5 }],
  ['Vertical 1080 × 1920', { w: 1080, hh: 1920, mbps: 12 }],
  ['Square 1080', { w: 1080, hh: 1080, mbps: 8 }],
];
export const FORMATS = {
  mp4: { name: 'MP4 (H.264)', ext: 'mp4', v: 'avc', a: 'aac', mime: 'video/mp4' },
  hevc: { name: 'MP4 (HEVC)', ext: 'mp4', v: 'hevc', a: 'aac', mime: 'video/mp4' },
  av1: { name: 'MP4 (AV1)', ext: 'mp4', v: 'av1', a: 'aac', mime: 'video/mp4' },
  mov: { name: 'QuickTime (H.264)', ext: 'mov', v: 'avc', a: 'aac', mime: 'video/quicktime' },
  webm: { name: 'WebM (VP9)', ext: 'webm', v: 'vp9', a: 'opus', mime: 'video/webm' },
  gif: { name: 'Animated GIF', ext: 'gif', mime: 'image/gif' },
  wav: { name: 'WAV audio', ext: 'wav', a: 'pcm-s16', mime: 'audio/wav' },
  mp3: { name: 'MP3 audio', ext: 'mp3', a: 'mp3', mime: 'audio/mpeg' },
  srt: { name: 'Subtitles (SRT)', ext: 'srt', mime: 'application/x-subrip' },
  xml: { name: 'Timeline for Premiere (XML)', ext: 'xml', mime: 'text/xml' },
};
export async function supported(w, h, fps) {
  const r = {};
  for (const [k, f] of Object.entries(FORMATS))
    r[k] = f.v
      ? await MB.canEncodeVideo(f.v, { width: w & ~1, height: h & ~1, bitrate: 1e7 }).catch(() => false)
      : true;
  return r;
}
async function ensureAudio(codec) {
  if (codec.startsWith('pcm')) return true;
  if (await MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000 }).catch(() => false)) return true;
  if (codec === 'aac') (await import('../lib/aac-encoder.min.mjs')).registerAacEncoder();
  else if (codec === 'mp3') (await import('../lib/mp3-encoder.min.mjs')).registerMp3Encoder();
  return MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000 });
}

export async function exportSeq(p, q, o, { onProgress, signal, setup, burn = true }) {
  const F = FORMATS[o.format],
    a = o.from ?? 0,
    b = o.to ?? seqEnd(q),
    n = b - a,
    fps = q.fps;
  const stop = () => {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  };
  if (o.format === 'srt') return new Blob([toSRT(q.caps.items)], { type: F.mime });
  if (o.format === 'xml') return new Blob([toXML(p, q)], { type: F.mime });
  if (n < 1) throw new Error('There is nothing between the export points.');
  if (o.format === 'gif') return gif(p, q, o, a, n, { onProgress, stop, setup, burn });
  const fmt = {
    mp4: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }),
    hevc: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }),
    av1: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }),
    mov: () => new MB.MovOutputFormat({ fastStart: 'in-memory' }),
    webm: () => new MB.WebMOutputFormat(),
    wav: () => new MB.WavOutputFormat(),
    mp3: () => new MB.Mp3OutputFormat(),
  }[o.format]();
  const out = new MB.Output({ format: fmt, target: new MB.BufferTarget() });
  let R, vs, as;
  const W = (o.w || q.w) & ~1,
    H = (o.h || q.h) & ~1,
    hasSound = q.clips.some(c => q.tracks.find(t => t.id === c.tr)?.kind === 'audio');
  try {
    if (F.v) {
      R = await rig(p, q, setup, burn);
      vs = new MB.CanvasSource(R.canvas, {
        codec: F.v,
        bitrate: Math.round((o.mbps || 10) * 1e6),
        keyFrameInterval: 2,
        latencyMode: 'quality',
      });
      R.canvas.width = W;
      R.canvas.height = H;
      out.addVideoTrack(vs, { frameRate: fps });
    }
    if (F.a && (hasSound || !F.v)) {
      if (!(await ensureAudio(F.a))) throw new Error('This browser cannot encode ' + F.a.toUpperCase() + ' audio.');
      as = new MB.AudioBufferSource(
        F.a.startsWith('pcm') ? { codec: F.a } : { codec: F.a, bitrate: (o.kbps || 256) * 1000 },
      );
      out.addAudioTrack(as);
    }
    out.setMetadataTags?.({ title: p.name });
    await out.start();
    const t0 = performance.now();
    let done = 0;
    const sound = async () => {
      if (!as) return;
      for await (const x of renderMix(p, q, a / fps, b / fps)) {
        stop();
        await as.add(x);
      }
      as.close();
    };
    const picture = async () => {
      if (!vs) return;
      for (let f = 0; f < n; f++) {
        stop();
        await R.draw(a + f, W, H);
        await vs.add(f / fps, 1 / fps);
        done = f + 1;
        if (f % 5 === 0) {
          const s = (performance.now() - t0) / 1000;
          onProgress?.(done / n, (s / done) * (n - done));
        }
        if (f % 8 === 0)
          await new Promise(r => {
            const m = new MessageChannel();
            m.port1.onmessage = r;
            m.port2.postMessage(0);
          });
      }
      vs.close();
    };
    const jobs = [sound(), picture()];
    await Promise.all(jobs).catch(async e => {
      await Promise.allSettled(jobs);
      throw e;
    });
    await out.finalize();
    onProgress?.(1, 0);
    return new Blob([out.target.buffer], { type: F.mime });
  } catch (e) {
    try {
      await out.cancel();
    } catch {}
    throw e;
  } finally {
    R?.close();
  }
}
async function rig(p, q, setup, burn) {
  // a private compositor, so editing and export never disturb each other
  const canvas = document.createElement('canvas'),
    C = new Compositor(canvas),
    F = new Frames(C, id => p.media.find(m => m.id === id)),
    T = new TextLayer(C),
    seqOf = id => p.seqs.find(s => s.id === id);
  C.deep = true;
  F.proxy = false;
  F.max = 14;
  await setup?.(C, F);
  const env = {
    frame: (c, t) => F.peek(c, t),
    text: (c, lt, q, k) => T.title(c, lt, q, k),
    caption: (q, t, w, h) => T.caption(q, t, w, h),
    seq: seqOf,
    person: c => F.peek(c)?.mask,
    noCaps: !burn,
  };
  return {
    canvas,
    C,
    async draw(f, W, H) {
      if (C.lost) throw new Error('The graphics chip was reset during export. Please try again.');
      await Promise.all(visibleClips(q, f, seqOf).map(v => F.want(v.c, v.t)));
      C.render(q, f, env, W, H);
    },
    close() {
      F.clear();
      C.gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
async function gif(p, q, o, a, n, { onProgress, stop, setup, burn }) {
  const { GIFEncoder, quantize, applyPalette } = await import('../lib/gifenc.esm.js'),
    R = await rig(p, q, setup, burn),
    g = GIFEncoder(),
    fps = Math.min(15, q.fps),
    W = Math.min(480, o.w || q.w) & ~1,
    H = Math.round((W * q.h) / q.w) & ~1,
    N = Math.max(1, Math.floor((n / q.fps) * fps));
  try {
    for (let i = 0; i < N; i++) {
      stop();
      await R.draw(a + Math.floor((i / fps) * q.fps), W, H);
      const d = R.C.read(W, H).px,
        pal = quantize(d, 256);
      g.writeFrame(applyPalette(d, pal), W, H, { palette: pal, delay: 1000 / fps });
      onProgress?.((i + 1) / N);
      await new Promise(r => setTimeout(r));
    }
    g.finish();
    return new Blob([g.bytes()], { type: 'image/gif' });
  } finally {
    R.close();
  }
}
export async function still(p, q, f, setup, w = q.w, h = q.h) {
  const R = await rig(p, q, setup, true);
  try {
    await R.draw(f, w, h);
    return await new Promise(r => R.canvas.toBlob(r, 'image/png'));
  } finally {
    R.close();
  }
}
export { rig };

function toXML(p, q) {
  // Final Cut Pro 7 XML, which Premiere, Resolve and others import
  const e = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]),
    nom = Math.round(q.fps),
    nt = Math.abs(q.fps - nom) > 0.01 ? 'TRUE' : 'FALSE',
    rate = `<rate><timebase>${nom}</timebase><ntsc>${nt}</ntsc></rate>`,
    seen = new Set();
  const file = m => {
    const id = 'file-' + m.id;
    if (seen.has(id)) return `<file id="${id}"/>`;
    seen.add(id);
    return `<file id="${id}"><name>${e(m.name)}</name><pathurl>${encodeURIComponent(m.name)}</pathurl>${rate}<duration>${Math.round((m.duration || 5) * q.fps)}</duration><media>${m.kind !== 'audio' ? `<video><samplecharacteristics><width>${m.width}</width><height>${m.height}</height></samplecharacteristics></video>` : ''}${m.hasAudio ? '<audio><channelcount>2</channelcount></audio>' : ''}</media></file>`;
  };
  const tr = t =>
    `<track>${q.clips
      .filter(c => c.tr === t.id && c.type === 'av')
      .sort((a, b) => a.s - b.s)
      .map(c => {
        const m = p.media.find(m => m.id === c.m);
        if (!m) return '';
        const i = Math.round(c.in * q.fps),
          sp = c.p?.sp ?? 1;
        return `<clipitem id="clip-${c.id}"><name>${e(c.name)}</name><enabled>${c.off ? 'FALSE' : 'TRUE'}</enabled><duration>${Math.round((m.duration || 5) * q.fps)}</duration>${rate}<start>${c.s}</start><end>${end(c)}</end><in>${i}</in><out>${i + c.d}</out>${file(m)}${sp !== 1 ? `<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effecttype>motion</effecttype><mediatype>video</mediatype><parameter><parameterid>speed</parameterid><value>${sp * 100}</value></parameter></effect></filter>` : ''}</clipitem>`;
      })
      .join('')}</track>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="4"><sequence><name>${e(q.name)}</name><duration>${seqEnd(q)}</duration>${rate}<media><video><format><samplecharacteristics>${rate}<width>${q.w}</width><height>${q.h}</height></samplecharacteristics></format>${q.tracks
    .filter(t => t.kind === 'video')
    .map(tr)
    .join('')}</video><audio>${q.tracks
    .filter(t => t.kind === 'audio')
    .map(tr)
    .join(
      '',
    )}</audio></media>${q.markers.map(m => `<marker><name>${e(m.name || '')}</name><in>${m.f}</in><out>-1</out></marker>`).join('')}</sequence></xmeml>`;
}
