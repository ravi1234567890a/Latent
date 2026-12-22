// WebGL2 editing engine. Works in tiles, so phones can zoom to 1:1 and export full size without running out of memory.
import { VS, FS } from './shaders.js';
import { HUE_DEG, isLin, VIG_REACH, VIG_STYLES } from './params.js';
import { regionCurve } from './light-tone.js';
import { grainNoise, random } from './grain.js';
import { mapping } from './geometry.js';
import { canvas, clamp } from './util.js';
import { buildMask, changesPhoto, tileBox, sweepMasks } from './mask-build.js';
import { freeBrushes, lensPaint } from './mask-brush.js';

const f16 = new Float32Array(1),
  i32 = new Int32Array(f16.buffer);
export const toHalf = (v) => {
  f16[0] = v;
  const x = i32[0],
    e = ((x >> 23) & 255) - 112;
  if (e <= 0) return e < -10 ? 0 : ((x & 0x7fffff) | 0x800000) >> (14 - e);
  return Math.min(0x7bff, (e << 10) | ((x >> 13) & 0x3ff));
};
export const encS = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055),
  decS = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function rgb2lab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export const hueDir = (deg) => {
  const f = (n) => {
    const k = (n + deg / 30) % 12;
    return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  const [, a, b] = rgb2lab(decS(f(0)), decS(f(8)), decS(f(4))),
    L = Math.hypot(a, b);
  return [a / L, b / L];
};

// ---------- colour maths prepared on the CPU ----------
const mm = (a, b) => {
  const r = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
  return r;
};
const planck = (T) => {
  const x =
    T < 4000
      ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991
      : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039;
  const y =
    T < 2222
      ? -1.1063814 * x ** 3 - 1.3481102 * x * x + 2.18555832 * x - 0.20219683
      : T < 4000
        ? -0.9549476 * x ** 3 - 1.37418593 * x * x + 2.09137015 * x - 0.16748867
        : 3.081758 * x ** 3 - 5.8733867 * x * x + 3.75112997 * x - 0.37001483;
  return [x, y];
};
const BR = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296],
  BI = [0.9869929, -0.1470543, 0.1599627, 0.4323053, 0.5183603, 0.0492912, -0.0085287, 0.0400428, 0.9684867];
const RX = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041],
  XR = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];
export function wbMatrix(temp, tint) {
  if (!temp && !tint) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mir = 1e6 / 6504 - (temp > 0 ? temp * 1.12 : temp * 1.9);
  let [x, y] = planck(1e6 / mir);
  const [x0, y0] = planck(6504);
  y += tint * 0.00042;
  x -= tint * 0.00008;
  const X = (x, y) => [x / y, 1, (1 - x - y) / y],
    ap = (m, v) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
  const a = ap(BR, X(x, y)),
    b = ap(BR, X(x0, y0));
  const D = [b[0] / a[0], 0, 0, 0, b[1] / a[1], 0, 0, 0, b[2] / a[2]];
  let M = mm(XR, mm(BI, mm(D, mm(BR, RX))));
  const g = ap(M, [1, 1, 1]),
    Y = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
  return M.map((v) => v / Y);
}
export function calMatrix(p) {
  const f = (i, h, s) => {
    const c = [0, 0, 0];
    c[i] = 1;
    h /= 100;
    s /= 100;
    c[(i + (h > 0 ? 1 : 2)) % 3] = Math.abs(h) * 0.28;
    const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return c.map((v) => l + (v - l) * (1 + s * 0.5));
  };
  const R = f(0, p.cRh, p.cRs),
    G = f(1, p.cGh, p.cGs),
    B = f(2, p.cBh, p.cBs);
  const m = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]];
  for (let r = 0; r < 3; r++) {
    const s = m[r * 3] + m[r * 3 + 1] + m[r * 3 + 2];
    for (let c = 0; c < 3; c++) m[r * 3 + c] /= s;
  }
  return m;
}
export function spline(pts) {
  // monotone cubic
  const p = [...pts].sort((a, b) => a[0] - b[0]),
    n = p.length;
  if (n < 2) return (x) => x;
  const d = [],
    m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i],
      b = m[i + 1] / d[i],
      s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0],
      t = (x - p[i][0]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
export const paramCurve = (p) => {
  if ((p.curveV ?? 1) > 1) return regionCurve(p);
  const g = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
  return (x) =>
    clamp(
      x +
        ((p.pSh * g(x, 0.13, 0.13) + p.pDa * g(x, 0.34, 0.16) + p.pLi * g(x, 0.64, 0.16) + p.pHi * g(x, 0.87, 0.12)) / 100) *
          0.16 *
          Math.min(1, x * 8, (1 - x) * 8),
    );
};
const curveOn = (p) => p.pHi || p.pLi || p.pDa || p.pSh || Object.values(p.curves).some((c) => !isLin(c));

// ---------- edge-aware light map ----------
export function boxf(a, w, h, r) {
  const t = new Float32Array(a.length),
    o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    let s = 0,
      n = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) {
        s += a[y * w + x + r];
        n++;
      }
      if (x - r - 1 >= 0) {
        s -= a[y * w + x - r - 1];
        n--;
      }
      if (x >= 0) t[y * w + x] = s / n;
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0,
      n = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) {
        s += t[(y + r) * w + x];
        n++;
      }
      if (y - r - 1 >= 0) {
        s -= t[(y - r - 1) * w + x];
        n--;
      }
      if (y >= 0) o[y * w + x] = s / n;
    }
  }
  return o;
}
export function guided(I, P, w, h, r, eps) {
  const n = I.length,
    mul = (a, b) => {
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = a[i] * b[i];
      return o;
    };
  const mI = boxf(I, w, h, r),
    mP = P === I ? mI : boxf(P, w, h, r),
    cII = boxf(mul(I, I), w, h, r),
    cIP = P === I ? cII : boxf(mul(I, P), w, h, r);
  const a = new Float32Array(n),
    b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (cIP[i] - mI[i] * mP[i]) / (cII[i] - mI[i] ** 2 + eps);
    b[i] = mP[i] - a[i] * mI[i];
  }
  return [boxf(a, w, h, r), boxf(b, w, h, r)];
}

const SMOOTH = 0.05; // color differences above about this size count as real edges
const usesSmooth = (p) => {
  if ((p.mixV ?? 1) < 2) return false;
  if (p.points?.some((q) => q.h || q.s || q.l || q.v)) return true;
  return [0, 1, 2, 3, 4, 5, 6, 7].some((i) => (p.mono ? p['bw' + i] : p['hue' + i] || p['sat' + i] || p['lum' + i]));
};

export class Engine {
  constructor() {
    this.cv = canvas(16, 16);
    const gl = (this.gl = this.cv.getContext('webgl2', {
      premultipliedAlpha: true,
      alpha: true,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    }));
    if (!gl) throw new Error('This browser has no WebGL2, which the editor needs.');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('This device cannot render to half-float textures, which the editor needs.');
    gl.getExtension('OES_texture_float_linear');
    this.max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
    this.progs = {};
    this.pool = [];
    this.luts = {};
    this.maskCache = new Map();
    this.frame = 0;
    this.sources = new Map();
    this.lost = false;
    this.cv.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.onlost?.();
    });
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const n = new Uint8Array(256 * 256 * 4),
      rnd = random(7);
    for (let i = 0; i < n.length; i++) n[i] = 127.5 + (rnd() + rnd() + rnd() - 1.5) * 85;
    this.grain = this.tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, n, gl.LINEAR, gl.REPEAT);
    this.grain2 = this.tex(512, 512, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, grainNoise(512), gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.black = this.tex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.crv = this.tex(1024, 2, gl.RGBA16F, gl.RGBA, gl.FLOAT, null);
  }
  tex(w, h, ifmt, fmt, type, data, filter = this.gl.LINEAR, wrap = this.gl.CLAMP_TO_EDGE) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, filter],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, wrap],
      [gl.TEXTURE_WRAP_T, wrap],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    t.w = w;
    t.h = h;
    return t;
  }
  prog(n) {
    if (this.progs[n]) return this.progs[n];
    const gl = this.gl,
      p = gl.createProgram();
    for (const [t, s] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, FS[n]],
    ]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(n + ' shader: ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(n + ' link: ' + gl.getProgramInfoLog(p));
    const u = {},
      c = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < c; i++) {
      const a = gl.getActiveUniform(p, i);
      u[a.name.replace('[0]', '')] = { l: gl.getUniformLocation(p, a.name), t: a.type, n: a.size };
    }
    return (this.progs[n] = { p, u });
  }
  // Run one full-screen pass. out: pooled target, or null for the canvas.
  run(name, un, out, vw, vh) {
    const gl = this.gl,
      { p, u } = this.prog(name);
    gl.useProgram(p);
    let slot = 0;
    for (const k in u) {
      const { l, t, n } = u[k],
        v = un[k];
      if (v === undefined) {
        if (t === gl.SAMPLER_2D) {
          gl.activeTexture(gl.TEXTURE0 + slot);
          gl.bindTexture(gl.TEXTURE_2D, this.black);
          gl.uniform1i(l, slot++);
        } else if (t === gl.SAMPLER_3D) {
          gl.activeTexture(gl.TEXTURE0 + slot);
          gl.bindTexture(gl.TEXTURE_3D, this.idLut());
          gl.uniform1i(l, slot++);
        } else throw new Error(`${name}: missing uniform ${k}`);
        continue;
      }
      switch (t) {
        case gl.SAMPLER_2D:
          gl.activeTexture(gl.TEXTURE0 + slot);
          gl.bindTexture(gl.TEXTURE_2D, v);
          gl.uniform1i(l, slot++);
          break;
        case gl.SAMPLER_3D:
          gl.activeTexture(gl.TEXTURE0 + slot);
          gl.bindTexture(gl.TEXTURE_3D, v);
          gl.uniform1i(l, slot++);
          break;
        case gl.FLOAT:
          n > 1 ? gl.uniform1fv(l, v) : gl.uniform1f(l, v);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(l, v);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(l, v);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(l, v);
          break;
        case gl.INT:
        case gl.BOOL:
          gl.uniform1i(l, +v);
          break;
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(l, true, v);
          break;
        case gl.FLOAT_MAT2:
          gl.uniformMatrix2fv(l, true, v);
          break;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, vw || out.w, vh || out.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return out;
  }
  get(w, h, fmt = 'f') {
    // pooled render target
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    let i = this.pool.findIndex((x) => x.w === w && x.h === h && x.fmt === fmt && !x.busy);
    if (i >= 0) {
      const x = this.pool[i];
      x.busy = true;
      x.age = performance.now();
      return x;
    }
    const x = Object.assign(this.own(w, h, fmt), { busy: true, age: performance.now() });
    this.pool.push(x);
    return x;
  }
  // A render target outside the pool. fmt: f = colour, r = one smooth channel for masks, b = 8-bit.
  own(w, h, fmt) {
    const gl = this.gl,
      t =
        fmt === 'f'
          ? this.tex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null)
          : fmt === 'r'
            ? this.tex(w, h, gl.R16F, gl.RED, gl.HALF_FLOAT, null)
            : this.tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null),
      fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { w, h, fmt, t, fb };
  }
  free(x) {
    this.gl.deleteTexture(x.t);
    this.gl.deleteFramebuffer(x.fb);
  }
  // Copy one target onto another of the same size. box: only this part.
  blit(a, b, [x, y, w, h] = [0, 0, a.w, a.h]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b.fb);
    gl.blitFramebuffer(x, y, x + w, y + h, x, y, x + w, y + h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }
  put(...xs) {
    for (const x of xs) if (x) x.busy = false;
    const free = this.pool.filter((x) => !x.busy).sort((a, b) => b.age - a.age);
    for (const x of free.slice(8)) {
      this.gl.deleteTexture(x.t);
      this.gl.deleteFramebuffer(x.fb);
      this.pool.splice(this.pool.indexOf(x), 1);
    }
  }
  trim() {
    for (const x of this.pool.filter((x) => !x.busy)) {
      this.gl.deleteTexture(x.t);
      this.gl.deleteFramebuffer(x.fb);
    }
    this.pool = this.pool.filter((x) => x.busy);
  }
  idLut() {
    return this.lutTex('id', () => {
      const d = new Uint8Array(32 ** 3 * 3);
      let i = 0;
      for (let b = 0; b < 32; b++)
        for (let g = 0; g < 32; g++)
          for (let r = 0; r < 32; r++) {
            d[i++] = (r / 31) * 255;
            d[i++] = (g / 31) * 255;
            d[i++] = (b / 31) * 255;
          }
      return d;
    });
  }
  lutTex(id, make) {
    if (this.luts[id] || !make) return this.luts[id];
    const gl = this.gl,
      d = make(),
      t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 32, 32, 32, 0, gl.RGB, gl.UNSIGNED_BYTE, d);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    return (this.luts[id] = t);
  }

  // ---------- sources ----------
  // img: ImageBitmap/canvas (sRGB) or {data:Uint16Array half RGBA, w, h} (linear). w,h: full photo size.
  addSource(id, img, w, h, meta = {}) {
    this.dropSource(id);
    const gl = this.gl,
      lin = !!img.data && img.data instanceof Uint16Array,
      tw = lin ? img.w : img.width,
      th = lin ? img.h : img.height;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (lin) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tw, th, 0, gl.RGBA, gl.HALF_FLOAT, img.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    const s = {
      id,
      t,
      img,
      lin,
      tw,
      th,
      w: w || tw,
      h: h || th,
      bitmaps: {},
      bmpTex: {},
      lens: meta.lens || null,
      headroom: lin ? meta.headroom || 1 : 1,
      wide: !!meta.wide, // the numbers are Display P3, not sRGB; the last pass converts them
    };
    this.sources.set(id, s);
    this.analyse(s);
    return s;
  }
  dropSource(id) {
    const s = this.sources.get(id);
    if (!s) return;
    const gl = this.gl;
    gl.deleteTexture(s.t);
    gl.deleteTexture(s.guide);
    freeBrushes(this, s);
    this.dropSnap();
    if (s.dn) {
      gl.deleteTexture(s.dn.t);
      gl.deleteFramebuffer(s.dn.fb);
    }
    for (const t of Object.values(s.bmpTex)) gl.deleteTexture(t);
    for (const [k, m] of this.maskCache)
      if (k.startsWith(id + ':')) {
        gl.deleteTexture(m.t);
        gl.deleteFramebuffer(m.fb);
        this.maskCache.delete(k);
      }
    s.img?.close?.();
    this.sources.delete(id);
  }
  patchSource(s, x, y, cvs) {
    s.ver = (s.ver || 0) + 1;
    const r = [x, y, cvs.width, cvs.height]; // the denoised copy has to redo this area
    (s.patched ||= []).push(r);
    (s.dirty ||= []).push(r);
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, s.t);
    if (s.lin) gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, cvs.w, cvs.h, gl.RGBA, gl.HALF_FLOAT, cvs.half);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, cvs);
  }
  mips(s) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, s.t);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  resetSource(s) {
    s.ver = (s.ver || 0) + 1;
    if (s.patched?.length) s.dirty = [...(s.dirty || []), ...s.patched];
    s.patched = [];
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, s.t);
    if (s.lin) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, s.tw, s.th, 0, gl.RGBA, gl.HALF_FLOAT, s.img.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, s.img);
  }
  analyse(s) {
    const gl = this.gl,
      k = 384 / Math.max(s.tw, s.th),
      w = Math.max(8, Math.round(s.tw * Math.min(1, k))),
      h = Math.max(8, Math.round(s.th * Math.min(1, k)));
    const r = this.get(w, h);
    this.run('base', this.baseU(s, null, [0, 0, 1, 1], w, h), r);
    const px = new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
    this.put(r);
    const L = new Float32Array(w * h),
      dk = new Float32Array(w * h);
    for (let i = 0; i < L.length; i++) {
      const a = px[i * 4],
        b = px[i * 4 + 1],
        c = px[i * 4 + 2];
      L[i] = Math.log2(Math.max(0.2126 * a + 0.7152 * b + 0.0722 * c, 1e-5) + 1e-4);
      dk[i] = Math.min(a, b, c);
    }
    const [a1, b1] = guided(L, L, w, h, Math.round(w / 14), 0.35),
      [a2, b2] = guided(L, L, w, h, Math.max(3, Math.round(w / 48)), 0.12);
    const g = new Float32Array(w * h * 4);
    for (let i = 0; i < L.length; i++) {
      g[i * 4] = a1[i];
      g[i * 4 + 1] = b1[i];
      g[i * 4 + 2] = a2[i];
      g[i * 4 + 3] = b2[i];
    }
    s.guide = this.tex(w, h, gl.RGBA16F, gl.RGBA, gl.FLOAT, g);
    const idx = [...dk.keys()].sort((p, q) => dk[q] - dk[p]).slice(0, Math.max(8, (L.length / 200) | 0));
    const air = [0, 0, 0];
    for (const i of idx) for (let c = 0; c < 3; c++) air[c] += px[i * 4 + c] / idx.length;
    const mx = Math.max(...air, 0.25);
    s.air = air.map((v) => clamp(v * 0.7 + mx * 0.3, 0.2, 1));
    s.small = { w, h, px, L };
  }
  setBitmap(s, key, data, w, h) {
    const gl = this.gl;
    if (s.bmpTex[key]) gl.deleteTexture(s.bmpTex[key]);
    s.bitmaps[key] = { data, w, h };
    s.bmpTex[key] = this.tex(w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, data);
  }

  // ---------- passes ----------
  baseU(s, p, rect, w, h) {
    const lens = p?.lensOn ? s.lens : null,
      d = Math.max(s.w, s.h),
      lod = Math.max(0, Math.log2((rect[2] * s.tw) / w));
    return {
      src: s.t,
      rect,
      dims: [s.w / d, s.h / d],
      lod: Math.max(0, lod - 0.2),
      linearSrc: s.lin,
      dn: s.dn?.t || this.black,
      dnA: s.dn && !s.dirty?.length ? (p?.dn || 0) / 100 : 0,
      px: [rect[2] / w, rect[3] / h],
      ca: [(lens?.ca?.[0] || 1) + (p?.caR || 0) * 0.00003, (lens?.ca?.[1] || 1) + (p?.caB || 0) * 0.00003],
      vg: lens?.vig || [0, 0, 0],
      vgA: (p?.lpVig ?? 100) / 100,
      vgm: ((p?.lvig || 0) / 100) * (1.4 - (p?.lvigMid ?? 50) / 125),
      df: [(p?.dfP || 0) / 100, (p?.dfG || 0) / 100, (p?.dfC || 0) / 100],
      dfh: hueDir(p?.dfH ?? 300),
      dfr: Math.max(1, (3 * w) / (rect[2] * s.w)), // three photo pixels, however far the view is zoomed
    };
  }
  colorU(p, s, mask, evBase, hdrW = p.hdr ? 2 ** p.hdrMax : 1) {
    const c = Array.from({ length: 8 }, (_, i) => i),
      dir = (H, S, Lk) => {
        const [a, b] = hueDir(H),
          k = (S / 100) * 0.13;
        return [a * k, b * k, (Lk / 100) * 0.3, 0];
      };
    const on = !!curveOn(p);
    if (on) this.setCurves(p);
    const pts = (p.points || []).slice(0, 8),
      pad = (f) => {
        const a = new Float32Array(32);
        pts.forEach((q, i) => a.set(f(q), i * 4));
        return a;
      };
    const lightV = p.lightV ?? 1;
    const W = Math.max(1, 2 ** p.exposure * (mask ? hdrW : s.headroom) * (lightV < 2 && p.shadows > 0 ? 1.15 : 1));
    const td = p.tintS ? hueDir(p.tintH) : [0, 0];
    return {
      wb: mm(calMatrix(p), wbMatrix(p.temp, p.tint)),
      ev: p.exposure,
      evBase,
      W,
      contrast: p.contrast / 100,
      hi: p.highlights / 100,
      sh: p.shadows / 100,
      wh: p.whites / 100,
      bk: p.blacks / 100,
      vib: p.vibrance / 100,
      satu: p.saturation / 100,
      texa: p.texture / 100,
      cla: p.clarity / 100,
      deh: p.dehaze / 100,
      dv: p.dv || 1,
      edges: false,
      sharp: p.sharp / 100,
      sharpD: p.sharpD / 100,
      sharpM: p.sharpM / 100,
      air: s.air,
      hue: c.map((i) => p['hue' + i] / 100),
      sa: c.map((i) => p['sat' + i] / 100),
      lu: c.map((i) => p['lum' + i] / 100),
      bw: c.map((i) => p['bw' + i] / 100),
      hd: HUE_DEG,
      mono: p.mono,
      mixOn: c.some((i) => p['hue' + i] || p['sat' + i] || p['lum' + i]),
      curveOn: on,
      crv: this.crv,
      gS: dir(p.gsH, p.gsS, p.gsL),
      gM: dir(p.gmH, p.gmS, p.gmL),
      gH: dir(p.ghH, p.ghS, p.ghL),
      gG: dir(p.ggH, p.ggS, p.ggL),
      gBlend: p.gBlend / 100,
      gBal: p.gBal / 100,
      nP: pts.length,
      pc: pad((q) => [...q.lab, q.r / 100]),
      pr: pad((q) => [q.rh, q.rs, q.rl, 50].map((v) => 2 ** (((v ?? 50) - 50) / 25))),
      viz: 0,
      smoOn: false,
      smo: this.black,
      pa: pad((q) => [q.h / 100, q.s / 100, q.l / 100, (q.v || 0) / 100]),
      tint: [0, td[0] * 0.14, td[1] * 0.14, (p.tintS || 0) / 100],
      moire: p.moire / 100,
      shTint: p.cSh / 100,
      lightV,
      cSat: (p.cSat ?? 100) / 100,
      hdrW,
    };
  }
  setCurves(p) {
    const key = JSON.stringify([p.curves, p.pHi, p.pLi, p.pDa, p.pSh, p.curveV, p.pS1, p.pS2, p.pS3]);
    if (this.crvKey === key) return;
    this.crvKey = key;
    const c = p.curves,
      f = ['r', 'g', 'b', 'l', 'y'].map((k) =>
        spline(
          c[k] || [
            [0, 0],
            [1, 1],
          ],
        ),
      ),
      q = paramCurve(p),
      d = new Float32Array(1024 * 8);
    for (let i = 0; i < 1024; i++) {
      const x = i / 1023;
      d[i * 4] = f[0](x);
      d[i * 4 + 1] = f[1](x);
      d[i * 4 + 2] = f[2](x);
      d[i * 4 + 3] = clamp(f[3](q(x)));
      d[4096 + i * 4] = f[4](x);
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, this.crv);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 2, gl.RGBA, gl.FLOAT, d);
  }
  // Fast noise reduction in n rounds, fine to coarse. Takes T back.
  wavelet(T, p, sc, n, keep) {
    const { w, h } = T;
    for (let i = 0; i < n; i++) {
      const a = this.run(
        'nr',
        {
          t: T.t,
          px: [1 / w, 1 / h],
          st: 2 ** i * Math.max(0.5, Math.min(1, sc * 1.2)),
          kl: (((p.nr / 100) * 0.13 * (1.25 - p.nrD / 100)) / 2 ** (i * 0.5)) * Math.min(1, sc + 0.3),
          kc: ((p.cnr / 100) * 0.22) / 2 ** (i * 0.3),
        },
        this.get(w, h),
      );
      if (T !== keep) this.put(T);
      T = a;
    }
    return T;
  }
  moire(T, amt, sc, own) {
    const { w, h } = T,
      sg = Math.max(1, 9 * sc),
      a = this.run('moire', { t: T.t, src: T.t, dir: [1 / w, 0], sg, amt, last: false }, this.get(w, h)),
      b = this.run('moire', { t: a.t, src: T.t, dir: [0, 1 / h], sg, amt, last: true }, this.get(w, h));
    this.put(a);
    if (own) this.put(T);
    return b;
  }
  // Noise and moiré removal inside one mask.
  cleanMask(T, m, mt, rect, sc) {
    const q = m.p;
    if (!mt || !(q.nr || q.cnr || q.moire)) return T;
    let C = T;
    if (q.nr || q.cnr) C = this.wavelet(C, q, sc, 4, T);
    if (q.moire) C = this.moire(C, q.moire / 100, sc, C !== T);
    const R = this.run('through', { a: T.t, b: C.t, mask: mt.t, rect, opac: m.opacity / 100 }, this.get(T.w, T.h));
    this.put(C, T);
    return R;
  }
  // Develop a window of the source, before masks: T = source tile, B = its blurs, C = developed colour.
  develop(s, p, rect, w, h, o = {}) {
    const px = [rect[2] / w, rect[3] / h],
      dpx = [1 / w, 1 / h],
      sc = w / (rect[2] * s.w); // tile pixels per photo pixel
    let T = this.run('base', this.baseU(s, p, rect, w, h), this.get(w, h));
    if (p.deepNR && (p.nr || p.cnr) && !o.fast) {
      const a = this.run(
        'nlm',
        { t: T.t, px: dpx, k: (p.nr / 100) * 0.1 * Math.min(1, sc + 0.25), kc: (p.cnr / 100) * 0.16 + 0.001 },
        this.get(w, h),
      );
      this.put(T);
      T = a;
    } else if (p.nr || p.cnr) {
      T = this.wavelet(T, p, sc, o.fast ? 2 : 4);
    }
    const viz = o.viz,
      masks = o.masks || [],
      v2 = p.dv > 1,
      need = (q) => q.texture || q.clarity || q.sharp || (q.moire && !v2) || o.edges;
    if (v2) {
      if (p.moire) T = this.moire(T, p.moire / 100, sc, true);
      masks.forEach((m, i) => (T = this.cleanMask(T, m, o.tex[i], rect, sc)));
    }
    let B = null;
    if (need(p) || masks.some((m) => need(m.p))) {
      const sg = [Math.max(0.45, p.sharpR * sc), Math.max(0.8, Math.max(s.w, s.h) * 0.0016 * sc)];
      const a = this.run('blur2', { t: T.t, dir: [dpx[0], 0], sg, first: true }, this.get(w, h));
      B = this.run('blur2', { t: a.t, dir: [0, dpx[1]], sg, first: false }, this.get(w, h));
      this.put(a);
    }
    let S = null;
    const smooth = (q) => {
      if (!usesSmooth(q)) return {};
      S ||= this.mixSmooth(T, w, h, sc, o.fast);
      return { smoOn: true, smo: S.t };
    };
    const C = this.run(
      'color',
      {
        ...this.colorU(p, s, false, 0),
        dsc: sc,
        edges: !!o.edges,
        viz: viz && !viz.mask ? viz.n : 0,
        ...smooth(p),
        t: T.t,
        orig: T.t,
        bl: B?.t || this.black,
        guide: s.guide,
        mask: this.black,
        rect,
        useMask: false,
        opac: 1,
        blend: 0,
      },
      this.get(w, h),
    );
    this.put(S);
    return { T, B, C };
  }
  // Develop a window and apply every mask to it. Returns a pooled target.
  stage(s, p, rect, w, h, o = {}) {
    const dpx = [1 / w, 1 / h],
      sc = w / (rect[2] * s.w);
    this.frame++;
    const all = p.masks || [],
      viz = o.viz, // range preview: stop at the photo or mask it belongs to
      last = viz?.mask ? all.findIndex((m) => m.id === viz.mask) + 1 : viz ? 0 : undefined,
      masks = all.slice(0, last).filter((m) => (m.on !== false && m.opacity > 0 && changesPhoto(m.p)) || m.id === viz?.mask),
      tex = masks.map((m) => buildMask(this, s, m, all.length));
    sweepMasks(this, all.length);
    // While one mask is being changed, everything before it is reused from the last frame.
    const keys = o.live && masks.length ? this.stageKeys(s, p, rect, w, h, masks, tex) : null,
      snap = keys && this.resume(keys, masks, p);
    if (keys && !snap) this.dropSnap();
    const at = keys && this.lastKeys?.[0] === keys[0] ? keys.findIndex((k, i) => i && k !== this.lastKeys[i]) - 1 : -1;
    if (keys) this.lastKeys = keys;
    let { T, B, C } = snap || this.develop(s, p, rect, w, h, { ...o, masks, tex });
    let S = null;
    for (let i = snap ? snap.i : 0; i < (o.edges ? 0 : masks.length); i++) {
      const m = masks[i],
        mt = tex[i];
      if (i === at && !this.snap) this.snap = { T, B, C, i, keys: keys.slice(0, i + 1) };
      if (!mt) continue;
      const box = tileBox(mt, rect, w, h),
        gl = this.gl;
      if (box && !box[2]) continue;
      // Before the scissor is on, because every later mask uses the whole tile of smoothed color.
      if (usesSmooth(m.p)) S ||= this.mixSmooth(T, w, h, sc, o.fast);
      if (box) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(...box);
      }
      let D = this.run(
        'color',
        {
          ...this.colorU({ ...m.p, sharpD: p.sharpD, sharpM: p.sharpM, dv: p.dv }, s, true, p.exposure, p.hdr ? 2 ** p.hdrMax : 1),
          dsc: sc,
          viz: viz?.mask === m.id ? viz.n : 0,
          ...(usesSmooth(m.p) ? { smoOn: true, smo: S.t } : {}),
          t: C.t,
          orig: T.t,
          bl: B?.t || this.black,
          guide: s.guide,
          mask: mt.t,
          rect,
          useMask: true,
          opac: m.opacity / 100,
          blend: ['normal', 'darken', 'lighten', 'color', 'luminosity'].indexOf(m.blend || 'normal'),
        },
        this.get(w, h),
      );
      if (m.p.look && this.luts[m.p.look]) {
        const u = { t: D.t, lut: this.luts[m.p.look], mask: mt.t, rect, amt: ((m.opacity / 100) * (m.p.lookAmt ?? 100)) / 100 };
        const F = this.run('maskLook', u, this.get(w, h));
        this.put(D);
        D = F;
      }
      const held = this.snap?.C === C;
      if (box) {
        gl.disable(gl.SCISSOR_TEST);
        if (held) {
          const F = this.get(w, h);
          this.blit(C, F);
          C = F;
        }
        this.blit(D, C, box);
        this.put(D);
      } else {
        if (!held) this.put(C);
        C = D;
      }
    }
    if (s.bmpTex.depth && (o.lbMap || (p.lbAmount > 0 && p.lbV > 1))) {
      const D = this.lensBlur(s, p, C, rect, w, h, sc, o.lbMap);
      if (this.snap?.C !== C) this.put(C);
      C = D;
    } else if (p.lbAmount > 0 && s.bmpTex.depth) {
      const R = this.bokehR(s) * sc;
      const D = this.run(
        'bokeh',
        {
          t: C.t,
          dpt: s.bmpTex.depth,
          rect,
          px: dpx,
          amt: p.lbAmount / 100,
          focus: p.lbFocus / 100,
          range: p.lbRange / 100,
          boost: p.lbBoost / 100,
          cat: p.lbCat / 100,
          shape: ['round', 'blades', 'ring', 'anamorphic'].indexOf(p.bokeh || 'round'),
          R,
          dims: [s.w, s.h],
        },
        this.get(w, h),
      );
      if (this.snap?.C !== C) this.put(C);
      C = D;
    }
    if (this.snap?.T !== T) this.put(T, B);
    if (this.snap?.C === C) {
      // every mask was outside this tile
      const D = this.get(w, h);
      this.blit(C, D);
      C = D;
    }
    this.put(S);
    return C;
  }
  // A copy with the same brightness but smoothed color. Real color edges stay. Steps are in photo pixels, sized for JPEG blocks.
  mixSmooth(T, w, h, sc, fast) {
    const k = Math.max(0.5, Math.min(1, sc));
    let A = T;
    for (const st of fast || sc < 0.4 ? [2, 5] : [1, 3, 6]) {
      const B = this.run('nr', { t: A.t, px: [1 / w, 1 / h], st: st * k, kl: 1e-4, kc: SMOOTH }, this.get(w, h));
      if (A !== T) this.put(A);
      A = B;
    }
    return A;
  }
  stageKeys(s, p, rect, w, h, masks, tex) {
    const { masks: _, heals, guides, crop, ...rest } = p;
    // Noise and moiré inside masks are removed before the color step, so they are part of the base.
    const clean = masks
      .map((m, i) => (m.p.nr || m.p.cnr || m.p.moire ? [tex[i]?.sig, m.opacity, m.p.nr, m.p.nrD, m.p.cnr, m.p.moire] : 0))
      .filter(Boolean);
    return [
      JSON.stringify([s.id, s.ver, s.lensKey, !!s.lens, rect, w, h, rest, !!s.dn && !s.dirty?.length, clean]),
      ...masks.map((m, i) => JSON.stringify([m.id, tex[i]?.sig, m.opacity, m.blend, m.p, !!this.luts[m.p.look]])),
    ];
  }
  resume(keys, masks, p) {
    const n = this.snap;
    if (!n || n.i >= masks.length || n.keys.some((k, i) => k !== keys[i])) return null;
    const need = (q) => q.texture || q.clarity || q.sharp || (q.moire && !(p.dv > 1));
    return n.B || !(need(p) || masks.some((m) => need(m.p))) ? n : null;
  }
  dropSnap() {
    const n = this.snap;
    this.snap = null;
    if (n) this.put(n.T, n.B, n.C);
  }
  bokehR(s, v = 1) {
    return Math.max(s.w, s.h) * (v > 1 ? 0.03 : 0.022);
  }
  // Lens blur, version 2. map: show what is sharp, in front and behind instead of blurring.
  lensBlur(s, p, C, rect, w, h, sc, map) {
    const paint = lensPaint(this, s, p.lbPaint),
      coc = this.run('lbCoc', { dpt: s.bmpTex.depth, ...paint, rect, focus: p.lbFocus / 100, range: p.lbRange / 100 }, this.get(w, h)),
      out = (u) => {
        const D = this.run('lbMix', { t: C.t, coc: coc.t, map: !!map, rf: 0, ...u }, this.get(w, h));
        this.put(coc);
        return D;
      };
    if (map) return out({});
    const rf = (this.bokehR(s, 2) * sc * p.lbAmount) / 100, // widest blur, in pixels here
      f = Math.max(1, rf / 26), // work small enough for the samples to lie close together
      W = Math.ceil(w / f),
      H = Math.ceil(h / f),
      px = [1 / W, 1 / H],
      rp = rf / f,
      shape = Math.max(0, ['round', 'blades', 'ring', 'anamorphic'].indexOf(p.bokeh || 'round')),
      layer = (side) => {
        const pre = this.run('lbPre', { t: C.t, coc: coc.t, px, side, rp, boost: p.lbBoost / 100 }, this.get(W, H));
        let reach = null;
        if (side > 0) {
          // how far the foreground around each spot can spread
          const a = this.run('lbSide', { coc: coc.t, side }, this.get(W, H)),
            b = this.run('lbMax', { t: a.t, dir: [(rp / 8) * px[0], 0] }, this.get(W, H)),
            c = this.run('lbMax', { t: b.t, dir: [0, (rp / 8) * px[1]] }, this.get(W, H)),
            d = this.run('gauss', { t: c.t, dir: [px[0], 0], sg: Math.max(1, rp / 4) }, this.get(W, H));
          reach = this.run('gauss', { t: d.t, dir: [0, px[1]], sg: Math.max(1, rp / 4) }, this.get(W, H));
          this.put(a, b, c, d);
        }
        const g = this.run(
            'lbGather',
            { t: pre.t, coc: coc.t, reach: reach?.t || this.black, px, side, rp, cat: p.lbCat / 100, shape, rect },
            this.get(W, H),
          ),
          r = this.run('lbFill', { t: g.t, px }, this.get(W, H));
        this.put(pre, g);
        if (reach) this.put(reach);
        return r;
      },
      far = layer(-1),
      near = layer(1),
      D = out({ farT: far.t, nearT: near.t, rf });
    this.put(far, near);
    return D;
  }
  maskTex(s, m, count = 1) {
    return buildMask(this, s, m, count)?.t || null;
  }
  // A point well inside a mask, for its pin on the photo.
  maskCentre(s, m, count) {
    const c = buildMask(this, s, m, count);
    if (!c || c.centre !== undefined) return c?.centre || null;
    const { w, h, d } = this.maskPixels(s, m, 32, 32, count);
    let n = 0,
      x = 0,
      y = 0;
    for (let i = 0; i < w * h; i++) {
      const v = d[i * 4];
      n += v;
      x += v * (i % w);
      y += v * ((i / w) | 0);
    }
    // The average can fall outside, so take the covered cell nearest to it.
    let best = 1e9;
    c.centre = null;
    for (let i = 0; i < w * h; i++) {
      const e = Math.hypot((i % w) - x / n, ((i / w) | 0) - y / n);
      if (d[i * 4] > 127 && e < best) {
        best = e;
        c.centre = [((i % w) + 0.5) / w, (((i / w) | 0) + 0.5) / h];
      }
    }
    return c.centre;
  }
  // A mask as 8-bit pixels, top row first. The value is in every colour channel.
  maskPixels(s, m, w, h, count) {
    const c = buildMask(this, s, m, count);
    if (!c) return null;
    w ||= c.w;
    h ||= c.h;
    const x = this.run('maskShow', { t: c.t }, this.get(w, h, 'b')),
      gl = this.gl,
      d = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
    this.put(x);
    return { w, h, d };
  }
  /* Draw to the internal canvas (or a target).
     view: window of the cropped result (0..1, top-left origin). W,H: output pixels. */
  render(
    s,
    p,
    {
      view = [0, 0, 1, 1],
      W,
      H,
      show = 0,
      maskId = null,
      ov = [1, 0.2, 0.15],
      out = 0,
      target = null,
      fast = false,
      noGeo = false,
      edges = false,
      viz = null,
      snap = false,
      lbMap = false,
    } = {},
  ) {
    if (edges) p = { ...p, look: null, grain: 0, vig: 0, bloom: 0, halation: 0, diffusion: 0, lbAmount: 0 }; // the sharpening mask on its own
    this.alive();
    const m = mapping(p, s.w, s.h, s.lens);
    let x0 = 9,
      y0 = 9,
      x1 = -9,
      y1 = -9;
    for (let i = 0; i <= 10; i++)
      for (let j = 0; j <= 10; j++) {
        const [a, b] = m.toSrc(view[0] + (view[2] * i) / 10, view[1] + (view[3] * j) / 10);
        if (a < -5) continue;
        x0 = Math.min(x0, a);
        x1 = Math.max(x1, a);
        y0 = Math.min(y0, b);
        y1 = Math.max(y1, b);
      }
    const q = (W / (view[2] * m.outW)) * (p.gScale > 100 ? p.gScale / 100 : 1);
    let sc = Math.min(q, s.tw / s.w);
    const pad = (14 + (p.lbAmount > 0 ? (this.bokehR(s, p.lbV) * sc * p.lbAmount) / 100 : 0) + Math.max(s.w, s.h) * 0.004 * sc) / sc,
      ex = (x1 - x0) * 0.02,
      ey = (y1 - y0) * 0.02;
    x0 = clamp(x0 - pad / s.w - ex);
    y0 = clamp(y0 - pad / s.h - ey);
    x1 = clamp(x1 + pad / s.w + ex);
    y1 = clamp(y1 + pad / s.h + ey);
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) {
      x0 = y0 = 0;
      x1 = y1 = 0.01;
    }
    if (snap && sc === 1) {
      // Line the working area up with the photo's own pixels, so a piece is as sharp as the whole.
      x0 = Math.floor(x0 * s.w) / s.w;
      y0 = Math.floor(y0 * s.h) / s.h;
      x1 = Math.ceil(x1 * s.w - 1e-6) / s.w;
      y1 = Math.ceil(y1 * s.h - 1e-6) / s.h;
    }
    let tw = Math.ceil((x1 - x0) * s.w * sc - (snap ? 1e-6 : 0)),
      th = Math.ceil((y1 - y0) * s.h * sc - (snap ? 1e-6 : 0));
    const lim = Math.min(this.max, 4096);
    if (Math.max(tw, th) > lim) {
      const k = lim / Math.max(tw, th);
      tw = Math.floor(tw * k);
      th = Math.floor(th * k);
    }
    tw = Math.max(2, tw);
    th = Math.max(2, th);
    if (!fast && !target) this.dropSnap();
    const rect = [x0, y0, x1 - x0, y1 - y0],
      T = this.stage(s, p, rect, tw, th, { fast, edges, viz, lbMap, live: fast && !target && !viz && !edges });
    let ga = null,
      gb = null;
    if (p.bloom || p.halation || p.diffusion) {
      const k = 480 / Math.max(s.w, s.h),
        gw = Math.round(s.w * k),
        gh = Math.round(s.h * k),
        G = this.stage(s, { ...p, lbAmount: 0, nr: 0, cnr: 0 }, [0, 0, 1, 1], gw, gh, { fast: true }),
        P = this.run('glowPre', { t: G.t, thr: (p.glowThr / 100) * (p.diffusion && !p.bloom ? 0.3 : 1) }, this.get(gw, gh));
      this.put(G);
      const bl = (src, sg) => {
        const a = this.run('gauss', { t: src.t, dir: [1 / gw, 0], sg }, this.get(gw, gh)),
          b = this.run('gauss', { t: a.t, dir: [0, 1 / gh], sg }, this.get(gw, gh));
        this.put(a);
        return b;
      };
      const z = 2 + (p.glowSize / 100) * 26;
      ga = bl(P, z);
      gb = bl(P, z * 0.45);
      this.put(P);
    }
    if (!target) {
      if (this.cv.width !== W || this.cv.height !== H) {
        this.cv.width = W;
        this.cv.height = H;
      }
    }
    const l = m.lens,
      mk = maskId && (p.masks || []).find((x) => x.id === maskId),
      mt = mk && this.maskTex(s, mk, p.masks.length),
      lut = p.look && this.luts[p.look],
      cr = p.crop;
    if (!target) {
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }
    this.run(
      'final',
      {
        t: T.t,
        glowA: ga?.t || this.black,
        glowB: gb?.t || this.black,
        maskT: mt || this.black,
        grainT: this.grain,
        grain2T: this.grain2,
        lut: lut || this.idLut(),
        rect,
        view,
        hm: m.hm,
        crop: [cr.x, cr.y, cr.w, cr.h],
        dims: [s.w, s.h],
        ang: (cr.a * Math.PI) / 180,
        proj: m.proj,
        pl: l ? [l.a, l.b, l.c, l.n] : [0, 0, 0, 1],
        ls: [l?.s || 1, m.amt],
        hq: !fast && !!(l || p.crop.a || m.man || m.proj || m.hm.some((v, i) => Math.abs(v - (i % 4 ? 0 : 1)) > 1e-6)),
        lm: l ? l.m : 0,
        man: m.man,
        ori: m.A,
        odims: [m.ow, m.oh],
        lutAmt: lut ? p.lookAmt / 100 : 0,
        vig: p.vig / 100,
        vMid: p.vigMid / 100,
        vRound: p.vigRound / 100,
        vFea: p.vigFeather / 100,
        vHi: p.vigHi / 100,
        vStyle: Math.max(0, VIG_STYLES.indexOf(p.vigStyle)),
        vCen: [((p.vigX || 0) / 100) * VIG_REACH, ((p.vigY || 0) / 100) * VIG_REACH],
        gr: p.grain / 100,
        gSize: p.grainSize / 100,
        gRough: p.grainRough / 100,
        gColor: (p.grainColor || 0) / 100,
        grainV: p.grainV ?? 1,
        glow: [p.bloom / 100, p.halation / 100, p.diffusion / 100],
        out_: out,
        wide: !!s.wide,
        show: (show === 1 || show === 2 || show === 5) && !mt ? 0 : show,
        ovc: ov,
        seed: 1.7,
        opx: [1 / W, 1 / H],
        gScale: Math.max(s.w, s.h) / 2400,
        hdrW: p.hdr ? 2 ** p.hdrMax : 1,
        peak: p.hdr && [0, 1, 4].includes(out) ? this.hdrPeak(s, p) : 1,
        sdr: [p.sdrEv / 100 || 0, p.sdrHi / 100 || 0, p.sdrCon / 100 || 0],
        srcMask: false,
      },
      target,
      W,
      H,
    );
    this.put(T, ga, gb);
    return this.cv;
  }
  // A browser can take the graphics chip away at any moment, and then reads come back black. Never pass those on.
  alive() {
    this.lost ||= this.gl.isContextLost(); // the event comes a moment later
    if (this.lost) throw new Error('The browser reset the graphics chip. Please try that again.');
  }
  // Whole result as 8-bit pixels, top row first.
  pixels(s, p, W, H, o = {}) {
    const t = this.get(W, H, 'b'),
      gl = this.gl;
    this.render(s, p, { W, H, target: t, ...o });
    const d = new Uint8Array(W * H * 4),
      r = new Uint8ClampedArray(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, d);
    this.put(t);
    this.alive();
    for (let y = 0; y < H; y++) r.set(d.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    return new ImageData(r, W, H);
  }
  // Brightest light in an HDR edit, 1 = normal white. Measured on the whole photo so every tile and size agrees.
  hdrPeak(s, p) {
    const key = JSON.stringify([p, Object.keys(s.bitmaps)]);
    if (s.peakKey === key) return s.peak;
    const w = 96,
      h = 96,
      gl = this.gl,
      T = this.stage(s, { ...p, lbAmount: 0, nr: 0, cnr: 0 }, [0, 0, 1, 1], w, h, { fast: true }),
      d = new Float32Array(w * h * 4),
      M = new Float32Array(w * h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, d);
    this.put(T);
    for (let i = 0; i < M.length; i++) M[i] = Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    M.sort();
    s.peakKey = key;
    return (s.peak = clamp(1 + (M[(M.length * 0.999) | 0] - 1) * 1.05, 1, 2 ** p.hdrMax));
  }
  floats(s, p, W, H, o = {}) {
    const t = this.get(W, H, 'f'),
      gl = this.gl;
    this.render(s, p, { W, H, target: t, ...o });
    const d = new Float32Array(W * H * 4),
      r = new Float32Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, d);
    this.put(t);
    this.alive();
    for (let y = 0; y < H; y++) r.set(d.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    return r;
  }
  size(s, p) {
    const m = mapping(p, s.w, s.h, s.lens);
    return [Math.max(1, Math.round(m.outW)), Math.max(1, Math.round(m.outH))];
  }
}
