// Saves a slideshow of the chosen photos, with their edits, as a video with crossfades, a slow zoom and music.
import { renderCanvas } from './core.js';
import { save } from './export.js';
import { h, btn, tbtn, toast, dialog } from './util.js';

// The music already shipped for the video side; credits are in video/CREDITS.md.
const MUSIC = [
  ['', 'No music'],
  ['happy-dance', 'Happy Dance'],
  ['ramen', 'Ramen'],
  ['day-jobs', 'Day Jobs'],
  ['business-moves-11', 'Business Moves'],
  ['cave-1', 'Cave'],
  ['50-over-the-speed-limit', '50 Over the Speed Limit'],
];
const W = 1920,
  H = 1080,
  FADE = 0.8;
const videoType = () =>
  ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) =>
    window.MediaRecorder?.isTypeSupported(t),
  );

export function slideshowVideo(recs) {
  if (!recs.length) return toast('Select the photos for the slideshow first.');
  let each = 4,
    music = '',
    zoom = true;
  const pick = (label, list, value, set) =>
    h(
      'label.fl',
      label,
      h(
        'select',
        { onchange: (e) => set(e.target.value) },
        list.map(([v, n]) => h('option', { value: v, selected: v == value }, n)),
      ),
    );
  if (!videoType()) return toast('This browser cannot record video.');
  dialog(
    'Slideshow video',
    [
      h('p.hint', `${recs.length} photo${recs.length > 1 ? 's' : ''}, with your edits.`),
      pick(
        'Seconds per photo',
        [2, 3, 4, 6, 8].map((n) => [n, n + ' seconds']),
        each,
        (v) => (each = +v),
      ),
      pick('Music', MUSIC, music, (v) => (music = v)),
      pick(
        'Movement',
        [
          ['1', 'Slow zoom'],
          ['', 'Still'],
        ],
        '1',
        (v) => (zoom = !!v),
      ),
    ],
    [{ label: 'Cancel' }, { label: 'Make video', primary: true, fn: () => void play(recs, { each, music, zoom }) }],
  );
}

async function play(recs, { each, music, zoom }) {
  const screen = h('canvas', { width: W, height: H, style: 'width:100%;height:100%;object-fit:contain' }),
    note = h('span', { role: 'status', style: 'color:#ddd;font-size:14px' }, 'Preparing'),
    x = screen.getContext('2d');
  let stopped = false,
    audio = null,
    ac = null,
    recorder = null;
  const close = () => {
    if (stopped) return;
    stopped = true;
    audio?.pause();
    ac?.close();
    if (recorder?.state === 'recording') recorder.stop();
    box.close();
    box.remove();
  };
  // A dialog, so it sits above everything and Escape closes it.
  const box = h(
    'dialog.slideshow',
    {
      'aria-label': 'Slideshow',
      style: 'width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#000',
      onclose: () => close(),
    },
    screen,
    h(
      'div',
      { style: 'position:absolute;left:12px;right:12px;bottom:12px;display:flex;gap:12px;align-items:center;justify-content:flex-end' },
      note,
      tbtn('Cancel', () => close()),
    ),
  );
  document.body.append(box);
  box.showModal();

  // Two photos are held at a time, so hundreds can play on a phone.
  const load = (i) => (i < recs.length ? renderCanvas(recs[i], 1920 * (zoom ? 1.1 : 1)) : null);
  const draw = (img, t, alpha) => {
    const z = zoom ? 1 + 0.08 * Math.min(1, t / (each + FADE)) : 1,
      k = Math.min(W / img.width, H / img.height) * z,
      w = img.width * k,
      h_ = img.height * k;
    x.globalAlpha = alpha;
    x.drawImage(img, (W - w) / 2, (H - h_) / 2, w, h_);
    x.globalAlpha = 1;
  };
  try {
    let now = await load(0),
      next = load(1),
      prev = null;
    if (stopped) return;
    let stream = null,
      sound = null;
    if (music) {
      audio = new Audio(`video/music/${music}.mp3`);
      audio.loop = true;
      ac = new AudioContext();
      const src = ac.createMediaElementSource(audio),
        out = ac.createMediaStreamDestination();
      src.connect(out);
      src.connect(ac.destination);
      sound = out.stream.getAudioTracks()[0];
      await audio.play().catch(() => toast('The music could not start.'));
    }
    const chunks = [];
    let done;
    stream = screen.captureStream(30);
    if (sound) stream.addTrack(sound);
    recorder = new MediaRecorder(stream, { mimeType: videoType(), videoBitsPerSecond: 10e6 });
    recorder.ondataavailable = (e) => chunks.push(e.data);
    done = new Promise((ok) => (recorder.onstop = ok));
    recorder.start(1000);
    for (let i = 0; i < recs.length && !stopped; i++) {
      note.textContent = `Recording ${i + 1} of ${recs.length}. Keep this page open.`;
      const start = performance.now();
      await new Promise((ok) => {
        const frame = () => {
          const t = (performance.now() - start) / 1000;
          x.fillStyle = '#000';
          x.fillRect(0, 0, W, H);
          if (prev && t < FADE) draw(prev, each + t, 1 - t / FADE);
          draw(now, t, prev ? Math.min(1, t / FADE) : 1);
          t >= each || stopped ? ok() : requestAnimationFrame(frame);
        };
        frame();
      });
      prev = now;
      now = await next;
      next = load(i + 2);
    }
    if (!stopped) {
      recorder.stop();
      await done;
      const type = recorder.mimeType.split(';')[0];
      await save('slideshow.' + (type.includes('mp4') ? 'mp4' : 'webm'), new Blob(chunks, { type }));
    }
  } catch (e) {
    toast('The slideshow stopped: ' + e.message, 6000);
  }
  close();
}
