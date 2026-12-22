// Panorama: photos taken by turned cameras inside one wide scene must come back lined up.
const pano = (a) =>
  ev(async (a) => {
    const M = await import('./js/merge.js'),
      { lib } = await import('./js/store.js'),
      { renderCanvas } = await import('./js/core.js');
    const src = await renderCanvas(lib.photos.get(a.id), 3200),
      X = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height),
      sw = src.width,
      sh = src.height,
      span = a.span, // the photo is wrapped on a sphere, this wide
      shots = [];
    const rot = (y, p, r) => {
      const [cy, sy, cp, sp, cr, sr] = [Math.cos(y), Math.sin(y), Math.cos(p), Math.sin(p), Math.cos(r), Math.sin(r)];
      return (v) => {
        let [x, q, z] = [cr * v[0] - sr * v[1], sr * v[0] + cr * v[1], v[2]];
        [q, z] = [cp * q - sp * z, sp * q + cp * z];
        return [cy * x + sy * z, q, -sy * x + cy * z];
      };
    };
    for (const [yaw, pitch, roll, gain] of a.cams) {
      const W = 1200,
        H = 800,
        c = new OffscreenCanvas(W, H),
        x = c.getContext('2d'),
        im = new ImageData(W, H),
        R = rot(yaw, pitch, roll);
      for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) {
          let px = (i + 0.5 - W / 2) / W,
            py = (j + 0.5 - H / 2) / W;
          const s = 1 + a.k * (px * px + py * py),
            d = R([px * s, py * s, a.f]),
            th = Math.atan2(d[0], d[2]),
            ph = Math.atan2(d[1], Math.hypot(d[0], d[2])),
            u = (th / span + 0.5) * sw - 0.5,
            v = (ph / span) * sw + sh / 2 - 0.5,
            q = (j * W + i) * 4;
          im.data[q + 3] = 255;
          const U = Math.max(0, Math.min(sw - 2, u)),
            V = Math.max(0, Math.min(sh - 2, v)),
            A = U | 0,
            B = V | 0,
            fx = U - A,
            fy = V - B,
            t = (B * sw + A) * 4;
          for (let z = 0; z < 3; z++)
            im.data[q + z] =
              ((X.data[t + z] * (1 - fx) + X.data[t + 4 + z] * fx) * (1 - fy) +
                (X.data[t + sw * 4 + z] * (1 - fx) + X.data[t + sw * 4 + 4 + z] * fx) * fy) *
              gain;
        }
      x.putImageData(im, 0, 0);
      shots.push(c);
    }
    const t0 = performance.now(),
      r = await M.mergePano(
        shots.length,
        async (i, L) => {
          const k = Math.min(1, L / 1200),
            c = new OffscreenCanvas(1200 * k, 800 * k),
            x = c.getContext('2d');
          x.imageSmoothingQuality = 'high';
          x.drawImage(shots[i], 0, 0, c.width, c.height);
          return { canvas: c, size: [1200, 800] };
        },
        { projection: a.shape || 'auto', warp: a.warp ?? 0 },
      ),
      ms = performance.now() - t0;
    // angle between neighbors, against the truth
    const ang = (m, n) => {
      let t = 0;
      for (let i = 0; i < 9; i++) t += m[i] * n[i];
      return (Math.acos(Math.min(1, Math.max(-1, (t - 1) / 2))) * 180) / Math.PI;
    };
    const mat = (R) => {
      const [x, y, z] = [R([1, 0, 0]), R([0, 1, 0]), R([0, 0, 1])];
      return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
    };
    const T = a.cams.map((c) => mat(rot(c[0], c[1], c[2])));
    let worst = 0;
    for (let i = 1; i < T.length; i++)
      if (r.cams[i]?.R && r.cams[0]?.R) worst = Math.max(worst, Math.abs(ang(T[0], T[i]) - ang(r.cams[0].R, r.cams[i].R)));
    // holes
    const g = r.canvas.getContext('2d').getImageData(0, 0, r.canvas.width, r.canvas.height).data;
    let dark = 0; // empty or fading pixels along the rim
    const gw = r.canvas.width,
      gh = r.canvas.height;
    for (let x = 4; x < gw - 4; x++)
      for (const [a, b] of [
        [0, 6],
        [gh - 1, gh - 7],
      ]) {
        const v = (y) => g[(y * gw + x) * 4 + 1];
        dark += v(b) > 60 && v(a) < v(b) * 0.4;
      }
    document.body.append(Object.assign(r.canvas, { id: 'pano', style: 'position:fixed;inset:0;width:100%;z-index:99999;background:#f0f' }));
    return {
      used: r.used,
      shape: r.shape,
      err: +r.error.toFixed(2),
      f: r.cams.find(Boolean).f,
      k: r.k,
      dark: +(dark / gw).toFixed(3),
      worst,
      size: [r.canvas.width, r.canvas.height],
      ms: ms | 0,
    };
  }, a);
const show = async (n) => {
  await pg.locator('#pano').screenshot({ path: `tests/out/${n}.jpg`, type: 'jpeg', quality: 85 });
  await ev(() => document.querySelector('#pano').remove());
};
let r = await pano({
  id: 's-monument-valley',
  span: 2.6,
  f: 0.9,
  k: 0.05,
  cams: [
    [-0.8, 0.02, 0.03, 0.9],
    [-0.4, -0.02, 0, 1],
    [0, 0.01, -0.02, 1.1],
    [0.4, 0.03, 0.02, 1],
    [0.8, 0, 0, 0.85],
  ],
});
log(r);
await show('pano-row');
check('a row of five lines up', r.used === 5 && r.worst < 0.5 && Math.abs(r.f - 0.9) < 0.01);
r = await pano({
  id: 's-yosemite-valley',
  span: 2.2,
  f: 1,
  k: -0.04,
  warp: 100,
  shape: 'spherical',
  cams: [
    [-0.45, -0.25, 0, 1],
    [0, -0.26, 0.02, 1],
    [0.45, -0.24, 0, 1],
    [-0.45, 0.2, 0, 1],
    [0, 0.22, 0, 1],
    [0.45, 0.2, -0.02, 1],
  ],
});
log(r);
await show('pano-grid');
check('two rows line up', r.used === 6 && r.worst < 0.15 && r.shape === 'spherical');

// HDR: three handheld exposures of one scene, with something moving through it, must give the scene back.
const hdr = await ev(async () => {
  const M = await import('./js/merge.js'),
    { lib } = await import('./js/store.js'),
    { renderCanvas, engine } = await import('./js/core.js');
  const src = await renderCanvas(lib.photos.get('s-shoreline'), 3000),
    X = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height),
    sw = src.width,
    W = Math.round(sw * 0.92),
    H = Math.round(src.height * 0.92),
    dec = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    enc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
    lin = Float32Array.from({ length: 256 }, (_, i) => dec(i / 255) ** 1.6 * 2.5); // about ten stops
  const scene = (x, y, z) => {
    const a = Math.min(sw - 2, Math.max(0, x)),
      b = Math.min(src.height - 2, Math.max(0, y)),
      A = a | 0,
      B = b | 0,
      p = a - A,
      q = b - B,
      t = (B * sw + A) * 4 + z,
      d = X.data;
    return (lin[d[t]] * (1 - p) + lin[d[t + 4]] * p) * (1 - q) + (lin[d[t + sw * 4]] * (1 - p) + lin[d[t + sw * 4 + 4]] * p) * q;
  };
  // gain, turn, shift x, shift y, zoom, moving disc x
  const shots = [
    [0.2, 0.006, 17, -9, 1.004, 0.3],
    [1, 0, 0, 0, 1, 0.5],
    [5, -0.008, -21, 13, 0.997, 0.7],
  ];
  const pos = ([, t, dx, dy, k], x, y) => {
    const u = (x - W / 2) * k,
      v = (y - H / 2) * k;
    return [Math.cos(t) * u - Math.sin(t) * v + sw / 2 + dx, Math.sin(t) * u + Math.cos(t) * v + src.height / 2 + dy];
  };
  const E = engine(),
    items = shots.map((s, i) => {
      const im = new ImageData(W, H),
        c = document.createElement('canvas');
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const [u, v] = pos(s, x, y),
            disc = Math.hypot(x - W * s[5], y - H * 0.6) < H * 0.06;
          for (let z = 0; z < 3; z++)
            im.data[(y * W + x) * 4 + z] = enc(Math.min(1, (disc ? [0.5, 0.1, 0.05][z] : scene(u, v, z)) * s[0])) * 255 + 0.5;
          im.data[(y * W + x) * 4 + 3] = 255;
        }
      c.width = W;
      c.height = H;
      c.getContext('2d').putImageData(im, 0, 0);
      return { s: E.addSource('hdr' + i, c, W, H), rec: { exif: {} } };
    });
  const t0 = performance.now(),
    r = await M.mergeHDR(E, items, {}),
    ms = performance.now() - t0;
  items.forEach((_, i) => E.dropSource('hdr' + i));
  // how far off the corners are, in full size pixels
  const L = Math.max(W, H);
  let shift = 0;
  r.align.forEach(({ H: m }, i) => {
    for (const [x, y] of [
      [100, 100],
      [W - 100, 100],
      [100, H - 100],
      [W - 100, H - 100],
    ]) {
      const a = (x + 0.5 - W / 2) / L,
        b = (y + 0.5 - H / 2) / L,
        d = m[6] * a + m[7] * b + m[8],
        p = pos(shots[i], ((m[0] * a + m[1] * b + m[2]) / d) * L + W / 2 - 0.5, ((m[3] * a + m[4] * b + m[5]) / d) * L + H / 2 - 0.5),
        q = pos(shots[r.ref], x, y);
      shift = Math.max(shift, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
  });
  // compare with the scene, in stops, away from the disc
  const u = new Uint8Array(await r.blob.arrayBuffer()),
    at = u.length - r.w * r.h * 4,
    val = (x, y) => {
      const q = at + (y * r.w + x) * 4;
      return ((u[q + 1] + 0.5) * 2 ** (u[q + 3] - 128)) / 256;
    };
  const R = shots[r.ref],
    truth = (x, y) => scene(...pos(R, x, y), 1) * R[0],
    e = [],
    ghost = [];
  // the frame was cut: find by how much, by looking for the best match
  let best = 1e9,
    ox = 0,
    oy = 0;
  for (let y = 0; y <= H - r.h; y++)
    for (let x = 0; x <= W - r.w; x++) {
      let s = 0;
      for (let k = 0; k < 160; k++) {
        const a = 50 + ((k * 7919) % (r.w - 100)),
          b = 50 + ((k * 6101) % Math.round(r.h * 0.45));
        s += Math.abs(Math.log2((val(a, b) + 0.004) / (truth(a + x, b + y) + 0.004)));
      }
      if (s < best) [best, ox, oy] = [s, x, y];
    }
  for (let y = 9; y < r.h - 9; y += 5)
    for (let x = 9; x < r.w - 9; x += 5) {
      const d = Math.abs(Math.log2((val(x, y) + 0.004) / (truth(x + ox, y + oy) + 0.004))),
        near = (k) => Math.hypot(x + ox - W * k, y + oy - H * 0.6) < H * 0.055;
      if (shots.some((v) => v !== R && near(v[5]))) ghost.push(d);
      else if (Math.hypot(x + ox - W * R[5], y + oy - H * 0.6) > H * 0.07) e.push(d);
    }
  const m = (a, q) => +a.sort((x, y) => x - y)[(a.length * q) | 0].toFixed(3);
  return {
    size: [r.w, r.h],
    of: [W, H],
    stops: r.stops,
    lost: r.lost,
    ref: r.ref,
    shift: +shift.toFixed(2),
    typical: m(e, 0.5),
    high: m(e, 0.98),
    ghost: m(ghost, 0.9),
    ms: ms | 0,
  };
});
log(hdr);
check('handheld exposures line up to under a pixel', hdr.shift < 0.6 && !hdr.lost);
check('the merged HDR matches the scene', hdr.typical < 0.05 && hdr.high < 0.35 && Math.abs(hdr.stops - 4.6) < 0.15);
check('a moving thing leaves no ghost', hdr.ghost < 0.2);
