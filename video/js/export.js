// Export. Uses the same compositor and mixer as playback, always from the original files.
import { MB, Frames } from './media.js';
import { Compositor, visibleClips } from './gl.js';
import { TextLayer, CAPS, capAt, drawCaption } from './text.js';
import { renderMix } from './audio.js';
import { seqEnd, toSRT } from './model.js';

// The bitrates follow YouTube's upload guide (support.google.com/youtube/answer/1722171) at 30 fps; see mbpsFor.
export const PRESETS = [
  { id: 'match', name: 'Match sequence', note: 'Same shape and size' },
  { id: 'yt', name: 'YouTube', w: 1920, h: 1080, note: '16:9, 1080p' },
  { id: 'yt4k', name: 'YouTube 4K', w: 3840, h: 2160, note: '16:9, 2160p' },
  { id: 'shorts', name: 'YouTube Shorts', w: 1080, h: 1920, safe: true, max: 180, note: '9:16, up to 3 minutes' },
  { id: 'reel', name: 'Instagram Reel', w: 1080, h: 1920, safe: true, kbps: 128, note: '9:16' },
  { id: 'tiktok', name: 'TikTok', w: 1080, h: 1920, safe: true, note: '9:16' },
  { id: 'post', name: 'Portrait post', w: 1080, h: 1350, note: '4:5' },
  { id: 'square', name: 'Square', w: 1080, h: 1080, note: '1:1' },
  { id: 'master', name: 'High quality', q: 3, note: 'Large file to keep' },
  { id: 'draft', name: 'Small draft', short: 540, q: 0.6, note: '540p, quick to send' },
];
export function sizeFor(p, q) {
  if (p.w) return [p.w, p.h];
  const k = p.short ? Math.min(1, p.short / Math.min(q.w, q.h)) : 1;
  return [Math.max(2, Math.round((q.w * k) / 2) * 2), Math.max(2, Math.round((q.h * k) / 2) * 2)];
}
export function mbpsFor(w, h, fps, format, q = 1) {
  const T = [
    [0.23e6, 1],
    [0.41e6, 2.5],
    [0.92e6, 5],
    [2.07e6, 10],
    [3.69e6, 18],
    [8.29e6, 45],
    [33.2e6, 120],
  ]; // pixels, Mbps
  const n = w * h;
  let i = 1;
  while (i < T.length - 1 && T[i][0] < n) i++;
  const [a, x] = T[i - 1],
    [b, y] = T[i],
    v = Math.max(0.4, x + ((y - x) * (n - a)) / (b - a));
  return +(v * (fps > 31 ? 1.5 : 1) * (format === 'hevc' || format === 'av1' ? 0.6 : 1) * q).toFixed(1);
}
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
};
export async function supported(w, h, fps, mbps = 10) {
  const r = {};
  for (const [k, f] of Object.entries(FORMATS))
    r[k] = f.v
      ? await MB.canEncodeVideo(f.v, { width: w & ~1, height: h & ~1, bitrate: Math.round(mbps * 1e6) }).catch(
          () => false,
        )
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

// Finished files are written to the browser's private disk space, so a long export does not have to fit in memory.
const DIR = 'latent-exports';
async function diskTarget(ext) {
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }),
      name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`,
      file = await dir.getFileHandle(name, { create: true });
    const drop = () => dir.removeEntry(name).catch(() => {});
    if (!file.createWritable) return void drop();
    const w = await file.createWritable();
    return { target: new MB.StreamTarget(w, { chunked: true, chunkSize: 4 << 20 }), drop, get: () => file.getFile() };
  } catch {
    return null; // private windows and older browsers: fall back to memory
  }
}
export async function clearOld(age = 864e5) {
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR);
    for await (const n of dir.keys()) if (Date.now() - parseInt(n) > age) await dir.removeEntry(n).catch(() => {});
  } catch {}
}
export const trueRate = f => (Math.abs(f - Math.round(f)) > 0.01 ? (Math.round(f) * 1000) / 1001 : f);
const breathe = () =>
  new Promise(r => {
    const m = new MessageChannel();
    m.port1.onmessage = r;
    m.port2.postMessage(0);
  });

// o: format, w, h, mbps, kbps, from, to (frames), fps, mode (fill, blur, bars), px, py (0 to 1), safe
// The result is a Blob. Call its drop() when it is no longer needed.
export async function exportSeq(p, q, o, { onProgress, signal, setup, burn = true }) {
  const F = FORMATS[o.format],
    a = o.from ?? 0,
    b = o.to ?? seqEnd(q),
    n = b - a,
    fps = o.fps || q.fps,
    rate = trueRate(fps);
  const stop = () => {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  };
  if (o.format === 'srt') return new Blob([toSRT(q.caps.items)], { type: F.mime });
  if (n < 1) throw new Error('There is nothing between the export points.');
  if (o.format === 'gif') return gif(p, q, o, a, n, { onProgress, stop, setup, burn });
  const W = (o.w || q.w) & ~1,
    H = (o.h || q.h) & ~1,
    N = Math.max(1, Math.round((n / q.fps) * fps)),
    hasSound = q.clips.some(c => q.tracks.find(t => t.id === c.tr)?.kind === 'audio');
  const disk = await diskTarget(F.ext),
    boxed = { fastStart: disk ? 'reserve' : 'in-memory' }; // either way the index comes first, as upload sites ask
  const fmt = {
    mp4: () => new MB.Mp4OutputFormat(boxed),
    mov: () => new MB.MovOutputFormat(boxed),
    webm: () => new MB.WebMOutputFormat(),
    wav: () => new MB.WavOutputFormat(),
    mp3: () => new MB.Mp3OutputFormat(),
  }[F.ext]();
  const out = new MB.Output({ format: fmt, target: disk ? disk.target : new MB.BufferTarget() });
  let R, vs, as, tv;
  try {
    if (F.v) {
      R = await framer(p, q, o, setup, burn);
      if (o.range !== 'full') tv = videoRange(W, H);
      vs = new MB.VideoSampleSource({
        codec: F.v,
        bitrate: Math.round((o.mbps || 10) * 1e6),
        keyFrameInterval: 1,
        latencyMode: 'quality',
      });
      out.addVideoTrack(vs, { frameRate: rate, maximumPacketCount: N + 8 });
    }
    if (F.a && (hasSound || !F.v)) {
      if (!(await ensureAudio(F.a))) throw new Error('This browser cannot encode ' + F.a.toUpperCase() + ' audio.');
      as = new MB.AudioBufferSource(
        F.a.startsWith('pcm') ? { codec: F.a } : { codec: F.a, bitrate: (o.kbps || 256) * 1000 },
      );
      out.addAudioTrack(as, { maximumPacketCount: Math.ceil(((n / q.fps) * 48000) / 960) + 64 });
    }
    out.setMetadataTags?.({ title: p.name });
    await out.start();
    const t0 = performance.now();
    let broke;
    const live = () => {
      stop();
      if (broke) throw broke;
    };
    const sound = async () => {
      if (!as) return;
      let t = 0;
      for await (const x of renderMix(p, q, a / q.fps, b / q.fps)) {
        live();
        await as.add(x);
        t += x.duration;
        if (!vs) onProgress?.(Math.min(1, t / (n / q.fps)));
      }
      as.close();
    };
    const picture = async () => {
      if (!vs) return;
      let last = -1,
        lost = 0,
        slice = performance.now();
      for (let i = 0; i < N; i++) {
        live();
        const f = a + Math.min(n - 1, Math.floor((i * q.fps) / fps + 1e-6));
        while (f !== last) {
          await R.draw(f);
          if (!R.lost) last = f;
          else {
            // phones reset the graphics chip under pressure: start it again and redo this frame
            if (++lost > 5) throw new Error('The graphics chip keeps resetting. Try a smaller size.');
            R.close();
            await new Promise(r => setTimeout(r, 600 * lost));
            live();
            R = await framer(p, q, o, setup, burn);
          }
        }
        let vf = null;
        try {
          vf = tv?.frame(R.canvas, i / rate, 1 / rate);
        } catch (e) {
          console.warn(e);
        }
        if (tv && !vf) tv = null; // carry on with the browser's own conversion
        const s = vf
          ? new MB.VideoSample(vf, { timestamp: i / rate, duration: 1 / rate })
          : new MB.VideoSample(R.canvas, { timestamp: i / rate, duration: 1 / rate });
        try {
          await vs.add(s);
        } finally {
          s.close();
        }
        if (i % 5 === 0 || i === N - 1) {
          const e = (performance.now() - t0) / 1000;
          onProgress?.(((i + 1) / N) * 0.995, (e / (i + 1)) * (N - i - 1));
        }
        if (performance.now() - slice > 10) {
          await breathe(); // let taps and scrolling through; not slowed down in a background tab, unlike a timer
          slice = performance.now();
        }
      }
      vs.close();
    };
    const guard = f =>
      f().catch(e => {
        broke ??= e;
        throw e;
      });
    await Promise.allSettled([guard(sound), guard(picture)]);
    if (broke) throw broke;
    await out.finalize();
    onProgress?.(1, 0);
    if (!disk) return new Blob([out.target.buffer], { type: F.mime });
    const file = await disk.get(),
      blob = file.slice(0, file.size, F.mime);
    blob.drop = disk.drop;
    return blob;
  } catch (e) {
    try {
      await out.cancel();
    } catch {}
    disk?.drop();
    if (e?.name === 'QuotaExceededError')
      throw new Error('There is not enough free space for this export. Free some space, or choose a smaller size.');
    throw e;
  } finally {
    R?.close();
    tv?.close();
  }
}
// Browsers encode canvas pictures as full-range color, which some players and sites show with crushed blacks.
// This turns each picture into standard BT.709 video-range 4:2:0 before it is encoded.
function videoRange(W, H) {
  if (W % 8) return null; // the planes are packed four pixels at a time
  const cv = Object.assign(document.createElement('canvas'), { width: W / 4, height: H * 1.5 }),
    gl = cv.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false });
  if (!gl) return null;
  const sh = (t, src) => {
    const s = gl.createShader(t);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const P = gl.createProgram();
  gl.attachShader(
    P,
    sh(
      gl.VERTEX_SHADER,
      `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`,
    ),
  );
  // rows 0 to H hold Y; then U, then V, each W/8 texels wide, two picture rows to a line
  gl.attachShader(
    P,
    sh(
      gl.FRAGMENT_SHADER,
      `#version 300 es
precision highp float;precision highp int;uniform sampler2D t;uniform ivec2 s;out vec4 o;
vec3 c(int x,int y){return texelFetch(t,ivec2(min(x,s.x-1),min(y,s.y-1)),0).rgb;}
float Y(int x,int y){return dot(c(x,y),vec3(.182586,.614231,.062007))+16./255.;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);
if(p.y<s.y){int x=p.x*4;o=vec4(Y(x,p.y),Y(x+1,p.y),Y(x+2,p.y),Y(x+3,p.y));return;}
int n=(p.y-s.y)*s.x/8*2+p.x,k=s.x/8,q=k*s.y/2;bool v=n>=q;if(v)n-=q;
int y=n/k*2,x0=n%k*8;vec3 m=v?vec3(.439216,-.398942,-.040274):vec3(-.100644,-.338572,.439216);
vec4 r;for(int i=0;i<4;i++){int x=x0+i*2;r[i]=dot((c(x,y)+c(x+1,y)+c(x,y+1)+c(x+1,y+1))*.25,m)+128./255.;}o=r;}`,
    ),
  );
  gl.linkProgram(P);
  if (!gl.getProgramParameter(P, gl.LINK_STATUS)) {
    console.warn('Video range shader', gl.getShaderInfoLog(gl.getAttachedShaders(P)[1]));
    return null;
  }
  gl.useProgram(P);
  gl.uniform2i(gl.getUniformLocation(P, 's'), W, H);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.viewport(0, 0, W / 4, H * 1.5);
  const px = new Uint8Array(W * H * 1.5);
  return {
    frame(canvas, timestamp, duration) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, W / 4, H * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (gl.isContextLost()) return null;
      return new VideoFrame(px, {
        format: 'I420',
        codedWidth: W,
        codedHeight: H,
        timestamp: Math.round(timestamp * 1e6),
        duration: Math.round(duration * 1e6),
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
      });
    },
    close: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}
// Draws sequence frames at the output size. When the shape differs it crops, or fits the picture over a backdrop.
// Titles are laid out for the full picture, so a crop would cut them. Make them fit what is left of it.
function keepTitles(q, W, H, o) {
  const s = Math.max(W / q.w, H / q.h),
    vw = W / s;
  if (vw > q.w * 0.98) return q;
  const k = Math.min(1, (vw * 0.86) / (q.w * 0.5)),
    x = ((o.px ?? 0.5) - 0.5) * (q.w - vw);
  return {
    ...q,
    clips: q.clips.map(c =>
      c.type !== 'title' || c.text?.shape || c.k?.x?.length
        ? c
        : {
            ...c,
            p: { ...c.p, x },
            text: { ...c.text, size: (c.text?.size || 120) * k, w: Math.round(vw * 0.86), align: 'center' },
          },
    ),
  };
}
export async function framer(p, q, o, setup, burn = true) {
  const W = (o.w || q.w) & ~1,
    H = (o.h || q.h) & ~1,
    same = Math.abs(W / H / (q.w / q.h) - 1) < 0.01;
  if (!same && (o.mode || 'fill') === 'fill') q = keepTitles(q, W, H, o);
  const R = await rig(p, q, setup, burn && same);
  if (same)
    return {
      canvas: R.canvas,
      get lost() {
        return R.C.lost;
      },
      draw: f => R.draw(f, W, H),
      close: R.close,
    };
  const mk = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }),
    out = mk(W, H),
    x = out.getContext('2d', { alpha: false }),
    fill = (o.mode || 'fill') === 'fill';
  let s = fill ? Math.max(W / q.w, H / q.h) : Math.min(W / q.w, H / q.h);
  const cap = Math.min(1, Math.min(R.C.maxTex, 4096) / (Math.max(q.w, q.h) * s)),
    rw = Math.round((q.w * s * cap) / 2) * 2,
    rh = Math.round((q.h * s * cap) / 2) * 2,
    dw = q.w * s,
    dh = q.h * s;
  const k = 1080 / Math.min(W, H),
    y = { ...CAPS, ...q.caps.style }.y,
    cq = { ...q, w: W * k, h: H * k, caps: { ...q.caps, style: { ...q.caps.style, y: o.safe ? Math.min(y, 68) : y } } };
  const tiny = fill ? null : [mk(Math.ceil(W / 40), Math.ceil(H / 40)), mk(Math.ceil(W / 10), Math.ceil(H / 10))];
  let cc;
  x.imageSmoothingQuality = 'high';
  return {
    canvas: out,
    get lost() {
      return R.C.lost;
    },
    async draw(f) {
      await R.draw(f, rw, rh);
      if (R.C.lost) return;
      if (fill) x.drawImage(R.canvas, (W - dw) * (o.px ?? 0.5), (H - dh) * (o.py ?? 0.5), dw, dh);
      else {
        x.fillStyle = '#000';
        x.fillRect(0, 0, W, H);
        if (o.mode === 'blur') {
          // shrinking and enlarging is the blur: canvas filters do nothing in Safari
          let src = R.canvas,
            c = Math.max(W / q.w, H / q.h),
            r = [(W - q.w * c) / 2 / W, (H - q.h * c) / 2 / H, (q.w * c) / W, (q.h * c) / H];
          for (const t of tiny) {
            const g = t.getContext('2d');
            g.imageSmoothingQuality = 'high';
            g.drawImage(src, r[0] * t.width, r[1] * t.height, r[2] * t.width, r[3] * t.height);
            src = t;
            r = [0, 0, 1, 1];
          }
          x.drawImage(src, 0, 0, W, H);
          x.fillStyle = 'rgba(0,0,0,.38)';
          x.fillRect(0, 0, W, H);
        }
        x.drawImage(R.canvas, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
      const t = f / q.fps,
        i = burn && q.caps.on !== false && capAt(q, t);
      if (i) {
        cc ??= mk(W, H);
        drawCaption(cc.getContext('2d'), cq, i, t, W, H);
        x.drawImage(cc, 0, 0);
      }
    },
    close: R.close,
  };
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
      await Promise.all(visibleClips(q, f, seqOf).map(v => F.want(v.c, v.t)));
      if (!C.lost) C.render(q, f, env, W, H);
    },
    close() {
      F.clear();
      C.gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
async function gif(p, q, o, a, n, { onProgress, stop, setup, burn }) {
  const ow = o.w || q.w,
    oh = o.h || q.h,
    k = Math.min(1, 640 / Math.max(ow, oh)),
    W = Math.round((ow * k) / 2) * 2,
    H = Math.round((oh * k) / 2) * 2;
  const { GIFEncoder, quantize, applyPalette } = await import('../lib/gifenc.esm.js'),
    R = await framer(p, q, { ...o, w: W, h: H }, setup, burn),
    c = Object.assign(document.createElement('canvas'), { width: W, height: H }),
    x = c.getContext('2d', { willReadFrequently: true }),
    g = GIFEncoder(),
    fps = q.fps >= 20 ? 20 : 10, // GIF times are whole hundredths of a second
    N = Math.max(1, Math.floor((n / q.fps) * fps));
  try {
    for (let i = 0; i < N; i++) {
      stop();
      await R.draw(a + Math.min(n - 1, Math.floor((i / fps) * q.fps)));
      if (R.lost) throw new Error('The graphics chip was reset during export. Please try again.');
      x.drawImage(R.canvas, 0, 0);
      const d = x.getImageData(0, 0, W, H).data,
        pal = quantize(d, 256);
      g.writeFrame(applyPalette(d, pal), W, H, { palette: pal, delay: 1000 / fps });
      onProgress?.((i + 1) / N);
      await breathe();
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
    if (R.C.lost) throw new Error('The graphics chip was reset. Please try again.');
    return await new Promise(r => R.canvas.toBlob(r, 'image/png'));
  } finally {
    R.close();
  }
}
export { rig };
