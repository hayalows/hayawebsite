// Predict the baked 384px HDR atlas' quantised RGB bytes before deflate.
// This operates on integers; it does not change the lighting or its resolution.
const WIDTH = 384, STRIDE = WIDTH * 3, SIZE = WIDTH * STRIDE;
// The original atlases have no header; PKP4 identifies the reversible delta form.
const MAGIC = [0x50, 0x4b, 0x50, 0x34];
function predictor(data, at, col, top) {
  const a = col >= 3 ? data[at - 3] : 0;
  const b = top ? data[at - STRIDE] : 0;
  const c = top && col >= 3 ? data[at - STRIDE - 3] : 0;
  return Math.min(Math.max(a, b), Math.max(Math.min(a, b), a + b - c));
}
export function decodeProbeSource(source) {
  if (source.length === SIZE) return source; // cold older build / preview edge
  if (source.length !== SIZE + MAGIC.length || !MAGIC.every((b, i) => source[i] === b)) return null;
  const bytes = source.subarray(MAGIC.length);
  for (let y = 0, i = 0; y < WIDTH; y++) for (let x = 0; x < STRIDE; x++, i++) bytes[i] += predictor(bytes, i, x, y > 0);
  for (let i = 0; i < SIZE; i += 3) { bytes[i] += bytes[i + 1]; bytes[i + 2] += bytes[i + 1]; }
  return bytes;
}
export function encodeProbeSource(source) {
  if (source.length !== SIZE) throw new RangeError('Unexpected Studio probe dimensions');
  const colour = new Uint8Array(source);
  for (let i = 0; i < SIZE; i += 3) { colour[i] -= colour[i + 1]; colour[i + 2] -= colour[i + 1]; }
  const result = new Uint8Array(SIZE + MAGIC.length);
  result.set(MAGIC);
  let i = 0;
  for (let y = 0; y < WIDTH; y++) for (let x = 0; x < STRIDE; x++, i++) result[MAGIC.length + i] = colour[i] - predictor(colour, i, x, y > 0);
  return result;
}

// Do not allocate whatever size a truncated or malformed deflate stream
// requests. Build only one known-size atlas and cancel extra output.
export async function readProbeStream(stream) {
  const reader = stream.getReader(), bytes = new Uint8Array(SIZE + MAGIC.length);
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return decodeProbeSource(bytes.subarray(0, received));
      if (value.byteLength > bytes.length - received) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, received);
      received += value.byteLength;
    }
  } finally { reader.releaseLock(); }
}
