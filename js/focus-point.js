// The spot the camera focused on, read from the photo's own metadata.
// Uses the standard EXIF tags SubjectArea and SubjectLocation, which phones and many cameras write.
// Cameras that keep their focus points only in their private maker notes give nothing here.
import { loadScript } from './util.js';
import { fileBlob } from './store.js';

const seen = new Map(); // photo file -> result, so toggling the overlay is instant

// Stored-pixel position (u, v in 0..1) to the upright photo, for each EXIF orientation.
const TURN = {
  1: (u, v) => [u, v],
  2: (u, v) => [1 - u, v],
  3: (u, v) => [1 - u, 1 - v],
  4: (u, v) => [u, 1 - v],
  5: (u, v) => [v, u],
  6: (u, v) => [1 - v, u],
  7: (u, v) => [1 - v, 1 - u],
  8: (u, v) => [v, 1 - u],
};

// From the raw tag values to a box in the upright photo: { x, y, w, h } in 0..1, plus shape 'point', 'circle' or 'area'.
// W, H: size of the stored pixels the tags refer to. o: EXIF orientation.
export function focusBox(area, loc, W, H, o = 1) {
  const list = (x) => (x == null ? [] : typeof x === 'object' && 'length' in x ? Array.from(x, Number) : [Number(x)]), // exifr gives typed arrays
    a = list(area),
    l = list(loc);
  let cx, cy, bw, bh, shape;
  if (a.length >= 2 && a.slice(0, 2).every(isFinite)) {
    [cx, cy] = a;
    if (a.length === 3) [bw, bh, shape] = [a[2], a[2], 'circle'];
    else if (a.length >= 4) [bw, bh, shape] = [a[2], a[3], 'area'];
    else shape = 'point';
  } else if (l.length >= 2 && l.slice(0, 2).every(isFinite)) {
    [cx, cy] = l;
    shape = 'point';
  } else return null;
  if (!(W > 0 && H > 0) || cx < 0 || cy < 0 || cx > W || cy > H) return null;
  const side = shape === 'point' ? Math.min(W, H) * 0.06 : 0;
  bw = Math.min(W, Math.max(bw || side, Math.min(W, H) * 0.02));
  bh = Math.min(H, Math.max(bh || side, Math.min(W, H) * 0.02));
  const f = TURN[o] || TURN[1],
    [x0, y0] = f((cx - bw / 2) / W, (cy - bh / 2) / H),
    [x1, y1] = f((cx + bw / 2) / W, (cy + bh / 2) / H);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0), shape };
}

// The camera's focus point for a photo record, or null when the file does not say.
export async function cameraFocus(rec) {
  if (seen.has(rec.file)) return seen.get(rec.file);
  let out = null;
  try {
    await loadScript(new URL('../vendor/exifr.js', import.meta.url).href);
    const e = await exifr.parse(await fileBlob(rec), {
      tiff: true,
      exif: true,
      gps: false,
      xmp: false,
      iptc: false,
      icc: false,
      translateValues: false,
      mergeOutput: true,
    });
    if (e) {
      const o = +e.Orientation || 1,
        side = o >= 5, // the photo's own size is upright; the tags count stored pixels
        W = +e.ExifImageWidth || +e.ImageWidth || (side ? rec.h : rec.w),
        H = +e.ExifImageHeight || +e.ImageHeight || (side ? rec.w : rec.h);
      out = focusBox(e.SubjectArea, e.SubjectLocation, W, H, o);
    }
  } catch {
    out = null;
  }
  seen.set(rec.file, out);
  return out;
}
