// Read six 32px sky faces without waiting on render work in the UI thread.
// Desktop GPUs can have a frame (and a PMREM blur) ahead of the readback;
// direct readPixels into a JS array stalls until all of that is complete.
const FACES = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];
const later = () => new Promise(resolve => setTimeout(resolve, 20));

function integrate(THREE, em, rotations, size, range) {
  const sh = Array.from({ length: 9 }, () => new THREE.Vector3()), dir = new THREE.Vector3();
  let weight = 0;
  for (const [f, rotation] of rotations.entries()) {
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const u = (2 * (i + 0.5)) / size - 1, w = (2 * (j + 0.5)) / size - 1;
      const k = ((f * size + j) * size + i) * 4;
      const d2 = 1 + u * u + w * w, dw = 4 / (size * size * d2 * Math.sqrt(d2));
      dir.set(u, w, -1).normalize().transformDirection(rotation);
      const x = dir.x, y = dir.y, z = dir.z;
      const b = [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x,
        1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1),
        1.092548 * x * z, 0.546274 * (x * x - y * y)];
      const r = Math.min(em[k], range), g = Math.min(em[k + 1], range), b0 = Math.min(em[k + 2], range);
      for (let n = 0; n < 9; n++) {
        sh[n].x += r * b[n] * dw; sh[n].y += g * b[n] * dw; sh[n].z += b0 * b[n] * dw;
      }
      weight += dw;
    }
  }
  const normalise = 4 * Math.PI / weight;
  return sh.map(c => c.multiplyScalar(normalise));
}

/** Return null on WebGL1, missing float framebuffer support, cancellation or timeout.
 * The caller retains image-based sky lighting in that case. Never sync read pixels.
 */
export async function projectSkyReadback(THREE, renderer, skyScene, active, { size = 32, near = 1, far = 30000, clamp = 6 } = {}) {
  const gl = renderer.getContext();
  if (!renderer.capabilities.isWebGL2 || typeof gl.getBufferSubData !== 'function' || typeof gl.fenceSync !== 'function'
    || typeof gl.clientWaitSync !== 'function' || !gl.getExtension('EXT_color_buffer_float') || !active()) return null;
  const pixels = new Float32Array(size * size * 4 * FACES.length), faceLength = pixels.byteLength / FACES.length;
  const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, format: THREE.RGBAFormat });
  const cam = new THREE.PerspectiveCamera(90, 1, near, far), rotations = [];
  const pb = gl.createBuffer();
  let fence = null;
  try {
    if (!pb) return null;
    const previousTarget = renderer.getRenderTarget(), previousTone = renderer.toneMapping;
    const previousPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      renderer.toneMapping = THREE.NoToneMapping ?? 0;
      renderer.setRenderTarget(rt);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pb);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, pixels.byteLength, gl.STREAM_READ);
      for (const [i, f] of FACES.entries()) {
        cam.up.set(f[3], f[4], f[5]); cam.lookAt(f[0], f[1], f[2]); cam.updateMatrixWorld();
        rotations.push(cam.matrixWorld.clone());
        renderer.render(skyScene, cam);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.FLOAT, i * faceLength);
      }
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    } finally {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPack);
      renderer.setRenderTarget(previousTarget);
      renderer.toneMapping = previousTone;
    }

    if (!fence) return null;
    gl.flush();
    const deadline = performance.now() + 16000;
    // No positive timeout and no blocking waitSync. Yield for user input
    // even when the hardware command queue is badly backed up.
    while (active() && !gl.isContextLost() && performance.now() < deadline) {
      const state = gl.clientWaitSync(fence, 0, 0);
      if (state !== gl.TIMEOUT_EXPIRED) {
        if (state !== gl.CONDITION_SATISFIED && state !== gl.ALREADY_SIGNALED) return null;
        const previousPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pb);
        try { gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels); }
        finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPack); }
        return integrate(THREE, pixels, rotations, size, clamp);
      }
      await later();
    }
    return null;
  } finally {
    if (fence) gl.deleteSync(fence);
    if (pb) gl.deleteBuffer(pb);
    rt.dispose();
  }
}
