// Film grain noise. The seed is fixed, so a photo shows the same grain on every device, after every reload and in every export.
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A square of soft noise in four independent channels that repeats without a seam. Its spread is the same in every channel.
export function grainNoise(size) {
  const rnd = random(11),
    count = size * size,
    out = new Uint8Array(count * 4),
    at = (x, y) => ((y + size) % size) * size + ((x + size) % size);
  for (let c = 0; c < 4; c++) {
    const n = Float32Array.from({ length: count }, () => rnd() + rnd() + rnd() - 1.5),
      soft = new Float32Array(count);
    let sum = 0;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const side = n[at(x - 1, y)] + n[at(x + 1, y)] + n[at(x, y - 1)] + n[at(x, y + 1)],
          v = n[at(x, y)] + side * 0.35;
        soft[at(x, y)] = v;
        sum += v * v;
      }
    const k = 42 / Math.sqrt(sum / count);
    for (let i = 0; i < count; i++) out[i * 4 + c] = Math.min(255, Math.max(0, 127.5 + soft[i] * k));
  }
  return out;
}
