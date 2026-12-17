const { test } = require('node:test');
const assert = require('node:assert/strict');

const modules = Promise.all([
  import('../l200/src/vehicles.js'), import('../l200/src/physics.js'),
  import('../accra3d/motion.js'), import('../l200/src/drive.js'),
]);
const dt = 1 / 120;
const neutral = { throttle: 0, brake: 0, steer: 0, handbrake: false };

test('an entire crossed vehicle is hit, but a clear parallel lane is not', async () => {
  const [, , { trafficContact }] = await modules;
  const car = { display: { x: 0, z: 0 }, yaw: 0, length: 4.4, radius: 0.94, v: 0 };
  const hit = trafficContact([car], 0, 8, 0, 1.7, 1, 0, -8);
  assert.ok(hit && hit.nz < -0.99 && hit.depth > 8);
  assert.equal(trafficContact([car], 3.21, 8, 0, 1.7, 1, 3.21, -8), null);
  assert.ok(trafficContact([car], 3.19, 1.2, 0, 1.7, 1));
});

test('wall contact stops, stays quiet under throttle, then releases in reverse', async () => {
  const [{ SPECS }, { createDynamics, stepDynamics }, , { makeCollider }] = await modules;
  for (const spec of Object.values(SPECS)) {
    const car = Object.assign(createDynamics(spec), { vx: 45, engine: true });
    const env = { collide: makeCollider({ boxes: [{ x: 0, z: 6, hx: 12, hz: 0.08 }] }) };
    let late = 0, first = 0;
    for (let i = 0; i < 420; i++) {
      stepDynamics(car, { ...neutral, throttle: 1 }, env, dt);
      first ||= car.lastImpact;
      if (i >= 120 && car.lastImpact) late++;
      car.lastImpact = 0;
      assert.ok(car.z < 3.28);
    }
    assert.ok(first > 40 && car.impactKind === 'solid');
    assert.equal(late, 0);
    assert.equal(car.vx, 0);
    car.reverse = true;
    for (let i = 0; i < 120; i++) stepDynamics(car, { ...neutral, throttle: 1 }, env, dt);
    assert.ok(car.vx < -1 && car.z < 2);
  }
});

test('a shallow scrape slides along the wall without repeated crash cues', async () => {
  const [{ SPECS }, { createDynamics, stepDynamics }, , { makeCollider }] = await modules;
  const env = { collide: makeCollider({ bounds: { minX: -100, maxX: 3, minZ: -250, maxZ: 250 } }) };
  for (const spec of Object.values(SPECS)) {
    const car = Object.assign(createDynamics(spec), { engine: true, vx: 18, yaw: 0.17 });
    let hits = 0;
    for (let i = 0; i < 160; i++) {
      stepDynamics(car, neutral, env, dt);
      if (car.lastImpact) hits++;
      car.lastImpact = 0;
    }
    assert.equal(hits, 1);
    assert.ok(car.z > 15 && car.vx > 8);
  }
});

test('an active car receives a lane impulse, a stopped queue cannot be pushed into traffic', async () => {
  const [{ SPECS }, { createDynamics, stepDynamics }, { trafficContact }] = await modules;
  for (const braking of [false, true]) {
    const player = Object.assign(createDynamics(SPECS.volta), { vx: 16 });
    const other = { display: { x: 0, z: 4.91 }, yaw: -Math.PI / 2, lane: {}, v: braking ? 0 : 6,
      braking, v0: 14, length: 4.4, radius: 0.94, kind: 'sedan' };
    stepDynamics(player, neutral, { collide: (x, z, yaw, ...args) =>
      trafficContact([other], x, z, yaw, 1.7, 1, ...args) }, dt);
    assert.equal(player.impactKind, 'vehicle');
    assert.ok(player.lastImpact > 9 && other.braking);
    assert.ok(braking ? other.v === 0 : other.v > 6);
    assert.ok(player.vx <= other.v);
  }
});

test('bounded contact never creates kinetic energy, even when yaw or lane speed is limited', async () => {
  const [{ SPECS }, { createDynamics, stepDynamics }, { trafficContact }] = await modules;
  let seed = 14311508, hits = 0;
  const sample = (lo, hi) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return lo + seed / 4294967296 * (hi - lo);
  };
  for (let i = 0; i < 10000; i++) {
    const spec = i % 2 ? SPECS.volta : SPECS.regent;
    const player = Object.assign(createDynamics(spec), { engine: true, vx: sample(-6, 59),
      vy: sample(-6, 6), r: sample(-1.5, 1.5), yaw: sample(-3, 3) });
    const control = { ...player };
    const other = { lane: {}, display: { x: sample(-5.5, 5.5), z: sample(-5.5, 5.5) },
      displayYaw: sample(-3, 3), length: 4.5, radius: 0.94, v: sample(0, 14), v0: 14, kind: 'sedan' };
    const radius = spec.width / 2, half = (spec.front - spec.rear) / 2 - radius;
    const energy = s => 0.5 * (s.m * (s.vx ** 2 + s.vy ** 2) + s.Iz * s.r ** 2 + 1450 * other.v ** 2);
    const collide = (x, z, yaw, ...args) => trafficContact([other], x, z, yaw, half, radius, ...args);
    stepDynamics(control, neutral, {}, dt);
    const before = energy(control);
    stepDynamics(player, neutral, { collide }, dt);
    if (player.lastImpact) hits++;
    assert.ok(energy(player) <= before + 0.01, 'energy increased at sample ' + i);
    assert.ok((collide(player.x, player.z, player.yaw)?.depth ?? 0) < 0.001);
  }
  assert.ok(hits > 1500);
});
