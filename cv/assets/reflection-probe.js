// Reflection probe: the city captured into a small cube map, one face per frame. Wet ground and
// puddles sample it, so they mirror the buildings, trees and buses around them instead of only the
// sky (cv/docs/realism-frontier-v3.md). For ground reflections the caller captures from the
// camera's mirror image below the road: seen from there, the city is exactly its reflection, so a
// lookup along (point - mirrored eye) is a true planar reflection at any distance.
//
// Cost control:
//  * one 90° face per update: a sixth of the surroundings (the caller decides when to update);
//  * the cube uses the screen's colour encoding, so three.js reuses the screen's shader programs
//    (a linear target would key, and compile, a second copy of every program);
//  * no shadow pass during the capture, and anything in `hide` (rain) is left out;
//  * all six faces come from one position, taken when a cycle starts, so the cube has no seams.
// The stored colour is tone-mapped sRGB; the sampler decodes each tap approximately (c²).
// Reflections of reflections are ignored. Faces in `skipFaces` are never captured.

export function createReflectionProbe(THREE, renderer, { size = 192, near = 0.5, far = 700, skipFaces = [] } = {}) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    format: THREE.RGBAFormat, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, encoding: renderer.outputEncoding,
  });
  // Same face order and orientation as three.js's CubeCamera. Render-target cubes are sampled
  // without an x flip (r128 sets _needsFlipEnvMap = false for them).
  const faces = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];
  const cams = faces.map(() => new THREE.PerspectiveCamera(90, 1, near, far));
  const eye = new THREE.Vector3();
  let face = 0, cycles = 0;
  while (skipFaces.includes(face)) face++;
  const first = face;
  return {
    texture: target.texture,
    target,
    /** Where the current cycle is captured from. */
    eye,
    /** True once every captured face holds an image. */
    get ready() { return cycles > 0; },
    /** True while a cycle is part-way through (finish it before moving the capture point). */
    get busy() { return face !== first; },
    /** Render the next face from `position` (sampled at the start of each cycle). `onCamera`
        runs with the face camera before drawing. */
    update(scene, position, hide = [], onCamera = null) {
      if (face === first) eye.copy(position);
      const cam = cams[face], f = faces[face];
      cam.position.copy(eye); cam.up.set(f[3], f[4], f[5]); cam.lookAt(eye.x + f[0], eye.y + f[1], eye.z + f[2]); cam.updateMatrixWorld();
      onCamera?.(cam); // e.g. re-cull instanced batches for this face's view
      const prev = renderer.getRenderTarget(), shadows = renderer.shadowMap.needsUpdate, auto = renderer.shadowMap.autoUpdate;
      const shown = hide.map((o) => o.visible); hide.forEach((o) => { o.visible = false; });
      renderer.shadowMap.needsUpdate = false; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target, face);
      renderer.render(scene, cam);
      renderer.setRenderTarget(prev);
      renderer.shadowMap.needsUpdate = shadows; renderer.shadowMap.autoUpdate = auto;
      hide.forEach((o, i) => { o.visible = shown[i]; });
      do { face = (face + 1) % 6; } while (skipFaces.includes(face));
      if (face === first) cycles++;
    },
    dispose() { target.dispose(); },
  };
}
