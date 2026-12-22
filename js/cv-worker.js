// Alignment and stitching with OpenCV, off the main thread.
let ready;
const boot = () =>
  (ready ||= (async () => {
    importScripts('../vendor/cv/opencv.js');
    let c = self.cv;
    if (c instanceof Promise) c = self.cv = await c;
    else if (!c.Mat) await new Promise((r) => (c.onRuntimeInitialized = r));
    return self.cv;
  })());
const gray = (cv, im) => {
  const a = cv.matFromImageData(im),
    g = new cv.Mat();
  cv.cvtColor(a, g, cv.COLOR_RGBA2GRAY);
  a.delete();
  return g;
};
function features(cv, im, n = 2500) {
  const g = gray(cv, im),
    e = new cv.Mat();
  cv.equalizeHist(g, e);
  // Take the best points of every part of the photo, so one busy corner does not use them all up.
  const orb = new cv.ORB(n * 4),
    all = new cv.KeyPointVector(),
    kp = new cv.KeyPointVector(),
    ds = new cv.Mat(),
    no = new cv.Mat();
  orb.detect(e, all, no);
  const cell = Math.sqrt((im.width * im.height) / 150),
    box = new Map();
  for (let i = 0; i < all.size(); i++) {
    const k = all.get(i),
      c = ((k.pt.y / cell) | 0) * 1000 + ((k.pt.x / cell) | 0);
    box.has(c) ? box.get(c).push(k) : box.set(c, [k]);
  }
  const lists = [...box.values()].map((l) => l.sort((x, y) => y.response - x.response));
  for (let r = 0; kp.size() < n && lists.some((l) => l[r]); r++) for (const l of lists) if (l[r]) kp.push_back(l[r]);
  orb.compute(e, kp, ds);
  all.delete();
  const pts = [];
  for (let i = 0; i < kp.size(); i++) {
    const p = kp.get(i).pt;
    pts.push([p.x, p.y]);
  }
  g.delete();
  e.delete();
  no.delete();
  orb.delete();
  kp.delete();
  return { pts, ds };
}
function homography(cv, A, B) {
  // maps B to A
  if (A.ds.rows < 8 || B.ds.rows < 8) return null;
  const bf = new cv.BFMatcher(cv.NORM_HAMMING, true),
    m = new cv.DMatchVector();
  bf.match(B.ds, A.ds, m);
  const l = [];
  for (let i = 0; i < m.size(); i++) l.push(m.get(i));
  bf.delete();
  m.delete();
  l.sort((a, b) => a.distance - b.distance);
  const g = l.filter((x) => x.distance < 64).slice(0, 1500);
  if (g.length < 12) return null;
  const s = cv.matFromArray(
      g.length,
      1,
      cv.CV_32FC2,
      g.flatMap((x) => B.pts[x.queryIdx]),
    ),
    d = cv.matFromArray(
      g.length,
      1,
      cv.CV_32FC2,
      g.flatMap((x) => A.pts[x.trainIdx]),
    ),
    k = new cv.Mat(),
    H = cv.findHomography(s, d, cv.RANSAC, 3, k);
  let inl = 0;
  for (const v of k.data) inl += v;
  // Unrelated photos agree on a few points by chance, so the share that agrees counts too.
  const on = g.filter((_, i) => k.data[i]),
    r =
      H.empty() || inl < 12 || inl < 8 + 0.12 * g.length
        ? null
        : { H: [...H.data64F], inl, total: g.length, a: on.map((x) => A.pts[x.trainIdx]), b: on.map((x) => B.pts[x.queryIdx]) };
  s.delete();
  d.delete();
  k.delete();
  H.delete();
  return r;
}
const ops = {
  align: (cv, { images, ref }) => {
    const F = images.map((i) => features(cv, i));
    const out = F.map((f, i) => (i === ref ? { H: [1, 0, 0, 0, 1, 0, 0, 0, 1], inl: 999 } : homography(cv, F[ref], f)));
    F.forEach((f) => f.ds.delete());
    return out;
  },
  pairs: (cv, { images }) => {
    const F = images.map((i) => features(cv, i, 3000)),
      out = [];
    for (let i = 0; i < F.length; i++)
      for (let j = i + 1; j < F.length; j++) {
        const h = homography(cv, F[i], F[j]);
        if (h) out.push({ i, j, ...h });
      }
    F.forEach((f) => f.ds.delete());
    return out;
  },
};
onmessage = async ({ data: m }) => {
  try {
    const cv = await boot();
    postMessage({ id: m.id, r: ops[m.op](cv, m.a) });
  } catch (e) {
    postMessage({ id: m.id, error: String(e.message || e) });
  }
};
