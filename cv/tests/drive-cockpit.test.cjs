const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const engine = { window: {}, console };
runInNewContext(readFileSync(join(__dirname, '../accra3d/engine.min.js'), 'utf8'), engine);
const legacy = engine.window.THREE;
const done = Promise.all([import('../l200/studio-high.js').then(({ graphics }) => graphics), import('../l200/src/vehicles.js'), import('../l200/src/drive.js')]);

function canvas() {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  }, { get: (o, key) => o[key] ?? (() => {}) });
  return { getContext: () => context };
}

function rig(THREE, id, buildVehicle, DriveController, aspect = 1.6, reduce = false) {
  global.document = { createElement: canvas, body: { dataset: {} }, addEventListener() {}, hasFocus: () => true, hidden: false };
  global.matchMedia = () => ({ matches: reduce }); global.addEventListener = () => {};
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, aspect, 0.1, 6000);
  const vehicle = buildVehicle(THREE, id, { compact: THREE === legacy, occlusion: false });
  scene.add(vehicle.root);
  const controller = new DriveController({
    THREE, scene, camera, vehicle, dom: { addEventListener() {}, focus() {} },
    env: { anchoredCockpit: true, groundY: () => 0 },
  });
  controller.place(0, 0);
  controller.cycleCamera('cabin');
  return { controller, vehicle, camera, scene };
}

test('the seat camera tracks body translation, steering, pitch and roll before either renderer draws', async () => {
  const [modern, { buildVehicle }, { DriveController }] = await done;
  for (const THREE of [legacy, modern]) for (const id of ['volta', 'regent']) {
    const { controller: c, vehicle: v, camera, scene } = rig(THREE, id, buildVehicle, DriveController);
    scene.updateMatrixWorld(true);
    c._camera(0);
    for (let i = 1; i <= 12; i++) {
      const d = c.dyn;
      Object.assign(d, {
        x: i * 0.485, z: i * 0.57, yaw: 0.23 * i * Math.sin(i),
        pitch: 0.042 * Math.cos(i), roll: 0.053 * Math.sin(i),
        vx: 18, ay: Math.sin(i) * 8, ax: Math.cos(i) * 9,
      });
      c._sync(0);
      // Intentionally omit a renderer or matrix refresh: the camera must use the new
      // body transform in the same simulation step, including on r128.
      c._camera(i % 2 ? 0.05 : 1 / 120);
      const expected = v.driverEye.clone();
      expected.x -= THREE.MathUtils.clamp(d.ax * 0.004, -0.035, 0.035);
      expected.z += THREE.MathUtils.clamp(d.ay * 0.003, -0.025, 0.025);
      v.body.updateWorldMatrix(true, false);
      expected.applyMatrix4(v.body.matrixWorld);
      assert.ok(camera.position.distanceTo(expected) < 1e-6, `${id}, frame ${i}: the cockpit eye lagged the body`);
    }
  }
});

test('driver eye sees speed, units, gear and clear road in six scenario poses', async () => {
  const [modern, { buildVehicle }, { DriveController }] = await done;
  const configs = [
    {}, { vx: 14 }, { vx: 19, ax: -8, pitch: .06, ay: 3, roll: .02, steer: .12 },
    { vx: 10, ay: 7, roll: .054, steer: .35, r: .45 }, { vx: 10, ay: -7, roll: -.055, steer: -.35, r: -.45 },
    { vx: 17, groundPitch: .095, groundRoll: .04, ax: 4, pitch: -.035 },
  ];
  for (const [THREE, aspect] of [[legacy, 1.6], [modern, 16 / 9]]) for (const id of ['volta', 'regent']) {
    const { controller: c, vehicle: v, camera, scene } = rig(THREE, id, buildVehicle, DriveController, aspect);
    const ray = new THREE.Raycaster(), meshes = [];
    let lcd, mirror, screen;
    v.root.traverse(o => {
      const image = o.material?.map?.image;
      if (image?.width === 512 && image.height === 192) lcd = o;
      if (o.name === 'rear-view glass') mirror = o;
      if (o.name === 'windscreen') screen = o;
      if (o.isMesh && o.visible && !o.material.transparent) meshes.push(o);
    });
    const check = (point, kind) => {
      const projected = point.clone().project(camera);
      assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1, `${id} ${kind} is outside frame`);
      const vec = point.clone().sub(camera.position);
      ray.set(camera.position, vec.clone().normalize());
      ray.near = .018; ray.far = vec.length() - .0005;
      assert.equal(ray.intersectObjects(meshes, false).length, 0, `${id} ${kind} is occluded`);
    };
    for (const [index, config] of configs.entries()) {
      Object.assign(c.dyn, { vx: 0, ax: 0, ay: 0, pitch: 0, roll: 0, steer: 0, groundPitch: 0, groundRoll: 0, r: 0 }, config);
      c._sync(0);
      scene.updateMatrixWorld(true);
      c.snapCamera();
      for (let i = 0; i < 50; i++) c._camera(1 / 60);
      camera.updateMatrixWorld(true);
      const { width, height } = lcd.geometry.parameters;
      for (const [x, y] of [[84,122],[120,122],[156,122],[120,151],[120,107],[256,106]]) {
        check(lcd.localToWorld(new THREE.Vector3(width * (x / 512 - .5), height * (.5 - y / 192), 0)), `gauge ${x}/${y} in pose ${index}`);
      }
      check(new THREE.Vector3(0, .01, index === 5 ? 50 : 10), `road in pose ${index}`);
      check(mirror.getWorldPosition(new THREE.Vector3()), `mirror in pose ${index}`);
      const extent = mirror.geometry.parameters.width * 0.5;
      const left = mirror.localToWorld(new THREE.Vector3(-extent, 0, 0)).project(camera);
      const right = mirror.localToWorld(new THREE.Vector3(extent, 0, 0)).project(camera);
      assert.ok(Math.abs(right.x - left.x) < .60 && Math.abs(left.x) < .92 && Math.abs(right.x) < .92,
        `${id} mirror crowds the view in pose ${index}: ${left.x}, ${right.x}`);
      assert.ok(mirror.material.emissiveIntensity > .15, 'the mirror glass has a tone before the probe loads');
    }
    assert.equal(screen.material.side, THREE.BackSide);
    assert.ok(screen.material.opacity <= .05 && screen.material.transparent && !screen.material.depthWrite);
    v.setCabinView(false);
    assert.equal(screen.material, v.materials.glass, 'exterior glass and paint remain on chase/showroom cameras');
  }
});

test('reduced motion suppresses head drift and speed never changes the lens angle', async () => {
  const [, { buildVehicle }, { DriveController }] = await done;
  for (const [aspect, reduce] of [[1.6, false], [0.79, true]]) {
    const { controller: c, vehicle: v, camera } = rig(legacy, 'volta', buildVehicle, DriveController, aspect, reduce);
    c._sync(0); c._camera(0);
    const baseFov = camera.fov;
    const baseAim = c.cabinDirection.clone();
    Object.assign(c.dyn, { vx: 40, ax: -8, ay: 7, r: -.7, steer: -.4 });
    c._sync(0);
    for (let i = 0; i < 60; i++) c._camera(1 / 60);
    assert.equal(camera.fov, baseFov);
    if (reduce) {
      assert.ok(c.cabinDirection.distanceTo(baseAim) < 1e-8);
      const eye = v.body.localToWorld(v.driverEye.clone());
      assert.ok(camera.position.distanceTo(eye) < 1e-6);
    } else assert.ok(c.cabinDirection.distanceTo(baseAim) < .08);
  }
});
