// Baked ambient occlusion for the procedural vehicles.
//
// The vehicles are generated in the browser, so there is no offline bake to ship. Instead the car
// is voxelised once (a few centimetres per cell) and short rays are traced from every vertex
// through the grid and against the ground plane. The result is stored per vertex as
// `pkmOcclusion`, which the shared look (assets/lookdev.js) applies to ambient and reflected light.
// It costs nothing per frame and works identically in both three.js engines.
//
// Wheels spin, so each wheel is baked in its own frame against itself only (rim barrel, spokes,
// tyre). The shadow under the arch is added in the shader from the tread's world normal.

const DIRS = (() => {
  // Cosine-weighted hemisphere directions around +z (golden-angle spiral, fixed pattern).
  const out = [], n = 12;
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, r = Math.sqrt(u), a = i * 2.399963;
    out.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]);
  }
  return out;
})();

function collect(THREE, node, frameInverse, skip) {
  const items = [], m = new THREE.Matrix4();
  node.traverse((o) => {
    if (!o.isMesh || (skip && skip(o))) return;
    const mat = o.material;
    if (Array.isArray(mat) || !(mat.isMeshStandardMaterial)) return;
    m.multiplyMatrices(frameInverse, o.matrixWorld);
    items.push({ mesh: o, matrix: m.clone(), occluder: !mat.transparent && mat.opacity > 0.9 });
  });
  return items;
}

// Generator too: a large mesh can take ~150 ms to voxelise, so it yields every few thousand samples.
function* voxelise(items, cell, pad) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const world = [];
  for (const it of items) {
    if (!it.occluder) continue;
    const g = it.mesh.geometry, p = g.attributes.position, e = it.matrix.elements, a = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      if ((i & 4095) === 4095) yield;
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      a[i * 3] = wx; a[i * 3 + 1] = wy; a[i * 3 + 2] = wz;
      if (wx < lo[0]) lo[0] = wx; if (wy < lo[1]) lo[1] = wy; if (wz < lo[2]) lo[2] = wz;
      if (wx > hi[0]) hi[0] = wx; if (wy > hi[1]) hi[1] = wy; if (wz > hi[2]) hi[2] = wz;
    }
    world.push({ a, index: g.index ? g.index.array : null, count: p.count });
  }
  for (let k = 0; k < 3; k++) { lo[k] -= pad; hi[k] += pad; }
  const nx = Math.ceil((hi[0] - lo[0]) / cell), ny = Math.ceil((hi[1] - lo[1]) / cell), nz = Math.ceil((hi[2] - lo[2]) / cell);
  const grid = new Uint8Array(nx * ny * nz);
  const mark = (x, y, z) => {
    const i = ((x - lo[0]) / cell) | 0, j = ((y - lo[1]) / cell) | 0, k = ((z - lo[2]) / cell) | 0;
    if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) grid[(k * ny + j) * nx + i] = 1;
  };
  const step = cell * 0.7;
  let work = 0;
  for (const { a, index, count } of world) {
    const tris = index ? index.length / 3 : count / 3;
    for (let t = 0; t < tris; t++) {
      if (work > 6000) { work = 0; yield; }
      const i0 = (index ? index[t * 3] : t * 3) * 3, i1 = (index ? index[t * 3 + 1] : t * 3 + 1) * 3, i2 = (index ? index[t * 3 + 2] : t * 3 + 2) * 3;
      const ax = a[i0], ay = a[i0 + 1], az = a[i0 + 2], bx = a[i1] - ax, by = a[i1 + 1] - ay, bz = a[i1 + 2] - az, cx = a[i2] - ax, cy = a[i2 + 1] - ay, cz = a[i2 + 2] - az;
      const len = Math.max(Math.hypot(bx, by, bz), Math.hypot(cx, cy, cz), Math.hypot(cx - bx, cy - by, cz - bz));
      const n = Math.min(400, Math.ceil(len / step));
      if (n <= 1) { mark(ax, ay, az); mark(ax + bx, ay + by, az + bz); mark(ax + cx, ay + cy, az + cz); work += 3; continue; }
      work += (n + 1) * (n + 2) / 2;
      for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
        const s = u / n, r = v / n;
        mark(ax + bx * s + cx * r, ay + by * s + cy * r, az + bz * s + cz * r);
      }
    }
  }
  return { grid, lo, nx, ny, nz, cell };
}

// Generator: yields every few hundred vertices so the caller can spread the work over idle frames.
function* bake(THREE, items, vox, { reach, ground, strength }, done, stats) {
  const { grid, lo, nx, ny, nz, cell } = vox;
  const nm = new THREE.Matrix3();
  for (const it of items) {
    const g = it.mesh.geometry;
    if (done.has(g)) continue; // shared geometry (tyres, rims, mirrors) is baked once, where it first appears
    done.add(g);
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, nrm = g.attributes.normal, e = it.matrix.elements;
    nm.getNormalMatrix(it.matrix); const q = nm.elements;
    const out = new Float32Array(p.count);
    const cache = new Map(), kq = 1 / (cell * 0.35); // vertices closer than a third of a cell share a result
    for (let i = 0; i < p.count; i++) {
      if ((i & 255) === 255) yield;
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const px = e[0] * x + e[4] * y + e[8] * z + e[12], py = e[1] * x + e[5] * y + e[9] * z + e[13], pz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const ax = nrm.getX(i), ay = nrm.getY(i), az = nrm.getZ(i);
      let wx = q[0] * ax + q[3] * ay + q[6] * az, wy = q[1] * ax + q[4] * ay + q[7] * az, wz = q[2] * ax + q[5] * ay + q[8] * az;
      const l = Math.hypot(wx, wy, wz) || 1; wx /= l; wy /= l; wz /= l;
      // Packed numeric key (48 bits, exact in a double): no string garbage for ~50k vertices.
      const key = (((((Math.round(px * kq) + 1024) * 2048 + Math.round(py * kq) + 1024) * 2048 + Math.round(pz * kq) + 1024) * 32
        + Math.round(wx * 8) + 8) * 32 + Math.round(wy * 8) + 8) * 32 + Math.round(wz * 8) + 8;
      const hit = cache.get(key);
      if (hit !== undefined) { out[i] = hit; continue; }
      stats.rays++;
      // tangent frame around the normal
      const tx0 = Math.abs(wx) < 0.9 ? 1 : 0, ty0 = tx0 ? 0 : 1;
      let tx = -wz * ty0, ty = wz * tx0, tz = wx * ty0 - wy * tx0;
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const bx = wy * tz - wz * ty, by = wz * tx - wx * tz, bz = wx * ty - wy * tx;
      const ox = px + wx * cell * 1.2, oy = py + wy * cell * 1.2, oz = pz + wz * cell * 1.2;
      let occ = 0;
      for (const d of DIRS) {
        const dx = tx * d[0] + bx * d[1] + wx * d[2], dy = ty * d[0] + by * d[1] + wy * d[2], dz = tz * d[0] + bz * d[1] + wz * d[2];
        let hitT = Infinity;
        if (ground !== null && dy < -1e-3) { const tg = (ground - oy) / dy; if (tg > 0 && tg < reach) hitT = tg * 1.6; } // the floor reflects some light back
        for (let t = cell * 0.6; t < Math.min(reach, hitT); t += cell * 0.9) {
          const ix = ((ox + dx * t - lo[0]) / cell) | 0, iy = ((oy + dy * t - lo[1]) / cell) | 0, iz = ((oz + dz * t - lo[2]) / cell) | 0;
          if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) break;
          if (grid[(iz * ny + iy) * nx + ix]) { hitT = t; break; }
        }
        if (hitT < reach) occ += 1 - hitT / reach;
      }
      const value = Math.min(0.92, (occ / DIRS.length) * strength);
      cache.set(key, value);
      out[i] = value;
    }
    g.setAttribute('pkmOcclusion', new THREE.BufferAttribute(out, 1));
  }
}

function* bakeSteps(THREE, vehicle, compact, stats) {
  const { root, wheels } = vehicle;
  // Capture every matrix before the first yield: the caller may move the car straight afterwards.
  root.updateMatrixWorld(true);
  const spins = new Set(wheels.map((w) => w.spin));
  const inWheel = (o) => { for (let p = o; p; p = p.parent) if (spins.has(p)) return true; return false; };
  const all = collect(THREE, root, new THREE.Matrix4());
  const perWheel = wheels.map((w) => collect(THREE, w.spin, new THREE.Matrix4().copy(w.spin.matrixWorld).invert()));
  for (const w of wheels) w.spin.traverse((o) => { if (o.isMesh && o.material.isMeshStandardMaterial && o.material.bumpMap) o.material.userData.pkmTyre = true; });
  const done = new Set();
  yield;
  // Wheels first (small, and the most visible occlusion), each in its own spinning frame. The four
  // wheels share geometry, so in practice only the first is traced.
  for (const wheelItems of perWheel) {
    const items = wheelItems.filter((it) => !done.has(it.mesh.geometry));
    if (!items.length) continue;
    stats.phase = 'wheel-vox';
    const wv = yield* voxelise(items, compact ? 0.02 : 0.014, 0.03);
    stats.phase = 'wheel-rays';
    yield* bake(THREE, items, wv, { reach: 0.22, ground: null, strength: 1.2 }, done, stats);
  }
  // Body, cabin and chassis, with the wheels standing in the grid as occluders at rest.
  stats.phase = 'body-vox';
  const vox = yield* voxelise(all, compact ? 0.06 : 0.05, 0.05);
  stats.phase = 'body-rays';
  yield* bake(THREE, all.filter((it) => !inWheel(it.mesh)), vox, { reach: compact ? 0.7 : 0.8, ground: 0, strength: 1.35 }, done, stats);
}

// Bakes wait for this before their first slice. A page that compiles shaders on start-up holds it
// until the compile is done, so the bake does not compete with the compile for the CPU.
let gate = Promise.resolve();
/** Hold every sliced bake (already captured or not) until `promise` settles. */
export function holdOcclusion(promise) { gate = Promise.resolve(promise).catch(() => {}); }

/**
 * Bake occlusion into every lit mesh of a vehicle built by buildVehicle, while the car is still at
 * rest at the origin with its doors shut (the matrices are captured on the first step).
 *
 * With `sliceMs` the work runs in slices of that many milliseconds between frames and the returned
 * promise resolves when it is done; meshes render without occlusion until their slice lands.
 * Without it the bake runs at once. Either way `vehicle.occlusionStats` gets the timings.
 */
export function bakeVehicleOcclusion(THREE, vehicle, { compact = false, sliceMs = 0 } = {}) {
  const stats = { rays: 0, cpuMs: 0, slices: 0, wallMs: 0, maxSliceMs: 0, maxStepMs: 0, maxStepAt: '', phase: 'capture' };
  vehicle.occlusionStats = stats;
  const t0 = performance.now();
  const steps = bakeSteps(THREE, vehicle, compact, stats);
  if (!sliceMs) {
    while (!steps.next().done);
    stats.cpuMs = stats.wallMs = performance.now() - t0;
    stats.slices = 1;
    return Promise.resolve(stats);
  }
  steps.next(); // captures the rest pose now, before the caller moves the car
  return new Promise((resolve) => {
    const run = () => {
      const s = performance.now();
      let finished = false;
      while (performance.now() - s < sliceMs) {
        const a = performance.now(), r = steps.next(), d = performance.now() - a;
        if (d > stats.maxStepMs) { stats.maxStepMs = d; stats.maxStepAt = stats.phase + '@' + stats.rays; }
        if (r.done) { finished = true; break; }
      }
      const spent = performance.now() - s;
      stats.cpuMs += spent; stats.slices++; stats.maxSliceMs = Math.max(stats.maxSliceMs, spent);
      if (finished) { stats.wallMs = performance.now() - t0; resolve(stats); }
      else setTimeout(run, 16);
    };
    const waitFor = gate;
    waitFor.then(() => setTimeout(run, 16));
  });
}
