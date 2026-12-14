// Shared look development for both three.js engines (r128 in Accra and on light devices,
// current three.js in the high studio). One patch on the base Material prototype gives every
// built-in material the same two additions, so no material gets a shader of its own:
//
//  1. Baked occlusion. Geometry may carry a `pkmOcclusion` attribute (0 = open, 1 = buried).
//     It darkens ambient and reflected light, not the shadowed key light, as a real cavity does.
//     Meshes without the attribute read WebGL's default of 0 and are unaffected.
//  2. Height fog with forward scattering. Air is densest near the ground and thins with height,
//     so the fog is integrated along each view ray (exact for an exponential atmosphere), then
//     brightened towards the sun. Distant ground hazes, tall buildings rise out of it, and the
//     horizon glows around the sun. Off until a scene sets a density.
//
// Every program carries the same code, so the number of compiled programs is unchanged.

const AO = /* glsl */`
{
  float pkmOcc = clamp( vPkmOcc, 0.0, 1.0 );
  #ifdef PKM_TYRE
    // The tread under the arch sees the wheel well, not the sky, whichever way the wheel has turned.
    pkmOcc = max( pkmOcc, 0.62 * smoothstep( 0.2, 0.95, inverseTransformDirection( normal, viewMatrix ).y ) );
  #endif
  float pkmVis = 1.0 - pkmOcc;
  reflectedLight.indirectDiffuse *= pkmVis;
  reflectedLight.indirectSpecular *= mix( 1.0, pkmVis, 0.85 );
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= mix( 1.0, pkmVis, 0.85 );
  #endif
  // Cavities also see less of the room's unshadowed fill.
  reflectedLight.directDiffuse *= mix( 1.0, pkmVis, 0.3 );
}
`;

const FOG = /* glsl */`
#ifdef USE_FOG
  if ( pkmFog.x > 0.0 ) {
    float pkmDist = length( vPkmFogRay );
    vec3 pkmDir = vPkmFogRay / max( pkmDist, 1e-4 );
    float pkmK = pkmFog.y;
    float pkmH = cameraPosition.y - pkmFog.z;
    float pkmDy = clamp( vPkmFogRay.y * pkmK, -60.0, 60.0 );
    float pkmPath = abs( pkmDy ) > 1e-4 ? ( 1.0 - exp( - pkmDy ) ) / pkmDy : 1.0;
    float pkmDepth = pkmFog.x * exp( clamp( - pkmK * pkmH, -60.0, 60.0 ) ) * pkmPath * pkmDist;
    float pkmAmount = 1.0 - exp( - pkmDepth );
    float pkmSun = pow( max( dot( pkmDir, pkmSunDir ), 0.0 ), 7.0 ) * pkmFog.w;
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + pkmSunColor * pkmSun, pkmAmount );
  } else {
    #include <fog_fragment>
  }
#endif
`;

export function installLook(THREE) {
  if (THREE.__pkmLook) return THREE.__pkmLook;
  const proto = Object.getPrototypeOf(THREE.MeshBasicMaterial.prototype);
  const uniforms = {
    pkmFog: { value: new THREE.Vector4(0, 0.01, 0, 0) }, // density at base, falloff per metre, base height, sun scatter
    pkmSunDir: { value: new THREE.Vector3(0, 1, 0) },
    pkmSunColor: { value: new THREE.Color(1, 0.85, 0.6) },
  };
  function patch(shader) {
    Object.assign(shader.uniforms, uniforms);
    let v = shader.vertexShader, f = shader.fragmentShader;
    if (f.includes('#include <aomap_fragment>') && v.includes('#include <begin_vertex>')) {
      v = v.replace('#include <common>', '#include <common>\nattribute float pkmOcclusion;\nvarying float vPkmOcc;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPkmOcc = pkmOcclusion;');
      f = f.replace('#include <common>', '#include <common>\nvarying float vPkmOcc;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + AO);
      if (this?.userData?.pkmTyre) f = '#define PKM_TYRE\n' + f;
    }
    if (f.includes('#include <fog_fragment>') && v.includes('#include <fog_vertex>')) {
      v = v.replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vPkmFogRay;\n#endif')
        // world-space ray from the camera: the view rotation's transpose, written so GLSL ES 1 accepts it
        .replace('#include <fog_vertex>', '#include <fog_vertex>\n#ifdef USE_FOG\nvPkmFogRay = mvPosition.xyz * mat3( viewMatrix );\n#endif');
      f = f.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vPkmFogRay;\nuniform vec4 pkmFog;\nuniform vec3 pkmSunDir;\nuniform vec3 pkmSunColor;\n#endif')
        .replace('#include <fog_fragment>', FOG);
    }
    shader.vertexShader = v; shader.fragmentShader = f;
  }
  proto.onBeforeCompile = function (shader) { patch.call(this, shader); };
  proto.customProgramCacheKey = function () { return 'pkm-look-1' + (this.userData?.pkmTyre ? '-tyre' : ''); };
  const look = {
    uniforms,
    patch,
    /** Give a material its own extra shader step while keeping the shared look. `key` must be unique per step. */
    extend(material, key, fn) {
      material.onBeforeCompile = function (shader, renderer) { patch.call(this, shader); fn.call(this, shader, renderer); };
      material.customProgramCacheKey = () => 'pkm-look-1-' + key;
    },
    /** density: extinction per metre at `base`; height: scale height in metres; scatter: sun glow strength. */
    setAtmosphere({ density = 0, height = 100, base = 0, scatter = 0.6 } = {}) {
      uniforms.pkmFog.value.set(density, 1 / height, base, scatter);
    },
    setSun(direction, color, strength = 1) {
      uniforms.pkmSunDir.value.copy(direction).normalize();
      uniforms.pkmSunColor.value.copy(color).multiplyScalar(strength);
    },
  };
  THREE.__pkmLook = look;
  return look;
}
