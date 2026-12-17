// Regular texture grids can share the lattice and easing work along each axis.
// Only a scanline is materialized, even for tall or non-square facade tiles.
// Keep the scalar operation order and double precision: changing rounding here
// can change a pixel, hence the number of seeded random draws on road markings.
export function textureRows(gradient, width, height, frequency, octaves,
  { scaleX = 1, scaleY = 1, offsetX = 0, offsetY = 0 } = {}) {
  const levels = [], row = new Float64Array(width);
  let norm = 0;
  for (let f = frequency, amp = 0.5, o = 0; o < octaves; o++, f *= 2, amp *= 0.5) {
    const ease = new Float64Array(width), spans = [];
    let prev;
    for (let x = 0; x < width; x++) {
      const px = (x / width * scaleX + offsetX) * f, cell = Math.floor(px), t = px - cell;
      ease[x] = t * t * (3 - 2 * t);
      if (cell !== prev) {
        const left = ((cell % f) + f) % f;
        spans.push({ left, right: (left + 1) % f, end: x + 1 });
        prev = cell;
      } else spans[spans.length - 1].end = x + 1;
    }
    levels.push({ f, amp, ease, spans });
    norm += amp;
  }
  return function sample(y) {
    row.fill(0);
    for (const { f, amp, ease, spans } of levels) {
      const py = (y / height * scaleY + offsetY) * f, cell = Math.floor(py), t = py - cell;
      const top = ((cell % f) + f) % f, bottom = (top + 1) % f, v = t * t * (3 - 2 * t);
      let x = 0;
      for (const { left, right, end } of spans) {
        const a = gradient(left, top), b = gradient(right, top);
        const c = gradient(left, bottom), d = gradient(right, bottom);
        const du = b - a, dy = (c - a) * v, cross = a - b - c + d;
        for (; x < end; x++) {
          const u = ease[x];
          row[x] += amp * (a + du * u + dy + cross * u * v);
        }
      }
    }
    for (let x = 0; x < width; x++) row[x] /= norm;
    return row;
  };
}

// A full-size city has more than three million of these pixels. Write into
// ImageData in scan order, keeping the random stream aligned for the rest
// of the city. In particular do not batch or skip the wall behind windows.
export function paintGrain(data, width, height, sample, random, [red, green, blue], base, gain, jitter) {
  let i = 0;
  for (let y = 0; y < height; y++) {
    const row = sample(y);
    for (let x = 0; x < width; x++) {
      const k = base + row[x] * gain + (random() - 0.5) * jitter;
      data[i++] = red * k;
      data[i++] = green * k;
      data[i++] = blue * k;
      data[i++] = 255;
    }
  }
}
