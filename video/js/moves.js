// Motion presets for titles. The keyframes come from animate.css 3.7.2 by Daniel Eden (MIT), turned into numbers.
// The spring presets follow the text templates in Remotion Templates by React Video Editor (MIT).
// Columns of a pose: x %, x px, y %, y px, turn, tilt over x, tilt over y, skew, scale x, scale y. % is of the moving piece.
const EASE = [[0.25, 0.1, 0.25, 1], [0.215, 0.61, 0.355, 1], [0.755, 0.05, 0.855, 0.06], [0.42, 0, 0.58, 1], [0, 0, 0.58, 1], [0.42, 0, 1, 1], [0.55, 0.055, 0.675, 0.19], [0.175, 0.885, 0.32, 1]];
// e: usual easing, d: natural length in seconds, c: turning point, o: opacity keys, i: columns used, t: pose keys, g: group
export const KEYS = {
  bounce: { e: 0, c: [0.5, 1], i: [3], t: [[0, [0], 1], [0.2, [0], 1], [0.4, [-30], 2], [0.43, [-30], 2], [0.53, [0], 1], [0.7, [-15], 2], [0.8, [0], 1], [0.9, [-4]], [1, [0], 1]], g: 'loop' },
  flash: { e: 0, o: [[0, 1], [0.25, 0], [0.5, 1], [0.75, 0], [1, 1]], g: 'loop' },
  headShake: { e: 3, i: [1, 6], t: [[0, [0, 0]], [0.065, [-6, -9]], [0.185, [5, 7]], [0.315, [-3, -5]], [0.435, [2, 3]], [0.5, [0, 0]], [1, [0, 0]]], g: 'loop' },
  heartBeat: { e: 3, d: 1.3, i: [8, 9], t: [[0, [1, 1]], [0.14, [1.3, 1.3]], [0.28, [1, 1]], [0.42, [1.3, 1.3]], [0.7, [1, 1]], [1, [1, 1]]], g: 'loop' },
  jello: { e: 0, i: [7], t: [[0, [0]], [0.111, [0]], [0.222, [-12.5]], [0.333, [6.25]], [0.444, [-3.125]], [0.555, [1.562]], [0.666, [-0.781]], [0.777, [0.391]], [0.888, [-0.195]], [1, [0]]], g: 'loop' },
  pulse: { e: 0, i: [8, 9], t: [[0, [1, 1]], [0.5, [1.05, 1.05]], [1, [1, 1]]], g: 'loop' },
  rubberBand: { e: 0, i: [8, 9], t: [[0, [1, 1]], [0.3, [1.25, 0.75]], [0.4, [0.75, 1.25]], [0.5, [1.15, 0.85]], [0.65, [0.95, 1.05]], [0.75, [1.05, 0.95]], [1, [1, 1]]], g: 'loop' },
  shake: { e: 0, i: [1], t: [[0, [0]], [0.1, [-10]], [0.2, [10]], [0.3, [-10]], [0.4, [10]], [0.5, [-10]], [0.6, [10]], [0.7, [-10]], [0.8, [10]], [0.9, [-10]], [1, [0]]], g: 'loop' },
  swing: { e: 0, c: [0.5, 0], i: [4], t: [[0, [0]], [0.2, [15]], [0.4, [-10]], [0.6, [5]], [0.8, [-5]], [1, [0]]], g: 'loop' },
  tada: { e: 0, i: [4, 8, 9], t: [[0, [0, 1, 1]], [0.1, [-3, 0.9, 0.9]], [0.2, [-3, 0.9, 0.9]], [0.3, [3, 1.1, 1.1]], [0.4, [-3, 1.1, 1.1]], [0.5, [3, 1.1, 1.1]], [0.6, [-3, 1.1, 1.1]], [0.7, [3, 1.1, 1.1]], [0.8, [-3, 1.1, 1.1]], [0.9, [3, 1.1, 1.1]], [1, [0, 1, 1]]], g: 'loop' },
  wobble: { e: 0, i: [0, 4], t: [[0, [0, 0]], [0.15, [-25, -5]], [0.3, [20, 3]], [0.45, [-15, -3]], [0.6, [10, 2]], [0.75, [-5, -1]], [1, [0, 0]]], g: 'loop' },
  bounceIn: { e: 0, d: 0.75, o: [[0, 0, 1], [0.6, 1, 1], [1, 1, 1]], i: [8, 9], t: [[0, [0.3, 0.3], 1], [0.2, [1.1, 1.1], 1], [0.4, [0.9, 0.9], 1], [0.6, [1.03, 1.03], 1], [0.8, [0.97, 0.97], 1], [1, [1, 1], 1]], g: 'in' },
  bounceInDown: { e: 0, o: [[0, 0, 1], [0.6, 1, 1], [1, 1, 1]], i: [3], t: [[0, [-3000], 1], [0.6, [25], 1], [0.75, [-10], 1], [0.9, [5], 1], [1, [0], 1]], g: 'in' },
  bounceInLeft: { e: 0, o: [[0, 0, 1], [0.6, 1, 1], [1, 1, 1]], i: [1], t: [[0, [-3000], 1], [0.6, [25], 1], [0.75, [-10], 1], [0.9, [5], 1], [1, [0], 1]], g: 'in' },
  bounceInRight: { e: 0, o: [[0, 0, 1], [0.6, 1, 1], [1, 1, 1]], i: [1], t: [[0, [3000], 1], [0.6, [-25], 1], [0.75, [10], 1], [0.9, [-5], 1], [1, [0], 1]], g: 'in' },
  bounceInUp: { e: 0, o: [[0, 0, 1], [0.6, 1, 1], [1, 1, 1]], i: [3], t: [[0, [3000], 1], [0.6, [-20], 1], [0.75, [10], 1], [0.9, [-5], 1], [1, [0], 1]], g: 'in' },
  bounceOut: { e: 0, d: 0.75, o: [[0, 1], [0.5, 1], [0.55, 1], [1, 0]], i: [8, 9], t: [[0, [1, 1]], [0.2, [0.9, 0.9]], [0.5, [1.1, 1.1]], [0.55, [1.1, 1.1]], [1, [0.3, 0.3]]], g: 'out' },
  bounceOutDown: { e: 0, o: [[0, 1], [0.4, 1], [0.45, 1], [1, 0]], i: [3], t: [[0, [0]], [0.2, [10]], [0.4, [-20]], [0.45, [-20]], [1, [2000]]], g: 'out' },
  bounceOutLeft: { e: 0, o: [[0, 1], [0.2, 1], [1, 0]], i: [1], t: [[0, [0]], [0.2, [20]], [1, [-2000]]], g: 'out' },
  bounceOutRight: { e: 0, o: [[0, 1], [0.2, 1], [1, 0]], i: [1], t: [[0, [0]], [0.2, [-20]], [1, [2000]]], g: 'out' },
  bounceOutUp: { e: 0, o: [[0, 1], [0.4, 1], [0.45, 1], [1, 0]], i: [3], t: [[0, [0]], [0.2, [-10]], [0.4, [20]], [0.45, [20]], [1, [-2000]]], g: 'out' },
  fadeIn: { e: 0, o: [[0, 0], [1, 1]], g: 'in' },
  fadeInDown: { e: 0, o: [[0, 0], [1, 1]], i: [2], t: [[0, [-100]], [1, [0]]], g: 'in' },
  fadeInDownBig: { e: 0, o: [[0, 0], [1, 1]], i: [3], t: [[0, [-2000]], [1, [0]]], g: 'in' },
  fadeInLeft: { e: 0, o: [[0, 0], [1, 1]], i: [0], t: [[0, [-100]], [1, [0]]], g: 'in' },
  fadeInLeftBig: { e: 0, o: [[0, 0], [1, 1]], i: [1], t: [[0, [-2000]], [1, [0]]], g: 'in' },
  fadeInRight: { e: 0, o: [[0, 0], [1, 1]], i: [0], t: [[0, [100]], [1, [0]]], g: 'in' },
  fadeInRightBig: { e: 0, o: [[0, 0], [1, 1]], i: [1], t: [[0, [2000]], [1, [0]]], g: 'in' },
  fadeInUp: { e: 0, o: [[0, 0], [1, 1]], i: [2], t: [[0, [100]], [1, [0]]], g: 'in' },
  fadeInUpBig: { e: 0, o: [[0, 0], [1, 1]], i: [3], t: [[0, [2000]], [1, [0]]], g: 'in' },
  fadeOut: { e: 0, o: [[0, 1], [1, 0]], g: 'out' },
  fadeOutDown: { e: 0, o: [[0, 1], [1, 0]], i: [2], t: [[0, [0]], [1, [100]]], g: 'out' },
  fadeOutDownBig: { e: 0, o: [[0, 1], [1, 0]], i: [3], t: [[0, [0]], [1, [2000]]], g: 'out' },
  fadeOutLeft: { e: 0, o: [[0, 1], [1, 0]], i: [0], t: [[0, [0]], [1, [-100]]], g: 'out' },
  fadeOutLeftBig: { e: 0, o: [[0, 1], [1, 0]], i: [1], t: [[0, [0]], [1, [-2000]]], g: 'out' },
  fadeOutRight: { e: 0, o: [[0, 1], [1, 0]], i: [0], t: [[0, [0]], [1, [100]]], g: 'out' },
  fadeOutRightBig: { e: 0, o: [[0, 1], [1, 0]], i: [1], t: [[0, [0]], [1, [2000]]], g: 'out' },
  fadeOutUp: { e: 0, o: [[0, 1], [1, 0]], i: [2], t: [[0, [0]], [1, [-100]]], g: 'out' },
  fadeOutUpBig: { e: 0, o: [[0, 1], [1, 0]], i: [3], t: [[0, [0]], [1, [-2000]]], g: 'out' },
  flip: { e: 0, i: [6, 8, 9], t: [[0, [-360, 1, 1], 4], [0.4, [-190, 1, 1], 4], [0.5, [-170, 1, 1], 5], [0.8, [0, 0.95, 0.95], 5], [1, [0, 1, 1], 5]], g: 'loop' },
  flipInX: { e: 0, o: [[0, 0, 5], [0.6, 1], [1, 1]], i: [5], t: [[0, [90], 5], [0.4, [-20], 5], [0.6, [10]], [0.8, [-5]], [1, [0]]], g: 'in' },
  flipInY: { e: 0, o: [[0, 0, 5], [0.6, 1], [1, 1]], i: [6], t: [[0, [90], 5], [0.4, [-20], 5], [0.6, [10]], [0.8, [-5]], [1, [0]]], g: 'in' },
  flipOutX: { e: 0, d: 0.75, o: [[0, 1], [0.3, 1], [1, 0]], i: [5], t: [[0, [0]], [0.3, [-20]], [1, [90]]], g: 'out' },
  flipOutY: { e: 0, d: 0.75, o: [[0, 1], [0.3, 1], [1, 0]], i: [6], t: [[0, [0]], [0.3, [-15]], [1, [90]]], g: 'out' },
  lightSpeedIn: { e: 4, o: [[0, 0], [0.6, 1], [1, 1]], i: [0, 7], t: [[0, [100, -30]], [0.6, [0, 20]], [0.8, [0, -5]], [1, [0, 0]]], g: 'in' },
  lightSpeedOut: { e: 5, o: [[0, 1], [1, 0]], i: [0, 7], t: [[0, [0, 0]], [1, [100, 30]]], g: 'out' },
  rotateIn: { e: 0, o: [[0, 0], [1, 1]], i: [4], t: [[0, [-200]], [1, [0]]], g: 'in' },
  rotateInDownLeft: { e: 0, c: [0, 1], o: [[0, 0], [1, 1]], i: [4], t: [[0, [-45]], [1, [0]]], g: 'in' },
  rotateInDownRight: { e: 0, c: [1, 1], o: [[0, 0], [1, 1]], i: [4], t: [[0, [45]], [1, [0]]], g: 'in' },
  rotateInUpLeft: { e: 0, c: [0, 1], o: [[0, 0], [1, 1]], i: [4], t: [[0, [45]], [1, [0]]], g: 'in' },
  rotateInUpRight: { e: 0, c: [1, 1], o: [[0, 0], [1, 1]], i: [4], t: [[0, [-90]], [1, [0]]], g: 'in' },
  rotateOut: { e: 0, o: [[0, 1], [1, 0]], i: [4], t: [[0, [0]], [1, [200]]], g: 'out' },
  rotateOutDownLeft: { e: 0, c: [0, 1], o: [[0, 1], [1, 0]], i: [4], t: [[0, [0]], [1, [45]]], g: 'out' },
  rotateOutDownRight: { e: 0, c: [1, 1], o: [[0, 1], [1, 0]], i: [4], t: [[0, [0]], [1, [-45]]], g: 'out' },
  rotateOutUpLeft: { e: 0, c: [0, 1], o: [[0, 1], [1, 0]], i: [4], t: [[0, [0]], [1, [-45]]], g: 'out' },
  rotateOutUpRight: { e: 0, c: [1, 1], o: [[0, 1], [1, 0]], i: [4], t: [[0, [0]], [1, [90]]], g: 'out' },
  slideInDown: { e: 0, i: [2], t: [[0, [-100]], [1, [0]]], g: 'in' },
  slideInLeft: { e: 0, i: [0], t: [[0, [-100]], [1, [0]]], g: 'in' },
  slideInRight: { e: 0, i: [0], t: [[0, [100]], [1, [0]]], g: 'in' },
  slideInUp: { e: 0, i: [2], t: [[0, [100]], [1, [0]]], g: 'in' },
  slideOutDown: { e: 0, i: [2], t: [[0, [0]], [1, [100]]], g: 'out' },
  slideOutLeft: { e: 0, i: [0], t: [[0, [0]], [1, [-100]]], g: 'out' },
  slideOutRight: { e: 0, i: [0], t: [[0, [0]], [1, [100]]], g: 'out' },
  slideOutUp: { e: 0, i: [2], t: [[0, [0]], [1, [-100]]], g: 'out' },
  hinge: { e: 0, d: 2, c: [0, 0], o: [[0, 1, 3], [0.4, 1, 3], [0.8, 1, 3], [1, 0]], i: [3, 4], t: [[0, [0, 0], 3], [0.2, [0, 80], 3], [0.4, [0, 60], 3], [0.6, [0, 80], 3], [0.8, [0, 60], 3], [1, [700, 0]]], g: 'out' },
  jackInTheBox: { e: 0, c: [0.5, 1], o: [[0, 0], [1, 1]], i: [4, 8, 9], t: [[0, [30, 0.1, 0.1]], [0.5, [-10, 1, 1]], [0.7, [3, 1, 1]], [1, [0, 1, 1]]], g: 'in' },
  rollIn: { e: 0, o: [[0, 0], [1, 1]], i: [0, 4], t: [[0, [-100, -120]], [1, [0, 0]]], g: 'in' },
  rollOut: { e: 0, o: [[0, 1], [1, 0]], i: [0, 4], t: [[0, [0, 0]], [1, [100, 120]]], g: 'out' },
  zoomIn: { e: 0, o: [[0, 0], [0.5, 1], [1, 1]], i: [8, 9], t: [[0, [0.3, 0.3]], [1, [1, 1]]], g: 'in' },
  zoomInDown: { e: 0, o: [[0, 0, 6], [0.6, 1, 7], [1, 1]], i: [3, 8, 9], t: [[0, [-100, 0.1, 0.1], 6], [0.6, [28.5, 0.475, 0.475], 7], [1, [0, 1, 1]]], g: 'in' },
  zoomInLeft: { e: 0, o: [[0, 0, 6], [0.6, 1, 7], [1, 1]], i: [1, 8, 9], t: [[0, [-100, 0.1, 0.1], 6], [0.6, [4.75, 0.475, 0.475], 7], [1, [0, 1, 1]]], g: 'in' },
  zoomInRight: { e: 0, o: [[0, 0, 6], [0.6, 1, 7], [1, 1]], i: [1, 8, 9], t: [[0, [100, 0.1, 0.1], 6], [0.6, [-4.75, 0.475, 0.475], 7], [1, [0, 1, 1]]], g: 'in' },
  zoomInUp: { e: 0, o: [[0, 0, 6], [0.6, 1, 7], [1, 1]], i: [3, 8, 9], t: [[0, [100, 0.1, 0.1], 6], [0.6, [-28.5, 0.475, 0.475], 7], [1, [0, 1, 1]]], g: 'in' },
  zoomOut: { e: 0, o: [[0, 1], [0.5, 0], [1, 0]], i: [8, 9], t: [[0, [1, 1]], [0.5, [0.3, 0.3]], [1, [1, 1]]], g: 'out' },
  zoomOutDown: { e: 0, c: [0.5, 1], o: [[0, 1], [0.4, 1, 6], [1, 0, 7]], i: [3, 8, 9], t: [[0, [0, 1, 1]], [0.4, [-28.5, 0.475, 0.475], 6], [1, [200, 0.1, 0.1], 7]], g: 'out' },
  zoomOutLeft: { e: 0, c: [0, 0.5], o: [[0, 1], [0.4, 1], [1, 0]], i: [1, 8, 9], t: [[0, [0, 1, 1]], [0.4, [19.95, 0.475, 0.475]], [1, [-200, 0.1, 0.1]]], g: 'out' },
  zoomOutRight: { e: 0, c: [1, 0.5], o: [[0, 1], [0.4, 1], [1, 0]], i: [1, 8, 9], t: [[0, [0, 1, 1]], [0.4, [-19.95, 0.475, 0.475]], [1, [200, 0.1, 0.1]]], g: 'out' },
  zoomOutUp: { e: 0, c: [0.5, 1], o: [[0, 1], [0.4, 1, 6], [1, 0, 7]], i: [3, 8, 9], t: [[0, [0, 1, 1]], [0.4, [28.5, 0.475, 0.475], 6], [1, [-200, 0.1, 0.1], 7]], g: 'out' },
};
// A damped spring from 0 to 1, as in Remotion.
const spring = (t, m, c, k) => {
  if (t <= 0) return 0;
  const w = Math.sqrt(k / m),
    z = c / (2 * Math.sqrt(k * m));
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
};
// s: mass, damping, stiffness, seconds until it rests; f: pose it starts from
const SPRINGS = {
  popIn: { s: [0.3, 8, 100, 0.8], f: { sx: 0, sy: 0, o: 0 } },
  tumbleIn: { s: [0.5, 10, 100, 0.9], f: { y: -50, r: -180, o: 0 } },
  slideIn: { s: [0.5, 12, 100, 0.8], f: { x: 200, o: 0 } },
  settleUp: { s: [0.8, 14, 100, 0.9], f: { y: 50, o: 0 } },
  meetIn: { s: [1, 14, 80, 1.1], f: { y: -120, o: 0 }, alt: true },
};
function bez([a, b, c, d], x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0,
    hi = 1,
    t = x;
  for (let i = 0; i < 18; i++) {
    const v = 3 * a * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + t ** 3;
    if (Math.abs(v - x) < 1e-4) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return 3 * b * t * (1 - t) ** 2 + 3 * d * t * t * (1 - t) + t ** 3;
}
const seg = (K, u, e) => {
  let i = 0;
  while (i < K.length - 2 && u >= K[i + 1][0]) i++;
  const a = K[i],
    b = K[i + 1];
  return [a[1], b[1], bez(EASE[a[2] ?? e], (u - a[0]) / (b[0] - a[0] || 1))];
};
const mix = (a, b, t) => a + (b - a) * t;
export const isMove = n => n in KEYS || n in SPRINGS;
export const moveTime = n => KEYS[n]?.d || SPRINGS[n]?.s[3] || 1;
// The pose of a piece w by h at progress u (0 to 1). px turns the preset's pixels into picture pixels, n is its place in the row.
export function pose(name, u, w, h, px, n = 0) {
  const P = { o: 1, x: 0, y: 0, r: 0, k: 0, sx: 1, sy: 1, cx: 0.5, cy: 0.5 },
    S = SPRINGS[name],
    K = KEYS[name];
  if (S) {
    const v = u >= 1 ? 1 : spring(u * S.s[3], S.s[0], S.s[1], S.s[2]);
    for (const k in S.f) P[k] = mix(S.f[k] * (k === 'x' || k === 'y' ? px : 1), P[k], v);
    if (S.alt && n % 2) P.y *= -1;
    P.o = Math.min(1, Math.max(0, P.o));
    return P;
  }
  if (!K) return P;
  if (K.o) {
    const [a, b, t] = seg(K.o, u, K.e);
    P.o = Math.min(1, Math.max(0, mix(a, b, t)));
  }
  if (K.t) {
    const v = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
      [a, b, t] = seg(K.t, u, K.e);
    K.i.forEach((c, i) => (v[c] = mix(a[i], b[i], t)));
    const D = Math.PI / 180;
    P.x = (v[0] / 100) * w + v[1] * px;
    P.y = (v[2] / 100) * h + v[3] * px;
    P.r = v[4];
    P.k = v[7];
    P.sx = v[8] * Math.cos(v[6] * D);
    P.sy = v[9] * Math.cos(v[5] * D);
  }
  if (K.c) [P.cx, P.cy] = K.c;
  return P;
}
// Puts a pose on a canvas whose origin is the middle of the piece.
export function usePose(x, P, w, h) {
  const ox = (P.cx - 0.5) * w,
    oy = (P.cy - 0.5) * h;
  x.globalAlpha *= P.o;
  x.translate(P.x + ox, P.y + oy);
  if (P.r) x.rotate((P.r * Math.PI) / 180);
  if (P.k) x.transform(1, 0, Math.tan((P.k * Math.PI) / 180), 1, 0, 0);
  x.scale(P.sx || 1e-4, P.sy || 1e-4);
  x.translate(-ox, -oy);
}
const say = n =>
  n
    .replace(/([A-Z])/g, ' $1')
    .replace(/ (In|Out) ?/, ' ')
    .replace('light Speed', 'light speed')
    .replace('jack The Box', 'jack in the box')
    .replace(/ (Down|Up|Left|Right|Big|X|Y|Seekers|Beat|Shake|Band)/g, s => s.toLowerCase())
    .trim()
    .replace(/^./, c => c.toUpperCase());
const of = g =>
  Object.keys(KEYS)
    .filter(n => KEYS[n].g === g)
    .map(n => [n, say(n)]);
export const INS = [
  ['popIn', 'Spring pop'],
  ['tumbleIn', 'Tumble'],
  ['slideIn', 'Spring slide'],
  ['settleUp', 'Settle up'],
  ['meetIn', 'Meet in the middle'],
  ...of('in').filter(a => a[0] !== 'fadeIn'),
];
export const OUTS = of('out').filter(a => a[0] !== 'fadeOut');
export const LOOPS = of('loop');
