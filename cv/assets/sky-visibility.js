// Sky-visibility volume: how much of the sky each point of a 2.5D city can see.
//
// Afterlight bakes light (sky × geometry × bounces) offline, so its sun can never move. Here only
// the geometry half is baked, on the GPU, in milliseconds, while the page loads; the sky half stays
// live. lookdev.js multiplies this visibility with the current spherical-harmonic sky every frame,
// so dawn, noon, overcast and rain relight the occluded city instantly (precomputed radiance
// transfer in the spirit of Sloan, Kautz and Snyder 2002, reduced to visibility).
//
// 1. Height map: one top-down orthographic depth render of the static city (moving things hidden).
// 2. Bake pass: full-screen draws (one layer per frame) where every pixel is a probe. Each
//    pixel marches the height map along 8 azimuths (10 steps, each 1.6× longer, out to `reach`),
//    keeping the highest horizon elevation α per wedge, and integrates the
//    cosine-weighted visible sky for five axes (an "ambient cube": +y, ±x, ±z), exactly per wedge:
//      up:          ∫ sin el cos el d el · Δφ          = cos²α / 2 · Δφ
//      horizontal:  ∫ cos² el d el · ∫ max(0, cos(φ − ψ)) dφ
//                   = ((π/2 − α)/2 − sin 2α / 4) · 2 sin(Δφ/2) · max(0, cos(φ_mid − ψ))
//    (wedge edges fall on the axes' zero crossings, so the clipped cosine never straddles a wedge),
//    each divided by its open-sky value (π for up, π/2 for a horizontal axis). The left half of the
//    target holds (+x, −x, +z, −z), the right half (+y). A shading normal n then reads
//      O(n) = n.x² · V±x + n.z² · V±z + n.y² · (n.y > 0 ? V+y : 1).
//    An SH L1 version was tried first; it got a canyon floor right but saw a wall facing the
//    opposite building as 0.62 visible where the exact value is 0.25 (tests/sky-math.test.cjs).
//    A probe buried inside a building is lifted onto its roof, so walls never pull in darkness.
// 3. The target is the volume: lookdev samples it directly. Nothing is read back to the CPU.
//
// A first CPU version of step 2 took 8.1 s of main-thread time for 730 k probes on an integrated
// GPU laptop; the GPU pass takes about 55 ms of GPU time for 470 k (cv/docs/realism-frontier-v4.md).

const AZ = 8;

const VERT = /* glsl */`void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const FRAG = /* glsl */`
uniform sampler2D heights;
uniform vec4 box;     // minX, minZ, sizeX, sizeZ
uniform vec4 grid;    // NX, NZ, layers, spacing
uniform vec4 camera;  // top, far span, base, reach
float unpackDepth( vec4 v ) { return dot( v, vec4( 255.0 / 256.0 ) / vec4( 16777216.0, 65536.0, 256.0, 1.0 ) ); }
float heightAt( vec2 xz ) {
  vec2 uv = vec2( ( xz.x - box.x ) / box.z, ( box.y + box.w - xz.y ) / box.w ); // screen up is -z
  if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return 0.0;
  return max( 0.0, camera.x - ( 1.0 + unpackDepth( texture2D( heights, uv ) ) * camera.y ) );
}
void main() {
  float px = floor( gl_FragCoord.x ), row = floor( gl_FragCoord.y );
  float ix = mod( px, grid.x ), layer = floor( row / grid.y ), iz = row - layer * grid.y;
  vec2 xz = box.xy + ( vec2( ix, iz ) + 0.5 ) * box.zw / grid.xy;
  float y = max( camera.z + layer * grid.w, heightAt( xz ) + 0.5 );
  float up = 0.0; vec4 side4 = vec4( 0.0 ); // +x, -x, +z, -z
  const float dPhi = 6.2831853 / ${AZ}.0;
  float wedge = 2.0 * sin( dPhi * 0.5 );
  for ( int a = 0; a < ${AZ}; a ++ ) {
    float phi = ( float( a ) + 0.5 ) * dPhi;
    vec2 dir = vec2( cos( phi ), sin( phi ) );
    float best = 0.0, t = 1.5;
    for ( int s = 0; s < 12; s ++ ) {
      if ( t > camera.w ) break;
      float dh = heightAt( xz + dir * t ) - y;
      if ( dh > 0.0 ) best = max( best, dh / sqrt( dh * dh + t * t ) );
      t *= 1.6;
    }
    float alpha = asin( best ), co2 = 1.0 - best * best;
    up += co2 * 0.5 * dPhi;
    float band = ( 1.5707963 - alpha ) * 0.5 - sin( 2.0 * alpha ) * 0.25;
    side4 += band * wedge * vec4( max( dir.x, 0.0 ), max( - dir.x, 0.0 ), max( dir.y, 0.0 ), max( - dir.y, 0.0 ) );
  }
  gl_FragColor = px < grid.x ? clamp( side4 / 1.5707963, 0.0, 1.0 ) : vec4( clamp( up / 3.1415927, 0.0, 1.0 ), 0.0, 0.0, 1.0 );
}`;

/**
 * Bake the volume over `layers` frames. Resolves to { texture, dims, box, base, ms, dispose }.
 * @param THREE  r128 namespace (OrthographicCamera, WebGLRenderTarget, MeshDepthMaterial, ShaderMaterial)
 * @param {{ bounds: {minX:number,maxX:number,minZ:number,maxZ:number}, cell?: number, layers?: number,
 *           spacing?: number, base?: number, res?: number, reach?: number, hide?: object[],
 *           onCamera?: (camera) => void, timing?: boolean }} o
 */
export async function bakeSkyVisibility(THREE, renderer, scene, o) {
  const t0 = performance.now();
  const { bounds, layers = 10, spacing = 5, base = 1, res = 1024, reach = 140, hide = [] } = o;
  const sx = bounds.maxX - bounds.minX, sz = bounds.maxZ - bounds.minZ, top = 400, near = 1, far = top + 50;
  // Coarser probes if the volume would not fit this GPU's largest texture.
  const max = renderer.capabilities.maxTextureSize || 4096;
  let cell = o.cell ?? 6;
  while (Math.ceil(sz / cell) * layers > max || Math.ceil(sx / cell) * 2 > max) cell *= 1.25;
  const NX = Math.ceil(sx / cell), NZ = Math.ceil(sz / cell);
  // 1. height map (packed depth, read with nearest filtering: packed bytes must not be blended)
  const cam = new THREE.OrthographicCamera(-sx / 2, sx / 2, sz / 2, -sz / 2, near, far);
  cam.position.set((bounds.minX + bounds.maxX) / 2, top, (bounds.minZ + bounds.maxZ) / 2);
  cam.up.set(0, 0, -1); cam.lookAt(cam.position.x, 0, cam.position.z); cam.updateMatrixWorld();
  const heights = new THREE.WebGLRenderTarget(res, res, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  o.onCamera?.(cam); // let the page restore anything it culled for its own camera
  const shown = hide.map((x) => x.visible); hide.forEach((x) => { x.visible = false; });
  const prev = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  const shadows = renderer.shadowMap.autoUpdate, need = renderer.shadowMap.needsUpdate;
  renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
  renderer.setClearColor(0xffffff, 1); scene.overrideMaterial = depth;
  renderer.setRenderTarget(heights); renderer.render(scene, cam);
  scene.overrideMaterial = null;
  hide.forEach((x, i) => { x.visible = shown[i]; });
  renderer.setRenderTarget(prev); renderer.setClearColor(cc, ca);
  renderer.shadowMap.autoUpdate = shadows; renderer.shadowMap.needsUpdate = need;
  // 2. bake pass
  const target = new THREE.WebGLRenderTarget(NX * 2, NZ * layers, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false });
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
    uniforms: {
      heights: { value: heights.texture },
      box: { value: new THREE.Vector4(bounds.minX, bounds.minZ, sx, sz) },
      grid: { value: new THREE.Vector4(NX, NZ, layers, spacing) },
      camera: { value: new THREE.Vector4(top, far - near, base, reach) },
    },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material); quad.frustumCulled = false;
  const pass = new THREE.Scene(); pass.add(quad);
  // One layer per frame through a scissor. Measured with timer queries on an Intel UHD 620: about
  // 8 ms of GPU time per layer, 55 ms for the whole volume. In one draw that would be a visible
  // hitch, and several times longer on a phone GPU; one layer per frame keeps frames smooth.
  target.scissorTest = true;
  const layerMs = [], bands = 1, rows = Math.ceil(NZ / bands);
  // Optional GPU timing (o.timing, WebGL2 timer queries) for the benchmarks in cv/docs/realism-frontier-v4/bench.
  const gl = renderer.getContext(), tq = o.timing && gl.getExtension && gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [];
  for (let k = 0; k < layers * bands; k++) {
    const l = Math.floor(k / bands), b = k % bands, tl = performance.now();
    target.scissor.set(0, l * NZ + b * rows, NX * 2, Math.min(rows, NZ - b * rows));
    const before = renderer.getRenderTarget(), autoUpdate = renderer.shadowMap.autoUpdate, needsUpdate = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
    let q = null; if (tq) { q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); }
    renderer.setRenderTarget(target); renderer.render(pass, cam); renderer.setRenderTarget(before);
    if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); queries.push(q); }
    renderer.shadowMap.autoUpdate = autoUpdate; renderer.shadowMap.needsUpdate = needsUpdate;
    layerMs.push(Math.round(performance.now() - tl));
    if (k < layers * bands - 1) await new Promise((r) => requestAnimationFrame(() => r()));
  }
  target.scissorTest = false;
  let gpuMs = null;
  if (queries.length) {
    gpuMs = [];
    for (const q of queries) { while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5)); gpuMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
  }
  heights.dispose(); depth.dispose(); material.dispose(); quad.geometry.dispose();
  return {
    texture: target.texture, dims: [NX, NZ, layers, spacing], box: [bounds.minX, bounds.minZ, sx, sz], base,
    ms: performance.now() - t0, layerMs, gpuMs, cell, dispose: () => target.dispose(),
  };
}
