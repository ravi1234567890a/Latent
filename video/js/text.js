// Titles, shapes and captions, drawn with canvas text and handed to the compositor as textures.
import { val, clamp } from './model.js';
import { INS, OUTS, LOOPS, isMove, moveTime, pose, usePose } from './moves.js';
export const FONTS = [
  ['Geist', 'geist', '100 900'],
  ['Inter', 'inter', '100 900'],
  ['Montserrat', 'montserrat', '100 900'],
  ['Oswald', 'oswald', '200 700'],
  ['Anton', 'anton', '400'],
  ['Bebas Neue', 'bebas-neue', '400'],
  ['Archivo Black', 'archivo-black', '400'],
  ['Playfair Display', 'playfair-display', '400 900'],
  ['Caveat', 'caveat', '400 700'],
  ['Pacifico', 'pacifico', '400'],
  ['Permanent Marker', 'permanent-marker', '400'],
  ['Space Mono', 'space-mono', '700'],
  ['Press Start 2P', 'press-start-2p', '400'],
];
export const fontSet = new Set(FONTS.map(f => f[0]));
export const loadFonts = () =>
  Promise.all(
    FONTS.map(async ([n, f, w]) => {
      try {
        const x = new FontFace(n, `url(fonts/${f}.woff2)`, { weight: w });
        await x.load();
        document.fonts.add(x);
      } catch (e) {
        fontSet.delete(n);
        console.warn('font', n, e);
      }
    }),
  );
export async function addFont(file) {
  const n = file.name.replace(/\.\w+$/, '').replace(/['"]/g, '');
  const x = new FontFace(n, await file.arrayBuffer());
  await x.load();
  document.fonts.add(x);
  fontSet.add(n);
  return n;
}
export const TITLE = {
  text: 'Title',
  font: 'Geist',
  size: 120,
  weight: 700,
  color: '#ffffff',
  align: 'center',
  ls: 0,
  lh: 1.15,
  w: 0,
  strokeW: 0,
  stroke: '#000000',
  shadow: 40,
  bg: '',
  bgPad: 24,
  bgRound: 12,
  upper: false,
  anim: 'fade',
  animOut: 'fade',
  animD: 0.5,
  stagger: 0.06,
  sub: 1,
};
export const TITLES = [
  // starting points, all editable
  ['Main title', { text: 'Main title', size: 150, weight: 800, ls: -2, anim: 'rise' }, 0, 0],
  [
    'Lower third',
    {
      text: 'First Last\nWhat they do',
      size: 56,
      weight: 700,
      align: 'left',
      bg: '#1b1b1ce6',
      bgPad: 26,
      bgRound: 6,
      sub: 0.62,
      anim: 'wipe',
      animOut: 'wipe',
    },
    -520,
    340,
  ],
  ['Condensed poster', { text: 'BIG STATEMENT', font: 'Anton', size: 230, weight: 400, ls: 2, anim: 'words' }, 0, 0],
  ['Serif opener', { text: 'A quiet morning', font: 'Playfair Display', size: 130, weight: 500, anim: 'track' }, 0, 0],
  ['Handwritten note', { text: 'remember this', font: 'Caveat', size: 150, weight: 600, anim: 'type' }, 0, 0],
  [
    'Chapter card',
    { text: 'CHAPTER ONE\nThe beginning', font: 'Oswald', size: 70, weight: 500, ls: 10, sub: 1.5, anim: 'fade' },
    0,
    0,
  ],
  [
    'Social hook',
    {
      text: 'WAIT FOR IT',
      font: 'Archivo Black',
      size: 130,
      weight: 400,
      bg: '#ff5a3c',
      bgPad: 30,
      bgRound: 0,
      shadow: 0,
      anim: 'pop',
    },
    0,
    -260,
  ],
  [
    'Typewriter',
    { text: '06:42, platform nine', font: 'Space Mono', size: 64, weight: 700, align: 'left', anim: 'type' },
    -300,
    380,
  ],
  ['Arcade', { text: 'LEVEL UP', font: 'Press Start 2P', size: 90, weight: 400, strokeW: 10, anim: 'pop' }, 0, 0],
  [
    'End credits',
    {
      text: 'Directed by\nYour name\n\nEdited by\nYour name\n\nMusic\nTrack and artist',
      size: 60,
      weight: 500,
      lh: 1.5,
      anim: 'none',
      animOut: 'none',
      roll: true,
    },
    0,
    0,
  ],
  ['Rectangle', { shape: 'rect', w: 800, h: 160, color: '#ff5a3c', round: 0, anim: 'wipe', animOut: 'wipe' }, 0, 0],
  ['Ellipse', { shape: 'ellipse', w: 400, h: 400, color: '#ffffff', anim: 'pop' }, 0, 0],
  ['Line', { shape: 'rect', w: 900, h: 6, color: '#ffffff', anim: 'wipe', animOut: 'wipe' }, 0, 0],
  // From here on: after the text templates in Remotion Templates (MIT), with motion from animate.css (MIT)
  [
    'Name bar',
    {
      text: 'John Smith\nSenior Producer',
      size: 58,
      weight: 700,
      align: 'left',
      bg: '#000000b3',
      bgPad: 34,
      bgRound: 4,
      shadow: 0,
      lines: [{}, { size: 0.62, weight: 300, color: '#ffffffb3', ls: 2, at: 0.5 }],
      side: { w: 0.14, color: '#3b82f6' },
      anim: 'slideInLeft',
      animOut: 'slideOutLeft',
      animD: 0.6,
    },
    -560,
    340,
    'Lower thirds',
  ],
  [
    'Banner',
    {
      text: 'Start building\nThere has never been a better time',
      font: 'Inter',
      size: 100,
      weight: 900,
      align: 'left',
      bg: '#1e3a8a',
      bg2: '#3b82f6',
      bgPad: 60,
      bgRound: 32,
      lh: 1.25,
      lines: [{}, { size: 0.5, weight: 500, at: 0.5 }],
      anim: 'bounceInLeft',
      animOut: 'bounceOutRight',
      animD: 0.9,
    },
    -640,
    0,
    'Lower thirds',
  ],
  [
    'Subscribe',
    {
      text: 'Subscribe\n@yourchannel',
      font: 'Inter',
      size: 48,
      weight: 600,
      align: 'left',
      bg: '#000000bf',
      bgPad: 40,
      bgRound: 200,
      shadow: 0,
      lines: [{}, { size: 0.74, weight: 400, color: '#9ca3af' }],
      side: { w: 1.1, color: '#3b82f6', round: true },
      anim: 'fadeInUpBig',
      animOut: 'fadeOutDownBig',
      animD: 0.7,
    },
    360,
    400,
    'Lower thirds',
  ],
  [
    'Cinematic',
    {
      text: 'Your story begins\nA cinematic experience',
      size: 130,
      weight: 700,
      ls: 6,
      lines: [{}, { size: 0.38, weight: 300, ls: 6, color: '#ffffffcc', at: 1.2 }],
      rule: { after: 0, w: 5, h: 0.06, color: '#4361ee', color2: '#7209b7', at: 0.6 },
      anim: 'settleUp',
      animOut: 'fade',
      animD: 0.9,
    },
    0,
    0,
    'Openers',
  ],
  [
    'Chapter number',
    {
      text: 'CHAPTER\n1\nThe beginning',
      font: 'Inter',
      size: 230,
      weight: 800,
      lines: [
        { size: 0.13, weight: 500, ls: 10, color: '#9ca3af', at: 0.15 },
        {},
        { size: 0.2, weight: 300, ls: 6, color: '#d1d5db', at: 0.7 },
      ],
      rule: { after: 1, w: 1.8, h: 0.012, color: '#3b82f6', dot: true, at: 0.35 },
      anim: 'zoomIn',
      animOut: 'zoomOut',
      animD: 0.7,
    },
    0,
    0,
    'Openers',
  ],
  [
    'Split title',
    {
      text: 'CREATIVE\nSTUDIO',
      font: 'Inter',
      size: 160,
      weight: 800,
      ls: 22,
      lines: [{ hollow: 4 }, {}],
      anim: 'meetIn',
      animOut: 'fade',
      unit: 'line',
      stagger: 0,
      animD: 1.1,
      loop: 'glow',
      glow: '#3b82f6',
    },
    0,
    0,
    'Openers',
  ],
  [
    'Glitch',
    { text: 'GLITCH', font: 'Space Mono', size: 200, weight: 700, shadow: 0, anim: 'fade', loop: 'glitch' },
    0,
    0,
    'Openers',
  ],
  [
    'Quote',
    {
      text: '“\nThe best way out\nis always through.\nRobert Frost',
      font: 'Playfair Display',
      size: 72,
      weight: 400,
      lh: 1.45,
      lines: [
        { size: 2.4, weight: 700, color: '#3b82f6', lh: 0.75 },
        { at: 0.35 },
        { at: 0.5 },
        { size: 0.6, font: 'Inter', weight: 500, color: '#c3c8d0', at: 1.1, lh: 2.6 },
      ],
      anim: 'fade',
      animOut: 'fade',
    },
    0,
    0,
    'Openers',
  ],
  [
    'Spring letters',
    {
      text: 'BINGO!',
      font: 'Anton',
      size: 260,
      weight: 400,
      color: '#3b82f6',
      strokeW: 14,
      stroke: '#ffffff',
      ls: 8,
      anim: 'popIn',
      animOut: 'zoomOut',
      unit: 'char',
      stagger: 0.16,
      animD: 0.8,
    },
    0,
    0,
    'Letters',
  ],
  [
    'Bubbles',
    {
      text: 'HELLO',
      size: 130,
      weight: 700,
      ls: 125,
      shadow: 0,
      chip: { color: '#1e3a8a', color2: '#3b82f6' },
      anim: 'popIn',
      animOut: 'bounceOut',
      unit: 'char',
      stagger: 0.16,
      animD: 0.8,
    },
    0,
    0,
    'Letters',
  ],
  [
    'Tumble',
    {
      text: 'Hello there',
      size: 170,
      weight: 700,
      anim: 'tumbleIn',
      animOut: 'fade',
      unit: 'char',
      stagger: 0.09,
      animD: 0.9,
    },
    0,
    0,
    'Letters',
  ],
  [
    'Letter drop',
    {
      text: 'LETTER DROP',
      font: 'Bebas Neue',
      size: 240,
      weight: 400,
      ls: 4,
      anim: 'bounceInDown',
      animOut: 'bounceOutDown',
      unit: 'char',
      stagger: 0.06,
      animD: 0.9,
    },
    0,
    0,
    'Letters',
  ],
  [
    'Flip board',
    {
      text: 'DEPARTURES',
      font: 'Oswald',
      size: 180,
      weight: 600,
      ls: 6,
      anim: 'flipInX',
      animOut: 'flipOutX',
      unit: 'char',
      stagger: 0.07,
      animD: 0.8,
    },
    0,
    0,
    'Letters',
  ],
  [
    'Typing',
    { text: 'I like typing...', font: 'Space Mono', size: 90, weight: 700, shadow: 0, anim: 'type', caret: '#60a5fa' },
    0,
    0,
    'Letters',
  ],
  [
    'Marker words',
    {
      text: 'Build amazing videos',
      font: 'Inter',
      size: 130,
      weight: 700,
      shadow: 0,
      mark: { color: '#3b82f6', color2: '#7209b7' },
      anim: 'fade',
      animOut: 'fade',
    },
    0,
    0,
    'Words',
  ],
  [
    'Word zoom',
    {
      text: 'ONE WORD AT A TIME',
      font: 'Archivo Black',
      size: 120,
      weight: 400,
      anim: 'zoomIn',
      animOut: 'zoomOut',
      unit: 'word',
      stagger: 0.16,
      animD: 0.5,
    },
    0,
    0,
    'Words',
  ],
  [
    'Light speed',
    {
      text: 'FAST FORWARD',
      font: 'Oswald',
      size: 180,
      weight: 700,
      anim: 'lightSpeedIn',
      animOut: 'lightSpeedOut',
      unit: 'word',
      stagger: 0.12,
      animD: 0.7,
    },
    0,
    0,
    'Words',
  ],
  [
    'Floating chip',
    {
      text: 'Floating',
      size: 120,
      weight: 700,
      bg: '#1e3a8a',
      bg2: '#3b82f6',
      bgPad: 56,
      bgRound: 40,
      shadow: 0,
      anim: 'popIn',
      animOut: 'bounceOut',
      animD: 0.8,
      loop: 'float',
    },
    0,
    0,
    'Social',
  ],
  [
    'Pulse',
    {
      text: 'Pulse',
      size: 190,
      weight: 700,
      anim: 'bounceIn',
      animOut: 'bounceOut',
      unit: 'char',
      stagger: 0.1,
      animD: 0.75,
      loop: 'heartBeat',
    },
    0,
    0,
    'Social',
  ],
  [
    'Look here',
    {
      text: 'LOOK HERE',
      font: 'Permanent Marker',
      size: 170,
      weight: 400,
      color: '#ffd23c',
      anim: 'jackInTheBox',
      animOut: 'hinge',
      animD: 1,
      loop: 'tada',
    },
    0,
    0,
    'Social',
  ],
  [
    'Number count',
    {
      text: '{n}\nTotal users',
      font: 'Inter',
      size: 210,
      weight: 700,
      ls: -4,
      count: { from: 0, to: 1247, dur: 1.7 },
      lines: [{}, { size: 0.26, weight: 500, ls: 2, color: '#ffffffb3' }],
      bg: '#00000066',
      bgPad: 90,
      bgRound: 28,
      anim: 'zoomIn',
      animOut: 'zoomOut',
      animD: 0.6,
    },
    0,
    0,
    'Social',
  ],
  [
    'Countdown',
    {
      text: '{n}',
      font: 'Inter',
      size: 360,
      weight: 700,
      count: { from: 5, to: 1, step: 0.8 },
      anim: 'none',
      animOut: 'fade',
    },
    0,
    0,
    'Social',
  ],
  [
    'Thanks for watching',
    {
      text: 'Thanks for watching\nSubscribe for more',
      size: 120,
      weight: 700,
      ls: 3,
      bg: '#111827cc',
      bgPad: 80,
      bgRound: 30,
      bgLine: '#4361ee',
      lines: [{}, { size: 0.42, weight: 600, ls: 3, at: 0.7, lh: 2.2, color: '#93a5ff' }],
      anim: 'zoomIn',
      animOut: 'fade',
      animD: 0.7,
    },
    0,
    0,
    'Social',
  ],
];
export const ANIMS = [
  ['none', 'None'],
  ['fade', 'Fade'],
  ['rise', 'Rise'],
  ['words', 'Word by word'],
  ['type', 'Typewriter'],
  ['pop', 'Pop'],
  ['wipe', 'Wipe'],
  ['track', 'Letters settle'],
];
export const ANIMS_IN = [...ANIMS, ...INS];
export const ANIMS_OUT = [...ANIMS.filter(a => !['type', 'words'].includes(a[0])), ...OUTS];
export const KEEPS = [['', 'Nothing'], ['float', 'Float'], ['glitch', 'Glitch'], ['glow', 'Glow'], ...LOOPS];
export const UNITS = [
  ['all', 'All at once'],
  ['line', 'Line by line'],
  ['word', 'Word by word'],
  ['char', 'Letter by letter'],
];
export const CAPS = {
  font: 'Montserrat',
  size: 64,
  weight: 800,
  color: '#ffffff',
  hi: '#ffd23c',
  mode: 'word',
  y: 80,
  single: false,
  lines: 2,
  upper: false,
  strokeW: 8,
  stroke: '#000000',
  bg: '',
  max: 28,
  maxw: 0,
  hl: '#ffd23c',
};
// What only some styles use. Choosing a style puts these back first, so nothing is left over from the one before.
const PLAIN = {
  before: '', // color of words not spoken yet
  after: '', // color of words already spoken
  glow: '', // glow around every word
  glowOn: '', // glow around the spoken word
  split: null, // two colors behind the letters, one on each side
  wbg: '', // box behind every word
  wbgOn: '', // box behind the spoken word
  wline: '', // border around every word
  pop: 0, // size a word grows from when it is spoken
  enter: '', // how a caption comes in: fade, left, up
  nopunct: false,
};
const STYLES = [
  [
    'Word highlight',
    { mode: 'word', hi: '#ffd23c', bg: '', font: 'Montserrat', weight: 800, strokeW: 8, upper: false, size: 64 },
  ],
  [
    'Box on word',
    { mode: 'box', hi: '#ff5a3c', font: 'Montserrat', weight: 800, strokeW: 0, upper: false, bg: '', size: 64 },
  ],
  [
    'Karaoke fill',
    { mode: 'fill', hi: '#5ad1ff', font: 'Oswald', weight: 700, strokeW: 8, bg: '', upper: true, size: 70 },
  ],
  [
    'One word pop',
    { mode: 'one', hi: '#ffffff', font: 'Anton', weight: 400, strokeW: 12, bg: '', upper: true, size: 120 },
  ],
  [
    'Build up',
    { mode: 'build', hi: '#ffffff', font: 'Inter', weight: 700, strokeW: 0, bg: '#000000b0', upper: false, size: 52 },
  ],
  [
    'Classic subtitle',
    { mode: 'plain', font: 'Inter', weight: 500, strokeW: 0, bg: '#000000a8', upper: false, size: 46 },
  ],
  // From here on: after the templates in pycaps (MIT), with fonts this editor has
  [
    'Hype',
    {
      mode: 'word',
      color: '#dddddd',
      after: '#ffffff',
      hi: '#ffff00',
      font: 'Permanent Marker',
      weight: 400,
      strokeW: 10,
      size: 76,
      pop: 0.8,
      enter: 'fade',
      max: 15,
      nopunct: true,
    },
  ],
  [
    'Explosive',
    {
      mode: 'word',
      color: '#ffdd00',
      before: '#ccaa00',
      hi: '#ffffff',
      glow: '#ff6a00',
      glowOn: '#ff0000',
      font: 'Archivo Black',
      weight: 400,
      strokeW: 2,
      size: 78,
      pop: 0.5,
      enter: 'left',
      max: 25,
    },
  ],
  [
    'Vibrant',
    {
      mode: 'word',
      color: '#ffffff',
      before: '#ffffff73',
      hi: '#ffffff',
      split: ['#ff00ff', '#00ffff'],
      font: 'Archivo Black',
      weight: 400,
      strokeW: 3,
      size: 78,
      pop: 0.9,
      enter: 'fade',
      max: 20,
      nopunct: true,
    },
  ],
  [
    'Word focus',
    {
      mode: 'box',
      hi: '#f76f00',
      font: 'Archivo Black',
      weight: 400,
      strokeW: 7,
      size: 72,
      upper: true,
      max: 20,
      nopunct: true,
    },
  ],
  [
    'Line focus',
    {
      mode: 'line',
      hi: '#0000ff',
      font: 'Archivo Black',
      weight: 400,
      strokeW: 7,
      size: 68,
      upper: true,
      max: 36,
      nopunct: true,
    },
  ],
  ['Fast', { mode: 'plain', font: 'Caveat', weight: 700, strokeW: 12, size: 110, max: 8, single: true }],
  [
    'Retro game',
    {
      mode: 'build',
      color: '#ffffff',
      hi: '#ffff88',
      wbg: '#141450d9',
      wline: '#ffffff',
      font: 'Press Start 2P',
      weight: 400,
      strokeW: 0,
      size: 40,
      lines: 3,
      enter: 'up',
      max: 40,
    },
  ],
  [
    'Code',
    {
      mode: 'word',
      color: '#d4d4d4',
      before: '#808080',
      hi: '#569cd6',
      wbg: '#1e1e1e',
      wbgOn: '#252526',
      font: 'Space Mono',
      weight: 700,
      strokeW: 0,
      size: 44,
      enter: 'fade',
      max: 40,
    },
  ],
  [
    'Minimal',
    {
      mode: 'word',
      color: '#ffffffb3',
      after: '#ffffffe6',
      hi: '#ffffff',
      wbg: '#00000099',
      font: 'Inter',
      weight: 500,
      strokeW: 0,
      size: 44,
      enter: 'fade',
      max: 40,
    },
  ],
  ['Clean bold', { mode: 'plain', font: 'Archivo Black', weight: 400, strokeW: 5, size: 62, enter: 'fade', max: 32 }],
];
export const CAPSTYLES = STYLES.map(([n, s]) => [
  n,
  { ...PLAIN, single: false, lines: 2, color: '#ffffff', hi: '#ffffff', stroke: '#000000', bg: '', upper: false, ...s },
]);

const rr = (x, X, Y, W, H, r) => {
  x.beginPath();
  x.roundRect(X, Y, W, H, Math.max(0, Math.min(r, W / 2, H / 2)));
};
const ez = t => 1 - (1 - clamp(t, 0, 1)) ** 3,
  back = t => {
    t = clamp(t, 0, 1);
    const c = 1.7;
    return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
  };
function wrap(x, text, w) {
  const out = [];
  for (const l of text.split('\n')) {
    if (!w) {
      out.push(l);
      continue;
    }
    let cur = '';
    for (const wd of l.split(' ')) {
      const n = cur ? cur + ' ' + wd : wd;
      if (cur && x.measureText(n).width > w) {
        out.push(cur);
        cur = wd;
      } else cur = n;
    }
    out.push(cur);
  }
  return out;
}
const joined = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f]/; // scripts whose letters must stay together
const letters = t =>
  typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter().segment(t)].map(s => s.segment) : [...t];
function pieces(x, t, unit) {
  // the parts of a line that move on their own, with their place in the line
  if (unit === 'char' && joined.test(t)) unit = 'word';
  if (unit !== 'char' && unit !== 'word') return [{ t, X: 0, w: x.measureText(t).width }];
  const out = [];
  let s = '';
  for (const p of unit === 'char' ? letters(t) : t.split(/(\s+)/)) {
    if (p.trim()) out.push({ t: p, X: x.measureText(s).width, w: x.measureText(p).width });
    s += p;
  }
  return out;
}
const countOf = (T, unit) => {
  const L = (T.text || '').split('\n').filter(l => l.trim());
  if (unit === 'line') return L.length || 1;
  if (unit === 'word' || (unit === 'char' && joined.test(T.text))) return L.join(' ').split(/\s+/).length || 1;
  return unit === 'char' ? letters(L.join('').replace(/\s/g, '')).length || 1 : 1;
};
function counted(T, lt) {
  // the number a counting title shows at a moment
  const { from = 0, to = 100, dur = 1.7, step } = T.count;
  if (step) return from + Math.sign(to - from) * Math.min(Math.abs(to - from), Math.floor(Math.max(0, lt) / step));
  return Math.round(from + (to - from) * clamp((lt - 0.33) / dur, 0, 1));
}
// When a title has settled and when it starts to leave, in seconds.
function titleTimes(T, D) {
  const d = Math.min(T.animD || 0.5, D / 2),
    mv = isMove(T.anim) || isMove(T.animOut) || isMove(T.loop),
    unit = mv && !['type', 'words'].includes(T.anim) ? T.unit || 'all' : 'all',
    n = T.shape ? 1 : countOf(T, unit),
    st = n > 1 ? Math.max(0, Math.min(T.stagger ?? 0.06, (D / 2 - d) / (n - 1))) : 0;
  return { d, unit, n, st, in: d + (n - 1) * st, out: D - d - (isMove(T.animOut) ? (n - 1) * st : 0) };
}
const rowAt = (at, D) => Math.min(at || 0, D * 0.4);
export function titleStill(T, lt, D) {
  if (T.roll || T.loop || T.caret || (T.count?.step && lt < Math.abs(T.count.to - T.count.from) * T.count.step + 0.5))
    return false;
  const m = titleTimes(T, D),
    n = T.text?.length || 1;
  let e = m.in;
  if (T.anim === 'type') e = Math.max(e, Math.min(0.06 * n, D * 0.6));
  if (T.anim === 'words') e = Math.max(e, Math.min(0.18 * n, D * 0.5) + 0.4);
  if (T.mark) e = Math.max(e, D * 0.75);
  if (T.count) e = Math.max(e, 0.34 + (T.count.dur ?? 1.7));
  for (const r of [...(T.lines || []), T.rule]) if (r?.at) e = Math.max(e, rowAt(r.at, D) + 1.05);
  return lt > e && lt < m.out;
}
export function titleLayout(x, T, num) {
  // lines with sizes and widths, in sequence pixels
  let txt = T.upper ? T.text.toUpperCase() : T.text;
  if (T.count) txt = txt.replace(/\{n\}/gi, (num ?? T.count.to).toLocaleString('en-US'));
  const L = [];
  txt.split('\n').forEach((para, pi) => {
    const o = T.lines?.[pi] || {},
      s = T.size * (o.size ?? (pi && T.sub ? T.sub : 1)),
      f = `${o.weight || T.weight || 400} ${s}px "${o.font || T.font}", sans-serif`,
      ls = (o.ls ?? T.ls ?? 0) + (T.lsAdd || 0);
    x.font = f;
    x.letterSpacing = ls + 'px';
    for (const l of wrap(x, para, T.w))
      L.push({ t: l, s, w: x.measureText(l).width, f, ls, o, h: s * (o.lh || T.lh || 1.15) });
    if (T.rule && T.rule.after === pi)
      L.push({
        rule: T.rule,
        t: '',
        s,
        w: T.rule.w * T.size,
        f,
        ls,
        o,
        h: Math.max(T.rule.h * T.size * 4, T.size * 0.2),
      });
  });
  const W = Math.max(1, ...L.map(l => l.w)),
    H = L.reduce((a, l) => a + l.h, 0);
  return { L, W, H };
}
const blend = (x, a, b, x0, y0, x1, y1) => {
  if (!b) return a;
  const g = x.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
};
export function drawTitle(x, ...a) {
  // the wipe clips the canvas, so the canvas state has to be put back or every later title is cut off too
  x.save();
  paintTitle(x, ...a);
  x.restore();
}
function paintTitle(x, c, lt, q, k, ox = 0) {
  // ox shifts the picture sideways, for previews
  const T = { ...TITLE, ...c.text },
    D = c.d / q.fps,
    m = titleTimes(T, D),
    d = m.d,
    a = lt / d,
    b = (D - lt) / d,
    px = Math.min(q.w, q.h) / 1080;
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, q.w, q.h);
  x.translate(q.w / 2 + ox, q.h / 2);
  let al = 1,
    dy = 0,
    sc = 1,
    ls = 0,
    wipe = null;
  const cu = lt < D / 2,
    an = cu ? T.anim : T.animOut,
    p = cu ? a : b;
  if (p < 1 && !isMove(an)) {
    const e = ez(p);
    if (an === 'fade') al = clamp(p, 0, 1);
    if (an === 'rise') {
      al = e;
      dy = (1 - e) * T.size * 0.6 * (cu ? 1 : -1);
    }
    if (an === 'pop') {
      sc = Math.max(0.001, back(p));
      al = clamp(p * 3, 0, 1);
    }
    if (an === 'track') {
      ls = (1 - e) * T.size * 0.25;
      al = e;
    }
    if (an === 'wipe') wipe = e;
    if ((an === 'type' || an === 'words') && !cu) al = clamp(p, 0, 1);
  }
  x.globalAlpha = al;
  x.translate(0, dy);
  x.scale(sc, sc);
  // moves a piece w by h, whose middle is the origin, to where it is at this moment
  const move = (i, w, h) => {
    if (isMove(T.anim)) {
      const u = (lt - i * m.st) / d;
      if (u < 1) return usePose(x, pose(T.anim, Math.max(0, u), w, h, px, i), w, h);
    }
    if (isMove(T.animOut)) {
      const u = (lt - m.out - i * m.st) / d;
      if (u > 0) return usePose(x, pose(T.animOut, Math.min(1, u), w, h, px, i), w, h);
    }
    if (isMove(T.loop)) {
      const cy = (T.loopD || 1.6) * Math.max(1, moveTime(T.loop) / 1.3),
        t = lt - m.in - i * m.st;
      if (t > 0) usePose(x, pose(T.loop, (t % cy) / cy, w, h, px, i), w, h);
    }
  };
  if (T.loop === 'float') x.translate(0, Math.sin(lt * 2) * 20 * px);
  if (T.shape) {
    const w = T.w,
      h = T.h,
      W = wipe == null ? w : w * wipe;
    move(0, w, h);
    x.fillStyle = T.color;
    if (T.shape === 'ellipse') {
      x.beginPath();
      x.ellipse(0, 0, W / 2, h / 2, 0, 0, 7);
    } else rr(x, -w / 2, -h / 2, W, h, T.round || 0);
    x.fill();
    if (T.strokeW) {
      x.lineWidth = T.strokeW;
      x.strokeStyle = T.stroke;
      x.stroke();
    }
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    return;
  }
  if (ls) T.lsAdd = ls;
  const { L, W, H } = titleLayout(x, T);
  if (T.count) titleLayout(x, T, counted(T, lt)).L.forEach((l, i) => L[i] && Object.assign(L[i], { t: l.t, w: l.w }));
  const left = T.align === 'left' ? 0 : T.align === 'right' ? -W : -W / 2;
  let y = -H / 2;
  if (T.roll) y = q.h / 2 - (q.h + H) * clamp(lt / D, 0, 1);
  const side = T.side ? T.side.w * T.size + (T.side.round ? T.bgPad * 0.6 : 0) : 0;
  if (m.unit === 'all') {
    x.translate(left + W / 2, 0);
    move(0, W + (T.bg ? 2 * T.bgPad : 0), H + (T.bg ? 1.4 * T.bgPad : 0));
    x.translate(-left - W / 2, 0);
  }
  if (wipe != null) {
    x.beginPath();
    const P = T.bg ? T.bgPad : 10;
    x.rect(left - side - P - 2, -H / 2 - P - 2, (W + side + 2 * P + 4) * wipe, H + 2 * P + 4);
    x.clip();
  }
  // things behind the letters come and go with the whole title when the letters move one by one
  const veil = m.unit === 'all' ? 1 : clamp(Math.min(isMove(T.anim) ? a : 1, isMove(T.animOut) ? b : 1), 0, 1);
  if (T.bg) {
    const X = left - T.bgPad - side,
      Y = y - T.bgPad * 0.7,
      w = W + 2 * T.bgPad + side,
      h = H + T.bgPad * 1.4;
    x.save();
    x.globalAlpha *= veil;
    x.fillStyle = blend(x, T.bg, T.bg2, X, Y + h, X + w, Y);
    rr(x, X, Y, w, h, T.bgRound);
    x.fill();
    if (T.bgLine) {
      x.lineWidth = Math.max(2, T.size * 0.03);
      x.strokeStyle = T.bgLine;
      x.stroke();
    }
    x.restore();
  }
  if (T.side) {
    const w = T.side.w * T.size,
      P = T.bg ? T.bgPad : 0;
    x.save();
    x.globalAlpha *= veil;
    x.fillStyle = T.side.color;
    if (T.side.round) rr(x, left - side, y + H / 2 - w / 2, w, w, w);
    else rr(x, left - P - side, y - P * 0.7, w, H + P * 1.4, 0);
    x.fill();
    x.restore();
  }
  let chars = Infinity;
  const typed = T.anim === 'type',
    rows = L.filter(l => !l.rule),
    tot = rows.reduce((n, l) => n + l.t.length, 0),
    nw = rows.reduce((n, l) => n + l.t.split(' ').length, 0);
  if (typed) chars = Math.floor(lt / Math.min(0.06, (D * 0.6) / tot));
  const wd = Math.min(0.18, (D * 0.5) / nw),
    mk = Math.min(0.6, (D * 0.7) / nw);
  let wi = 0,
    ui = 0,
    caret = null;
  x.textBaseline = 'middle';
  x.textAlign = 'left';
  x.lineJoin = 'round';
  for (const l of L) {
    x.font = l.f;
    x.letterSpacing = l.ls + 'px';
    const X = T.align === 'left' ? left : T.align === 'right' ? left + W - l.w : -l.w / 2,
      Y = y + l.h / 2,
      late = l.o.at && !l.rule ? clamp((lt - rowAt(l.o.at, D)) / 0.5, 0, 1) : 1;
    y += l.h;
    if (l.rule) {
      const R = l.rule,
        g = ez((lt - rowAt(R.at, D)) / 1) * ez(b),
        h = Math.max(2, R.h * T.size),
        cx = X + l.w / 2;
      if (g > 0) {
        x.save();
        x.fillStyle = blend(x, R.color, R.color2, X, 0, X + l.w, 0);
        const gap = R.dot ? h * 6 : 0,
          half = (l.w / 2 - gap) * g;
        rr(x, cx - gap - half, Y - h / 2, half, h, R.dot ? 0 : h / 2);
        x.fill();
        rr(x, cx + gap, Y - h / 2, half, h, R.dot ? 0 : h / 2);
        x.fill();
        if (R.dot) {
          x.beginPath();
          x.arc(cx, Y, h * 2, 0, 7);
          x.fill();
        } else x.fillRect(cx - 1, Y - h / 2, 2, h);
        x.restore();
      }
      continue;
    }
    if (late <= 0) {
      ui += pieces(x, l.t, m.unit).length;
      wi += l.t.split(' ').length;
      continue;
    }
    const put = (t, X, Y) => {
      if (T.shadow) {
        x.shadowColor = `rgba(0,0,0,${T.shadow / 100})`;
        x.shadowBlur = T.size * 0.12 * k;
        x.shadowOffsetY = T.size * 0.03 * k;
      }
      if (T.loop === 'glow') {
        x.shadowColor = T.glow || T.color;
        x.shadowBlur = T.size * (0.1 + 0.16 * (0.5 + 0.5 * Math.sin(lt * 3))) * k;
        x.shadowOffsetY = 0;
      }
      if (T.loop === 'glitch') {
        const g = (T.size / 80) * Math.max(0.35, clamp(1 - (lt % 2.4) / 1.4, 0, 1)),
          dx = Math.sin(lt * 6) * 5 * g,
          dyy = Math.sin(lt * 3) * 6 * g;
        x.fillStyle = '#00ffff';
        x.fillText(t, X + dx, Y + dyy);
        x.fillStyle = '#ff00ff';
        x.fillText(t, X - dx, Y - dyy);
      }
      if (l.o.hollow) {
        x.lineWidth = l.o.hollow;
        x.strokeStyle = l.o.color || T.color;
        x.strokeText(t, X, Y);
        x.shadowColor = 'transparent';
        return;
      }
      if (T.strokeW) {
        x.lineWidth = T.strokeW;
        x.strokeStyle = T.stroke;
        x.strokeText(t, X, Y);
        x.shadowColor = 'transparent';
      }
      x.fillStyle = l.o.color || blend(x, T.color, T.color2, 0, Y - l.s / 2, 0, Y + l.s / 2);
      x.fillText(t, X, Y);
      x.shadowColor = 'transparent';
    };
    x.save();
    if (late < 1) {
      x.globalAlpha *= late;
      x.translate(0, (1 - ez(late)) * 20 * px);
    }
    if (T.mark) {
      const h = l.s * 1.2,
        pad = l.s * 0.12;
      for (const w of pieces(x, l.t, 'word')) {
        const u = clamp((lt - wi++ * mk) / (mk * 0.5), 0, 1);
        if (!u) continue;
        x.fillStyle = blend(x, T.mark.color, T.mark.color2, X + w.X, Y - h / 2, X + w.X + w.w, Y + h / 2);
        rr(x, X + w.X - pad, Y - h / 2, (w.w + 2 * pad) * u, h, l.s * 0.1);
        x.fill();
      }
    }
    if (typed) {
      if (chars > 0) {
        const t = l.t.slice(0, chars);
        put(t, X, Y);
        caret = [X + x.measureText(t).width, Y, l.s];
      }
      chars -= l.t.length;
    } else if (T.anim === 'words' && cu) {
      let wx = X;
      for (const w of l.t.split(' ')) {
        const u = (lt - wi++ * wd) / 0.35;
        if (u > 0) {
          x.save();
          x.globalAlpha = al * clamp(u * 2, 0, 1);
          put(w, wx, Y + (1 - ez(u)) * l.s * 0.4);
          x.restore();
        }
        wx += x.measureText(w + ' ').width;
      }
    } else if (m.unit !== 'all' || T.chip) {
      for (const u of pieces(x, l.t, T.chip ? 'char' : m.unit)) {
        // letter spacing trails each letter, so the visible letter is a little narrower than its place
        const w = Math.max(1, u.w - (T.chip ? l.ls : 0));
        x.save();
        x.translate(X + u.X + w / 2, Y);
        if (m.unit !== 'all') move(ui++, w, l.s);
        if (T.chip) {
          const r = l.s * 0.78;
          x.fillStyle = blend(x, T.chip.color, T.chip.color2, -r, r, r, -r);
          x.beginPath();
          x.arc(0, 0, r, 0, 7);
          x.fill();
        }
        if (T.chip) x.letterSpacing = '0px';
        put(u.t, -w / 2, 0);
        x.restore();
      }
    } else if (T.count?.step) {
      const u = (lt % T.count.step) / T.count.step,
        last = counted(T, lt) === T.count.to && lt > Math.abs(T.count.to - T.count.from) * T.count.step + 0.3,
        s = last ? 1 : 0.4 + 0.6 * back(u * 2.4);
      x.globalAlpha *= last ? 1 : clamp(u * 6, 0, 1) * clamp((1 - u) * 5, 0.0, 1);
      x.translate(0, Y);
      x.scale(s, s);
      put(l.t, X, 0);
    } else put(l.t, X, Y);
    x.restore();
  }
  if (T.caret && lt % 0.5 < 0.25) {
    const [X, Y, s] = caret || [left, -H / 2 + (L[0]?.h || 0) / 2, T.size];
    x.fillStyle = T.caret;
    x.fillRect(X + s * 0.1, Y - s * 0.45, s * 0.45, s * 0.9);
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
}
export const capAt = (q, t) => q.caps.items.find(i => t >= i.s && t < i.e);
// The words of a caption with their times, as they will be drawn.
const capWords = (S, i) => {
  const w = i.words?.length
    ? i.words
    : i.text
        .split(/\s+/)
        .filter(Boolean)
        .map((w, n, a) => ({
          w,
          s: i.s + ((i.e - i.s) * n) / a.length,
          e: i.s + ((i.e - i.s) * (n + 1)) / a.length,
        }));
  return w.map(o => {
    let t = S.upper ? o.w.toUpperCase() : o.w;
    if (S.nopunct && !t.endsWith('...')) t = t.replace(/[.,;:]+$/, '');
    return { ...o, w: t };
  });
};
const ENTER = 0.18;
const capStill = (S, i, t) => S.mode === 'plain' && (!S.enter || (t > i.s + ENTER && t < i.e - ENTER));
// Puts words on lines. Never more lines than asked for: the text gets smaller instead. Lines come out about equally long.
function capLines(x, list, setF, size, maxW, max) {
  const lay = (s, W) => {
    const gap = x.measureText(' ').width * 1.15,
      lines = [[]];
    let X = 0;
    for (const o of list) {
      const m = x.measureText(o.w).width;
      if (lines.at(-1).length && X + m > W) {
        lines.push([]);
        X = 0;
      }
      lines.at(-1).push({ o, X, m });
      X += m + gap;
    }
    return lines;
  };
  const wide = L => Math.max(...L.map(l => l.at(-1).X + l.at(-1).m));
  let lines;
  for (let n = 0; n < 40; n++) {
    setF(size);
    lines = lay(size, maxW);
    if (lines.length <= max && wide(lines) <= maxW + 0.5) break;
    size *= 0.95;
  }
  if (lines.length > 1) {
    let lo = wide(lines) / 2,
      hi = maxW;
    for (let n = 0; n < 12; n++) {
      const W = (lo + hi) / 2,
        L = lay(size, W);
      if (L.length <= lines.length && wide(L) <= W + 0.5) hi = W;
      else lo = W;
    }
    lines = lay(size, hi);
  }
  return { lines, size, W: wide(lines) };
}
export function drawCaption(x, q, i, t, w, h) {
  const S = { ...CAPS, ...q.caps.style, ...i.style },
    k = w / q.w,
    u = Math.min(q.w, (q.h * 16) / 9) / 1920,
    vert = q.h > q.w,
    fs = S.size * (vert ? (q.w / 1080) * 1.15 : u);
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, q.w, q.h);
  const ws = capWords(S, i);
  if (!ws.length) return x.setTransform(1, 0, 0, 1, 0, 0);
  x.save();
  x.lineJoin = 'round';
  x.textBaseline = 'middle';
  x.textAlign = 'left';
  let act = -1;
  ws.forEach((o, n) => {
    if (t >= o.s - 0.02) act = n;
  });
  const setF = s => {
    x.font = `${S.weight} ${s}px "${S.font}", sans-serif`;
    x.letterSpacing = '0px';
  };
  let list = ws;
  if (S.mode === 'one') {
    list = [ws[Math.max(0, act)]];
    act = 0;
  }
  const { lines, size, W } = capLines(
      x,
      list,
      setF,
      fs,
      q.w * (S.wbg ? 0.82 : 0.86),
      S.single || S.mode === 'one' ? 1 : Math.max(1, S.lines || 2),
    ),
    lh = size * (S.wbg ? 1.5 : 1.28),
    H = lines.length * lh,
    y0 = clamp((q.h * S.y) / 100 - H / 2, 0, q.h - H);
  if (S.enter) {
    const a = ez((t - i.s) / ENTER),
      b = ez((i.e - t) / ENTER),
      far = size * 1.4;
    x.globalAlpha = Math.max(0, Math.min(a, b));
    if (S.enter === 'left') x.translate((a - 1) * far + (1 - b) * far, 0);
    if (S.enter === 'up') x.translate(0, (1 - a) * far * 0.7 + (1 - b) * far * 0.7);
  }
  if (S.bg) {
    x.fillStyle = S.bg;
    rr(x, q.w / 2 - W / 2 - size * 0.4, y0 - size * 0.15, W + size * 0.8, H + size * 0.3, size * 0.16);
    x.fill();
  }
  // boxes go under every word, so a neighbor's letters are never covered
  const each = f => {
    let n = 0;
    lines.forEach((l, li) => {
      const lw = l.at(-1).X + l.at(-1).m,
        X0 = q.w / 2 - lw / 2,
        Y = y0 + lh * (li + 0.5),
        first = n;
      for (const [wi, { o, X, m }] of l.entries()) f({ o, m, n: n++, x: X0 + X + m / 2, y: Y, l, lw, wi, first });
    });
  };
  const shown = n => S.mode !== 'build' || n <= act;
  each(({ m, n, x: X, y: Y, l, lw, wi, first }) => {
    const on = n === act;
    if (S.mode === 'line' && !wi && act >= first && act < first + l.length) {
      x.fillStyle = S.hi;
      rr(x, q.w / 2 - lw / 2 - size * 0.25, Y - lh * 0.5, lw + size * 0.5, lh, size * 0.12);
      x.fill();
    }
    if (S.wbg && shown(n)) {
      // the boxes of a line join up, with round ends
      const g = x.measureText(' ').width * 0.58,
        r = size * 0.16,
        L = wi ? 0 : r,
        R = wi === l.length - 1 ? r : 0,
        pl = wi ? g : size * 0.25,
        pr = wi === l.length - 1 ? size * 0.25 : g;
      x.fillStyle = (on && S.wbgOn) || S.wbg;
      x.beginPath();
      x.roundRect(X - m / 2 - pl, Y - lh * 0.46, m + pl + pr, lh * 0.92, S.wline ? 0 : [L, R, R, L]);
      x.fill();
      if (S.wline) {
        x.lineWidth = size * 0.1;
        x.strokeStyle = S.wline;
        x.stroke();
      }
    }
    if (S.mode === 'box' && on) {
      x.fillStyle = S.hi;
      rr(x, X - m / 2 - size * 0.14, Y - size * 0.58, m + size * 0.28, size * 1.14, size * 0.16);
      x.fill();
    }
  });
  each(({ o, m, n, x: X, y: Y }) => {
    if (!shown(n)) return;
    const on = n === act,
      past = n <= act;
    let col = past ? (on ? S.color : S.after || S.color) : S.before || S.color,
      sc = 1;
    if ((S.mode === 'word' || (S.mode === 'build' && S.wbg)) && on) col = S.hi;
    if (S.mode === 'one') {
      col = S.hi;
      sc = 0.82 + 0.18 * back((t - o.s) / 0.14);
    } else if (S.pop && on) sc = S.pop + (1 - S.pop) * back((t - o.s) / 0.18);
    else if (S.mode === 'word' && on) sc = 1 + 0.07 * Math.sin(clamp((t - o.s) / 0.16, 0, 1) * Math.PI);
    if (o.hl && !(S.mode === 'box' && on)) col = S.hl;
    x.save();
    x.translate(X, Y);
    x.scale(sc, sc);
    if (S.split) {
      const d = size * 0.075;
      x.fillStyle = S.split[0];
      if (past) x.fillText(o.w, -m / 2 + d, d);
      x.fillStyle = S.split[1];
      if (past) x.fillText(o.w, -m / 2 - d, -d);
    }
    const glow = (on && S.glowOn) || S.glow;
    if (glow) {
      x.shadowColor = glow;
      x.shadowBlur = size * (on ? 0.5 : 0.28) * k;
      x.fillStyle = col;
      x.fillText(o.w, -m / 2, 0);
      x.fillText(o.w, -m / 2, 0);
      x.shadowColor = 'transparent';
    }
    if (S.strokeW) {
      x.lineWidth = ((S.strokeW * size) / 64) * 1.4;
      x.strokeStyle = S.stroke;
      x.strokeText(o.w, -m / 2, 0);
    }
    x.fillStyle = col;
    x.fillText(o.w, -m / 2, 0);
    if (S.mode === 'fill' && past) {
      const f = on ? clamp((t - o.s) / Math.max(0.05, o.e - o.s), 0, 1) : 1;
      x.beginPath();
      x.rect(-m / 2, -size, m * f, size * 2);
      x.clip();
      x.fillStyle = S.hi;
      x.fillText(o.w, -m / 2, 0);
    }
    x.restore();
  });
  x.restore();
  x.setTransform(1, 0, 0, 1, 0, 0);
}
export class TextLayer {
  // keeps one texture per title and redraws only when its picture changes
  constructor(comp) {
    this.comp = comp;
    this.map = new Map();
  }
  canvas(w, h) {
    const c = (this.cv ??= document.createElement('canvas'));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c.getContext('2d', { willReadFrequently: false });
  }
  slot(id, key, w, h, draw) {
    let e = this.map.get(id);
    if (e && e.key === key && e.tex.gen === this.comp.gen) return e;
    const x = this.canvas(w, h);
    draw(x);
    const tex = this.comp.upload(e?.tex, this.cv);
    e = { key, tex };
    this.map.delete(id);
    this.map.set(id, e);
    if (this.map.size > 24) {
      const [k, o] = this.map.entries().next().value;
      this.comp.free(o.tex);
      this.map.delete(k);
    }
    return e;
  }
  title(c, lt, q, k) {
    k = Math.min(1.5, k * Math.max(1, Math.min(2, val(c, 'scale', lt) / 100)));
    const still = titleStill({ ...TITLE, ...c.text }, lt, c.d / q.fps);
    return this.slot(
      c.id,
      JSON.stringify([c.text, c.d, q.w, q.h, k, still ? 0 : lt.toFixed(3)]),
      Math.round(q.w * k),
      Math.round(q.h * k),
      x => drawTitle(x, c, lt, q, k),
    );
  }
  caption(q, t, w, h) {
    const i = capAt(q, t);
    if (!i) return null;
    return this.slot(
      'cap',
      JSON.stringify([
        i,
        q.caps.style,
        q.w,
        q.h,
        w,
        capStill({ ...CAPS, ...q.caps.style, ...i.style }, i, t) ? 0 : t.toFixed(3),
      ]),
      w,
      h,
      x => drawCaption(x, q, i, t, w, h),
    );
  }
}
