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
//  3. Sky light from nine spherical-harmonic coefficients. Rough surfaces (most of a city) get
//     their ambient and blurred reflected light from the SH projection of the sky instead of a
//     per-pixel cube-map lookup; only glossy surfaces keep the full environment map.
//  4. Weather and wear: wet surfaces darken and turn glossy, rain pools in puddles on flat ground,
//     and walls collect laterite dust near the street. All driven by world position, so there
//     are no extra textures.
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

// Real SH basis (three.js order) with per-band weights g: (1, 2/3, 1/4)*pi gives irradiance,
// exp(-l(l+1)a) a roughness-blurred radiance (a GGX lobe narrows the higher bands less).
const SH_PARS = /* glsl */`
// Nine separate uniforms, not an array: three.js caches single vec3 uniforms but re-uploads arrays
// on every material switch, which cost about a fifth of a CPU-bound phone frame.
uniform vec3 pkmSH0, pkmSH1, pkmSH2, pkmSH3, pkmSH4, pkmSH5, pkmSH6, pkmSH7, pkmSH8;
uniform float pkmShOn;
// Sky-visibility volume (sky-visibility.js): an ambient cube of visible-sky fractions per probe.
uniform sampler2D pkmVis;
uniform vec4 pkmVisBox;   // minX, minZ, 1 / sizeX, 1 / sizeZ
uniform vec4 pkmVisDims;  // columns X, columns Z, layers, layer spacing (m)
uniform float pkmVisOn, pkmVisBase;
varying vec3 vPkmSkyPos;
// Fraction of the open sky's cosine-weighted light that reaches a surface facing n at point p.
float pkmVisRatio( vec3 p, vec3 n ) {
  vec2 uv = ( p.xz - pkmVisBox.xy ) * pkmVisBox.zw;
  if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return 1.0; // open sky outside the volume
  float l = clamp( ( p.y - pkmVisBase ) / pkmVisDims.w, 0.0, pkmVisDims.z - 1.0 ), l0 = floor( l ), l1 = min( l0 + 1.0, pkmVisDims.z - 1.0 );
  // keep filtering inside one layer and one half of the target (left: ±x ±z, right: +y)
  float u = clamp( uv.x, 0.5 / pkmVisDims.x, 1.0 - 0.5 / pkmVisDims.x ) * 0.5;
  float vz = clamp( uv.y, 0.5 / pkmVisDims.y, 1.0 - 0.5 / pkmVisDims.y );
  vec2 r0 = vec2( 0.0, ( l0 + vz ) / pkmVisDims.z ), r1 = vec2( 0.0, ( l1 + vz ) / pkmVisDims.z );
  vec4 side = mix( texture2D( pkmVis, r0 + vec2( u, 0.0 ) ), texture2D( pkmVis, r1 + vec2( u, 0.0 ) ), l - l0 );
  float up = mix( texture2D( pkmVis, r0 + vec2( u + 0.5, 0.0 ) ).r, texture2D( pkmVis, r1 + vec2( u + 0.5, 0.0 ) ).r, l - l0 );
  vec3 n2 = n * n;
  return n2.x * ( n.x > 0.0 ? side.x : side.y ) + n2.z * ( n.z > 0.0 ? side.z : side.w ) + n2.y * ( n.y > 0.0 ? up : 1.0 );
}
vec3 pkmShEval( vec3 d, vec3 g ) {
  vec3 r = pkmSH0 * ( 0.282095 * g.x );
  r += ( pkmSH1 * d.y + pkmSH2 * d.z + pkmSH3 * d.x ) * ( 0.488603 * g.y );
  r += ( pkmSH4 * ( 1.092548 * d.x * d.y ) + pkmSH5 * ( 1.092548 * d.y * d.z ) + pkmSH6 * ( 0.315392 * ( 3.0 * d.z * d.z - 1.0 ) )
    + pkmSH7 * ( 1.092548 * d.x * d.z ) + pkmSH8 * ( 0.546274 * ( d.x * d.x - d.y * d.y ) ) ) * g.z;
  return max( r, vec3( 0.0 ) );
}
`;
const SH_LIGHT = /* glsl */`
#if !defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  if ( pkmShOn > 0.0 ) {
    // \`normal\`, \`vViewPosition\` and \`roughnessFactor\` exist under these names in both engines.
    vec3 pkmWN = inverseTransformDirection( normal, viewMatrix );
    // three.js: vViewPosition = -mvPosition, i.e. surface to camera. reflect() wants the incoming
    // ray (camera to surface), as in three's own env-map code: reflect( -viewDir, normal ).
    vec3 pkmWR = inverseTransformDirection( reflect( - normalize( vViewPosition ), normal ), viewMatrix );
    // Occlusion from the sky-visibility volume, sampled a probe's half-width out from the surface.
    float pkmO = 1.0, pkmOR = 1.0;
    if ( pkmVisOn > 0.0 ) {
      vec3 pkmVP = vPkmSkyPos + pkmWN * 0.5 * pkmVisDims.w;
      pkmO = mix( 1.0, pkmVisRatio( pkmVP, pkmWN ), pkmVisOn );
      pkmOR = mix( 1.0, pkmVisRatio( pkmVP, pkmWR ), pkmVisOn );
      irradiance *= mix( 1.0, pkmO, 0.85 ); // the hemisphere light is sky too
    }
    vec3 pkmE = pkmShEval( pkmWN, vec3( 3.141593, 2.094395, 0.785398 ) );
    // Hidden sky is replaced by light bounced off the surroundings (one bounce, albedo about 0.3).
    iblIrradiance += pkmE * pkmShOn * ( pkmO + ( 1.0 - pkmO ) * 0.3 );
    float pkmR = clamp( roughnessFactor, 0.04, 1.0 ), pkmA = 0.25 * pkmR * pkmR;
    // Without the volume, a horizon term stands in: from street level, buildings and trees hide
    // the lowest part of the sky, so reflections grazing the horizon see the dimmer city.
    float pkmSkyVis = pkmVisOn > 0.0 ? pkmOR : mix( 0.3, 1.0, smoothstep( -0.02, 0.32, pkmWR.y ) );
    radiance += pkmShEval( pkmWR, vec3( 1.0, exp( -2.0 * pkmA ), exp( -6.0 * pkmA ) ) ) * pkmShOn * pkmSkyVis;
  }
#endif
`;
const WEATHER_PARS = /* glsl */`
uniform vec4 pkmWeather; // wetness, puddles, grime, rain
uniform float pkmTime;
uniform samplerCube pkmProbe; // street-level reflection probe (reflection-probe.js), tone-mapped sRGB
uniform float pkmProbeOn;
uniform vec3 pkmProbePos; // capture point: the camera mirrored in the ground plane (y = 0)
vec3 pkmProbeRefl;
float pkmProbeAmt;
varying vec3 vPkmWorld;
// Arithmetic hash (no sin(): a sine per lattice corner was the most expensive part of this block on Intel GPUs).
float pkmHash( vec2 p ) { vec3 q = fract( p.xyx * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float pkmNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( pkmHash( i ), pkmHash( i + vec2( 1, 0 ) ), f.x ), mix( pkmHash( i + vec2( 0, 1 ) ), pkmHash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
`;
const WEATHER = /* glsl */`
pkmProbeAmt = 0.0; pkmProbeRefl = vec3( 0.0 ); // a global read later: never leave it undefined (NaN shading renders white)
if ( pkmWeather.x + pkmWeather.z > 0.0 ) {
  vec3 pkmUpN = inverseTransformDirection( normal, viewMatrix );
  float pkmUp = smoothstep( 0.55, 0.92, pkmUpN.y );
  float pkmMacro = pkmNoise( vPkmWorld.xz * 0.06 );
  // Wear: laterite dust climbs the first metre of every wall, patchy along the street; open ground
  // and roofs vary in tone so no surface reads as one flat colour.
  float pkmDust = ( 1.0 - smoothstep( 0.05, 1.1 + pkmMacro * 0.6, vPkmWorld.y ) ) * ( 1.0 - pkmUp ) * ( 0.55 + 0.45 * pkmMacro );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.78, 0.62, 0.48 ) + vec3( 0.05, 0.03, 0.015 ), pkmDust * pkmWeather.z );
  diffuseColor.rgb *= 1.0 + ( pkmMacro - 0.5 ) * 0.22 * pkmWeather.z;
  // Rain: porous surfaces darken as water fills them; everything gains a thin glossy film; flat
  // ground collects puddles in its low spots (macro noise), which turn almost mirror-smooth.
  float pkmWet = pkmWeather.x * mix( 0.55, 1.0, pkmUp );
  float pkmPool = 0.0;
  if ( pkmWeather.y > 0.0 ) pkmPool = smoothstep( 0.5, 0.6, pkmMacro * 0.7 + pkmNoise( vPkmWorld.xz * 0.37 + 17.0 ) * 0.3 ) * pkmUp * pkmWeather.y;
  // Water fills the pores: darker and a little more saturated (Lagarde, "Water drop 2b", 2013).
  float pkmPorous = smoothstep( 0.3, 0.9, roughnessFactor ) * ( pkmWet + pkmPool * 0.6 );
  float pkmLum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  diffuseColor.rgb = max( mix( vec3( pkmLum ), diffuseColor.rgb, 1.0 + 0.3 * pkmPorous ), 0.0 ) * ( 1.0 - 0.5 * pkmPorous );
  roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.24 ), pkmWet );
  roughnessFactor = mix( roughnessFactor, 0.02, pkmPool );
  // Raindrop ripples: one expanding ring per 0.45 m cell, each on its own clock. The ring tilts the
  // normal outward along its slope, so puddles and wet ground sparkle with the falling rain.
  if ( pkmWeather.w > 0.0 && pkmUp > 0.0 ) {
    vec2 pkmC = vPkmWorld.xz / 0.5, pkmCell = floor( pkmC );
    vec2 pkmO = vec2( pkmHash( pkmCell ), pkmHash( pkmCell + 7.3 ) ) * 0.6 + 0.2;
    float pkmPh = fract( pkmTime * 1.3 + pkmHash( pkmCell + 3.1 ) );
    vec2 pkmD = pkmC - pkmCell - pkmO; float pkmDist = length( pkmD );
    float pkmRing = sin( clamp( ( pkmDist - pkmPh * 0.4 ) * 60.0, -3.1416, 3.1416 ) ) * ( 1.0 - pkmPh ) * ( 1.0 - pkmPh )
      * step( abs( pkmDist - pkmPh * 0.4 ), 0.052 ) * step( 0.45, pkmHash( pkmCell + 11.0 ) );
    vec2 pkmSlope = pkmD / max( pkmDist, 1e-3 ) * pkmRing * pkmWeather.w * ( 0.06 + 0.94 * pkmPool );
    normal = normalize( normal + ( viewMatrix * vec4( pkmSlope.x, 0.0, pkmSlope.y, 0.0 ) ).xyz * 0.35 );
  }
  // Wet ground mirrors the street: sample the probe along the reflected view ray (after the
  // ripples bent the normal), blurrier as the surface gets rougher. Render-target cubes are
  // stored x-flipped, as three.js does for its own env maps.
  if ( pkmProbeOn > 0.0 && pkmUp > 0.0 ) {
    vec3 pkmV = normalize( vPkmWorld - cameraPosition );
    vec3 pkmR = reflect( pkmV, inverseTransformDirection( normal, viewMatrix ) );
    // Planar lookup from the mirrored eye, bent by whatever the ripples did to the normal; raised
    // flat surfaces (roofs) fall back to the plain reflected direction.
    vec3 pkmDir = normalize( vPkmWorld - pkmProbePos ) + ( pkmR - reflect( pkmV, vec3( 0.0, 1.0, 0.0 ) ) );
    pkmDir = mix( pkmDir, pkmR, smoothstep( 0.4, 2.0, vPkmWorld.y ) );
    // Rough wet asphalt smears reflections vertically (the microfacets tilt toward and away from
    // the viewer). Four light taps spread along the vertical give that streak; one heavily biased
    // tap instead magnified a coarse box-filtered mip into visible blocks. Puddles stay sharp.
    float pkmLod = 0.5 + roughnessFactor * 3.0, pkmSpread = roughnessFactor * 0.3;
    vec3 pkmC = vec3( 0.0 );
    // Interleaved gradient noise (Jimenez 2014) jitters the taps per pixel: banding becomes fine grain.
    float pkmJ = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
    for ( int pkmI = 0; pkmI < 4; pkmI ++ ) {
      vec3 pkmD = pkmDir + vec3( 0.0, ( float( pkmI ) - 1.5 + pkmJ ) * pkmSpread, 0.0 );
      pkmD.y = max( pkmD.y, 0.02 ); pkmD = normalize( pkmD ); // the downward face is not captured
      vec3 pkmS = textureCube( pkmProbe, vec3( - pkmD.x, pkmD.y, pkmD.z ), pkmLod ).rgb;
      pkmC += pkmS * pkmS; // approximately sRGB to linear per tap, so bright streaks average correctly
    }
    pkmProbeRefl = pkmC * 0.25 * 0.95;
    // The probe sees the real horizon (buildings, trees, traffic), so on wet ground it supplies the
    // whole reflection; blending in the open-sky SH term turned the road milky.
    pkmProbeAmt = pkmProbeOn * clamp( pkmWet + pkmPool, 0.0, 1.0 ) * pkmUp;
  }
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
    ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['pkmSH' + i, { value: new THREE.Vector3() }])),
    pkmShOn: { value: 0 },
    pkmVis: { value: null }, pkmVisOn: { value: 0 }, pkmVisBase: { value: 0 },
    pkmVisBox: { value: new THREE.Vector4(0, 0, 1, 1) }, pkmVisDims: { value: new THREE.Vector4(1, 1, 1, 1) },
    pkmWeather: { value: new THREE.Vector4(0, 0, 0, 0) },
    pkmTime: { value: 0 },
    pkmProbe: { value: null },
    pkmProbeOn: { value: 0 },
    pkmProbePos: { value: new THREE.Vector3() },
  };
  // Sky light and weather add code to every lit shader, and on Windows every line of shader costs
  // compile time. A page turns them on with enable() before anything compiles; pages that do not
  // (the showroom) compile exactly the shaders they did before.
  const features = { sky: false, weather: false };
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
    const physical = f.includes('#include <lights_fragment_maps>') && f.includes('#include <roughnessmap_fragment>') && v.includes('#include <begin_vertex>');
    if (physical && features.weather && !this?.userData?.pkmIndoor) { // cabins and other sheltered surfaces stay dry
      v = v.replace('#include <common>', '#include <common>\nvarying vec3 vPkmWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n{ vec4 pkmW = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\npkmW = instanceMatrix * pkmW;\n#endif\nvPkmWorld = ( modelMatrix * pkmW ).xyz; }');
      f = f.replace('#include <common>', '#include <common>\n' + WEATHER_PARS)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + WEATHER)
        // after the sky light (inserted next, so it lands first): the probe replaces the sky reflection where wet
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#if defined( RE_IndirectSpecular )\nif ( pkmProbeAmt > 0.0 ) radiance = mix( radiance, pkmProbeRefl, pkmProbeAmt );\n#endif\n');
    }
    if (physical && features.sky) {
      v = v.replace('#include <common>', '#include <common>\nvarying vec3 vPkmSkyPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n{ vec4 pkmP = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\npkmP = instanceMatrix * pkmP;\n#endif\nvPkmSkyPos = ( modelMatrix * pkmP ).xyz; }');
      f = f.replace('#include <common>', '#include <common>\n' + SH_PARS)
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + SH_LIGHT);
    }
    if (this?.userData?.pkmGlass) {
      // Glass transmits head-on and reflects at grazing angles (Schlick). Raising alpha with the
      // Fresnel term keeps the reflection at full strength instead of fading it with the tint.
      const glass = '{ float pkmNV = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ); float pkmFr = pow( 1.0 - pkmNV, 5.0 );\n'
        + 'diffuseColor.a = mix( diffuseColor.a, 1.0, pkmFr * 0.78 ); }\n';
      const out = f.includes('#include <opaque_fragment>') ? '#include <opaque_fragment>' : '#include <output_fragment>';
      f = f.replace(out, glass + out);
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
  const key = () => 'pkm-look-2' + (features.sky ? 's' : '') + (features.weather ? 'w' : '');
  proto.customProgramCacheKey = function () {
    return key() + (this.userData?.pkmTyre ? '-tyre' : '') + (this.userData?.pkmGlass ? '-glass' : '') + (features.weather && this.userData?.pkmIndoor ? '-in' : '');
  };
  const look = {
    uniforms,
    patch,
    /** Give a material its own extra shader step while keeping the shared look. `name` must be unique per step. */
    extend(material, name, fn) {
      material.onBeforeCompile = function (shader, renderer) { patch.call(this, shader); fn.call(this, shader, renderer); };
      material.customProgramCacheKey = () => key() + '-' + name;
    },
    /** Turn on sky light ({ sky }) and weather and wear ({ weather }) for this engine instance. Call before the first render. */
    enable(options) { Object.assign(features, options); },
    /** density: extinction per metre at `base`; height: scale height in metres; scatter: sun glow strength. */
    setAtmosphere({ density = 0, height = 100, base = 0, scatter = 0.6 } = {}) {
      uniforms.pkmFog.value.set(density, 1 / height, base, scatter);
    },
    /** wet 0..1 (water on every surface), puddles 0..1 (standing water on flat ground), grime 0..1 (street dust and tonal wear), rain 0..1 (falling drops ripple the water). */
    setWeather({ wet = 0, puddles = 0, grime = 0, rain = 0 } = {}) {
      uniforms.pkmWeather.value.set(wet, puddles, grime, rain);
    },
    /** Sky-visibility volume from bakeSkyVisibility (or null). `strength` fades it in. */
    setSkyVisibility(vol, strength = 1) {
      if (!vol) { uniforms.pkmVisOn.value = 0; return; }
      uniforms.pkmVis.value = vol.texture; uniforms.pkmVisBase.value = vol.base;
      uniforms.pkmVisBox.value.set(vol.box[0], vol.box[1], 1 / vol.box[2], 1 / vol.box[3]);
      uniforms.pkmVisDims.value.set(...vol.dims);
      uniforms.pkmVisOn.value = strength;
    },
    /** Reflection probe for wet ground (a cube texture, or null to fall back to the sky light). */
    setProbe(texture, position, strength = 1) {
      uniforms.pkmProbe.value = texture; uniforms.pkmProbeOn.value = texture ? strength : 0;
      if (position) uniforms.pkmProbePos.value.copy(position);
    },
    /** Seconds, for animated weather (rain ripples). */
    setTime(t) { uniforms.pkmTime.value = t; },
    /** Sky light for surfaces without an environment map: 9 SH radiance coefficients (Vector3) and a strength (0 = off). */
    setSkyLight(coefficients, strength = 1) {
      if (coefficients) coefficients.forEach((c, i) => uniforms['pkmSH' + i].value.copy(c));
      uniforms.pkmShOn.value = strength;
    },
    /**
     * Project a scene (normally a sky dome) into 9 SH radiance coefficients by rendering a small
     * cube around the origin and integrating each texel's solid angle. Radiance above `clamp`
     * (the sun disc, which a directional light already supplies) is clipped. Takes a few ms.
     */
    projectSky(renderer, skyScene, { size = 32, near = 1, far = 30000, clamp = 6 } = {}) {
      const T = THREE, rt = new T.WebGLRenderTarget(size, size, { type: T.FloatType, format: T.RGBAFormat, depthBuffer: true });
      const cam = new T.PerspectiveCamera(90, 1, near, far), px = new Float32Array(size * size * 4);
      const faces = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];
      const sh = Array.from({ length: 9 }, () => new T.Vector3()), dir = new T.Vector3(), prev = renderer.getRenderTarget();
      const toneMapping = renderer.toneMapping; renderer.toneMapping = T.NoToneMapping ?? 0;
      let weight = 0;
      for (const f of faces) {
        cam.up.set(f[3], f[4], f[5]); cam.lookAt(f[0], f[1], f[2]); cam.updateMatrixWorld();
        renderer.setRenderTarget(rt); renderer.render(skyScene, cam);
        renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
        for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
          const u = (2 * (i + 0.5)) / size - 1, w = (2 * (j + 0.5)) / size - 1, k = (j * size + i) * 4;
          const d2 = 1 + u * u + w * w, dw = 4 / (size * size * d2 * Math.sqrt(d2));
          dir.set(u, w, -1).normalize().transformDirection(cam.matrixWorld);
          const x = dir.x, y = dir.y, z = dir.z;
          const basis = [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
          const r = Math.min(px[k], clamp), g = Math.min(px[k + 1], clamp), b = Math.min(px[k + 2], clamp);
          for (let n = 0; n < 9; n++) { sh[n].x += r * basis[n] * dw; sh[n].y += g * basis[n] * dw; sh[n].z += b * basis[n] * dw; }
          weight += dw;
        }
      }
      renderer.setRenderTarget(prev); renderer.toneMapping = toneMapping; rt.dispose();
      const norm = (4 * Math.PI) / weight; sh.forEach((c) => c.multiplyScalar(norm));
      return sh;
    },
    setSun(direction, color, strength = 1) {
      uniforms.pkmSunDir.value.copy(direction).normalize();
      uniforms.pkmSunColor.value.copy(color).multiplyScalar(strength);
    },
  };
  THREE.__pkmLook = look;
  return look;
}
