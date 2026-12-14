// Reflection probe: the city captured into a small cube map, one face per frame. Wet ground and
// puddles sample it, so they mirror the buildings, trees and buses around them instead of only the
// sky (cv/docs/realism-frontier-v3.md). For ground reflections the caller captures from the
// camera's mirror image below the road: seen from there, the city is exactly its reflection, so a
// lookup along (point - mirrored eye) is a true planar reflection at any distance.
//
// Cost control:
//  * one 90° face per frame: a sixth of the surroundings, about a quarter of the scene after culling;
//  * the cube uses the screen's colour encoding, so three.js reuses the screen's shader programs
//    (a linear target would key, and compile, a second copy of every program);
//  * no shadow pass during the capture, and anything in `hide` (rain) is left out;
//  * all six faces come from one position, taken when a cycle starts, so the cube has no seams.
// The stored colour is tone-mapped sRGB: the sampler decodes it approximately (c²) and lifts it a
// little to make up for the tone curve. Reflections of reflections are ignored.

export function createReflectionProbe(THREE, renderer, { size = 192, near = 0.5, far = 700 } = {}) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    format: THREE.RGBAFormat, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, encoding: renderer.outputEncoding,
  });
  // Same face order and orientation as three.js's CubeCamera, so samplers flip x as for any render-target cube.
  const faces = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];
  const cams = faces.map(() => new THREE.PerspectiveCamera(90, 1, near, far));
  const eye = new THREE.Vector3();
  let face = 0, cycles = 0;
  return {
    texture: target.texture,
    target,
    /** Where the current cycle is captured from. */
    eye,
    /** True once all six faces hold a capture. */
    get ready() { return cycles > 0; },
    /** Render the next face from `position` (sampled at the start of each cycle). */
    update(scene, position, hide = []) {
      if (face === 0) eye.copy(position);
      const cam = cams[face], f = faces[face];
      cam.position.copy(eye); cam.up.set(f[3], f[4], f[5]); cam.lookAt(eye.x + f[0], eye.y + f[1], eye.z + f[2]); cam.updateMatrixWorld();
      const prev = renderer.getRenderTarget(), shadows = renderer.shadowMap.needsUpdate, auto = renderer.shadowMap.autoUpdate;
      const shown = hide.map((o) => o.visible); hide.forEach((o) => { o.visible = false; });
      renderer.shadowMap.needsUpdate = false; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target, face);
      renderer.render(scene, cam);
      renderer.setRenderTarget(prev);
      renderer.shadowMap.needsUpdate = shadows; renderer.shadowMap.autoUpdate = auto;
      hide.forEach((o, i) => { o.visible = shown[i]; });
      face = (face + 1) % 6;
      if (face === 0) cycles++;
    },
    dispose() { target.dispose(); },
  };
}
