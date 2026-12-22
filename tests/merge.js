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
