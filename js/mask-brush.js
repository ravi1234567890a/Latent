// Brush masks, painted by the graphics chip. Strokes stay stored as vectors, so masks copy cleanly to other photos.
// Canvas blur is not available in Safari, so nothing here depends on it.
import { plain } from './ai.js';

const VS = `#version 300 es
in vec4 seg; in vec2 rad; in vec2 corner; in vec3 c0,c1; uniform vec2 dims; uniform float px,spread; out vec2 P; flat out vec4 S; flat out vec2 R; flat out vec3 A,B;
void main(){ vec2 a=seg.xy,b=seg.zw,d=b-a; float l=length(d); d=l>1e-7?d/l:vec2(1.,0.); vec2 n=vec2(-d.y,d.x); float r=max(rad.x,rad.y)*spread+px*2.;
 P=mix(a,b,corner.x*.5+.5)+d*corner.x*r+n*corner.y*r; S=seg; R=rad; A=c0; B=c1; gl_Position=vec4(P/dims*2.-1.,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; out vec4 o;
`;
const SHADERS = {
  // Union of round-ended segments. core = share of the radius that is solid before softening.
  hard: [
    VS,
    HEAD +
      `in vec2 P; flat in vec4 S; flat in vec2 R; uniform float px,core;
  void main(){ vec2 d=S.zw-S.xy; float t=clamp(dot(P-S.xy,d)/max(dot(d,d),1e-12),0.,1.); float r=max(mix(R.x,R.y,t)*core,px*.5); o=vec4(clamp((r-length(P-S.xy-d*t))/px+.5,0.,1.)); }`,
  ],
  // Edge-aware stroke: soft by distance, and limited to colours like the one under the brush centre at that spot.
  edge: [
    VS,
    HEAD +
      `in vec2 P; flat in vec4 S; flat in vec2 R; flat in vec3 A,B; uniform float px,core,soft; uniform vec2 dims; uniform sampler2D photo;
  float erf(float x){ return sign(x)*sqrt(1.-exp(-1.2732395*x*x)); }
  void main(){ vec2 d=S.zw-S.xy; float t=clamp(dot(P-S.xy,d)/max(dot(d,d),1e-12),0.,1.); float q=length(P-S.xy-d*t), r=max(mix(R.x,R.y,t),px); float h=r*core, s=max(r*soft*1.41421,px*.5);
   float m=.5*(erf((h-q)/s)+erf((h+q)/s)); vec2 u=P/dims,g=1./vec2(textureSize(photo,0)); vec3 e=texture(photo,u).rgb*2.; for(int i=0;i<4;i++){ vec2 v=vec2(i<2?g.x:-g.x,(i&1)==0?g.y:-g.y); e+=texture(photo,u+v).rgb; } e=e/6.-mix(A,B,t); float y=dot(e,vec3(.299,.587,.114)); vec3 c=e-y; float k=sqrt(y*y*.8+dot(c,c)*3.); o=vec4(m*(1.-smoothstep(.08,.22,k))); }`,
  ],
};
const QUAD = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
SHADERS.blur = [
  QUAD,
  HEAD +
    `in vec2 uv; uniform sampler2D t; uniform vec2 dir; uniform float sg; void main(){ float s=texture(t,uv).r,w=1.,k=max(1.,sg*3./16.); for(float i=1.;i<=16.;i++){ float d=i*k,g=exp(-d*d/(2.*sg*sg)); s+=(texture(t,uv+dir*d).r+texture(t,uv-dir*d).r)*g; w+=2.*g; } o=vec4(s/w); }`,
];
// First version of "stay inside edges", kept so that earlier strokes look the same.
SHADERS.near = [
  QUAD,
  HEAD +
    `in vec2 uv; uniform sampler2D t,photo; uniform vec3 refs[24]; uniform int n; void main(){ vec3 c=texture(photo,uv).rgb*255.; float m=1e9; for(int i=0;i<n;i++){ vec3 d=c-refs[i]; m=min(m,dot(d,d)); } o=vec4(texture(t,uv).r*clamp(1.6-sqrt(m)/38.,0.,1.)); }`,
];
SHADERS.lay = [
  QUAD,
  HEAD + `in vec2 uv; uniform sampler2D t; uniform float ink,flow; void main(){ o=vec4(vec3(ink),texture(t,uv).r*flow); }`,
];

const kits = new WeakMap();
function kit(E) {
  let k = kits.get(E);
  if (k) return k;
  const gl = E.gl,
    prog = {};
  for (const [name, src] of Object.entries(SHADERS)) {
    const p = gl.createProgram();
    [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].forEach((type, i) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src[i]);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`brush ${name}: ${gl.getShaderInfoLog(sh)}`);
      gl.attachShader(p, sh);
    });
    ['seg', 'rad', 'corner', 'c0', 'c1'].forEach((a, i) => src[0] === VS && gl.bindAttribLocation(p, i, a));
    if (src[0] === QUAD) gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    const loc = {};
    prog[name] = { p, u: (n) => (loc[n] ??= gl.getUniformLocation(p, n)) };
  }
  // Array state of its own, so the engine's full-screen triangle is left alone.
  const vao = gl.createVertexArray(),
    buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  let off = 0;
  [4, 2, 2, 3, 3].forEach((n, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, 56, off);
    off += n * 4;
  });
  gl.bindVertexArray(null);
  kits.set(E, (k = { prog, vao, buf }));
  return k;
}

// ---------- strokes ----------
const hashes = new WeakMap();
function strokeHash(st) {
  const hit = hashes.get(st);
  if (hit && hit.n === st.pts.length) return hit.h;
  let h = 17;
  const add = (v) => (h = (Math.imul(h, 31) + Math.round(v * 1e4)) | 0);
  for (const v of [st.r, st.soft, st.flow, +!!st.erase, +(st.auto || 0)]) add(v);
  for (const p of st.pts) for (let i = 0; i < p.length; i++) add(p[i]);
  hashes.set(st, { n: st.pts.length, h });
  return h;
}
const chain = (strokes) => {
  const o = [0];
  for (const st of strokes) o.push((Math.imul(o.at(-1), 33) ^ strokeHash(st)) | 0);
  return o;
};

function photoTex(E, s) {
  const pl = plain(E, s);
  if (s.plainTex?.of !== pl) {
    if (s.plainTex) E.gl.deleteTexture(s.plainTex.t);
    const gl = E.gl;
    s.plainTex = { of: pl, t: E.tex(pl.W, pl.H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pl.id.data.buffer)) };
  }
  return { pl, t: s.plainTex.t };
}
const colourAt = (pl, [a, b]) => {
  const x = Math.min(pl.W - 2, Math.max(1, (a * pl.W) | 0)),
    y = Math.min(pl.H - 2, Math.max(1, (b * pl.H) | 0)),
    o = [0, 0, 0];
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) for (let c = 0; c < 3; c++) o[c] += pl.id.data[((y + j) * pl.W + x + i) * 4 + c] / 2295;
  return o;
};

function lay(E, s, st, acc) {
  const gl = E.gl,
    { prog, vao, buf } = kit(E),
    W = acc.w,
    H = acc.h,
    L = Math.max(W, H),
    dims = [W / L, H / L],
    local = st.auto === 2,
    soft = st.soft / 100,
    core = 1 - soft * 0.55,
    sig = st.r * soft * 0.42; // blur, as a share of the long edge
  // Wide blurs need few pixels, so they are drawn small.
  const k = local ? 1 : Math.min(1, 8 / Math.max(1e-6, sig * L)),
    w = Math.max(2, Math.round(W * k)),
    h = Math.max(2, Math.round(H * k)),
    px = 1 / Math.max(w, h);
  const ph = st.auto ? photoTex(E, s) : null;
  // Area this stroke can touch.
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const [a, b] of st.pts) {
    x0 = Math.min(x0, a);
    x1 = Math.max(x1, a);
    y0 = Math.min(y0, b);
    y1 = Math.max(y1, b);
  }
  const pad = st.r * 1.1 + sig * 3 + px * 3;
  const box = (W, H) => {
    const a = Math.max(0, Math.floor((x0 - pad / dims[0]) * W)),
      b = Math.max(0, Math.floor((y0 - pad / dims[1]) * H));
    return [a, b, Math.max(0, Math.min(W, Math.ceil((x1 + pad / dims[0]) * W)) - a), Math.max(0, Math.min(H, Math.ceil((y1 + pad / dims[1]) * H)) - b)];
  };
  // Two triangles per segment.
  const n = Math.max(1, st.pts.length - 1),
    data = new Float32Array(n * 6 * 14),
    zero = [0, 0, 0];
  let i = 0,
    ca = local ? colourAt(ph.pl, st.pts[0]) : zero;
  for (let q = 0; q < n; q++) {
    const a = st.pts[q],
      b = st.pts[q + 1] || a,
      cb = local ? colourAt(ph.pl, b) : zero;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      data.set([a[0] * dims[0], a[1] * dims[1], b[0] * dims[0], b[1] * dims[1], st.r * (a[2] ?? 1), st.r * (b[2] ?? 1), u, v, ...ca, ...cb], i);
      i += 14;
    }
    ca = cb;
  }
  const bind = (name, tex, out, B) => {
    const P = prog[name];
    gl.useProgram(P.p);
    let slot = 0;
    for (const [u, t] of Object.entries(tex)) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(P.u(u), slot++);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    gl.viewport(0, 0, out.w, out.h);
    gl.scissor(...B);
    return P;
  };
  gl.enable(gl.SCISSOR_TEST);
  let A = E.get(w, h, 'r');
  const small = box(w, h);
  let P = bind(local ? 'edge' : 'hard', local ? { photo: ph.t } : {}, A, small);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform2fv(P.u('dims'), dims);
  gl.uniform1f(P.u('px'), px);
  gl.uniform1f(P.u('core'), core);
  gl.uniform1f(P.u('spread'), local ? Math.max(1, core + soft * 1.1) : 1);
  if (local) gl.uniform1f(P.u('soft'), soft * 0.42);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  gl.enable(gl.BLEND);
  gl.blendEquation(gl.MAX);
  gl.drawArrays(gl.TRIANGLES, 0, n * 6);
  gl.disable(gl.BLEND);
  gl.blendEquation(gl.FUNC_ADD);
  gl.bindVertexArray(null);
  const pass = (name, tex, set) => {
    const B = E.get(w, h, 'r');
    set(bind(name, tex, B, small));
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    E.put(A);
    A = B;
  };
  if (ph && !local) {
    const m = Math.min(24, st.pts.length),
      refs = new Float32Array(72);
    for (let i = 0; i < m; i++) {
      const [a, b] = st.pts[Math.floor((i * st.pts.length) / m)],
        { W, H, id } = ph.pl,
        q = (Math.min(H - 1, Math.max(0, (b * H) | 0)) * W + Math.min(W - 1, Math.max(0, (a * W) | 0))) * 4;
      refs.set(id.data.subarray(q, q + 3), i * 3);
    }
    pass('near', { t: A.t, photo: ph.t }, (P) => {
      gl.uniform3fv(P.u('refs'), refs);
      gl.uniform1i(P.u('n'), m);
    });
  }
  if (soft && !local)
    for (const dir of [[1 / w, 0], [0, 1 / h]])
      pass('blur', { t: A.t }, (P) => {
        gl.uniform2fv(P.u('dir'), dir);
        gl.uniform1f(P.u('sg'), Math.max(0.01, sig * Math.max(w, h)));
      });
  P = bind('lay', { t: A.t }, acc, box(W, H));
  gl.uniform1f(P.u('ink'), st.erase ? 0 : 1);
  gl.uniform1f(P.u('flow'), st.flow / 100);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.disable(gl.BLEND);
  gl.disable(gl.SCISSOR_TEST);
  E.put(A);
}

// ---------- one texture per brush ----------
const wipe = (E, x) => {
  const gl = E.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
};
// Bring the texture of a brush up to date and return it. Only strokes that are new get drawn.
// live: the last stroke is still growing, so everything under it is kept apart.
export function brushTex(E, s, c, W, H, live) {
  const all = c.strokes || [],
    sums = chain(all),
    n = all.length,
    v = `${sums[n]}:${n}`,
    key = c.bmp;
  s.brushes ||= new Map();
  let b = s.brushes.get(key);
  if (b && (b.full.w !== W || b.full.h !== H)) {
    freeBrush(E, s, key);
    b = null;
  }
  if (b && b.v === v) {
    if (!live) dropBase(E, b);
    return b;
  }
  if (!b) {
    b = { full: E.own(W, H, 'r'), n: 0, sum: 0 };
    wipe(E, b.full);
    s.brushes.set(key, b);
  }
  const bake = (upto) => {
    if (b.n > upto || b.sum !== sums[b.n]) {
      wipe(E, b.full);
      b.n = 0;
    }
    for (; b.n < upto; b.n++) lay(E, s, all[b.n], b.full);
    b.sum = sums[upto];
  };
  if (live && n) {
    if (!b.base || b.baseSum !== sums[n - 1]) {
      dropBase(E, b);
      bake(n - 1);
      b.base = b.full;
      b.baseSum = sums[n - 1];
      b.full = E.own(W, H, 'r');
    }
    E.blit(b.base, b.full);
    lay(E, s, all[n - 1], b.full);
    b.n = n;
    b.sum = sums[n];
  } else {
    dropBase(E, b);
    bake(n);
  }
  b.v = v;
  s.bmpTex[key] = b.full.t;
  s.bitmaps[key] = { w: W, h: H, v };
  return b;
}
function dropBase(E, b) {
  if (b.base) E.free(b.base);
  b.base = null;
}
export function freeBrush(E, s, key) {
  const b = s.brushes?.get(key);
  if (!b) return;
  dropBase(E, b);
  E.free(b.full);
  s.brushes.delete(key);
  delete s.bmpTex[key];
  delete s.bitmaps[key];
}
export function freeBrushes(E, s) {
  for (const k of [...(s.brushes?.keys() || [])]) freeBrush(E, s, k);
  if (s.plainTex) E.gl.deleteTexture(s.plainTex.t);
  s.plainTex = null;
}

// Strokes that keep parts of a lens blur sharp, or blur them. The later stroke wins, so each side erases the other.
const twins = new WeakMap();
export function lensPaint(E, s, strokes) {
  if (!strokes?.length) return {};
  const k = Math.min(1, 1600 / Math.max(s.w, s.h)),
    side = (bmp, flip) => {
      const list = strokes.map((st) => {
        if (!flip) return st;
        if (!twins.has(st)) twins.set(st, { ...st, erase: !st.erase });
        return twins.get(st);
      });
      return brushTex(E, s, { bmp, strokes: list }, Math.round(s.w * k), Math.round(s.h * k), E.liveBrush === strokes).full.t;
    };
  // erase is stored for the blurring side: a stroke that keeps something sharp erases blur
  return { paintB: side('lens-blur', false), paintS: side('lens-sharp', true) };
}
