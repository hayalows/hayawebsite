const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

function importSource(file) {
  return readFile(join(__dirname, '../l200/src', file))
    .then((source) => import('data:text/javascript;base64,' + source.toString('base64')));
}

const modules = Promise.all([importSource('physics.js'), import('../l200/src/vehicles.js')]);
const neutral = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const step = 1 / 120;

test('braking stays stopped and never selects reverse for either vehicle', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  for (const spec of Object.values(SPECS)) {
    const car = createDynamics(spec);
    car.engine = true;
    car.vx = 20;
    for (let i = 0; i < 5 / step; i++) stepDynamics(car, { ...neutral, brake: 1 }, {}, step);
    assert.equal(car.vx, 0, spec.name);
    assert.equal(car.reverse, false, spec.name);
  }
});

test('reverse requires the selected gear and still uses a separate brake', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  const car = createDynamics(SPECS.volta);
  car.engine = true;
  car.reverse = true;
  for (let i = 0; i < 1 / step; i++) stepDynamics(car, { ...neutral, throttle: 1 }, {}, step);
  assert.ok(car.vx < -1);
  for (let i = 0; i < 2 / step; i++) stepDynamics(car, { ...neutral, brake: 1 }, {}, step);
  assert.equal(car.vx, 0);
  assert.equal(car.reverse, true);
});

test('road texture produces repeatable suspension travel', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  const run = () => {
    const car = createDynamics(SPECS.regent);
    car.engine = true;
    const env = { grip: () => ({ mu: 0.72, rough: 0.45, name: 'dirt' }) };
    for (let i = 0; i < 3 / step; i++) stepDynamics(car, { ...neutral, throttle: 0.8, steer: 0.2 }, env, step);
    assert.notEqual(car.heave, 0);
    return car;
  };
  assert.deepEqual(run(), run());
});

test('four tyre contacts affect bank and grade, and the brake holds on a slope', async () => {
  const [{ createDynamics, stepDynamics, sampleTyres }, { SPECS }] = await modules;
  const car = createDynamics(SPECS.volta);
  const slope = (x, z) => ({ name: 'pavers', mu: 0.85, rough: 0.15, height: x * 0.04 + z * 0.08 });
  const tyres = sampleTyres(slope, car.spec, 0, 0, 0, {});
  assert.ok(tyres.fl.height > tyres.fr.height && tyres.fr.height > tyres.rr.height);
  for (let i = 0; i < 1 / step; i++) stepDynamics(car, neutral, { tyreContact: slope }, step);
  assert.ok(car.vx < -0.2 && car.groundPitch > 0 && car.groundRoll > 0);
  for (let i = 0; i < 2 / step; i++) stepDynamics(car, { ...neutral, brake: 1 }, { tyreContact: slope }, step);
  assert.equal(car.vx, 0);
  assert.equal(car.reverse, false);
});

test('full lock at speed turns without spinning, even while braking', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  for (const spec of Object.values(SPECS)) for (const brake of [0, 0.8]) {
    const car = createDynamics(spec);
    car.engine = true; car.vx = 25; car.gear = 4;
    let worst = 0;
    for (let i = 0; i < 2 / step; i++) {
      stepDynamics(car, { ...neutral, steer: 1, throttle: brake ? 0 : 0.4, brake }, {}, step);
      if (Math.hypot(car.vx, car.vy) > 5) worst = Math.max(worst, Math.abs(Math.atan2(car.vy, Math.abs(car.vx))));
    }
    assert.ok(worst < 0.3, `${spec.name} slid ${(worst * 57.3).toFixed(0)} degrees`);
    assert.ok(car.vx >= 0, `${spec.name} spun round`);
  }
});

test('the handbrake still lets the rear step out', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  const car = createDynamics(SPECS.volta);
  car.engine = true; car.vx = 15; car.gear = 3;
  let worst = 0;
  for (let i = 0; i < 1.2 / step; i++) {
    stepDynamics(car, { ...neutral, steer: 1, handbrake: true }, {}, step);
    worst = Math.max(worst, Math.abs(Math.atan2(car.vy, Math.max(1, Math.abs(car.vx)))));
  }
  assert.ok(worst > 0.3, `slip only ${(worst * 57.3).toFixed(0)} degrees`);
});

test('city brakes use available grip on straights and retain cornering stability', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  for (const spec of Object.values(SPECS)) {
    for (const steer of [0, 1]) {
      const car = createDynamics(spec);
      car.engine = true; car.vx = 25; car.gear = 4;
      let slip = 0;
      const env = { adaptiveBrakes: true, tyreContact: () => ({ name: 'asphalt', mu: 1.02, rough: 0.035, height: 0.03 }) };
      for (let i = 0; i < 8 / step; i++) {
        stepDynamics(car, { ...neutral, brake: 1, steer }, env, step);
        if (car.vx > 5) slip = Math.max(slip, Math.abs(Math.atan2(car.vy, car.vx)));
      }
      assert.equal(car.vx, 0);
      if (!steer) assert.ok(car.distance < 36 && car.distance > 29, String(car.distance));
      assert.ok(slip < 0.3, String(slip));
    }
  }
});

test('cornering loads the outside tyres and load sensitivity lowers the grip limit', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  const corner = (k) => {
    const car = createDynamics({ ...SPECS.volta, loadSensitivity: k });
    car.engine = true; car.vx = 22; car.gear = 4;
    let peak = 0;
    for (let i = 0; i < 2.5 / step; i++) {
      stepDynamics(car, { ...neutral, steer: 1, throttle: 0.5 }, {}, step);
      peak = Math.max(peak, Math.abs(car.ay));
    }
    return { car, peak };
  };
  const { car, peak } = corner(undefined);
  // steering left (+): the right-hand tyres carry the load, the left ones lighten
  assert.ok(car.loads.fr > 1.2 && car.loads.rr > 1.1, JSON.stringify(car.loads));
  assert.ok(car.loads.fl < 0.8 && car.loads.rl < 0.9, JSON.stringify(car.loads));
  // the front anti-roll bar takes the larger share of the transfer
  assert.ok(car.loads.fr - car.loads.fl > car.loads.rr - car.loads.rl);
  const linear = corner(0).peak;
  assert.ok(peak < linear * 0.99, `limit ${peak.toFixed(2)} vs ${linear.toFixed(2)} m/s²`);
  assert.ok(peak > linear * 0.85, 'load sensitivity should trim the limit, not remove it');
});

test('a wheel pair on grass gives that side less grip (split surface)', async () => {
  const [{ createDynamics, stepDynamics }, { SPECS }] = await modules;
  const asphalt = { height: 0, mu: 1, rough: 0, name: 'asphalt' }, grass = { height: 0, mu: 0.55, rough: 0, name: 'grass' };
  const run = (leftOnGrass) => {
    const car = createDynamics(SPECS.volta);
    car.engine = true; car.vx = 20; car.gear = 4;
    // the car's left is +X at yaw 0; keep it straight and read which way braking pulls it
    const env = { tyreContact: (x) => (leftOnGrass && x > car.x ? grass : asphalt) };
    for (let i = 0; i < 1.2 / step; i++) stepDynamics(car, { ...neutral, brake: 1 }, env, step);
    return car;
  };
  const even = run(false), split = run(true);
  assert.ok(split.vx >= even.vx, 'less grip should not stop the car sooner');
  assert.ok(Number.isFinite(split.yaw) && Math.abs(split.yaw) < 0.5, 'stability assist keeps a split-surface stop straight');
});
