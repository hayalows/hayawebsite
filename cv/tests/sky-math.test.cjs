// Checks the lighting math used in the shaders (assets/lookdev.js, assets/sky-visibility.js)
// against brute-force numerical integration and simple geometry. The GLSL is mirrored in JS here.
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Ambient-cube closed forms from sky-visibility.js: 8 azimuth wedges, horizon elevation per wedge,
// cosine-weighted visible sky for +y and the four horizontal axes, as fractions of an open sky.
const AZ = 8, dPhi = (2 * Math.PI) / AZ;
function cubeClosed(horizon) { // horizon(phiMid) -> alpha
  let up = 0; const side = [0, 0, 0, 0];
  for (let a = 0; a < AZ; a++) {
    const phi = (a + 0.5) * dPhi, alpha = horizon(phi), s = Math.sin(alpha);
    up += (1 - s * s) / 2 * dPhi;
    const band = (Math.PI / 2 - alpha) / 2 - Math.sin(2 * alpha) / 4, w = 2 * Math.sin(dPhi / 2);
    const dx = Math.cos(phi), dz = Math.sin(phi);
    side[0] += band * w * Math.max(dx, 0); side[1] += band * w * Math.max(-dx, 0); side[2] += band * w * Math.max(dz, 0); side[3] += band * w * Math.max(-dz, 0);
  }
  return { up: up / Math.PI, side: side.map((v) => v / (Math.PI / 2)) };
}
// lookdev.js pkmVisRatio
const ratio = (c, n) => n[0] ** 2 * (n[0] > 0 ? c.side[0] : c.side[1]) + n[2] ** 2 * (n[2] > 0 ? c.side[2] : c.side[3]) + n[1] ** 2 * (n[1] > 0 ? c.up : 1);
// Brute force: cosine-weighted visible sky over the upper hemisphere for normal n, over an open sky's.
function bruteForce(horizon, n, N = 500) {
  let a = 0, o = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const el = ((i + 0.5) / N) * Math.PI / 2, phi = ((j + 0.5) / N) * 2 * Math.PI, dw = Math.cos(el);
    const d = [Math.cos(el) * Math.cos(phi), Math.sin(el), Math.cos(el) * Math.sin(phi)];
    const c = Math.max(0, d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) * dw;
    const mid = (Math.floor(phi / dPhi) + 0.5) * dPhi;
    o += c; if (el > horizon(mid)) a += c;
  }
  return a / o;
}

test('ambient-cube closed forms match brute-force integration on every axis', () => {
  const cases = { open: () => 0, canyon: (phi) => (Math.abs(Math.cos(phi)) > 0.7 ? 0.87 : 0), courtyard: () => 0.6, corner: (phi) => (Math.cos(phi) > 0 && Math.sin(phi) > 0 ? 1.0 : 0.15) };
  for (const [name, h] of Object.entries(cases)) {
    const c = cubeClosed(h);
    for (const n of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
      const exact = bruteForce(h, n), got = ratio(c, n);
      assert.ok(Math.abs(got - exact) < 0.01, `${name} n=${n}: ${got.toFixed(4)} vs ${exact.toFixed(4)}`);
    }
  }
});

test('an open sky occludes nothing; in a canyon the wall facing the far building sees least', () => {
  const o = cubeClosed(() => 0);
  for (const n of [[0, 1, 0], [1, 0, 0], [0.6, 0.8, 0], [0, 0.6, -0.8]]) assert.ok(Math.abs(ratio(o, n) - 1) < 1e-9, `open, n=${n}`);
  const c = cubeClosed((phi) => (Math.abs(Math.cos(phi)) > 0.7 ? 0.87 : 0));
  const floor = ratio(c, [0, 1, 0]), wall = ratio(c, [1, 0, 0]);
  const canyon = (phi) => (Math.abs(Math.cos(phi)) > 0.7 ? 0.87 : 0);
  assert.ok(Math.abs(floor - bruteForce(canyon, [0, 1, 0])) < 0.01 && Math.abs(wall - bruteForce(canyon, [1, 0, 0])) < 0.01, `floor ${floor}, wall ${wall}`);
  assert.ok(wall < floor * 0.75, `the wall facing the far building sees much less sky (${wall} vs ${floor})`);
});

// three.js convention: vViewPosition = -mvPosition, the vector from the surface to the camera.
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const reflect = (i, n) => { const k = 2 * dot(i, n); return i.map((x, j) => x - k * n[j]); };

test('glass Fresnel is weakest head-on (fixed: the view vector was negated)', () => {
  const vViewPosition = [0, 0, 3]; // camera straight in front of a window facing it
  const n = [0, 0, 1];
  const fresnel = (nv) => Math.pow(1 - Math.min(1, Math.max(0, nv)), 5);
  assert.equal(fresnel(dot(n, norm(vViewPosition))), 0, 'head-on: no added opacity');
  assert.equal(fresnel(dot(n, norm(vViewPosition.map((x) => -x)))), 1, 'the old sign made every window opaque');
});

test('SH reflections of a road seen from above point at the sky (fixed: reflect the incoming ray)', () => {
  const vViewPosition = [0, 2, 2]; // view space with y up: surface to camera, camera above and behind
  const n = [0, 1, 0];
  const fixed = reflect(norm(vViewPosition).map((x) => -x), n), old = reflect(norm(vViewPosition), n);
  assert.ok(fixed[1] > 0, `fixed reflection points up (${fixed[1]})`);
  assert.ok(old[1] < 0, 'the old reflection pointed below the horizon');
});
