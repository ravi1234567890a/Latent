// The camera's focus point overlay: read from EXIF SubjectArea, turned with the photo, and drawn.
const fs = require('fs');
const path = require('path');

// A sample photo with an EXIF block that holds a focus area, so no camera file is needed.
const withFocus = (src, area, orient = 1) => {
  const jpg = fs.readFileSync(src);
  let W = 0,
    H = 0;
  for (let p = 2; p < jpg.length; p += 2 + jpg.readUInt16BE(p + 2))
    if (jpg[p] === 0xff && [0xc0, 0xc1, 0xc2].includes(jpg[p + 1])) {
      H = jpg.readUInt16BE(p + 5);
      W = jpg.readUInt16BE(p + 7);
      break;
    }
  const t = Buffer.alloc(120);
  t.write('MM\0*', 0, 'latin1');
  t.writeUInt32BE(8, 4);
  // IFD0 at 8: Orientation, Exif pointer
  t.writeUInt16BE(2, 8);
  [
    [0x0112, 3, 1, orient << 16],
    [0x8769, 4, 1, 38],
  ].forEach(([tag, type, n, v], i) => {
    const o = 10 + i * 12;
    t.writeUInt16BE(tag, o);
    t.writeUInt16BE(type, o + 2);
    t.writeUInt32BE(n, o + 4);
    t.writeUInt32BE(v >>> 0, o + 8);
  });
  t.writeUInt32BE(0, 34);
  // Exif IFD at 38: SubjectArea (4 shorts at 80), PixelXDimension, PixelYDimension
  t.writeUInt16BE(3, 38);
  [
    [0x9214, 3, area.length, 80],
    [0xa002, 4, 1, W],
    [0xa003, 4, 1, H],
  ].forEach(([tag, type, n, v], i) => {
    const o = 40 + i * 12;
    t.writeUInt16BE(tag, o);
    t.writeUInt16BE(type, o + 2);
    t.writeUInt32BE(n, o + 4);
    t.writeUInt32BE(v >>> 0, o + 8);
  });
  t.writeUInt32BE(0, 76);
  area.forEach((v, i) => t.writeUInt16BE(v, 80 + i * 2));
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]),
    seg = Buffer.alloc(4);
  seg.writeUInt16BE(0xffe1, 0);
  seg.writeUInt16BE(body.length + 2, 2);
  return { buf: Buffer.concat([jpg.subarray(0, 2), seg, body, jpg.subarray(2)]), W, H };
};

const src = path.resolve('photos/shoreline.jpg'); // the runner is started from the repository folder
const probe = withFocus(src, [0, 0]);
const W = probe.W,
  H = probe.H;
const fx = withFocus(src, [Math.round(W * 0.75), Math.round(H * 0.25), Math.round(W * 0.1), Math.round(H * 0.1)]);
const ids = await imp([{ name: 'focus-test.jpg', mimeType: 'image/jpeg', buffer: fx.buf }]);
const id = ids.find((r) => r[1].startsWith('focus-test'))?.[0];
check('photo with a focus area imports', !!id);

const box = await ev(async (id) => {
  const { lib } = await import('./js/store.js');
  const { cameraFocus } = await import('./js/focus-point.js');
  return cameraFocus(lib.photos.get(id));
}, id);
log('box', box);
check(
  'focus area is read in photo units',
  box && Math.abs(box.x - 0.7) < 0.01 && Math.abs(box.y - 0.2) < 0.01 && Math.abs(box.w - 0.1) < 0.01 && box.shape === 'area',
);

const turned = await ev(async () => {
  const { focusBox } = await import('./js/focus-point.js');
  return [focusBox([10, 20], null, 100, 200, 6), focusBox(null, [50, 50], 100, 100, 3), focusBox([500, 20], null, 100, 200, 1)];
});
log('turned', turned);
check(
  'a point on a photo turned 90 degrees lands on the right',
  turned[0] && Math.abs(turned[0].x + turned[0].w / 2 - 0.9) < 0.01 && Math.abs(turned[0].y + turned[0].h / 2 - 0.1) < 0.01,
);
check('SubjectLocation is used when there is no SubjectArea', turned[1] && Math.abs(turned[1].x + turned[1].w / 2 - 0.5) < 0.01);
check('a point outside the photo is ignored', turned[2] === null);

await open(id);
await ev(async () => {
  const { D, overlay } = await import('./js/stage.js');
  D.af = true;
  D.afPt = null;
  overlay();
});
await w(1200);
const drawn = await ev(() => document.querySelectorAll('.afpt').length);
check('focus point is drawn on the photo', drawn === 1);
await shot('focus-point');

const none = await ev(async () => {
  const { lib } = await import('./js/store.js');
  const { cameraFocus } = await import('./js/focus-point.js');
  return cameraFocus([...lib.photos.values()].find((r) => r.src && /shoreline/.test(r.src)));
});
check('a photo without focus data gives nothing', none === null);
await ev(async () => {
  const { D } = await import('./js/stage.js');
  D.af = false;
});
