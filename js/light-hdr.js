// HDR editing: the panel, the histogram past white, and a live HDR view where the browser and screen can show one.
import { D, draw } from './stage.js';
import { engine } from './core.js';
import { h, clamp } from './util.js';
import { lib, saveKV } from './store.js';

// ---------- live view ----------
// WebGL canvases stop at white, so the finished pixels go to a WebGPU canvas that may go brighter.
export const hdrCanvas = h('canvas.hdrv', { hidden: true, 'aria-hidden': 'true' });
const screenIsHdr = () => matchMedia('(dynamic-range: high)').matches;
// If the graphics chip fails while the live view starts, the next visit goes without it, so editing always works.
const setLive = (v) => {
  lib.settings.hdrLive = v;
  return saveKV('settings');
};
// Off until it has been tried on a real HDR screen, because a failed start can interrupt editing. Export is not affected.
const LIVE_HDR = false;
export const canShowHdr = () => LIVE_HDR && !!navigator.gpu && screenIsHdr() && gpu !== false && (gpu || starting || lib.settings.hdrLive !== 'trying');
let gpu = null, // null: not tried, false: not available
  starting = null;
const CODE = `
@group(0) @binding(0) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0., 1.); }
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(t, vec2i(p.xy), 0).rgb, 1.); }`;
async function start() {
  try {
    await setLive('trying');
    const dev = await (await navigator.gpu.requestAdapter()).requestDevice(),
      cx = hdrCanvas.getContext('webgpu');
    cx.configure({ device: dev, format: 'rgba16float', colorSpace: 'srgb', alphaMode: 'opaque', toneMapping: { mode: 'extended' } });
    if (cx.getConfiguration?.()?.toneMapping?.mode !== 'extended') throw new Error('no extended range');
    const module = dev.createShaderModule({ code: CODE });
    const pipe = await dev.createRenderPipelineAsync({
      layout: dev.createPipelineLayout({
        bindGroupLayouts: [
          dev.createBindGroupLayout({
            entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } }],
          }),
        ],
      }),
      vertex: { module },
      fragment: { module, targets: [{ format: 'rgba16float' }] },
    });
    const ok = setTimeout(() => !engine().lost && setLive('ok'), 4000);
    dev.lost.then(() => {
      clearTimeout(ok);
      gpu = false;
      hdrCanvas.hidden = true;
    });
    return { dev, cx, pipe };
  } catch {
    setLive('trying');
    return false;
  }
}
export async function showHdr(D, p, o, main) {
  const want =
    p.hdr &&
    !D.sdrView &&
    !D.before &&
    !D.split &&
    !D.peek &&
    !D.hdrMap &&
    !D.clip &&
    !D.proof &&
    !(D.tool === 'masks' && D.mask) &&
    canShowHdr();
  if (!want) return void (hdrCanvas.hidden = true);
  if (!gpu) {
    starting ||= start().then((g) => {
      gpu = g;
      starting = null;
      draw();
    });
    return;
  }
  const { dev, cx, pipe } = gpu,
    { W, H } = o,
    px = engine().floats(D.s, p, W, H, { view: o.view, fast: o.fast, out: 3 });
  if (hdrCanvas.width !== W || hdrCanvas.height !== H) {
    hdrCanvas.width = W;
    hdrCanvas.height = H;
  }
  const t = dev.createTexture({ size: [W, H], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  dev.queue.writeTexture({ texture: t }, px, { bytesPerRow: W * 16 }, [W, H]);
  const enc = dev.createCommandEncoder(),
    pass = enc.beginRenderPass({ colorAttachments: [{ view: cx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(pipe);
  pass.setBindGroup(0, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: t.createView() }] }));
  pass.draw(3);
  pass.end();
  dev.queue.submit([enc.finish()]);
  t.destroy();
  for (const k of ['left', 'top', 'width', 'height']) hdrCanvas.style[k] = main.style[k];
  hdrCanvas.hidden = false;
}

// ---------- histogram ----------
// Left of the line is the normal range. Each step to the right is one stop brighter than white.
export function hdrHistogram(x, cw, ch, d, max) {
  const N = 256,
    white = 0.6,
    b = [0, 1, 2].map(() => new Float32Array(N));
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const X = (v) => (v <= 1 ? v * white : white + (Math.log2(lin(v)) / 4) * (1 - white));
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) b[c][clamp((X(d[i + c]) * (N - 1)) | 0, 0, N - 1)]++;
  const top = Math.max(...b.flatMap((a) => [...a.slice(4, N - 2)])) || 1;
  x.globalCompositeOperation = 'lighter';
  ['rgba(230,80,70,.6)', 'rgba(70,190,90,.6)', 'rgba(70,130,245,.6)'].forEach((c, k) => {
    x.fillStyle = c;
    x.beginPath();
    x.moveTo(0, ch);
    b[k].forEach((v, i) => x.lineTo((i / (N - 1)) * cw, ch - Math.min(1, (v / top) ** 0.6) * ch * 0.94));
    x.lineTo(cw, ch);
    x.fill();
  });
  x.globalCompositeOperation = 'source-over';
  const line = (at, c, w = 2) => {
    x.fillStyle = c;
    x.fillRect(at * cw - w / 2, 0, w, ch);
  };
  for (let s = 1; s < 4; s++) line(white + (s / 4) * (1 - white), 'rgba(255,255,255,.14)');
  line(white, 'rgba(255,255,255,.55)');
  if (max < 4) {
    x.fillStyle = 'rgba(0,0,0,.45)';
    x.fillRect((white + (max / 4) * (1 - white)) * cw, 0, cw, ch);
  }
  x.fillStyle = 'rgba(255,255,255,.7)';
  x.font = '20px Geist';
  x.textAlign = 'right';
  x.fillText('HDR', cw - 10, 26);
}

// ---------- panel ----------
export function hdrPanel({ P, changed, sl, toggle, hint, sub, build }) {
  const p = P();
  return [
    toggle(
      'Edit in HDR',
      () => p.hdr,
      (v) => {
        P().hdr = v;
        if (!v) D.hdrMap = false;
        draw();
        changed(v ? 'HDR on' : 'HDR off', ['hdr']);
        build();
      },
    ),
    !p.hdr && hint('Keeps light brighter than normal white, so skies, lamps and reflections can glow on an HDR screen.'),
    p.hdr && [
      hint(
        canShowHdr()
          ? 'You are seeing the HDR version. Other screens get the standard version below.'
          : 'You are seeing the standard version, because this screen or browser cannot show HDR here. The HDR part is still saved and exported.',
      ),
      sl('hdrMax'),
      hint('How many stops brighter than white the photo may go.'),
      toggle(
        'Show HDR areas',
        () => D.hdrMap,
        (v) => {
          D.hdrMap = v;
          draw();
          build();
        },
      ),
      D.hdrMap &&
        h(
          'div.hdrkey',
          ['1 stop', '2 stops', '3 stops', '4 stops'].map((t) => h('span', t)),
        ),
      sub('Standard version'),
      canShowHdr() &&
        toggle(
          'Preview standard version',
          () => D.sdrView,
          (v) => {
            D.sdrView = v;
            draw();
          },
        ),
      ['sdrEv', 'sdrHi', 'sdrCon'].map((k) => sl(k)),
      hint('To keep the HDR version, export as HDR JPEG. It looks normal on every other screen.'),
    ],
  ];
}
