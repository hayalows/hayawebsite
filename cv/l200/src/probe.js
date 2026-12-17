import { readProbeStream } from './probe-codec.js';

// The legacy PMREM generator uses a fixed 768px atlas and a costly blur.
// Decode a compact copy of the default showroom in parallel with setup.
// Every tile boundary is a multiple of 16. Clamp within faces on expansion.
export async function loadProbe(THREE) {
  if (!window.DecompressionStream) return null;
  try {
    const response = await fetch('/l200/studio-probe-v4.bin');
    if (!response.ok) return null;
    const stream = response.body.pipeThrough(new DecompressionStream('deflate'));
    const src = await readProbeStream(stream);
    if (!src) return null;
    const linear = Float32Array.from({ length: 256 }, (_, i) => i ? 2 ** ((i - 184) / 20) : 0);
    const data = new Uint8Array(768 * 768 * 4);
    const rgb = new Float32Array(3);
    const bits = new Uint32Array(rgb.buffer);
    // Positive IEEE-754 values sort in the same order as their bit
    // patterns. The exponent of the previous float gives ceil(log2(x))
    // minus one, including exact powers of two. Keep the original 2^-16
    // floor and 8-bit source range; no per-pixel logarithm or power.
    const scales = Float32Array.from({ length: 21 }, (_, i) => 255 * 2 ** (16 - i));
    let cursor = 0;
    for (let y = 0; y < 768; y++) {
      const row = y >> 1;
      const deltaY = y & 1 ? 1 : -1;
      const dy = ((row + deltaY) >> 3) === (row >> 3) ? deltaY * 384 * 3 : 0;
      for (let x = 0; x < 768; x++) {
        const col = x >> 1, deltaX = x & 1 ? 1 : -1;
        const dx = ((col + deltaX) >> 3) === (col >> 3) ? deltaX * 3 : 0;
        for (let c = 0; c < 3; c++) {
          const i = (row * 384 + col) * 3 + c;
          rgb[c] = (9 * linear[src[i]] + 3 * linear[src[i + dx]] +
            3 * linear[src[i + dy]] + linear[src[i + dx + dy]]) / 16;
        }
        const peak = Math.max(bits[0], bits[1], bits[2], 0x37800000); // 2^-16 as float32
        const exp = ((peak - 1) >>> 23) - 126;
        const scale = scales[exp + 16];
        for (let c = 0; c < 3; c++) data[cursor++] = Math.round(rgb[c] * scale);
        data[cursor++] = 128 + exp;
      }
    }
    const texture = new THREE.DataTexture(data, 768, 768);
    texture.mapping = THREE.CubeUVReflectionMapping;
    texture.encoding = THREE.RGBEEncoding;
    texture.needsUpdate = true;
    return texture;
  } catch { return null; }
}
