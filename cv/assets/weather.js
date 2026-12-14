// Rain for both three.js engines: one draw call, no per-frame uploads.
//
// Every drop is a short line segment stored once. The vertex shader moves it down with time and
// wraps it inside a box that travels with the camera (positions are taken modulo the box size,
// relative to the camera), so the shower never runs out and the CPU never touches the buffer.
// Streak length follows fall speed and the frame's own duration, so drops read as motion blur
// rather than dashes. Drops fade with distance and toward the box edges, which hides the wrap.

const VERT = /* glsl */`
attribute float tail;
attribute float seed;
uniform float time;
uniform vec3 eye;
uniform vec3 box;
uniform vec2 wind;
uniform float speed;
uniform float streak;
varying float vFade;
void main() {
  vec3 p = position;
  float fall = time * speed * ( 0.85 + 0.3 * seed );
  p.y = mod( p.y - fall - eye.y + box.y * 0.5, box.y ) + eye.y - box.y * 0.5;
  p.xz += wind * ( p.y - eye.y ) * -0.05;
  p.x = mod( p.x - eye.x + box.x * 0.5 + wind.x * time, box.x ) + eye.x - box.x * 0.5;
  p.z = mod( p.z - eye.z + box.z * 0.5 + wind.y * time, box.z ) + eye.z - box.z * 0.5;
  // The tail vertex trails up-wind by the distance fallen in about one frame.
  p += tail * vec3( - wind.x, speed, - wind.y ) * streak;
  vec3 d = ( p - eye ) / ( box * 0.5 );
  vFade = ( 1.0 - smoothstep( 0.55, 1.0, max( abs( d.x ), abs( d.z ) ) ) ) * ( 1.0 - smoothstep( 0.6, 1.0, abs( d.y ) ) ) * ( 1.0 - tail * 0.85 );
  // No drops within a couple of metres of the eye: a camera inside a car or under a canopy stays dry.
  vFade *= smoothstep( 1.6, 3.2, length( p - eye ) );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`;
const FRAG = /* glsl */`
uniform vec3 color;
uniform float opacity;
varying float vFade;
void main() { gl_FragColor = vec4( color, opacity * vFade ); }`;

/**
 * @param THREE  either engine's namespace
 * @param {{count?: number, box?: [number, number, number]}} options
 * @returns {{ object, update(camera, time), setIntensity(v), setLight(color) }}
 */
export function createRain(THREE, { count = 9000, box = [70, 34, 70] } = {}) {
  const pos = new Float32Array(count * 6), tail = new Float32Array(count * 2), seed = new Float32Array(count * 2);
  let s = 12345;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const x = (rand() - 0.5) * box[0], y = (rand() - 0.5) * box[1], z = (rand() - 0.5) * box[2], r = rand();
    pos.set([x, y, z, x, y, z], i * 6);
    tail[i * 2 + 1] = 1; seed[i * 2] = seed[i * 2 + 1] = r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    time: { value: 0 }, eye: { value: new THREE.Vector3() }, box: { value: new THREE.Vector3(...box) },
    wind: { value: new THREE.Vector2(1.6, 0.7) }, speed: { value: 11 }, streak: { value: 0.045 },
    color: { value: new THREE.Color(0.72, 0.76, 0.82) }, opacity: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false });
  const object = new THREE.LineSegments(g, material);
  object.frustumCulled = false; object.renderOrder = 5; object.visible = false;
  return {
    object,
    update(camera, time) { uniforms.time.value = time; camera.getWorldPosition(uniforms.eye.value); },
    setIntensity(v) { uniforms.opacity.value = 0.34 * v; object.visible = v > 0.01; },
    setLight(color) { uniforms.color.value.copy(color); },
  };
}
