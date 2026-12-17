// Shared drive controller: input, physics stepping, visuals, cameras, HUD,
// dust, skid marks. Used by Drive Studio and Accra 3D.
import { boxContact } from '../../accra3d/motion.js';
import { createDynamics, sampleTyres, stepDynamics } from './physics.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);
const FIXED_STEP = 1 / 120;
const NEUTRAL = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const DRIVE_UI = 'button, a, input, select, textarea, summary, [contenteditable]';

// Circle centre relative to the box centre, in world space. Also used for
// small round targets (lamp posts) by reversing which body is the player.
function circleBox(x, z, r, fx, fz, a, b) {
  const u = x * fx + z * fz, v = x * fz - z * fx;
  const du = u - clamp(u, -a, a), dv = v - clamp(v, -b, b);
  const distance2 = du * du + dv * dv;
  if (distance2 >= r * r) return null;
  if (distance2 < 1e-12) {
    const along = a - Math.abs(u), across = b - Math.abs(v);
    if (along < across) return { nx: fx * (Math.sign(u) || 1), nz: fz * (Math.sign(u) || 1), depth: r + along };
    return { nx: fz * (Math.sign(v) || 1), nz: -fx * (Math.sign(v) || 1), depth: r + across };
  }
  const d = Math.sqrt(distance2);
  return { nx: (du * fx + dv * fz) / d, nz: (du * fz - dv * fx) / d, depth: r - d };
}

export function makeCollider({ bounds, circles = [], boxes = [], carR = 0.95, carHalf = 1.7 }) {
  const half = carHalf + carR;
  const reach = carHalf ? Math.hypot(half, carR) : carR;
  const obstacles = boxes.map(b => ({
    ...b, cs: Math.cos(b.rot || 0), sn: Math.sin(b.rot || 0),
    radius: Math.hypot(b.hx, b.hz) + reach + 0.6,
  }));
  // Inflate the existing spatial index by the full half diagonal plus one
  // fixed tick of travel. One grid lookup covers the whole car, including corners.
  const CELL = 16, grid = new Map(), key = (i, j) => i * 73856093 ^ j * 19349663;
  const file = (item, r, kind) => {
    for (let i = Math.floor((item.x - r) / CELL); i <= Math.floor((item.x + r) / CELL); i++)
      for (let j = Math.floor((item.z - r) / CELL); j <= Math.floor((item.z + r) / CELL); j++) {
        const k = key(i, j);
        let cell = grid.get(k);
        if (!cell) grid.set(k, cell = { boxes: [], circles: [] });
        cell[kind].push(item);
      }
  };
  for (const b of obstacles) file(b, b.radius, 'boxes');
  for (const c of circles) file(c, c.r + reach, 'circles');
  return (x, z, yaw, prevX = x, prevZ = z) => {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = null;
    if (bounds) {
      const hx = carHalf ? Math.abs(fx) * half + Math.abs(fz) * carR : carR;
      const hz = carHalf ? Math.abs(fz) * half + Math.abs(fx) * carR : carR;
      if (x - hx < bounds.minX) best = { nx: 1, nz: 0, depth: bounds.minX - x + hx };
      if (x + hx > bounds.maxX) best = { nx: -1, nz: 0, depth: x + hx - bounds.maxX };
      if (z - hz < bounds.minZ && (!best || best.depth < bounds.minZ - z + hz)) best = { nx: 0, nz: 1, depth: bounds.minZ - z + hz };
      if (z + hz > bounds.maxZ && (!best || best.depth < z + hz - bounds.maxZ)) best = { nx: 0, nz: -1, depth: z + hz - bounds.maxZ };
    }
    const cell = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!cell) return best;
    for (const c of cell.circles) {
      const dx = c.x - x, dz = c.z - z;
      if (dx * dx + dz * dz >= (reach + c.r) ** 2) continue;
      const hit = carHalf ? circleBox(dx, dz, c.r, fx, fz, half, carR) : circleBox(dx, dz, c.r + carR, 1, 0, 0, 0);
      if (!hit || (best && best.depth >= hit.depth)) continue;
      hit.nx *= -1; hit.nz *= -1;
      hit.arm = dz * hit.nx - dx * hit.nz;
      best = hit;
    }
    for (const b of cell.boxes) {
      const dx = x - b.x, dz = z - b.z;
      if (dx * dx + dz * dz >= b.radius * b.radius) continue;
      const hit = carHalf
        ? boxContact(prevX - b.x, prevZ - b.z, dx, dz, fx, fz, half, carR, b.cs, b.sn, b.hx, b.hz)
        : circleBox(dx, dz, carR, b.cs, b.sn, b.hx, b.hz);
      if (!hit || (best && best.depth >= hit.depth)) continue;
      hit.kind = b.kind;
      best = hit;
    }
    return best;
  };
}

export class DriveController {
  constructor({ THREE, scene, camera, dom, vehicle, audio, env = {}, onEvent = () => {} }) {
    Object.assign(this, { THREE, scene, camera, dom, audio, env, onEvent });
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.enabled = false; this.camMode = 'chase'; this.camModes = ['chase', 'far', 'cabin', 'hood', 'cine', 'drone'];
    this.input = { ...NEUTRAL };
    this.keys = new Set(); this.touch = { ...NEUTRAL };
    this.accumulator = 0;
    this.lastPose = { x: 0, z: 0, yaw: 0 };
    this.effectsTime = 0;
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3(); this.fov = camera.fov; this.shake = 0;
    this.orbitYaw = 0; this.orbitPitch = 0; this.dragging = false; this._dragPointer = null; this.cine = null;
    this._tmp = new THREE.Vector3(); this._tmp2 = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._tmp3 = new THREE.Vector3(); this._skidColor = new THREE.Color();
    this.cameraWant = new THREE.Vector3(); this.cameraTarget = new THREE.Vector3(); this.cameraHeading = new THREE.Vector3();
    this.cabinDirection = new THREE.Vector3(); this.cabinRotation = new THREE.Quaternion();
    this.renderTyres = {};
    this.markMatrix = new THREE.Matrix4(); this.markScale = new THREE.Vector3(1, 1, 1);
    this.setVehicle(vehicle);
    this._initFx();
    this._bind();
  }

  setVehicle(v) {
    const keep = this.dyn ? { x: this.dyn.x, z: this.dyn.z, yaw: this.dyn.yaw } : null;
    if (this.dyn) { this.toggleEngine(false); this.vehicle.setCabinView(false); }
    this.clearInput();
    this.vehicle = v; this.dyn = createDynamics(v.spec);
    if (keep) Object.assign(this.dyn, keep);
    Object.assign(this.lastPose, { x: this.dyn.x, z: this.dyn.z, yaw: this.dyn.yaw });
    this.audio && this.audio.setKind(v.spec.engine);
  }
  place(x, z, yaw = 0) {
    const wasReverse = this.dyn.reverse;
    this.clearInput();
    Object.assign(this.dyn, {
      x, z, yaw, vx: 0, vy: 0, r: 0, hit: 0, lastImpact: 0, impactCooldown: 0, steer: 0, slip: 0, wheelSpin: 0, wheelSpeed: 0,
      reverse: false, gear: 1, shiftT: 0, lastShift: 0, throttle: 0, brake: 0, rpm: this.vehicle.spec.idle,
      ax: 0, ay: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, heave: 0, heaveV: 0, groundPitch: 0, groundRoll: 0,
    });
    Object.assign(this.lastPose, { x, z, yaw });
    this.shake = 0;
    this.lastMark.fill(null);
    this._sync(0); this.snapCamera();
    if (wasReverse) this.onEvent('direction', false);
  }

  clearInput() {
    this.keys.clear();
    Object.assign(this.touch, NEUTRAL);
    Object.assign(this.input, NEUTRAL);
    this.dragging = false; this._dragPointer = null;
    this.accumulator = 0;
    this._holdT = 0;
    // An analog pedal may still be held after focus, reset, or vehicle change.
    this._padNeedsRelease = true;
    this.resetTouch?.();
  }

  setEnabled(enabled) {
    this.clearInput();
    this.enabled = enabled;
    if (enabled) {
      this.dom.focus({ preventScroll: true });
      document.body.dataset.driveCamera = this.camMode;
      this.vehicle.setCabinView(this.camMode === 'cabin');
    }
    else {
      this.vehicle.setCabinView(false);
      delete document.body.dataset.driveCamera;
      this.toggleEngine(false);
      Object.assign(this.dyn, { vx: 0, vy: 0, r: 0, slip: 0, throttle: 0 });
      this.audio?.update(this.dyn, this.vehicle.spec, 0);
    }
  }

  // ---------------- input ----------------
  _bind() {
    const down = (e) => {
      if (!this.enabled || document.hidden || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (e.target?.closest?.(DRIVE_UI)) return;
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k);
      if (k === 'h') this.horn();
      else if (k === 'l') this.toggle('head');
      else if (k === 'q') this.toggle('left');
      else if (k === 'e') this.toggle('right');
      else if (k === 'x') this.toggle('hazard');
      else if (k === 'c') this.cycleCamera();
      else if (k === 'r') this.recover();
      else if (k === 'v') this.shiftDirection();
      else if (k === 'i') this.toggleEngine();
    };
    const up = (e) => this.keys.delete(e.key.toLowerCase());
    const unlock = () => { if (!this.audio?.muted) this.audio?.unlock().catch(() => {}); };
    this.dom.addEventListener('pointerdown', unlock, { passive: true });
    addEventListener('keydown', down); addEventListener('keyup', up);
    addEventListener('blur', () => this.clearInput());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clearInput(); });
    document.addEventListener('focusin', (e) => {
      if (this.enabled && e.target?.closest?.(DRIVE_UI)) this.clearInput();
    });
    // A second finger (for example on a pedal) must never steer the view.
    const endDrag = (e) => {
      if (e.pointerId !== this._dragPointer) return;
      if (e.type === 'pointerup' && e.pointerType === 'mouse' && (e.buttons & 1)) return;
      this._dragPointer = null; this.dragging = false;
    };
    this.dom.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.button !== 0 || this._dragPointer !== null) return;
      this._dragPointer = e.pointerId; this.dragging = true;
      this._px = e.clientX; this._py = e.clientY; this._lookT = 0;
    });
    addEventListener('pointerup', endDrag);
    addEventListener('pointercancel', endDrag);
    addEventListener('pointermove', (e) => {
      if (!this.enabled || !this.dragging || e.pointerId !== this._dragPointer) return;
      if (e.pointerType === 'mouse' && !(e.buttons & 1)) { endDrag(e); return; }
      this.orbitYaw = clamp(this.orbitYaw - (e.clientX - this._px) * 0.006, -Math.PI, Math.PI);
      this.orbitPitch = clamp(this.orbitPitch + (e.clientY - this._py) * 0.004, -0.3, this.camMode === 'cabin' ? 0.42 : 0.9);
      this._px = e.clientX; this._py = e.clientY; this._lookT = 0;
    });
  }
  setTouch(part) { Object.assign(this.touch, part); }
  _readInput() {
    const k = this.keys, t = this.touch;
    let thr = (k.has('w') || k.has('arrowup')) ? 1 : t.throttle;
    let brk = (k.has('s') || k.has('arrowdown')) ? 1 : t.brake;
    let st = ((k.has('a') || k.has('arrowleft')) ? 1 : 0) - ((k.has('d') || k.has('arrowright')) ? 1 : 0);
    if (!st) st = t.steer;
    let hb = k.has(' ') || t.handbrake;
    const pads = document.hasFocus() && navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p) {
      const ax = p.axes[0] || 0, gas = p.buttons[7]?.value || 0, brake = p.buttons[6]?.value || 0;
      const a = !!p.buttons[0]?.pressed, b = !!p.buttons[1]?.pressed, x = !!p.buttons[2]?.pressed, y = !!p.buttons[3]?.pressed;
      if (this._padNeedsRelease) {
        if (Math.abs(ax) <= 0.12 && gas <= 0.05 && brake <= 0.05 && !a && !b && !x && !y) {
          this._padNeedsRelease = false;
          this._padY = this._padB = this._padX = false;
        }
        break;
      }
      if (y && !this._padY) this.cycleCamera(); this._padY = y;
      if (b && !this._padB) this.horn(); this._padB = b;
      if (x && !this._padX && this.shiftDirection()) return { thr: 0, brk: 0, st: 0, hb: false };
      this._padX = x;
      if (Math.abs(ax) > 0.12) st = -ax;
      if (gas > 0.05) thr = gas;
      if (brake > 0.05) brk = brake;
      hb ||= a;
      break;
    }
    return { thr, brk, st, hb };
  }
  _smoothInput({ thr, brk, st, hb }, dt) {
    const I = this.input;
    // reverse: S drives backwards and W brakes, as in most driving games
    if (this.dyn.reverse && this.env.autoShift !== false) { const t = thr; thr = brk; brk = t; }
    I.throttle = damp(I.throttle, thr, thr > I.throttle ? 11 : 14, dt);
    I.brake = damp(I.brake, brk, 16, dt);
    const analog = Math.abs(st) > 0 && Math.abs(st) < 0.999;
    if (analog) I.steer = damp(I.steer, st, 18, dt);
    else { // keyboard: ramp like turning a wheel, return quicker, counter-steer fastest
      const rate = st === 0 ? 6.5 : (I.steer * st < 0 ? 9 : 3.6);
      I.steer += clamp(st - I.steer, -rate * dt, rate * dt);
    }
    I.handbrake = hb;
  }

  // ---------------- actions ----------------
  toggle(what) {
    const s = this.vehicle.state;
    if (what === 'left') { s.left = !s.left; s.right = false; }
    else if (what === 'right') { s.right = !s.right; s.left = false; }
    else s[what] = !s[what];
    this.audio && this.audio.click(2000, 0.1, 0.02);
    this.onEvent('lights', { ...s });
    return s[what];
  }
  horn() {
    if (this.audio && !this.audio.muted) void this.audio.unlock().then(() => this.audio.horn(this.vehicle.spec, 0.45)).catch(() => {});
    const now = performance.now(); this._horns = (this._horns || []).filter((t) => now - t < 1600); this._horns.push(now);
    this.onEvent('horn', this._horns.length);
  }
  toggleEngine(force) {
    const d = this.dyn, on = force ?? !(d.engine || this.startTimer);
    if (on && (d.engine || this.startTimer)) return true;
    if (!on) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
      this.stopStarter?.();
      this.stopStarter = null;
      d.engine = false;
      d.starting = 0;
      this.audio?.update(d, this.vehicle.spec, 0);
      this.onEvent('engine', 'off');
      return false;
    }
    const spec = this.vehicle.spec;
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      d.engine = true;
      d.starting = 0;
      d.rpm = spec.idle * 1.4;
      this.onEvent('engine', 'running');
    }, 650);
    d.starting = 0.65;
    const timer = this.startTimer;
    if (this.audio && !this.audio.muted) {
      void this.audio.unlock().then(() => {
        if (this.startTimer === timer) this.stopStarter = this.audio.starter(spec);
      }).catch(() => {});
    }
    this.onEvent('engine', 'starting');
    return on;
  }
  _autoShift({ thr, brk }, dt) {
    const d = this.dyn, stopped = Math.hypot(d.vx, d.vy) < 0.3 && d.engine;
    const wantRev = !d.reverse && brk > 0.5 && thr < 0.05, wantDrive = d.reverse && thr > 0.5 && brk < 0.05;
    this._holdT = stopped && (wantRev || wantDrive) ? (this._holdT || 0) + dt : 0;
    if (this._holdT > 0.35) {
      this._holdT = 0; d.reverse = !d.reverse; d.gear = 1;
      this.input.throttle = 0; this.input.brake = 0;
      this.onEvent('direction', d.reverse);
    }
  }
  shiftDirection() {
    if (Math.hypot(this.dyn.vx, this.dyn.vy) > 0.4 || this.input.throttle > 0.08) {
      this.onEvent('shift-blocked');
      return false;
    }
    this.clearInput();
    this.dyn.reverse = !this.dyn.reverse;
    this.dyn.gear = 1;
    this.onEvent('direction', this.dyn.reverse);
    return true;
  }
  cycleCamera(mode) {
    const i = this.camModes.indexOf(this.camMode);
    const next = this.camModes[(i + 1) % this.camModes.length];
    const previous = this.camMode;
    this.camMode = mode || (next === 'cine' && this.reducedMotion.matches ? 'drone' : next);
    this.cine = null; this.orbitYaw = 0; this.orbitPitch = 0;
    if (['cabin', 'hood', 'cine'].includes(previous) || ['cabin', 'hood', 'cine'].includes(this.camMode)) this.snapCamera();
    this.vehicle.setCabinView(this.camMode === 'cabin');
    if (this.audio) this.audio.cabin = this.camMode === 'cabin' ? 1 : 0;
    document.body.dataset.driveCamera = this.camMode;
    this.onEvent('camera', this.camMode);
    return this.camMode;
  }
  recover() { const d = this.dyn; d.vx = d.vy = d.r = 0; if (this.env.respawn) { const p = this.env.respawn(d); if (p) this.place(p.x, p.z, p.yaw); } }

  // ---------------- effects ----------------
  _initFx() {
    const THREE = this.THREE, N = 260;
    const g = new THREE.BufferGeometry();
    this.pPos = new Float32Array(N * 3); this.pVel = new Float32Array(N * 3); this.pLife = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    this.dustMat = new THREE.PointsMaterial({ size: 1.6, map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, opacity: 0.55, color: 0xb59a78, sizeAttenuation: true });
    this.dust = new THREE.Points(g, this.dustMat); this.dust.frustumCulled = false; this.dust.visible = false; this.scene.add(this.dust);
    for (let i = 0; i < N; i++) this.pPos[i * 3 + 1] = -100;
    this.pIdx = 0;
    // skid marks
    // Continuous rubber strips: each piece joins a rear tyre's last mark to where it is now.
    // Darker where the tyre slid harder. One draw call for all 900 pieces.
    const M = 900;
    const sg = new THREE.PlaneGeometry(0.24, 1); sg.rotateX(-Math.PI / 2);
    this.skid = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), M);
    this.skid.frustumCulled = false; this.skidI = 0; const hide = new THREE.Matrix4().makeTranslation(0, -100, 0);
    const grey = new THREE.Color(0x101010);
    for (let i = 0; i < M; i++) { this.skid.setMatrixAt(i, hide); this.skid.setColorAt(i, grey); }
    this.lastMark = [null, null];
    this.scene.add(this.skid);
  }
  _emit(p, color, amount) {
    const N = this.pLife.length;
    for (let k = 0; k < amount; k++) {
      const i = this.pIdx = (this.pIdx + 1) % N;
      this.pPos[i * 3] = p.x + (Math.random() - 0.5) * 0.3; this.pPos[i * 3 + 1] = p.y + 0.15; this.pPos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 0.3;
      this.pVel[i * 3] = (Math.random() - 0.5) * 1.2; this.pVel[i * 3 + 1] = 0.5 + Math.random() * 0.9; this.pVel[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
      this.pLife[i] = 1.6 + Math.random();
    }
    this.dustMat.color.set(color);
  }
  _fx(dt) {
    const N = this.pLife.length;
    let changed = false, visible = false;
    for (let i = 0; i < N; i++) {
      if (this.pLife[i] <= 0) continue;
      changed = true;
      this.pLife[i] -= dt;
      this.pPos[i * 3] += this.pVel[i * 3] * dt; this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt; this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      this.pVel[i * 3 + 1] *= Math.exp(-1.8 * dt);
      if (this.pLife[i] <= 0) this.pPos[i * 3 + 1] = -100;
      else visible = true;
    }
    if (changed) this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.visible = visible;
  }

  // ---------------- main update ----------------
  update(dt) {
    if (!this.enabled || document.hidden) return;
    dt = Math.min(dt, 0.1);
    const d = this.dyn, v = this.vehicle;
    const rawInput = this._readInput();
    this.accumulator += dt;
    while (this.accumulator >= FIXED_STEP) {
      if (this.env.autoShift !== false) this._autoShift(rawInput, FIXED_STEP);
      this._smoothInput(rawInput, FIXED_STEP);
      Object.assign(this.lastPose, { x: d.x, z: d.z, yaw: d.yaw });
      stepDynamics(d, this.input, this.env, FIXED_STEP);
      this.accumulator -= FIXED_STEP;
    }
    if (d.lastImpact) { this.audio && this.audio.crash(d.lastImpact / 10, d.impactKind); this.shake = Math.min(1, d.lastImpact / 8); this.onEvent('impact', d.lastImpact); d.lastImpact = 0; }
    if (d.lastShift) { this.onEvent('shift', d.gear); d.lastShift = 0; }
    v.state.brake = this.input.brake > 0.1 || this.input.handbrake;
    v.state.reverse = d.reverse;
    this._sync(dt, this.accumulator / FIXED_STEP);
    const blink = v.update(dt, { engine: d.engine, night: this.env.night });
    if (blink !== null && blink !== this._lastBlink && this.audio) this.audio.tick(blink); this._lastBlink = blink;
    v.drawNav?.(this.camMode === 'cabin' && this.env.navMap ? (this._navPaint ??= (g, w, h) => this.env.navMap(g, w, h, this.dyn)) : null);
    if (this.camMode === 'cabin') v.drawCluster(Math.abs(d.vx) * 3.6, d.rpm, d.reverse ? 'R' : d.engine ? 'D' + d.gear : 'P');
    if (this.audio) this.audio.update(d, v.spec, dt);
    // dust / smoke / skids
    const speed = Math.hypot(d.vx, d.vy), offroad = d.surface !== 'asphalt' && d.surface !== 'floor';
    this.effectsTime += dt;
    const dust = (offroad && speed > 3) || d.slip > 0.7 || d.wheelSpin > 0.4;
    const hardStop = this.input.brake > 0.85 && speed > 9 && d.ax < -6;
    const marks = !offroad && speed > 2 && (d.slip > 0.45 || d.wheelSpin > 0.4 || hardStop);
    const markDark = Math.min(1, Math.max(d.slip - 0.3, d.wheelSpin, hardStop ? 0.35 : 0));
    if (this.effectsTime >= 1 / 30) {
      this.effectsTime %= 1 / 30;
      let rear = 0;
      for (const w of v.wheels) {
        if (w.front) continue;
        const slot = rear++;
        if (!marks && !dust) { this.lastMark[slot] = null; continue; }
        const p = w.pivot.getWorldPosition(this._tmp2);
        if (dust) this._emit(p, offroad ? (this.env.dustColor || 0xb08a62) : 0xd8d8d8, offroad ? Math.ceil(speed / 9) : 1);
        if (!marks) { this.lastMark[slot] = null; continue; }
        const y = (this.env.groundY?.(p.x, p.z) ?? 0) + 0.012, last = this.lastMark[slot];
        if (last) {
          const dx = p.x - last.x, dz = p.z - last.z, len = Math.hypot(dx, dz);
          if (len > 0.04 && len < 4) {
            this._tmp3.set((p.x + last.x) / 2, y, (p.z + last.z) / 2);
            this.markScale.set(1, 1, len + 0.06);
            const m = this.markMatrix.compose(this._tmp3, this._q.setFromAxisAngle(this.cameraHeading.set(0, 1, 0), Math.atan2(dx, dz)), this.markScale);
            this.skidI = (this.skidI + 1) % this.skid.count;
            this.skid.setMatrixAt(this.skidI, m);
            this.skid.setColorAt(this.skidI, this._skidColor.setRGB(0.12 - markDark * 0.1, 0.12 - markDark * 0.1, 0.12 - markDark * 0.1));
            this._skidDirty = true;
          }
        }
        this.lastMark[slot] = { x: p.x, z: p.z };
      }
      if (this._skidDirty) { this.skid.instanceMatrix.needsUpdate = true; if (this.skid.instanceColor) this.skid.instanceColor.needsUpdate = true; this._skidDirty = false; }
    }
    this._fx(dt);
    this._camera(dt);
  }

  _sync(dt, alpha = 1) {
    const d = this.dyn, v = this.vehicle;
    const x = this.lastPose.x + (d.x - this.lastPose.x) * alpha;
    const z = this.lastPose.z + (d.z - this.lastPose.z) * alpha;
    const yaw = this.lastPose.yaw + (d.yaw - this.lastPose.yaw) * alpha;
    const ground = this.env.groundY;
    const tyres = this.env.tyreContact && sampleTyres(this.env.tyreContact, v.spec, x, z, yaw, this.renderTyres);
    const gy = tyres ? (tyres.fl.height + tyres.fr.height + tyres.rl.height + tyres.rr.height) * 0.25 : ground?.(x, z) ?? 0;
    this.rideHeight = tyres && dt ? damp(this.rideHeight ?? gy, gy, 20, dt) : gy;
    v.root.position.set(x, this.rideHeight, z); v.root.rotation.set(0, yaw, 0);
    v.body.rotation.x = d.roll + d.groundRoll;
    v.body.rotation.z = d.groundPitch - d.pitch;
    v.body.position.y = d.heave * 0.6;
    for (const w of v.wheels) {
      w.spin.rotation.z -= d.wheelSpeed * dt;
      if (w.front) {
        const radius = v.spec.wheelbase / Math.tan(d.steer);
        w.pivot.rotation.y = Math.atan(v.spec.wheelbase / (radius + w.z));
      }
      const contact = tyres ? tyres[w.front ? (w.side < 0 ? 'fl' : 'fr') : (w.side < 0 ? 'rl' : 'rr')].height - this.rideHeight : 0;
      const comp = contact - d.roll * w.z * 0.5 + (w.front ? -1 : 1) * d.pitch * 0.4 + d.heave * 0.3;
      const height = w.baseY + clamp(comp, -0.16, 0.19);
      w.pivot.position.y = dt ? damp(w.pivot.position.y, height, 22, dt) : height;
    }
    v.steer.rotation.x = -d.steer * 7;
  }

  snapCamera() { this._camInit = false; this.cameraArm = 1; }

  _camera(dt) {
    const THREE = this.THREE, d = this.dyn, v = this.vehicle, cam = this.camera;
    const fwd = this._tmp.set(Math.sin(d.yaw), 0, Math.cos(d.yaw));
    const pos = v.root.position, speed = Math.hypot(d.vx, d.vy);
    if (!this.dragging) { this._lookT = (this._lookT || 0) + dt; if (this._lookT > 1.2) { this.orbitYaw = damp(this.orbitYaw, 0, 2.5, dt); this.orbitPitch = damp(this.orbitPitch, 0, 2.5, dt); } }
    const want = this.cameraWant, look = this.cameraTarget;
    if (!this._camInit || (this.camMode !== 'chase' && this.camMode !== 'far')) this._chaseYaw = undefined; // re-seed after any cut
    let fov = 55, stiff = 6, near = 0.1;
    const yaw = v.root.rotation.y + this.orbitYaw;
    const back = this.cameraHeading.set(Math.sin(yaw), 0, Math.cos(yaw));
    const len = v.dims.length;
    switch (this.camMode) {
      case 'chase': case 'far': {
        const far = this.camMode === 'far';
        const dist = (far ? len * 1.9 : len * 1.36) + speed * 0.05, h = (far ? 3.7 : v.dims.height + 0.85) + this.orbitPitch * 4;
        // drift: camera swings with the velocity vector, not the nose
        // Ease into slip angle instead of snapping at the old 4 m/s switch.
        const u = clamp((d.vx - 2) / 5, 0, 1);
        const yawMix = yaw + Math.atan2(d.vy, Math.max(0.1, d.vx)) * u * u * (3 - 2 * u);
        // Racing-game follow: the camera stays locked to the car and only its angle, height and
        // distance ease. Lagging the position instead made it cut corners and swing at speed.
        if (this._chaseYaw === undefined) { this._chaseYaw = yawMix; this._chaseDist = dist; this._chaseY = pos.y + h; }
        const turnRate = 3.4 + Math.min(4, speed * 0.12); // steadier as speed rises
        this._chaseYaw += Math.atan2(Math.sin(yawMix - this._chaseYaw), Math.cos(yawMix - this._chaseYaw)) * (1 - Math.exp(-turnRate * dt));
        this._chaseDist = damp(this._chaseDist, dist, 2.2, dt);
        this._chaseY = damp(this._chaseY, pos.y + h, 6, dt); // kerbs and bumps do not jolt the view
        want.set(pos.x - Math.sin(this._chaseYaw) * this._chaseDist, this._chaseY, pos.z - Math.cos(this._chaseYaw) * this._chaseDist);
        look.copy(pos).addScaledVector(fwd, 2.5 + speed * 0.06); look.y = this._chaseY - h + 1.05;
        // Look into a bend by a fraction of a second. Filter steering chatter.
        const lead = this.reducedMotion.matches ? 0 : clamp(d.r * d.vx * 0.085, -0.8, 0.8);
        this._lead = this._camInit ? damp(this._lead ?? 0, lead, 5, dt) : 0;
        look.x += Math.cos(d.yaw) * this._lead;
        look.z -= Math.sin(d.yaw) * this._lead;
        fov = 52 + Math.min(16, speed * 0.38); stiff = 40; break;
      }
      case 'cabin': {
        const calm = this.reducedMotion.matches;
        want.copy(v.driverEye);
        if (this.env.anchoredCockpit && !calm) {
          // Seat-relative movement stays within a few centimetres even at motorway speeds.
          want.x -= clamp(d.ax * 0.004, -0.035, 0.035);
          want.z += clamp(d.ay * 0.003, -0.025, 0.025);
        }
        // r128 localToWorld reads the cached matrix. Quaternion access also refreshes
        // the ancestors, so it has to happen before using the driver eye.
        v.body.getWorldQuaternion(this.cabinRotation);
        v.body.localToWorld(want);
        // Look ahead down the lane. A small glance into a moving turn follows yaw
        // rate, not wheel lock at a stop. Keep the horizon stable under braking.
        const turn = calm ? 0 : clamp(d.r * 0.14, -0.075, 0.075) * clamp(speed / 5, 0, 1);
        this._cabinLead = !this._camInit || calm ? 0 : damp(this._cabinLead ?? 0, turn, 6, dt);
        const glance = clamp(this.orbitYaw - 0.018, -1.19, 1.19) + this._cabinLead;
        const tilt = -0.148 - this.orbitPitch * 0.68 + (calm ? 0 : d.pitch * 0.42);
        this.cabinDirection.set(Math.cos(glance), tilt, -Math.sin(glance)).applyQuaternion(this.cabinRotation);
        look.copy(want).addScaledVector(this.cabinDirection, 10);
        stiff = 34; near = 0.018;
        fov = 64 + 7 * clamp((1.34 - cam.aspect) / 0.55, 0, 1); break;
      }
      case 'hood': {
        const e = new THREE.Vector3(v.spec.wheelbase / 2 - 0.3, v.spec.roof + 0.1, 0); v.body.localToWorld(e);
        want.copy(e); stiff = 60; near = 0.05;
        look.copy(e).addScaledVector(back, 12); look.y -= 0.9; fov = 62 + Math.min(10, speed * 0.2); break;
      }
      case 'drone': {
        want.set(pos.x - fwd.x * 18, pos.y + 34, pos.z - fwd.z * 18); look.copy(pos).addScaledVector(fwd, 8); fov = 50; stiff = 2; break;
      }
      case 'cine': {
        if (!this.cine || this.cine.t > 7 || pos.distanceTo(this.cine.p) > 55) {
          const side = Math.random() < 0.5 ? -1 : 1, ahead = 18 + Math.random() * 20;
          const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
          const p = pos.clone().addScaledVector(fwd, ahead).addScaledVector(right, side * (6 + Math.random() * 6));
          p.y = (this.env.groundY ? this.env.groundY(p.x, p.z) : 0) + 0.6 + Math.random() * 2.5;
          if (this.env.cineOk && !this.env.cineOk(p)) p.copy(pos).addScaledVector(fwd, -10).setY(pos.y + 3);
          this.cine = { p, t: 0, fov: 28 + Math.random() * 18 };
          this.camPos.copy(p); this._camInit = true;
        }
        this.cine.t += dt; want.copy(this.cine.p); look.copy(pos); look.y += 0.9; fov = this.cine.fov; stiff = 1000; break;
      }
    }
    if (!this._camInit) { this.camPos.copy(want); this.camLook.copy(look); this.fov = fov; this._camInit = true; } // a cut, not a zoom
    const k = 1 - Math.exp(-stiff * dt);
    if (this.camMode === 'cabin' && this.env.anchoredCockpit) {
      this.camPos.copy(want); this.camLook.copy(look);
    } else {
      this.camPos.lerp(want, k); this.camLook.lerp(look, Math.min(1, k * 1.6));
    }
    if (this.env.groundY && this.camMode !== 'cabin') this.camPos.y = Math.max(this.camPos.y, this.env.groundY(this.camPos.x, this.camPos.z) + 0.35);
    cam.position.copy(this.camPos);
    if (this.env.cameraCollision && (this.camMode === 'chase' || this.camMode === 'far')) {
      const obstructed = (t) => {
        const sample = this._tmp2.copy(pos).lerp(this.camPos, t);
        return this.env.cameraCollision(sample.x, sample.z, yaw);
      };
      let limit = 1;
      for (let step = 2; step <= 14; step++) {
        if (!obstructed(step / 14)) continue;
        let lo = (step - 1) / 14, hi = step / 14;
        for (let refine = 0; refine < 4; refine++) {
          const mid = (lo + hi) * 0.5;
          if (obstructed(mid)) hi = mid; else lo = mid;
        }
        limit = Math.max(0.14, lo - 0.02);
        break;
      }
      this.cameraArm = Math.min(limit, damp(this.cameraArm ?? 1, limit, 6, dt));
      cam.position.copy(pos).lerp(this.camPos, this.cameraArm);
      if (this.cameraArm < 0.8) cam.position.y = Math.max(cam.position.y, pos.y + v.dims.height + 0.25);
    }
    // shake: road texture, speed and impacts
    this.shake = damp(this.shake, 0, 3, dt);
    const sh = (this.camMode === 'cabin' || this.camMode === 'hood' ? 0.6 : 1) * (Math.min(1, speed / 45) ** 2 * 0.012 + (d.surface !== 'asphalt' && d.surface !== 'floor' ? Math.min(1, speed / 15) * 0.02 : 0) + this.shake * 0.09);
    this._shakeT = (this._shakeT || 0) + dt * (8 + speed * 0.6);
    const n = (a, b) => Math.sin(this._shakeT * a) * 0.6 + Math.sin(this._shakeT * b + 1.7) * 0.4;
    if (!['cine', 'cabin'].includes(this.camMode) && !this.reducedMotion.matches) cam.position.add(this._tmp2.set(n(1.3, 2.9) * sh * 0.5, n(1.7, 3.7) * sh * 0.5, n(1.1, 2.3) * sh * 0.5));
    cam.lookAt(this.camLook);
    if (this.camMode === 'cabin' && !this.reducedMotion.matches) cam.rotateZ(-d.roll * 0.36);
    this.fov = damp(this.fov, fov, 3, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01 || cam.near !== near) { cam.fov = this.fov; cam.near = near; cam.updateProjectionMatrix(); }
  }

  hud() {
    const d = this.dyn;
    return { kmh: Math.abs(d.vx) * 3.6, rpm: d.rpm, redline: this.vehicle.spec.redline, gear: d.reverse ? 'R' : d.engine ? 'D' + d.gear : 'P', engine: d.engine, surface: d.surface, cam: this.camMode, lights: this.vehicle.state };
  }
}

// ---------------- shared HUD + touch controls (DOM) ----------------
export const HUD_CSS = `
.pkm-hud{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);display:flex;align-items:flex-end;gap:18px;padding:14px 20px 12px;border-radius:22px;background:rgb(8 8 8 / .62);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid #2b2b2b;color:#F2F0EA;font-family:Inter,ui-sans-serif,system-ui,sans-serif;pointer-events:none;z-index:6}
.pkm-hud__spd{font-size:46px;font-weight:740;letter-spacing:-.05em;line-height:.9;font-variant-numeric:tabular-nums;min-width:2.4ch;text-align:right}
.pkm-hud__unit{font-size:11px;color:#9A948B;letter-spacing:.12em;text-transform:uppercase;margin-top:4px;text-align:right}
.pkm-hud__gear{font-size:28px;font-weight:700;color:#BBA783;width:1.6ch;text-align:center;line-height:1}
.pkm-hud__rev{width:150px}.pkm-hud__bar{height:6px;border-radius:6px;background:#232323;overflow:hidden}.pkm-hud__bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#93AE7C,#BBA783 70%,#d0654f);transition:width .08s linear}
.pkm-hud__meta{display:flex;justify-content:space-between;font-size:11px;color:#9A948B;margin-top:6px;letter-spacing:.04em}
.pkm-hud__ind{display:flex;gap:8px;font-size:15px;color:#3a3a3a}.pkm-hud__ind .on{color:#93AE7C}.pkm-hud__ind .amber.on{color:#f0a330}.pkm-hud__ind .blue.on{color:#7fb2ff}
.pkm-hud__ind svg{vertical-align:-2px}
@media(max-width:360px){.pkm-hud{gap:12px;padding-inline:14px}.pkm-hud__rev{width:140px}}
.pkm-touch{position:absolute;inset:auto 0 max(14px,env(safe-area-inset-bottom)) 0;display:none;justify-content:space-between;padding:0 12px;z-index:7;pointer-events:none;user-select:none}
.pkm-touch>div{display:flex;gap:8px;align-items:flex-end}.pkm-touch button{pointer-events:auto;touch-action:none;min-width:50px;height:60px;border-radius:16px;border:1px solid #575148;background:rgb(17 17 17 / .84);color:#F2F0EA;font:650 13px Inter,system-ui}
.pkm-touch button.tall{height:78px;min-width:58px}
.pkm-steer{pointer-events:auto;touch-action:none;position:relative;width:150px;height:64px;border-radius:32px;border:1px solid #575148;background:rgb(17 17 17 / .84);display:grid;place-items:center;color:#9A948B;font:600 11px Inter,system-ui;letter-spacing:.06em}
.pkm-steer i{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:#F2F0EA;box-shadow:0 4px 14px #0008;transition:transform .12s}
.pkm-steer.down i{background:#BBA783;transition:none}.pkm-touch button:active,.pkm-touch button.down{background:#BBA783;color:#080808}
.pkm-bar{position:fixed;z-index:20;top:var(--pkm-bar-top,76px);left:14px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;max-width:calc(100vw - 28px);font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#F2F0EA}
.pkm-bar[hidden]{display:none}
.pkm-bar button,.pkm-bar summary,.pkm-bar__sel{min-height:42px;display:inline-flex;align-items:center;gap:6px;padding:0 14px;border-radius:999px;border:1px solid #3a3833;background:rgb(12 12 11 / .72);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);color:inherit;font:600 13px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap;transition:background .2s,border-color .2s}
.pkm-bar button:hover,.pkm-bar summary:hover,.pkm-bar__sel:hover{border-color:#6b655b;background:rgb(24 23 21 / .82)}
.pkm-bar .pkm-bar__exit{background:#F2F0EA;color:#0b0b0a;border-color:#F2F0EA}.pkm-bar .pkm-bar__exit:hover{background:#fff}
.pkm-bar__sel{padding:0 4px 0 14px;cursor:default}.pkm-bar__sel span{color:#9A948B;font-weight:550}
.pkm-bar__sel select{appearance:none;-webkit-appearance:none;background:transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23BBA783' stroke-width='1.6'/%3E%3C/svg%3E") no-repeat right 10px center;border:0;color:#F2F0EA;font:inherit;padding:10px 28px 10px 2px;cursor:pointer;color-scheme:dark}
.pkm-bar__sel select:focus-visible{outline:2px solid #e8cf98;outline-offset:2px;border-radius:999px}
.pkm-bar [aria-pressed="true"]{border-color:#BBA783;background:#2a2620;color:#fff3dc}
.pkm-bar__more{position:relative}.pkm-bar__more summary{list-style:none}.pkm-bar__more summary::-webkit-details-marker{display:none}
.pkm-bar__more[open] summary{border-color:#BBA783}
.pkm-bar__more.up .pkm-bar__menu{top:auto;bottom:calc(100% + 8px)}
.pkm-bar__menu{position:absolute;z-index:1;top:calc(100% + 8px);left:var(--pkm-menu-left,0px);width:min(300px,calc(100vw - 20px));max-height:var(--pkm-menu-height);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:10px;border-radius:18px;border:1px solid #3a3833;background:rgb(14 14 13 / .94);box-shadow:0 18px 50px #0008;display:grid;grid-template-columns:1fr 1fr;gap:6px;animation:pkm-pop .18s ease}
.pkm-bar__menu button{justify-content:center;border-radius:12px;padding:0 10px;background:#1a1916}
.pkm-bar__menu .wide{grid-column:1/-1}
.pkm-bar__keys{grid-column:1/-1;margin-top:4px;padding:10px 4px 2px;border-top:1px solid #2c2a26;font-size:12px;line-height:1.95;color:#a49d92}
.pkm-bar__keys b{display:inline-block;min-width:21px;text-align:center;padding:0 5px;margin-right:2px;border-radius:6px;background:#1f1e1b;border:1px solid #3a3833;color:#F2F0EA;font-weight:600;font-size:11px;line-height:19px}
@keyframes pkm-pop{from{opacity:0;transform:translateY(-4px)}}
@media (pointer:coarse){.pkm-bar__keys{display:none}.pkm-bar button,.pkm-bar summary,.pkm-bar__sel{min-height:40px;font-size:12.5px;padding:0 12px}}
@media (max-width:600px){.pkm-bar{left:10px;max-width:calc(100vw - 20px)}.pkm-bar__sel{padding-left:12px}}
.pkm-veil{position:fixed;inset:0;z-index:60;background:#090908;opacity:0;pointer-events:none;transition:opacity .22s ease}.pkm-veil.on{opacity:1}
@media (prefers-reduced-motion:reduce){.pkm-veil,.pkm-bar__menu{transition:none;animation:none}}
.pkm-hud{transition:opacity .35s ease}
@media (pointer:fine){body[data-drive-camera="cabin"] .pkm-hud{opacity:0}}
@media (pointer:coarse){.pkm-touch{display:flex}.pkm-hud{bottom:auto;top:76px;transform:translateX(-50%) scale(.82)}}
`;

export function createHud(container) {
  const el = document.createElement('div'); el.className = 'pkm-hud'; el.hidden = true;
  el.innerHTML = `<div><div class="pkm-hud__spd" data-spd>0</div><div class="pkm-hud__unit">km/h</div></div>
    <div class="pkm-hud__gear" data-gear>P</div>
    <div class="pkm-hud__rev"><div class="pkm-hud__ind"><span class="amber" data-l><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M2 8l11-6v12z"/></svg></span><span class="blue" data-h>◉</span><span data-e>⏻</span><span class="amber" data-r><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M14 8L3 2v12z"/></svg></span></div>
    <div class="pkm-hud__bar" style="margin-top:8px"><i data-rpm></i></div><div class="pkm-hud__meta"><span data-rpmt>0 rpm</span><span data-surf>Asphalt</span></div></div>`;
  container.appendChild(el);
  const [speed, gear, left, head, engine, right, bar, rpm, surface] = el.querySelectorAll('[data-spd],[data-gear],[data-l],[data-h],[data-e],[data-r],[data-rpm],[data-rpmt],[data-surf]');
  const write = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  let blink = 0, elapsed = 0.1;
  return {
    el,
    update(h, dt = 0.016) {
      blink += dt;
      elapsed += dt;
      if (elapsed < 0.05) return;
      elapsed %= 0.05;
      write(speed, String(Math.round(h.kmh)));
      write(gear, h.gear);
      bar.style.width = Math.min(100, h.rpm / h.redline * 100).toFixed(1) + '%';
      write(rpm, Math.round(h.rpm / 10) * 10 + ' rpm');
      write(surface, { asphalt: 'Asphalt', grass: 'Grass', dirt: 'Laterite', floor: 'Showroom floor', kerb: 'Kerb', pavers: 'Pavers', drain: 'Drain' }[h.surface] || h.surface);
      const on = (blink % 0.74) < 0.4, L = h.lights;
      left.classList.toggle('on', (L.left || L.hazard) && on);
      right.classList.toggle('on', (L.right || L.hazard) && on);
      head.classList.toggle('on', !!L.head);
      engine.classList.toggle('on', h.engine);
    },
  };
}

export function createTouch(container, ctrl) {
  const el = document.createElement('div'); el.className = 'pkm-touch';
  el.innerHTML = `<div class="pkm-steer" role="slider" aria-label="Steering: slide left or right" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0"><i></i><span>◀ steer ▶</span></div>
    <div><button data-k="brake" class="tall">Brake</button><button data-k="gas" class="tall" aria-label="Accelerate">Go</button></div>`;
  container.appendChild(el);
  const state = { steer: 0, gas: 0, brake: 0 };
  const apply = () => ctrl.setTouch({ steer: state.steer, throttle: state.gas, brake: state.brake });
  const buttons = [...el.querySelectorAll('button')];
  // analog steering: drag sideways on the pad; the further you slide, the more it turns
  const pad = el.querySelector('.pkm-steer'), knob = pad.querySelector('i');
  let startX = null;
  const setSteer = (v) => { state.steer = Math.abs(v) < 0.06 ? 0 : clamp(v, -0.998, 0.998); knob.style.transform = `translateX(${-state.steer * 44}px)`; pad.setAttribute('aria-valuenow', (-state.steer).toFixed(2)); apply(); };
  pad.addEventListener('pointerdown', (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); startX = e.clientX; pad.classList.add('down'); });
  pad.addEventListener('pointermove', (e) => { if (startX !== null) setSteer(-(e.clientX - startX) / 60); });
  const release = () => { startX = null; pad.classList.remove('down'); setSteer(0); };
  pad.addEventListener('pointerup', release); pad.addEventListener('pointercancel', release); pad.addEventListener('lostpointercapture', release);
  ctrl.resetTouch = () => {
    for (const b of buttons) { state[b.dataset.k] = 0; b.classList.remove('down'); }
    startX = null; state.steer = 0; knob.style.transform = ''; pad.classList.remove('down');
  };
  for (const b of buttons) {
    const k = b.dataset.k;
    const on = (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); state[k] = 1; b.classList.add('down'); apply(); };
    const off = () => { state[k] = 0; b.classList.remove('down'); apply(); };
    b.addEventListener('pointerdown', on); b.addEventListener('lostpointercapture', off);
    b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
  }
  return el;
}


// One set of words and one control bar for every page that drives these cars.
export const DRIVE_HINT = {
  fine: 'W to drive · S to brake, hold it to reverse · C to change the view',
  coarse: 'Slide to steer · hold Brake at a stop to reverse',
};
const CAMERA_NAMES = { chase: 'Chase', cabin: 'Cockpit', hood: 'Bonnet', far: 'Far chase', drone: 'Drone', cine: 'Cinematic' };
const KEYS_HTML = `<div><b>W</b><b>↑</b> drive · <b>S</b><b>↓</b> brake, hold to reverse</div>
  <div><b>A</b><b>D</b> steer · <b>Space</b> handbrake</div>
  <div><b>C</b> view · <b>H</b> horn · <b>L</b> lights · <b>R</b> reset</div>
  <div><b>Q</b><b>E</b> indicators · <b>X</b> hazards · <b>V</b> shift</div>`;

export function createDriveBar(container, ctrl, { exitLabel, onExit, resetLabel = 'Reset car', onReset, places, onPlace, sound } = {}) {
  const el = document.createElement('nav');
  el.className = 'pkm-bar'; el.hidden = true; el.setAttribute('aria-label', 'Driving controls');
  const option = (value, label) => `<option value="${value}">${label}</option>`;
  el.innerHTML = `<button type="button" class="pkm-bar__exit" data-act="exit">← ${exitLabel}</button>
    <button type="button" data-act="cockpit" aria-pressed="false">Cockpit</button>
    <details class="pkm-bar__more"><summary aria-label="More driving controls">More</summary>
      <div class="pkm-bar__menu">
        <button type="button" data-act="lights" aria-pressed="false">Headlights</button>
        <button type="button" data-act="shift" aria-pressed="false">Shift to reverse</button>
        <button type="button" class="wide" data-act="reset">${resetLabel}</button>
        <div class="pkm-bar__keys">${KEYS_HTML}</div>
      </div></details>
    <label class="pkm-bar__sel"><span>View</span><select data-cam aria-label="Camera view">${Object.entries(CAMERA_NAMES).map(([k, v]) => option(k, v)).join('')}</select></label>
    ${places ? `<label class="pkm-bar__sel"><select data-go aria-label="Go to a place">${option('', 'Go to…')}${places.map((p) => option(p.id, p.label)).join('')}</select></label>` : ''}
    ${sound ? '<button type="button" data-act="sound" aria-pressed="false">Sound</button>' : ''}`;
  container.appendChild(el);
  const $ = (q) => el.querySelector(q), more = $('.pkm-bar__more'), camera = $('[data-cam]');
  let exteriorView = 'chase', pointerCamera = false;
  const back = () => ctrl.dom.focus({ preventScroll: true });
  const setCamera = (view) => { ctrl.cycleCamera(view); sync(); };
  const actions = {
    exit: () => onExit?.(),
    cockpit: () => { setCamera(ctrl.camMode === 'cabin' ? exteriorView : 'cabin'); more.open = false; back(); },
    sound: () => { sound.toggle(); sync(); },
    lights: () => ctrl.toggle('head'),
    shift: () => { ctrl.shiftDirection(); more.open = false; back(); },
    reset: () => { (onReset ?? (() => ctrl.recover()))(); more.open = false; back(); },
  };
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) actions[b.dataset.act](); });
  // Native selects can emit change on every arrow key. Keep keyboard and
  // assistive-tool users on the select, rather than sending their next key to the car.
  camera.addEventListener('pointerdown', () => { pointerCamera = true; });
  camera.addEventListener('keydown', () => { pointerCamera = false; });
  camera.addEventListener('blur', () => { pointerCamera = false; });
  camera.addEventListener('change', () => {
    setCamera(camera.value);
    if (pointerCamera) back();
  });
  $('[data-go]')?.addEventListener('change', (e) => { const id = e.target.value; e.target.value = ''; if (id) { onPlace(id); back(); } });
  addEventListener('pointerdown', (e) => { if (more.open && !more.contains(e.target)) more.open = false; });
  // Neither side of the trigger may be wide enough. Clamp to the actual
  // window and scroll within the menu when the screen is short.
  function placeMore() {
    if (!more.open) return;
    const anchor = more.getBoundingClientRect();
    const margin = 10, gap = 8, menuWidth = Math.min(300, innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(anchor.left, innerWidth - margin - menuWidth));
    const below = innerHeight - anchor.bottom - margin - gap, above = anchor.top - margin - gap;
    const up = below < Math.min(220, above);
    more.classList.toggle('up', up);
    more.style.setProperty('--pkm-menu-left', (left - anchor.left) + 'px');
    more.style.setProperty('--pkm-menu-height', Math.max(0, up ? above : below) + 'px');
  }
  more.addEventListener('toggle', placeMore);
  more.addEventListener('focusout', event => {
    if (event.relatedTarget && !more.contains(event.relatedTarget)) more.open = false;
  });
  addEventListener('resize', placeMore);
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && more.open) { e.stopPropagation(); more.open = false; $('summary').focus(); } });
  function sync() {
    const s = ctrl.vehicle.state, rev = !!ctrl.dyn.reverse;
    camera.value = ctrl.camMode;
    if (ctrl.camMode !== 'cabin') exteriorView = ctrl.camMode;
    $('[data-act="cockpit"]').setAttribute('aria-pressed', ctrl.camMode === 'cabin');
    $('[data-act="lights"]').setAttribute('aria-pressed', !!s.head);
    const shift = $('[data-act="shift"]'); shift.textContent = rev ? 'Shift to drive' : 'Shift to reverse'; shift.setAttribute('aria-pressed', rev);
    if (sound) { const b = $('[data-act="sound"]'); b.textContent = sound.muted() ? 'Sound off' : 'Sound on'; b.setAttribute('aria-pressed', !sound.muted()); }
  }
  return { el, sync, show(on) { el.hidden = !on; more.open = false; if (on) sync(); } };
}

// A short fade through near-black hides scene swaps and long jumps.
let veilEl;
export function veil(run) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve().then(run).catch((error) => console.error(error));
  if (!veilEl) { veilEl = document.createElement('div'); veilEl.className = 'pkm-veil'; veilEl.setAttribute('aria-hidden', 'true'); document.body.appendChild(veilEl); }
  void veilEl.offsetWidth; veilEl.classList.add('on');
  // `run` may return a promise (shaders compiling for the new scene); the veil lifts once it settles.
  return new Promise((resolve) => setTimeout(async () => {
    try { await run(); } catch (error) { console.error(error); }
    finally { requestAnimationFrame(() => requestAnimationFrame(() => { veilEl.classList.remove('on'); resolve(); })); }
  }, 230));
}

// Heading-up map for the centre screen. `world(g, px)` draws in world metres (x, z); px is one screen pixel in metres.
export function paintNavMap(g, w, h, d, { scale = 0.9, title = '', detail = '', world, labels = [] }) {
  const cx = w / 2, cy = h * 0.66, turn = Math.PI + d.yaw;
  const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#111614'); bg.addColorStop(1, '#0c100e');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.save();
  g.translate(cx, cy); g.rotate(turn); g.scale(scale, scale); g.translate(-d.x, -d.z);
  g.lineCap = 'round'; g.lineJoin = 'round';
  world(g, 1 / scale);
  g.restore();
  // labels stay upright: project their world point into the rotated frame
  const cos = Math.cos(turn), sin = Math.sin(turn);
  g.font = '600 17px Inter, Arial'; g.textAlign = 'center';
  for (const l of labels) {
    const dx = (l.x - d.x) * scale, dz = (l.z - d.z) * scale;
    const sx = cx + dx * cos - dz * sin, sy = cy + dx * sin + dz * cos;
    if (sx < 20 || sx > w - 20 || sy < 70 || sy > h - 14) continue;
    g.fillStyle = l.color || '#e9dcc3'; g.fillText(l.text, sx, sy);
  }
  // the car
  g.save(); g.translate(cx, cy);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, 38); glow.addColorStop(0, 'rgba(232,200,130,.35)'); glow.addColorStop(1, 'rgba(232,200,130,0)');
  g.fillStyle = glow; g.beginPath(); g.arc(0, 0, 38, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#f4d58f'; g.strokeStyle = '#0c100e'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, -17); g.lineTo(11, 11); g.lineTo(0, 5); g.lineTo(-11, 11); g.closePath(); g.fill(); g.stroke();
  g.restore();
  // header and compass
  const head = g.createLinearGradient(0, 0, 0, 74); head.addColorStop(0, 'rgba(10,13,12,.95)'); head.addColorStop(1, 'rgba(10,13,12,0)');
  g.fillStyle = head; g.fillRect(0, 0, w, 74);
  g.textAlign = 'left'; g.fillStyle = '#F2F0EA'; g.font = '700 25px Inter, Arial'; g.fillText(title, 26, 40);
  g.fillStyle = '#a7c38f'; g.font = '500 17px Inter, Arial'; g.fillText(detail, 26, 64);
  const nx = w - 40, ny = 38;
  g.strokeStyle = '#3a443d'; g.lineWidth = 2; g.beginPath(); g.arc(nx, ny, 18, 0, Math.PI * 2); g.stroke();
  g.save(); g.translate(nx, ny); g.rotate(turn); // world north (-z) through the same turn as the map
  g.fillStyle = '#d0654f'; g.beginPath(); g.moveTo(0, -15); g.lineTo(5, -3); g.lineTo(-5, -3); g.closePath(); g.fill();
  g.restore();
  g.fillStyle = '#9A948B'; g.font = '600 12px Inter, Arial'; g.textAlign = 'center'; g.fillText('N', nx, ny + 34);
}
