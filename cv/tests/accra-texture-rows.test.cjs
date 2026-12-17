const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const noise = readFile(join(__dirname, '../accra3d/texture-rows.js'))
  .then(source => import('data:text/javascript;base64,' + source.toString('base64')));

const gradient = (x, y) => ((x * 71 + y * 137 + x * y * 131) & 255) / 256;
// Point-by-point reference from the original renderer. Do not simplify or
// regroup the arithmetic; equal samples protect seeded road paint and traffic.
function reference(x, y, freq, octaves) {
  let sum = 0, norm = 0, amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    const px = x * freq, py = y * freq, xi = Math.floor(px), yi = Math.floor(py);
    const x0 = ((xi % freq) + freq) % freq, y0 = ((yi % freq) + freq) % freq;
    const x1 = (x0 + 1) % freq, y1 = (y0 + 1) % freq;
    const a = gradient(x0, y0), b = gradient(x1, y0), c = gradient(x0, y1), d = gradient(x1, y1);
    const ease = t => t * t * (3 - 2 * t);
    const u = ease(px - xi), v = ease(py - yi);
    sum += amp * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
    norm += amp; amp *= 0.5; freq *= 2;
  }
  return sum / norm;
}

test('Accra scanlines preserve all pixel samples for shifted, stretched and non-square fields', async () => {
  const { textureRows } = await noise;
  for (const [w, h, f, oct, offsetX = 0, offsetY = 0, scaleX = 1, scaleY = 1] of [
    [512, 512, 16, 3, 0.3, 0.7], [256, 512, 12, 3], [256, 256, 5, 3, 0.5],
    [128, 256, 6, 4, 0, 0, 3, 0.6], [256, 256, 3, 3, 0, 0, 0.3], [512, 373, 6, 3],
    [256, 256, 3, 5], [64, 256, 4, 3], [512, 512, 10, 4], [45, 27, 5, 4, -0.33, -0.28],
  ]) {
    const sample = textureRows(gradient, w, h, f, oct, { offsetX, offsetY, scaleX, scaleY });
    for (let y = 0; y < h; y++) {
      const row = sample(y);
      for (let x = 0; x < w; x++) {
        const value = reference(x / w * scaleX + offsetX, y / h * scaleY + offsetY, f, oct);
        assert.equal(row[x], value);
      }
    }
  }
});

test('water normals can reuse one row buffer and wrap both edges exactly', async () => {
  const { textureRows } = await noise;
  const sample = textureRows(gradient, 256, 256, 8, 4), row = sample(0);
  const first = row.slice();
  for (let y = 0; y < 256; y++) {
    assert.equal(row[0], reference(1, y / 256, 8, 4));
    assert.equal(sample(y + 1), row);
  }
  assert.deepEqual(row, first);
});

test('a 512px lawn row looks up four corners per lattice cell, not per pixel', async () => {
  const { textureRows } = await noise;
  let calls = 0;
  const sample = textureRows((x, y) => { calls++; return gradient(x, y); }, 512, 512, 8, 4);
  sample(10);
  assert.equal(calls, (8 + 16 + 32 + 64) * 4);
});

test('grain preserves RGBA, row order and every seeded draw for roads, stone and rectangular facades', async () => {
  const { textureRows, paintGrain } = await noise;
  for (const [width, height, freq, octaves, rgb, base, gain, jitter] of [
    [512, 512, 12, 3, [59, 60, 62], 0.82, 0.25, 0.22],
    [256, 256, 8, 3, [150, 146, 140], 0.85, 0.2, 0.1],
    [512, 512, 10, 4, [214, 202, 182], 0.9, 0.14, 0.05],
    [512, 512, 5, 4, [236, 226, 204], 0.92, 0.12, 0.05],
    [256, 256, 5, 5, [150, 148, 142], 0.7, 0.35, 0.08],
    [512, 375, 6, 3, [255, 224, 207], 0.9, 0.14, 0.04],
  ]) {
    const data = new Uint8ClampedArray(width * height * 4), reference = data.slice();
    const sample = textureRows(gradient, width, height, freq, octaves);
    const draw = i => ((i * 113 + 81) & 255) / 256;
    let calls = 0;
    paintGrain(data, width, height, sample, () => draw(calls++), rgb, base, gain, jitter);
    assert.equal(calls, width * height);
    for (let y = 0; y < height; y++) {
      const row = sample(y);
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const k = base + row[x] * gain + (draw(i) - 0.5) * jitter;
        for (let j = 0; j < 3; j++) reference[i * 4 + j] = rgb[j] * k;
        reference[i * 4 + 3] = 255;
      }
    }
    assert.deepEqual(data, reference);
  }
});
