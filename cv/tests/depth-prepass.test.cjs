const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const load = readFile(join(__dirname, '../assets/depth-prepass.js'))
  .then((source) => import('data:text/javascript;base64,' + source.toString('base64')));

class Mesh { constructor(material) { this.isMesh = true; this.material = material; this.visible = true; this.userData = {}; } onBeforeRender() {} }
const THREE = { MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); } }, Mesh, BackSide: 1 };
const mat = (extra = {}) => ({ visible: true, side: 0, wireframe: false, transparent: false, alphaTest: 0, blending: 1, depthWrite: true, depthTest: true, polygonOffset: false, colorWrite: true, ...extra });

function fixture() {
  const objects = {
    wall: new Mesh(mat()),
    hiddenProxy: new Mesh(mat({ visible: false })),
    shadowBlob: new Mesh(mat({ blending: 4 })),
    backFace: new Mesh(mat({ side: 1 })),
    decal: new Mesh(mat({ polygonOffset: true })),
    leaves: new Mesh(mat({ alphaTest: 0.3 })),
    glass: new Mesh(mat({ transparent: true })),
    sky: new Mesh(mat({ depthWrite: false })),
    mirror: Object.assign(new Mesh(mat()), { onBeforeRender() { /* renders a reflection */ } }),
    optedOut: Object.assign(new Mesh(mat()), { userData: { noPrepass: true } }),
  };
  const scene = { overrideMaterial: null, traverseVisible(fn) { for (const o of Object.values(objects)) if (o.visible) fn(o); } };
  const calls = [];
  const renderer = {
    autoClear: true, shadowMap: { needsUpdate: true, autoUpdate: false },
    render(s) { calls.push({ override: s.overrideMaterial, drawn: Object.entries(objects).filter(([, o]) => o.visible).map(([k]) => k), shadows: this.shadowMap.needsUpdate, autoClear: this.autoClear }); },
    clear(color, depth) { calls.push({ clear: [color, depth] }); },
  };
  return { objects, scene, renderer, calls };
}

test('prepass writes depth only for opaque, plain, front-facing meshes', async () => {
  const { createDepthPrepass } = await load;
  const { objects, scene, renderer, calls } = fixture();
  createDepthPrepass(THREE, renderer).render(scene, {});
  const [pre, clear, main] = calls;
  assert.ok(pre.override && pre.override.colorWrite === false, 'depth-only material in the prepass');
  assert.deepEqual(pre.drawn, ['wall']);
  assert.equal(pre.shadows, false, 'no shadow pass during the depth prepass');
  assert.deepEqual(clear.clear, [true, false], 'colour cleared, depth kept');
  assert.equal(main.override, null);
  assert.equal(main.autoClear, false);
  assert.equal(main.shadows, true, 'the main pass still refreshes the shadow map');
  assert.equal(main.drawn.length, Object.keys(objects).length, 'every object draws in the main pass');
  assert.ok(Object.values(objects).every((o) => o.visible), 'visibility restored');
  assert.equal(renderer.autoClear, true, 'autoClear restored');
});

test('objects hidden by the page stay hidden, and state changes are seen on the next frame', async () => {
  const { createDepthPrepass } = await load;
  const { objects, scene, renderer, calls } = fixture();
  const prepass = createDepthPrepass(THREE, renderer);
  objects.leaves.visible = false;
  prepass.render(scene, {});
  assert.equal(objects.leaves.visible, false);
  assert.ok(!calls[2].drawn.includes('leaves'));
  objects.wall.material.blending = 2; // the wall turns additive at night
  calls.length = 0; prepass.render(scene, {});
  assert.deepEqual(calls[0].drawn, [], 'classification is per frame, never stale');
});

test('disabled prepass is a plain render', async () => {
  const { createDepthPrepass } = await load;
  const { scene, renderer, calls } = fixture();
  const prepass = createDepthPrepass(THREE, renderer); prepass.enabled = false;
  prepass.render(scene, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].override, null);
});

test('the prepass keeps itself only where it makes frames faster', async () => {
  const { createDepthPrepass } = await load;
  const run = (onMs, offMs) => {
    const { scene, renderer } = fixture();
    const prepass = createDepthPrepass(THREE, renderer);
    // 45 frames with the prepass, then 45 without, each reporting the previous frame's time
    for (let i = 0; i < 46; i++) prepass.render(scene, {}, onMs);
    for (let i = 0; i < 45; i++) prepass.render(scene, {}, offMs);
    return prepass.useful;
  };
  assert.equal(run(20, 30), true, 'GPU-bound: the prepass saves time and stays');
  assert.equal(run(16.7, 16.7), false, 'vsync-bound: a tie switches it off');
  assert.equal(run(30, 24), false, 'CPU-bound: the extra draws cost time, so it goes');
  const { scene, renderer } = fixture();
  const prepass = createDepthPrepass(THREE, renderer);
  for (let i = 0; i < 200; i++) prepass.render(scene, {}, 0);
  assert.equal(prepass.useful, true, 'idle frames (no timing) never change the decision');
});
