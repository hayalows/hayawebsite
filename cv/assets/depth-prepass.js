// Depth prepass for fill-bound scenes on desktop GPUs.
//
// A city view stacks several layers of shaded surface behind each pixel (facades, trees, the
// ground behind them). Laying down depth first with a colour-less material lets the full PBR pass
// shade each pixel once: on an Intel UHD 620 Accra's GPU frame time fell about 15 % (timer-query
// measurement, cv/docs/realism-frontier-v3.md). Phones are left out on purpose: their tile-based
// GPUs already remove hidden surfaces, so a prepass would only double the vertex work there.
//
// Surfaces that cannot share depth safely stay out of the prepass and draw as before: cut-outs
// (alpha test), transparent and additive surfaces, decals with polygon offset, and anything that
// does not write depth (the sky dome).

export function createDepthPrepass(THREE, renderer) {
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  const excluded = [];
  const plainHook = new THREE.Mesh().onBeforeRender; // mirrors and probes render in this hook: keep them to one pass
  // The override material ignores material.visible and draws front faces only, so hidden proxies
  // and back-face-only meshes must stay out, or they would punch holes in what is behind them.
  // Blended surfaces (multiply shadow blobs, additive glows) composite onto what is beneath them,
  // which the prepass would have hidden: they stay out too. NormalBlending is 1 in every release.
  const skip = (m) => m.visible === false || m.side === THREE.BackSide || m.wireframe || m.transparent || m.alphaTest > 0 || m.blending !== 1
    || !m.depthWrite || !m.depthTest || m.polygonOffset || m.colorWrite === false;
  // Classified every frame (visible objects only, well under a millisecond): objects change state at
  // run time (night glows, traffic, drive mode), and a stale list punched black holes in the ground.
  function collect(scene) {
    excluded.length = 0;
    scene.traverseVisible((o) => {
      if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
      if (!o.isMesh || !o.material || o.userData.noPrepass || o.onBeforeRender !== plainHook || [].concat(o.material).some(skip)) excluded.push(o);
    });
  }
  // Online A/B: the prepass only helps where the GPU's pixel work limits the frame. Every so often
  // it times 45 frames with and 45 without, and keeps the prepass only if it is at least 3 % faster.
  // A vsync-bound or CPU-bound device ties or loses, and the prepass switches off.
  const trial = { phase: 'on', on: [], off: [], hold: 0 };
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  function adapt(state, ms) {
    if (!(ms > 0 && ms < 250)) return; // only continuous frames say anything
    if (trial.hold > 0) { trial.hold--; return; }
    trial[trial.phase].push(ms);
    if (trial.phase === 'on' && trial.on.length >= 45) { trial.phase = 'off'; state.useful = false; }
    else if (trial.phase === 'off' && trial.off.length >= 45) {
      state.useful = median(trial.on) < median(trial.off) * 0.97;
      trial.on.length = trial.off.length = 0; trial.phase = 'on'; trial.hold = 1800; // about 30 s at 60 fps
      if (trial.hold && state.useful === false) trial.hold = 3600;
    }
  }
  return {
    enabled: true,
    /** False after a trial showed the prepass did not pay for itself here (re-tested later). */
    useful: true,
    /** Draw `scene` with a depth prepass. Call in place of renderer.render(scene, camera).
        Pass the previous frame's duration in ms while frames run continuously to let it adapt. */
    render(scene, camera, frameMs = 0) {
      adapt(this, frameMs);
      // During the 'on' phase of a trial the prepass runs even if it was judged useless, to re-test.
      if (!this.enabled || (!this.useful && !(trial.hold === 0 && trial.phase === 'on'))) return renderer.render(scene, camera);
      collect(scene);
      const shadows = renderer.shadowMap.needsUpdate, auto = renderer.shadowMap.autoUpdate;
      for (const o of excluded) o.visible = false;
      renderer.shadowMap.needsUpdate = false; renderer.shadowMap.autoUpdate = false;
      scene.overrideMaterial = depthOnly;
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      for (const o of excluded) o.visible = true; // collect() only lists visible objects
      renderer.shadowMap.needsUpdate = shadows; renderer.shadowMap.autoUpdate = auto;
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clear(true, false, false); // keep the depth just written
      renderer.render(scene, camera);
      renderer.autoClear = autoClear;
    },
  };
}
