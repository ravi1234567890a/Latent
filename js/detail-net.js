// Runs small convolutional networks on the graphics chip with plain WebGL2, inside the editor's own context.
// Pixels go from the photo's texture to the result's texture without a trip through the CPU.
import { loadJSON } from './util.js';

const VS = `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray;
vec3 enc(vec3 c){ c=max(c,0.); return mix(12.92*c,1.055*pow(max(c,1e-7),vec3(1./2.4))-.055,step(.0031308,c)); }
vec3 dec(vec3 c){ c=max(c,0.); return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
ivec2 mirror(ivec2 q, ivec2 n){ q=abs(q); return clamp(n-1-abs(n-1-q),ivec2(0),n-1); }
`;
const outs = (n) => Array.from({ length: n }, (_, i) => `layout(location=${i}) out vec4 o${i};`).join('');

// One 3x3 convolution: nIn feature layers (4 channels each) in, nOut out. Weights are packed as 4x4 blocks.
const convFS = (nIn, nOut) =>
  HEAD +
  outs(nOut) +
  `uniform highp sampler2DArray t; uniform int base; uniform vec4 slope[${nIn}]; uniform vec4 bias[${nOut}];
  layout(std140) uniform K { mat4 k[${nIn * 9 * nOut}]; };
  void main(){ ivec2 q=ivec2(gl_FragCoord.xy), m=textureSize(t,0).xy-1; ${Array.from({ length: nOut }, (_, i) => `vec4 r${i}=bias[${i}];`).join('')} int i=0;
   for(int l=0;l<${nIn};l++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec4 v=texelFetch(t,ivec3(clamp(q+ivec2(x,y),ivec2(0),m),l+base),0); v=max(v,0.)+slope[l]*min(v,0.);
     ${Array.from({ length: nOut }, (_, i) => `r${i}+=k[i+${i}]*v;`).join('')} i+=${nOut}; }
   ${Array.from({ length: nOut }, (_, i) => `o${i}=r${i};`).join('')} }`;

const half = (u16) => {
  const f = new Float32Array(u16.length);
  for (let i = 0; i < f.length; i++) {
    const h = u16[i];
    const e = (h >> 10) & 31;
    const m = h & 1023;
    f[i] = (h & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : (m / 1024) * 2 ** -14);
  }
  return f;
};

export class Net {
  static async load(E, name) {
    E.nets ||= {};
    return (E.nets[name] ||= loadJSON(`models/${name}.json`)
      .then((m) => new Net(E, m))
      .catch((e) => {
        delete E.nets[name];
        throw e;
      }));
  }
  constructor(E, model) {
    const gl = (this.gl = E.gl);
    this.E = E;
    this.progs = {};
    const s = atob(model.data);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i);
    const w = half(new Uint16Array(b.buffer));
    const maxMats = Math.floor(gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE) / 64);
    let at = 0;
    this.layers = model.layers.map(([cin, cout], li) => {
      const I = Math.ceil(cin / 4);
      const O = Math.ceil(cout / 4);
      const W = w.subarray(at, (at += cin * cout * 9));
      const B = w.subarray(at, (at += cout));
      const bias = new Float32Array(O * 4);
      bias.set(B);
      const slope = new Float32Array(I * 4);
      if (!li) slope.fill(1);
      else if (model.slopes) slope.set(model.slopes[li - 1]);
      const passes = [];
      for (let g = 0; g < O; g += 4) {
        const n = Math.min(4, O - g);
        const step = Math.max(1, Math.min(I, Math.floor(maxMats / (9 * n))));
        for (let a = 0; a < I; a += step) {
          const c = Math.min(step, I - a);
          const d = new Float32Array(c * 9 * n * 16);
          let i = 0;
          for (let l = 0; l < c; l++)
            for (let t = 0; t < 9; t++)
              for (let o = 0; o < n; o++)
                for (let col = 0; col < 4; col++)
                  for (let r = 0; r < 4; r++, i++) {
                    const ci = (a + l) * 4 + col;
                    const co = (g + o) * 4 + r;
                    if (ci < cin && co < cout) d[i] = W[(co * cin + ci) * 9 + t];
                  }
          const ubo = gl.createBuffer();
          gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
          gl.bufferData(gl.UNIFORM_BUFFER, d, gl.STATIC_DRAW);
          passes.push({
            g,
            n,
            a,
            c,
            ubo,
            bias: a ? new Float32Array(n * 4) : bias.slice(g * 4, (g + n) * 4),
            slope: slope.slice(a * 4, (a + c) * 4),
          });
        }
      }
      return { I, O, passes };
    });
    this.depth = Math.max(...this.layers.map((l) => l.O), this.layers[0].I);
  }
  prog(key, fs) {
    if (this.progs[key]) return this.progs[key];
    const gl = this.gl;
    const p = gl.createProgram();
    for (const [t, s] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, fs()],
    ]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(key + ' shader: ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(key + ' link: ' + gl.getProgramInfoLog(p));
    const k = gl.getUniformBlockIndex(p, 'K');
    if (k !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, k, 0);
    const loc = {};
    return (this.progs[key] = { p, at: (n) => (n in loc ? loc[n] : (loc[n] = gl.getUniformLocation(p, n))) });
  }
  // Two stacks of feature layers that take turns as input and output.
  size(w, h) {
    if (this.bufs?.w === w && this.bufs.h === h) return;
    this.free();
    const gl = this.gl;
    const mk = () => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, w, h, this.depth);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.NEAREST);
      const fb = [];
      for (let g = 0; g < this.depth; g += 4) {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        for (let i = 0; i < Math.min(4, this.depth - g); i++)
          gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t, 0, g + i);
        fb.push(f);
      }
      return { t, fb };
    };
    this.bufs = { w, h, x: [mk(), mk()] };
  }
  free() {
    for (const b of this.bufs?.x || []) {
      this.gl.deleteTexture(b.t);
      b.fb.forEach((f) => this.gl.deleteFramebuffer(f));
    }
    this.bufs = null;
  }
  // Draws one pass. tex: [name, target, texture]; set: (at, gl) => void
  draw(P, fb, n, x, y, w, h, tex, set) {
    const gl = this.gl;
    gl.useProgram(P.p);
    tex.forEach(([name, target, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(target, t);
      gl.uniform1i(P.at(name), i);
    });
    set(P.at, gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (n) gl.drawBuffers([0, 1, 2, 3].slice(0, n).map((i) => gl.COLOR_ATTACHMENT0 + i));
    gl.viewport(x, y, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // input(fbo) fills the first stack. Returns the texture array that holds the result.
  run(w, h, input) {
    const gl = this.gl;
    this.size(w, h);
    let [a, b] = this.bufs.x;
    input(a.fb[0]);
    for (const L of this.layers) {
      for (const q of L.passes) {
        const P = this.prog(`conv${q.c}x${q.n}`, () => convFS(q.c, q.n));
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, q.ubo);
        if (q.a) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
        }
        this.draw(P, b.fb[q.g / 4], q.n, 0, 0, w, h, [['t', gl.TEXTURE_2D_ARRAY, a.t]], (at) => {
          gl.uniform1i(at('base'), q.a);
          gl.uniform4fv(at('slope'), q.slope);
          gl.uniform4fv(at('bias'), q.bias);
        });
        gl.disable(gl.BLEND);
      }
      [a, b] = [b, a];
    }
    return a.t;
  }
  // Wait until the graphics chip has caught up, so the page stays responsive and a long job can be cancelled.
  async settle() {
    const gl = this.gl;
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    for (;;) {
      await new Promise((r) => setTimeout(r, 4));
      if (gl.isContextLost()) throw new Error('The graphics chip was reset by the browser.');
      const s = gl.clientWaitSync(f, 0, 0);
      if (s === gl.ALREADY_SIGNALED || s === gl.CONDITION_SATISFIED) break;
      if (s === gl.WAIT_FAILED) break;
    }
    gl.deleteSync(f);
  }
}
export { HEAD, outs };
