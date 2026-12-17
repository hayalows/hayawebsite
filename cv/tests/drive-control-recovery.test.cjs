const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const engine = { window: {}, console };
runInNewContext(readFileSync(join(__dirname, '../accra3d/engine.min.js'), 'utf8'), engine);
const graphics = engine.window.THREE;
const modules = Promise.all([
  import('../l200/src/drive.js'),
  import('../l200/src/vehicles.js'),
  import('../accra3d/motion.js'),
]);
const STEP = 1 / 120;
const asphalt = { height: 0.02, name: 'asphalt', mu: 1.02, rough: 0.02 };

function fixture(Controller, spec, env = {}) {
  const scene = new graphics.Scene(), camera = new graphics.PerspectiveCamera(55, 1.6, 0.1, 6000);
  const window = new EventTarget(), doc = new EventTarget(), canvas = new EventTarget();
  const gradient = { addColorStop() {} };
  let focus = true, gamepad = [];
  let touchResets = 0;
  const sound = { muted: true, setKind(name) { this.kind = name; }, crash() {}, update() {} };
  const events = [];
  doc.createElement = () => ({ getContext: () => ({ createRadialGradient: () => gradient, fillRect() {} }) });
  doc.body = { dataset: {} };
  doc.hidden = false;
  doc.hasFocus = () => focus;
  canvas.focus = () => { doc.activeElement = canvas; };
  // Explicitly controlled per fixture. Node tests execute serially.
  global.document = doc;
  global.addEventListener = window.addEventListener.bind(window);
  global.matchMedia = () => ({ matches: true });
  Object.defineProperty(global, 'navigator', { configurable: true, value: { getGamepads: () => gamepad } });
  const vehicle = (s) => {
    const root = new graphics.Group(), body = new graphics.Group();
    root.add(body);
    return {
      root, body, steer: new graphics.Group(), wheels: [], state: {}, spec: s,
      dims: { length: s.front - s.rear, height: s.roof }, driverEye: new graphics.Vector3(.3, 1.4, -.35),
      setCabinView(cabin) { this.inside = cabin; }, update() { return null; }, drawCluster() {},
    };
  };
  const v = vehicle(spec);
  scene.add(v.root);
  const drive = new Controller({
    THREE: graphics, camera, scene, dom: canvas, vehicle: v, audio: sound,
    env: { tyreContact: () => asphalt, groundY: () => asphalt.height, adaptiveBrakes: true, ...env },
    onEvent(type, value) { events.push({ type, value }); },
  });
  drive.resetTouch = () => { touchResets++; };
  function key(key, type = 'keydown', target = canvas, repeat = false) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperties(event, {
      key: { value: key }, target: { value: target }, repeat: { value: repeat },
    });
    window.dispatchEvent(event);
  }
  function pointer(type, id, { button = type === 'pointermove' ? -1 : 0, buttons = /up|cancel/.test(type) ? 0 : 1, x = 0, y = 0, pointerType = 'touch' } = {}) {
    const target = type === 'pointerdown' ? canvas : window;
    const event = new Event(type);
    for (const [name, value] of Object.entries({ pointerId: id, button, buttons, clientX: x, clientY: y, pointerType }))
      Object.defineProperty(event, name, { value });
    target.dispatchEvent(event);
  }
  const blur = () => { focus = false; window.dispatchEvent(new Event('blur')); };
  const refocus = () => { focus = true; window.dispatchEvent(new Event('focus')); };
  const visibility = (hidden) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); };
  const focusToolbar = () => {
    const e = new Event('focusin');
    const control = { closest: () => true };
    doc.activeElement = control;
    Object.defineProperty(e, 'target', { value: control });
    doc.dispatchEvent(e);
  };
  drive.setEnabled(true); drive.dyn.engine = true;
  return {
    drive, camera, vehicle, events, sound, key, pointer, blur, refocus, visibility, focusToolbar,
    get touchResets() { return touchResets; },
    pad(throttle, steering = 0, jump = false) {
      gamepad = [{
        axes: [steering], buttons: Array.from({ length: 8 }, (_, n) => ({
          value: n === 7 ? throttle : 0, pressed: n === 7 ? throttle > .7 : n === 2 && jump,
        })),
      }];
    },
    update(seconds, frames = 120) {
      for (let i = 0, n = Math.round(seconds * frames); i < n; i++) drive.update(1 / frames);
    },
  };
}

test('both models steer and brake equivalently across smooth, uneven, and low frame rates', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const run = (spec, seq) => {
    const f = fixture(DriveController, spec), d = f.drive;
    for (const [keys, seconds] of [['w', 3], ['wa', 1], ['wd', 1], ['s', 1], ['', 1]]) {
      d.keys = new Set(keys);
      let t = 0, i = 0;
      while (t < seconds - 1e-10) {
        const dt = Math.min(seconds - t, seq[i++ % seq.length]);
        d.update(dt); t += dt;
        assert.ok([d.dyn.x, d.dyn.z, d.dyn.yaw, d.dyn.vx, d.dyn.vy, d.dyn.r, ...f.camera.position.toArray()].every(Number.isFinite));
      }
    }
    return d.dyn;
  };
  for (const spec of Object.values(SPECS)) {
    const ref = run(spec, [STEP]);
    for (const seq of [[1 / 60], [1 / 30], [1 / 20], [1 / 144, .011, .047, .006, .022, .035]]) {
      const d = run(spec, seq);
      assert.ok(Math.hypot(d.x - ref.x, d.z - ref.z) < 0.4, 'path delta');
      assert.ok(Math.abs(d.vx - ref.vx) < 0.2 && Math.abs(d.yaw - ref.yaw) < 0.02, 'speed or yaw delta');
    }
  }
});

test('a long frozen frame does not simulate a hidden interval', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.volta); f.key('w');
  f.drive.update(30);
  assert.ok(f.drive.dyn.distance <= 0.1);
  f.visibility(true);
  const start = f.drive.dyn.distance;
  for (let i = 0; i < 6; i++) f.drive.update(120);
  assert.equal(f.drive.dyn.distance, start);
  f.visibility(false);
  assert.equal(f.drive.keys.size, 0);
});

test('blur and tab hide release all held keyboard and touch controls', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.regent); const d = f.drive;
  f.key('w'); f.key('a'); d.setTouch({ throttle: 1, steer: .5 });
  f.update(.2);
  assert.ok(d.input.throttle > .8 && d.input.steer > 0);
  const resets = f.touchResets;
  f.blur(); f.update(.1);
  assert.equal(d.keys.size, 0); assert.equal(d.input.throttle, 0); assert.equal(d.touch.throttle, 0);
  assert.equal(d.input.steer, 0); assert.ok(f.touchResets > resets);
  f.refocus(); f.key('w', 'keydown', undefined, true); f.update(.2);
  assert.equal(d.input.throttle, 0);
  f.key('w'); f.update(.2); assert.ok(d.input.throttle > .8);
  f.visibility(true); f.update(.2); f.visibility(false);
  assert.equal(d.keys.size, 0);
});

test('tabbing out of the canvas releases an accelerator before menu interaction', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.volta); const d = f.drive;
  f.key('w'); f.update(.2); assert.ok(d.input.throttle > .8);
  f.focusToolbar(); f.update(.2);
  assert.equal(d.keys.size, 0); assert.equal(d.input.throttle, 0);
  f.key('w', 'keydown', document.activeElement); f.update(.2);
  assert.equal(d.input.throttle, 0, 'buttons must keep control of their own keys');
});

test('a held gamepad trigger never resumes by itself after a focus break', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.volta); const d = f.drive;
  f.pad(0); f.update(.05);
  f.pad(1, .8); f.update(.3);
  assert.ok(d.input.throttle > .9 && d.input.steer < -.6);
  f.blur(); f.update(.3);
  assert.equal(d.input.throttle, 0); assert.equal(d.input.steer, 0);
  f.refocus(); f.update(.5);
  assert.equal(d.input.throttle, 0, 'trigger was still held from before blur');
  f.pad(0); f.update(.05); f.pad(.74); f.update(.3);
  assert.ok(d.input.throttle > .65, 'a fresh squeeze is accepted');
});

test('reset recovers intact in forward gear from a stopped reverse impact', async () => {
  const [{ DriveController, makeCollider }, { SPECS }] = await modules;
  for (const spec of Object.values(SPECS)) {
    const bounds = { minX: -6, maxX: 6, minZ: -6, maxZ: 12 }, carR = spec.width / 2;
    const f = fixture(DriveController, spec, {
      collide: makeCollider({ bounds, carR, carHalf: (spec.front - spec.rear) / 2 - carR }),
      respawn: () => ({ x: 0, z: 1, yaw: 0 }),
    });
    const d = f.drive;
    f.key('v'); f.key('s'); f.update(8);
    assert.ok(d.dyn.reverse && d.dyn.z <= -3.2 && Math.abs(d.dyn.vx) < .02);
    assert.equal(f.events.filter(e => e.type === 'impact').length, 1);
    f.key('r');
    const parked = d.hud();
    assert.equal(parked.gear, 'D1', 'a forward-facing respawn should no longer start in R');
    assert.equal(parked.kmh, 0); assert.equal(d.dyn.z, 1); assert.ok(d.dyn.engine);
    assert.deepEqual(f.events.filter(x => x.type === 'direction').at(-1), { type: 'direction', value: false });
    assert.equal(d.input.throttle, 0); assert.equal(d.keys.size, 0);
    f.update(.1); assert.ok(f.camera.position.distanceTo(d.vehicle.root.position) < 10);
    f.key('w'); f.update(.65); assert.ok(d.dyn.vx > 1 && d.dyn.z > 1.4);
  }
});

test('changing vehicles discards old motion and starting timers', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.volta); const d = f.drive;
  d.cycleCamera('cabin');
  f.key('w'); f.update(1);
  const stale = d.dyn, previous = d.vehicle;
  d.toggleEngine(false); d.toggleEngine(true); assert.ok(d.startTimer);
  d.setVehicle(f.vehicle(SPECS.regent));
  assert.equal(d.startTimer, null); assert.equal(d.dyn.engine, false);
  assert.equal(d.dyn.spec.id, 'regent'); assert.equal(f.sound.kind, 'v8');
  assert.equal(d.dyn.vx, 0); assert.equal(d.keys.size, 0);
  assert.equal(d.dyn.z, stale.z); assert.equal(previous.inside, false);
});

test('seated camera and steering stay finite near the wall; reverse releases smoothly', async () => {
  const [{ DriveController, makeCollider }, { SPECS }] = await modules;
  for (const spec of Object.values(SPECS)) {
    const bounds = { minX: -6, maxX: 6, minZ: -60, maxZ: 8 }, carR = spec.width / 2;
    const f = fixture(DriveController, spec, {
      collide: makeCollider({ bounds, carR, carHalf: (spec.front - spec.rear) / 2 - carR }),
      cameraCollision: makeCollider({ bounds, carR: .22, carHalf: 0 }),
      anchoredCockpit: true,
    });
    const d = f.drive;
    f.key('w'); f.update(7, 30);
    assert.ok(d.dyn.z < 5.4 && d.dyn.vx === 0);
    assert.equal(f.events.filter(e => e.type === 'impact').length, 1);
    f.key('w','keyup'); f.update(.23);
    f.key('v'); f.key('s'); f.update(1, 20);
    assert.ok(d.dyn.reverse && d.dyn.vx < -1 && d.dyn.z < 4.6);
    for (const mode of ['chase','far','hood','cabin','drone']) {
      d.cycleCamera(mode); f.update(.3, 60);
      assert.ok(f.camera.position.toArray().every(Number.isFinite) && f.camera.fov <= 74);
    }
  }
});

test('forward and reverse controls recover from a stopped synthetic traffic queue at multiple cadences', async () => {
  const [{ DriveController }, { SPECS }, { trafficContact }] = await modules;
  for (const spec of Object.values(SPECS)) for (const hz of [20, 30, 60, 120]) {
    const lead = { display: { x: 0, z: 21 }, yaw: -Math.PI / 2, length: 4.6,
      radius: 0.93, lane: {}, v: 0, v0: 14, braking: true, kind: 'sedan' };
    const halfWidth = spec.width / 2, bodyHalf = (spec.front - spec.rear) / 2 - halfWidth;
    const f = fixture(DriveController, spec, {
      collide: (x, z, yaw, ...args) => trafficContact([lead], x, z, yaw, bodyHalf, halfWidth, ...args),
      respawn: () => ({ x: -4, z: 6, yaw: 0 }),
    });
    const d = f.drive;
    f.key('w'); f.update(8, hz);
    assert.ok(d.dyn.z > 10 && d.dyn.z < 16.2 && d.dyn.vx === 0, 'the lead car stops forward travel');
    assert.equal(lead.v, 0, 'a stationary queue is never shoved');
    const contacts = f.events.filter(e => e.type === 'impact');
    assert.ok(contacts.length >= 1 && contacts.length <= 2);
    // One softer re-contact after the initial rebound is possible. A continuously
    // held accelerator must not repeat impacts once the bodies have settled.
    if (contacts.length === 2) assert.ok(contacts[1].value < contacts[0].value * 0.2);
    f.update(3, hz);
    assert.equal(f.events.filter(e => e.type === 'impact').length, contacts.length);
    f.key('r');
    const safe = d.dyn;
    assert.equal(safe.x, -4);
    assert.equal(safe.z, 6);
    assert.equal(safe.vx, 0);
    f.update(.5, hz);
    assert.equal(d.dyn.z, 6, 'holding the old accelerator never moves the recovered car');
    f.key('w', 'keyup'); f.key('w');
    f.update(3.5, hz);
    assert.ok(d.dyn.z > 23 && d.dyn.vx > 5);
    assert.equal(f.events.filter(e => e.type === 'impact').length, contacts.length, 'the adjacent lane stays clear');
  }
});


test('driving camera follows only the finger that began the drag, not the accelerator finger', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.volta); const d = f.drive;
  f.pointer('pointerdown', 21, { x: 100, y: 100 });
  f.pointer('pointermove', 99, { x: 800, y: 300 });
  assert.equal(d.orbitYaw, 0, 'the other finger must not move the camera');
  f.pointer('pointerup', 99);
  assert.equal(d.dragging, true, 'the other finger must not end the camera drag');
  f.pointer('pointermove', 21, { x: 120, y: 100 });
  assert.ok(d.orbitYaw < 0);
  f.pointer('pointercancel', 21);
  assert.equal(d.dragging, false);
  const after = d.orbitYaw;
  f.pointer('pointermove', 21, { x: 200 });
  assert.equal(d.orbitYaw, after);
});

test('right click and a missed mouse release cannot keep moving the driving camera', async () => {
  const [{ DriveController }, { SPECS }] = await modules;
  const f = fixture(DriveController, SPECS.regent); const d = f.drive;
  f.pointer('pointerdown', 1, { pointerType: 'mouse', button: 2, buttons: 2 });
  f.pointer('pointermove', 1, { pointerType: 'mouse', buttons: 2, x: 80 });
  assert.equal(d.orbitYaw, 0);
  assert.equal(d.dragging, false);
  f.pointer('pointerdown', 1, { pointerType: 'mouse' });
  f.pointer('pointermove', 1, { pointerType: 'mouse', x: 10 });
  assert.ok(d.orbitYaw < 0);
  const before = d.orbitYaw;
  f.pointer('pointermove', 1, { pointerType: 'mouse', buttons: 0, x: 70 });
  assert.equal(d.orbitYaw, before);
  assert.equal(d.dragging, false);
});
