// AI denoise. Measures the noise in the photo first, then removes that much and no more.
// The clean version is kept next to the original on the graphics chip, so the Amount slider only blends the two.
import { HEAD, Net, outs } from './detail-net.js';
import { emit } from './store.js';
import { job, toast } from './util.js';

const CORE = 384; // photo pixels per tile
const PAD = 24; // the network looks this far around each pixel
const coarse = matchMedia('(pointer:coarse)').matches;

const VAL = `uniform sampler2D src; uniform float hr; vec3 val(ivec2 q){ return enc(texelFetch(src,mirror(q,textureSize(src,0)),0).rgb/hr); }`;
const SIG = `uniform float sig[8]; uniform float gain; float sigma(float l){ float x=clamp(l,0.,1.)*8.-.5; int i=int(clamp(floor(x),0.,6.)); return clamp(mix(sig[i],sig[i+1],clamp(x-float(i),0.,1.))*gain,.004,.3); }`;
const PACK = `vec3 a=px(q),b=px(q+ivec2(1,0)),c=px(q+ivec2(0,1)),d=px(q+1); o0=vec4(a.r,b.r,c.r,d.r); o1=vec4(a.g,b.g,c.g,d.g); o2=vec4(a.b,b.b,c.b,d.b);`;
const UNPACK = `uniform highp sampler2DArray net; uniform ivec2 off; vec3 res(){ ivec2 g=ivec2(gl_FragCoord.xy)-off,h=g/2; int k=(g.y&1)*2+(g.x&1); return vec3(texelFetch(net,ivec3(h,0),0)[k],texelFetch(net,ivec3(h,1),0)[k],texelFetch(net,ivec3(h,2),0)[k]); }`;
const L = `const vec3 LL=vec3(.299,.587,.114);`;
const PROG = {
  probe: () => HEAD + outs(1) + VAL + `uniform ivec2 at; void main(){ o0=vec4(val(ivec2(gl_FragCoord.xy)+at),1.); }`,
  half: () =>
    HEAD +
    outs(1) +
    VAL +
    `void main(){ ivec2 q=ivec2(gl_FragCoord.xy)*2; o0=vec4((val(q)+val(q+ivec2(1,0))+val(q+ivec2(0,1))+val(q+1))*.25,1.); }`,
  loHalf: () =>
    HEAD +
    outs(4) +
    L +
    SIG +
    `uniform sampler2D lo; uniform ivec2 at; vec3 px(ivec2 q){ return texelFetch(lo,mirror(q,textureSize(lo,0)),0).rgb; }
    void main(){ ivec2 q=ivec2(gl_FragCoord.xy)*2+at; ${PACK} o3=vec4(sigma(dot((a+b+c+d)*.25,LL)),0.,0.,0.); }`,
  hiHalf: () =>
    HEAD + outs(1) + UNPACK + `uniform sampler2D lo; void main(){ o0=vec4(res()-texelFetch(lo,ivec2(gl_FragCoord.xy),0).rgb,1.); }`,
  loFull: () =>
    HEAD +
    outs(4) +
    L +
    SIG +
    VAL +
    `uniform sampler2D diff; uniform ivec2 at; vec3 px(ivec2 q){ ivec2 n=textureSize(src,0),m=mirror(q,n); return val(q)+texture(diff,(vec2(m)+.5)/vec2(textureSize(diff,0)*2)).rgb; }
    void main(){ ivec2 q=ivec2(gl_FragCoord.xy)*2+at; ${PACK} vec2 u=(vec2(mirror(q,textureSize(src,0)))+1.)/vec2(textureSize(src,0)); o3=vec4(sigma(dot(enc(textureLod(src,u,2.).rgb/hr),LL)),0.,0.,0.); }`,
  hiFull: () =>
    HEAD +
    outs(1) +
    UNPACK +
    `uniform float hr,dith; float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    void main(){ vec2 g=gl_FragCoord.xy; vec3 v=clamp(res(),0.,1.); v+=(hash(g)+hash(g+71.7)-1.)*dith; o0=vec4(dec(v)*hr,1.); }`,
};

// Noise against brightness, as 8 values. Uses the flattest blocks, at half size so that noise smeared by the camera's own processing is seen too.
function curveFrom(px, n, tiles) {
  const B = Array.from({ length: 8 }, () => []);
  const all = [];
  const m = n / 2;
  const lo = new Float32Array(m * m * 3);
  for (let t = 0; t < tiles; t++) {
    const d = px[t];
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++)
        for (let c = 0; c < 3; c++) {
          const i = (y * 2 * n + x * 2) * 4 + c;
          lo[(y * m + x) * 3 + c] = (d[i] + d[i + 4] + d[i + n * 4] + d[i + n * 4 + 4]) / 4;
        }
    for (let by = 1; by + 8 < m; by += 8)
      for (let bx = 1; bx + 8 < m; bx += 8) {
        let e = 0;
        let l = 0;
        for (let c = 0; c < 3; c++) {
          let v = 0;
          const g = (x, y) => lo[(y * m + x) * 3 + c];
          for (let y = by; y < by + 8; y++)
            for (let x = bx; x < bx + 8; x++) {
              const r =
                g(x - 1, y - 1) -
                2 * g(x, y - 1) +
                g(x + 1, y - 1) -
                2 * g(x - 1, y) +
                4 * g(x, y) -
                2 * g(x + 1, y) +
                g(x - 1, y + 1) -
                2 * g(x, y + 1) +
                g(x + 1, y + 1);
              v += r * r;
              l += g(x, y) * [0.299, 0.587, 0.114][c];
            }
          e += Math.sqrt(v / 64) / 18;
        }
        l /= 64;
        if (l < 0.012 || l > 0.96) continue; // clipped areas hold no noise
        B[Math.min(7, (l * 8) | 0)].push(e * 2.2);
        all.push(e * 2.2);
      }
  }
  const pick = (a) => a.sort((p, q) => p - q)[(a.length * 0.12) | 0];
  if (all.length < 20) return new Float32Array(8).fill(0.01);
  const mid = pick(all);
  const v = B.map((b) => (b.length > 24 ? Math.min(mid * 2.5, Math.max(mid * 0.5, pick(b))) : null));
  const near = (i, s) => {
    for (let k = i; k >= 0 && k < 8; k += s) if (v[k] != null) return [v[k], Math.abs(k - i)];
    return null;
  };
  return Float32Array.from(v, (x, i) => {
    if (x != null) return x;
    const a = near(i, -1);
    const b = near(i, 1);
    return a && b ? (a[0] * b[1] + b[0] * a[1]) / (a[1] + b[1]) : (a || b || [mid])[0];
  });
}
const T2 = (gl) => gl.TEXTURE_2D;
function measure(E, net, s, hr) {
  const gl = E.gl;
  const n = 128;
  const t = E.get(n, n);
  const out = [];
  const [cx, cy] = s.tw > s.th ? [7, 5] : [5, 7];
  for (let j = 0; j < cy; j++)
    for (let i = 0; i < cx; i++) {
      const at = [Math.max(0, Math.round((s.tw - n) * ((i + 0.5) / cx))) & ~1, Math.max(0, Math.round((s.th - n) * ((j + 0.5) / cy))) & ~1];
      net.draw(net.prog('probe', PROG.probe), t.fb, 0, 0, 0, n, n, [['src', T2(gl), s.t]], (u) => {
        gl.uniform1f(u('hr'), hr);
        gl.uniform2i(u('at'), ...at);
      });
      const d = new Float32Array(n * n * 4);
      gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, d);
      out.push(d);
    }
  E.put(t);
  return curveFrom(out, n, out.length);
}

const overlap = (r, x, y, w, h) => r[0] < x + w && r[0] + r[2] > x && r[1] < y + h && r[1] + r[3] > y;
// rects: photo areas to redo after retouching, or null for everything.
async function clean(E, s, rects, { signal, onp } = {}) {
  const gl = E.gl;
  const net = await Net.load(E, 'denoise');
  const hr = s.headroom || 1;
  const alive = () => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!E.sources.has(s.id)) throw new DOMException('Closed', 'AbortError');
  };
  const sig = (s.noise ||= measure(E, net, s, hr));
  const hw = Math.ceil(s.tw / 2);
  const hh = Math.ceil(s.th / 2);
  const deep = s.lin || (!coarse && s.tw * s.th < 2.6e7); // 16-bit when there is room, otherwise 8-bit with dither
  let dn = s.dn;
  if (!dn) {
    const t = deep
      ? E.tex(s.tw, s.th, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR_MIPMAP_LINEAR)
      : E.tex(s.tw, s.th, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR_MIPMAP_LINEAR);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    dn = { t, fb };
  }
  const lo = E.get(hw, hh);
  const diff = E.get(hw, hh);
  const drop = () => {
    gl.deleteTexture(dn.t);
    gl.deleteFramebuffer(dn.fb);
  };
  try {
    net.draw(net.prog('half', PROG.half), lo.fb, 0, 0, 0, hw, hh, [['src', T2(gl), s.t]], (u) => gl.uniform1f(u('hr'), hr));
    const jobs = [];
    for (const [W, H, full] of [
      [hw, hh, 0],
      [s.tw, s.th, 1],
    ])
      for (let y = 0; y < H; y += CORE)
        for (let x = 0; x < W; x += CORE) {
          const w = Math.min(CORE, W - x);
          const h = Math.min(CORE, H - y);
          const k = full ? 1 : 2;
          const m = full ? PAD * 3 : PAD * 6; // retouched pixels reach this far through both levels
          if (rects && !rects.some((r) => overlap(r, x * k - m, y * k - m, w * k + 2 * m, h * k + 2 * m))) continue;
          jobs.push([x, y, w, h, full]);
        }
    const S = CORE / 2 + PAD;
    for (let i = 0; i < jobs.length; i++) {
      alive();
      const [x, y, w, h, full] = jobs[i];
      const at = [x - PAD, y - PAD];
      const out = net.run(S, S, (fb) =>
        net.draw(
          net.prog(full ? 'loFull' : 'loHalf', full ? PROG.loFull : PROG.loHalf),
          fb,
          4,
          0,
          0,
          S,
          S,
          full
            ? [
                ['src', T2(gl), s.t],
                ['diff', T2(gl), diff.t],
              ]
            : [['lo', T2(gl), lo.t]],
          (u) => {
            gl.uniform2i(u('at'), ...at);
            gl.uniform1fv(u('sig'), sig);
            gl.uniform1f(u('gain'), full ? 1.5 : 0.75);
            if (full) gl.uniform1f(u('hr'), hr);
          },
        ),
      );
      const arr = ['net', gl.TEXTURE_2D_ARRAY, out];
      net.draw(
        net.prog(full ? 'hiFull' : 'hiHalf', full ? PROG.hiFull : PROG.hiHalf),
        full ? dn.fb : diff.fb,
        0,
        x,
        y,
        w,
        h,
        full ? [arr] : [arr, ['lo', T2(gl), lo.t]],
        (u) => {
          gl.uniform2i(u('off'), ...at);
          if (full) {
            gl.uniform1f(u('hr'), hr);
            gl.uniform1f(u('dith'), deep ? 0 : 1 / 255);
          }
        },
      );
      await net.settle();
      onp?.((i + 1) / jobs.length);
    }
    alive();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, dn.t);
    gl.generateMipmap(gl.TEXTURE_2D);
    s.dn = dn;
  } catch (e) {
    if (s.dn !== dn) drop();
    throw e;
  } finally {
    E.put(lo, diff);
    net.free();
  }
}

let chain = Promise.resolve(); // one photo at a time
export const denoiseReady = (s) => !!s.dn && !s.dirty?.length;
export function denoise(E, s, { name = '', onp, signal } = {}) {
  if (denoiseReady(s)) return Promise.resolve(true);
  if (s.dnBusy) return s.dnBusy;
  const j = onp ? null : job(`Denoising ${name || 'photo'}`);
  const run = async () => {
    const rects = s.dn ? s.dirty : null;
    s.dirty = null;
    try {
      await clean(E, s, rects, { signal: signal || j?.signal, onp: onp || ((v) => j.set(v)) });
      return !s.dirty?.length || run();
    } catch (e) {
      if (rects) s.dirty = [...rects, ...(s.dirty || [])];
      throw e;
    }
  };
  const p = chain.then(run).finally(() => {
    j?.done();
    s.dnBusy = null;
  });
  chain = p.catch(() => {});
  return (s.dnBusy = p);
}
// For the open photo: work in the background, then ask for a redraw. A cancel holds until the slider moves again.
export function denoiseSoon(E, s, p, name) {
  if (denoiseReady(s) || s.dnBusy || s.dnStop === p.dn) return;
  denoise(E, s, { name }).then(
    () => emit('denoised', s),
    (e) => {
      s.dnStop = p.dn;
      if (e.name !== 'AbortError') toast(e.message, 6000);
    },
  );
}
