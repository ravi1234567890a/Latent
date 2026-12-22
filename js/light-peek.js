// Clipping view while a slider moves: hold Alt, or rest a second finger on the screen, and only clipped tones show.
import { D, draw } from './stage.js';
let alt = false,
  two = false;
const end = () => {
  if (!D.peek || alt || two) return;
  D.peek = 0;
  draw();
};
addEventListener('keydown', (e) => e.key === 'Alt' && (alt = true));
addEventListener('keyup', (e) => {
  if (e.key !== 'Alt') return;
  alt = false;
  end();
});
addEventListener('blur', () => {
  alt = two = false;
  end();
});
for (const t of ['touchstart', 'touchend', 'touchcancel'])
  addEventListener(
    t,
    (e) => {
      two = e.touches.length > 1;
      end();
    },
    { capture: true, passive: true },
  );
const SIDE = { exposure: 6, highlights: 6, whites: 6, shadows: 7, blacks: 7 };
export const peekFor = (k) =>
  SIDE[k] &&
  ((fin) => {
    D.peek = !fin && (alt || two) ? SIDE[k] : 0;
  });
