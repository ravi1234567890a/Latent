// HDR editing: light past white, the standard version, and export with a gain map.
await open('s-aurora');
const info = await ev(async () => {
  const { D } = await import('./js/stage.js');
  const { engine } = await import('./js/core.js');
  const { effective, defaults } = await import('./js/params.js');
  const E = engine(),
    top = (d) => d.reduce((m, v, i) => (i % 4 < 3 && v > m ? v : m), 0),
    diff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0),
    drop = (d) => {
      let hi = 0,
        n = 0;
      for (let i = 0; i < 1024; i++) {
        const v = d[(128 * 1024 + i) * 4 + 1];
        if (v < hi - 1.6) n++;
        hi = Math.max(hi, v);
      }
      return n;
    };
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const x = c.getContext('2d');
  for (let i = 0; i < 1024; i++) {
    const v = ((i / 1023) * 255) | 0;
    x.fillStyle = `rgb(${v},${v},${v})`;
    x.fillRect(i, 0, 1, 256);
  }
  const s = E.addSource('ramp', c, 1024, 256),
    r = (o, out) => (out ? E.floats(s, { ...defaults(), ...o }, 1024, 256, { out }) : E.pixels(s, { ...defaults(), ...o }, 1024, 256).data);
  const p = { ...effective(D.rec.p), exposure: 3 };
  const same = diff(r({}), r({ hdr: true })),
    dng = diff(r({ exposure: 1 }, 2), r({ exposure: 1 }, 4));
  const o = {
    headroom: D.s.headroom,
    same,
    dng,
    sdrTop: top(r({ exposure: 2 }, 2)),
    hdrTop: top(r({ exposure: 2, hdr: true, hdrMax: 3 }, 2)),
    limit: top(r({ exposure: 4, hdr: true, hdrMax: 1.5 }, 2)),
    hi: top(r({ highlights: 100, hdr: true }, 2)),
    off: top(r({ exposure: 2, hdr: true, off: { hdr: true } }, 2)),
    masked: top(
      r(
        {
          hdr: true,
          masks: [
            {
              id: 'q',
              on: true,
              opacity: 100,
              comps: [{ type: 'all' }],
              p: { ...(await import('./js/params.js')).maskDefaults(), exposure: 2 },
            },
          ],
        },
        2,
      ),
    ),
    falls: [
      { exposure: 2 },
      { exposure: 1, highlights: 100 },
      { exposure: 2, sdrHi: 100 },
      { exposure: 2, sdrHi: -100, sdrCon: 100 },
      { sdrCon: -100, sdrEv: 60 },
    ].map((q) => drop(r({ ...q, hdr: true }))),
    standardTop: top(r({ exposure: 2, hdr: true })),
    photo: top(E.floats(D.s, { ...p, hdr: true }, 300, 200, { out: 2 })),
  };
  o.off = top(E.floats(s, effective({ ...defaults(), exposure: 2, hdr: true, off: { hdr: true } }), 1024, 256, { out: 2 }));
  E.dropSource('ramp');
  return o;
});
log(info);
// With nothing past white the last pass now leaves the picture untouched (toSdr in light-tone.js returns early).
// Before, it decoded and re-encoded every pixel, and that rounding can move a pixel by one level on some graphics chips.
check('HDR on changes nothing in a photo with no light past white', info.same === 0);
check('without HDR, linear export is unchanged', info.dng === 0);
check('light passes white only in HDR', info.sdrTop <= 1.001 && info.hdrTop > 3.5);
check('the HDR limit holds', info.limit <= 2 ** 1.5 + 0.02 && info.limit > 2.5);
check('Highlights can glow in HDR', info.hi > 1.5);
check('masks can go past white', info.masked > 3);
check('hiding the section turns HDR off', info.off <= 1.001);
check(
  'the standard version keeps tones in order ' + info.falls,
  info.falls.every((n) => !n),
);
check('the standard version reaches white and stays inside it', info.standardTop >= 252);
check('a RAW photo shows light past white', info.photo > 1.2);

// The gain map must rebuild the HDR version from the standard one.
const gm = await ev(async () => {
  const { D, refresh } = await import('./js/stage.js');
  const { engine } = await import('./js/core.js');
  const { effective } = await import('./js/params.js');
  const { exportOne, EXPORT_DEF } = await import('./js/export.js');
  Object.assign(D.rec.p, { hdr: true, exposure: 3, sdrEv: 15 });
  await refresh();
  const [[name, blob]] = await exportOne(D.rec, { ...EXPORT_DEF, fmt: 'hdrjpeg', size: 'long', px: 800, sharp: 'none', q: 98 });
  const u = new Uint8Array(await blob.arrayBuffer()),
    txt = new TextDecoder('latin1').decode(u),
    len = +/Item:Length="(\d+)"/.exec(txt)[1],
    num = (k) => +new RegExp(`hdrgm:${k}="([-\\d.]+)"`).exec(txt)[1],
    base = await createImageBitmap(blob),
    gain = await createImageBitmap(new Blob([u.slice(u.length - len)], { type: 'image/jpeg' })),
    W = 200,
    H = Math.round((200 * base.height) / base.width);
  const px = (im) => {
    const c = new OffscreenCanvas(W, H),
      x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(im, 0, 0, W, H);
    return x.getImageData(0, 0, W, H).data;
  };
  const b = px(base),
    g = px(gain),
    want = engine().floats(D.s, effective(D.rec.p), W, H, { out: 2 }),
    lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    [mn, mx] = [num('GainMapMin'), num('GainMapMax')],
    err = [];
  for (let i = 0; i < b.length; i += 4) {
    const l = 0.2126 * lin(b[i]) + 0.7152 * lin(b[i + 1]) + 0.0722 * lin(b[i + 2]),
      h = 0.2126 * want[i] + 0.7152 * want[i + 1] + 0.0722 * want[i + 2],
      got = (l + 0.015) * 2 ** (mn + (g[i] / 255) * (mx - mn)) - 0.015;
    err.push(Math.abs(Math.log2((got + 0.02) / (h + 0.02))));
  }
  err.sort((a, b) => a - b);
  return { name, size: blob.size, mn, mx, median: err[err.length >> 1], p95: err[(err.length * 0.95) | 0] };
});
log(gm);
check('the exported gain map rebuilds the HDR photo', gm.mx > 0.3 && gm.median < 0.05 && gm.p95 < 0.25);

// Panel
await ev(async () => {
  const { D } = await import('./js/stage.js');
  D.sec = 'hdr';
  (await import('./js/panels.js')).setTool('edit');
});
await w(300);
if (!(await pg.getByText('Edit in HDR').isVisible())) await pg.getByText('HDR', { exact: true }).first().click();
await pg.getByText('Show HDR areas').scrollIntoViewIfNeeded();
await pg.getByText('Show HDR areas').click();
await w(500);
check('the HDR map turns on', await ev(async () => (await import('./js/stage.js')).D.hdrMap));
await shot('hdr-map-' + pg.viewportSize().width);
await pg.getByText('Show HDR areas').click();
await w(400);
await shot('hdr-panel-' + pg.viewportSize().width);
