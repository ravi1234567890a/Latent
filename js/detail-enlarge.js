// AI enlarging on the graphics chip. Falls back to the smaller model on the processor if the chip cannot run it.
import { upscale as small } from './ai.js';
import { HEAD, Net, outs } from './detail-net.js';
import { engine } from './core.js';
import { canvas } from './util.js';

const CORE = 192; // source pixels per tile
const PAD = 20;
const IN = () =>
  HEAD +
  outs(1) +
  `uniform sampler2D src; uniform ivec2 at; void main(){ o0=vec4(texelFetch(src,mirror(ivec2(gl_FragCoord.xy)+at,textureSize(src,0)),0).rgb,0.); }`;
// The network gives a 4x result as a correction to the plain enlargement. For 2x, each 2x2 block is averaged.
const OUT = () =>
  HEAD +
  outs(1) +
  `uniform sampler2D src; uniform highp sampler2DArray net; uniform ivec2 at; uniform int pad,f;
  vec3 big(ivec2 g){ ivec2 h=g/4+pad; int y=g.y&3,x=g.x&3; return vec3(texelFetch(net,ivec3(h,y),0)[x],texelFetch(net,ivec3(h,4+y),0)[x],texelFetch(net,ivec3(h,8+y),0)[x])+texelFetch(src,g/4+at,0).rgb; }
  void main(){ ivec2 q=ivec2(gl_FragCoord.xy); vec3 c=f==4?big(q):(big(q*2)+big(q*2+ivec2(1,0))+big(q*2+ivec2(0,1))+big(q*2+1))*.25; o0=vec4(clamp(c,0.,1.),1.); }`;

async function gpu(src, k, onp, signal) {
  const E = engine();
  const gl = E.gl;
  const net = await Net.load(E, 'enlarge');
  const W = src.width;
  const H = src.height;
  const out = canvas(W * k, H * k);
  const x2 = out.getContext('2d');
  if (!x2) throw new Error('This device ran out of memory for that size. Try a smaller size.');
  const tex = E.tex(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
  const cw = Math.min(CORE, W);
  const ch = Math.min(CORE, H);
  const t = E.get(cw * k, ch * k, 'b');
  const nx = Math.ceil(W / CORE);
  const ny = Math.ceil(H / CORE);
  try {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const x = i * CORE;
        const y = j * CORE;
        const w = Math.min(CORE, W - x);
        const h = Math.min(CORE, H - y);
        const S = [cw + 2 * PAD, ch + 2 * PAD];
        const r = net.run(...S, (fb) =>
          net.draw(net.prog('in', IN), fb, 1, 0, 0, ...S, [['src', gl.TEXTURE_2D, tex]], (u) => gl.uniform2i(u('at'), x - PAD, y - PAD)),
        );
        net.draw(
          net.prog('out', OUT),
          t.fb,
          0,
          0,
          0,
          w * k,
          h * k,
          [
            ['src', gl.TEXTURE_2D, tex],
            ['net', gl.TEXTURE_2D_ARRAY, r],
          ],
          (u) => {
            gl.uniform2i(u('at'), x, y);
            gl.uniform1i(u('pad'), PAD);
            gl.uniform1i(u('f'), k);
          },
        );
        await net.settle();
        const im = new ImageData(w * k, h * k);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        gl.readPixels(0, 0, w * k, h * k, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(im.data.buffer));
        x2.putImageData(im, x * k, y * k);
        onp?.((j * nx + i + 1) / (nx * ny));
      }
    return out;
  } finally {
    E.put(t);
    gl.deleteTexture(tex);
    net.free();
  }
}
// src: canvas. k: 2 or 4. Returns a canvas.
export async function upscale(src, k, onp, signal) {
  try {
    return await gpu(src, k, onp, signal);
  } catch (e) {
    if (e.name === 'AbortError' || engine().lost) throw e;
    console.warn('enlarge:', e.message);
    return small(src, k, onp, signal);
  }
}
