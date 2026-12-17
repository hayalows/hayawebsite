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
    // Separable 3:1 upsampling. Each vertical blend feeds two adjacent
    // pixels instead of reloading the four original texels per component.
    // 64-bit intermediates represent the 8-bit atlas's weighted Float32
    // samples exactly. Round to Float32 only after the horizontal pass.
    const stride = 384 * 3;
    const line = new Float64Array(stride);
    let cursor = 0;
    for (let y = 0; y < 768; y++) {
      const row = y >> 1;
      const deltaY = y & 1 ? 1 : -1;
      const dy = ((row + deltaY) >> 3) === (row >> 3) ? deltaY * stride : 0;
      const start = row * stride;
      for (let c = 0; c < stride; c++) {
        line[c] = (3 * linear[src[start + c]] + linear[src[start + dy + c]]) / 16;
      }
      for (let x = 0; x < 768; x++) {
        const i = (x >> 1) * 3;
        const j = (x & 15) === 0 || (x & 15) === 15 ? i : i + (x & 1 ? 3 : -3);
        rgb[0] = 3 * line[i] + line[j];
        rgb[1] = 3 * line[i + 1] + line[j + 1];
        rgb[2] = 3 * line[i + 2] + line[j + 2];
        const peak = Math.max(bits[0], bits[1], bits[2], 0x37800000);
        const exp = ((peak - 1) >>> 23) - 126;
        const scale = scales[exp + 16];
        // All values are non-negative; Uint8Array truncates after the
        // half-unit bias, exactly the old nearest-byte rounding rule.
        data[cursor++] = rgb[0] * scale + 0.5;
        data[cursor++] = rgb[1] * scale + 0.5;
        data[cursor++] = rgb[2] * scale + 0.5;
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
