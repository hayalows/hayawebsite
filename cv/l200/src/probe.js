// The legacy PMREM generator uses a fixed 768px atlas and a costly blur.
// Decode a compact copy of the default showroom in parallel with setup.
// Every tile boundary is a multiple of 16. Clamp within faces on expansion.
export async function loadProbe(THREE) {
  if (!window.DecompressionStream) return null;
  try {
    const response = await fetch('/l200/studio-probe.bin?v=1');
    if (!response.ok) return null;
    const stream = response.body.pipeThrough(new DecompressionStream('deflate'));
    const src = new Uint8Array(await new Response(stream).arrayBuffer());
    if (src.length !== 384 * 384 * 3) return null;
    const linear = Float32Array.from({ length: 256 }, (_, i) => i ? 2 ** ((i - 184) / 20) : 0);
    const data = new Uint8Array(768 * 768 * 4);
    const rgb = new Float32Array(3);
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
        const exp = Math.ceil(Math.log2(Math.max(rgb[0], rgb[1], rgb[2], 1 / 65536)));
        const scale = 255 * 2 ** -exp;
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
