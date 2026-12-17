import { pack } from '../../assets/scene-core.js';
import { installLook } from '../../assets/lookdev.js';
import { bakeVehicleOcclusion } from './occlusion.js';
// PKM Motors vehicle builder.
// Original designs: the PKM Volta (double-cab diesel pickup) and the
// PKM Regent (full-size luxury V8 SUV). Units are metres.
// Built only with three.js APIs that exist from r128 to current, so both
// Drive Studio (modern three) and Accra 3D (r128 global) can share it.
// Inner frame: +x forward, +y up, +z right. The returned root faces +z.

export const SPECS = {
  volta: {
    id: 'volta', brand: 'PKM Motors', name: 'Volta', trim: 'Double Cab 2.8D 4x4',
    tagline: 'Built for laterite, loads and long weekends.',
    chips: ['2.8L turbo-diesel', '150 kW · 500 Nm', '6-speed auto', 'Shift-on-the-fly 4WD'],
    width: 1.88, wheelbase: 3.08, front: 2.52, rear: -2.80, track: 1.58,
    tyreR: 0.392, tyreW: 0.27, archR: 0.49, archY: 0.42, sill: 0.47, belt: 1.18, roof: 1.84,
    mass: 2150, power: 150, torque: 500, idle: 780, redline: 4000, shiftUp: 3300, shiftDown: 1500,
    frontWeight: 0.56, cgHeight: 0.71, steeringLock: 0.60, driveFront: 0.38,
    springRate: 49, springDamping: 8, bodyRoll: 0.0078,
    gears: [4.71, 2.84, 1.79, 1.39, 1.0, 0.78], finalDrive: 3.73, top: 49,
    engine: 'diesel', horn: [404, 508],
    paints: [
      { name: 'Savanna Olive', hex: '#5d6449', metal: 0.35 },
      { name: 'Laterite Red', hex: '#7a2f22', metal: 0.45 },
      { name: 'Harmattan White', hex: '#e9e7e1', metal: 0.05 },
      { name: 'Graphite', hex: '#2f3236', metal: 0.6 },
      { name: 'Volta Blue', hex: '#1e3d5c', metal: 0.55 },
      { name: 'Kente Gold', hex: '#a9884a', metal: 0.7 },
    ],
  },
  regent: {
    id: 'regent', brand: 'PKM Motors', name: 'Regent', trim: 'Platinum V8 AWD',
    tagline: 'Quiet power for state visits and school runs.',
    chips: ['6.2L V8', '313 kW · 624 Nm', '10-speed auto', 'Air ride suspension'],
    width: 2.06, wheelbase: 3.07, front: 2.52, rear: -2.88, track: 1.74,
    tyreR: 0.405, tyreW: 0.285, archR: 0.475, archY: 0.43, sill: 0.44, belt: 1.25, roof: 1.93,
    mass: 2700, power: 313, torque: 624, idle: 620, redline: 6000, shiftUp: 5400, shiftDown: 2000,
    frontWeight: 0.53, cgHeight: 0.73, steeringLock: 0.55, driveFront: 0.46,
    springRate: 62, springDamping: 12, bodyRoll: 0.0064,
    gears: [4.7, 2.99, 2.15, 1.77, 1.52, 1.28, 1.0, 0.85, 0.69, 0.64], finalDrive: 3.23, top: 59,
    engine: 'v8', horn: [350, 440],
    paints: [
      { name: 'Obsidian Black', hex: '#0d0e10', metal: 0.4 },
      { name: 'Ridge Silver', hex: '#a7abae', metal: 0.85 },
      { name: 'Pearl White', hex: '#eeece6', metal: 0.15 },
      { name: 'Midnight Navy', hex: '#141e30', metal: 0.6 },
      { name: 'Cocoa Bronze', hex: '#4a3428', metal: 0.7 },
      { name: 'Jubilee Green', hex: '#1d3b2c', metal: 0.55 },
    ],
  },
};

const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function buildVehicle(THREE, id, opts = {}) {
  const compact = !!opts.compact;
  const S = SPECS[id];
  const modern = !!THREE.ColorManagement;
  const LS = modern || opts.physicalLights ? 1 : 0.06; // legacy (r128) light units
  const col = (h) => { const c = new THREE.Color(h); if (!modern) c.convertSRGBToLinear(); return c; };
  const srgb = (t) => { if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace; else t.encoding = THREE.sRGBEncoding; return t; };
  const canvas = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
  const isV8 = id === 'regent';
  const W = S.width, hw = W / 2, belt = S.belt, roof = S.roof;
  const fx = S.wheelbase / 2;

  // ---------- materials ----------
  const paint = new THREE.MeshPhysicalMaterial({ color: col(S.paints[0].hex), metalness: S.paints[0].metal, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.25 });
  // Metallic flake: tiny mirror-like flakes in the base coat tilt the normal cell by cell, so the paint
  // sparkles under light. The clear coat keeps its own unperturbed normal, as on a real car.
  // The effect fades out where flakes would be smaller than a pixel, so it never shimmers.
  const flake = { value: S.paints[0].metal > 0.5 ? 0.32 : 0.1 };
  paint.extensions = { derivatives: true };
  installLook(THREE).extend(paint, 'flake', (shader) => {
    shader.uniforms.uFlake = flake;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFlakePos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlakePos = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFlakePos;\nuniform float uFlake;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 fp = vFlakePos * 380.0;
        vec3 p3 = fract(floor(fp) * 0.1031); p3 += dot(p3, p3.zyx + 31.32);
        vec3 rnd = fract((p3.xxy + p3.yzz) * p3.zyx) * 2.0 - 1.0;
        float fade = 1.0 - smoothstep(0.4, 1.0, length(fwidth(fp)));
        normal = normalize(normal + rnd * uFlake * fade);
      }`);
  });
  const M = {
    paint,
    black: new THREE.MeshStandardMaterial({ color: col('#121314'), roughness: 0.55, metalness: 0.1 }),
    piano: new THREE.MeshPhysicalMaterial({ color: col('#050506'), roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
    trim: new THREE.MeshStandardMaterial({ color: col('#1b1c1d'), roughness: 0.85, metalness: 0 }),
    chrome: new THREE.MeshStandardMaterial({ color: col('#dfe3e6'), roughness: 0.06, metalness: 1, envMapIntensity: 1.6 }),
    satin: new THREE.MeshStandardMaterial({ color: col('#9ea3a6'), roughness: 0.32, metalness: 1 }),
    glass: new THREE.MeshPhysicalMaterial({ color: col('#243b43'), roughness: 0.092, metalness: 0.09, transparent: true, depthWrite: false, opacity: isV8 ? 0.78 : 0.67, envMapIntensity: 1.28, clearcoat: 0.54, clearcoatRoughness: 0.12 }),
    lens: new THREE.MeshPhysicalMaterial({ color: col('#405b69'), roughness: 0.095, metalness: 0.12, transparent: true, depthWrite: false, opacity: 0.27, clearcoat: 1 }),
    head: new THREE.MeshStandardMaterial({ color: col('#f4f7fb'), emissive: col('#ffffff'), emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.4 }),
    drl: new THREE.MeshStandardMaterial({ color: col('#ffffff'), emissive: col('#eef4ff'), emissiveIntensity: 2.2, roughness: 0.3 }),
    tail: new THREE.MeshStandardMaterial({ color: col('#5a0b0b'), emissive: col('#ff1a10'), emissiveIntensity: 0.55, roughness: 0.18, metalness: 0.2 }),
    amber: new THREE.MeshStandardMaterial({ color: col('#6b3d07'), emissive: col('#ff8a00'), emissiveIntensity: 0, roughness: 0.25 }),
    reverse: new THREE.MeshStandardMaterial({ color: col('#bfc4c8'), emissive: col('#ffffff'), emissiveIntensity: 0, roughness: 0.2 }),
    tyre: null, rim: null,
    interior: new THREE.MeshStandardMaterial({ color: col(isV8 ? '#3a2a20' : '#232425'), roughness: 0.78, envMapIntensity: 0.55 }), // soft-touch trim scatters, it does not mirror the room
    leather: new THREE.MeshStandardMaterial({ color: col(isV8 ? '#8b6a4f' : '#36383a'), roughness: 0.6, envMapIntensity: 0.7 }),
    aperture: new THREE.MeshStandardMaterial({ color: col('#141414'), roughness: 0.9 }),
    under: new THREE.MeshStandardMaterial({ color: col('#0b0b0b'), roughness: 0.95 }),
    disc: new THREE.MeshStandardMaterial({ color: col('#6d6f70'), roughness: 0.45, metalness: 0.9 }),
    caliper: new THREE.MeshStandardMaterial({ color: col(isV8 ? '#141414' : '#8f1d18'), roughness: 0.4, metalness: 0.3 }),
  };

  // tyre texture: tread blocks plus sidewall lettering
  const tread = canvas(2048, 256, (g, w, h) => {
    g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, w, h);
    const n = 72;
    for (let i = 0; i < n; i++) {
      const x = (i / n) * w;
      g.fillStyle = '#2a2a2a';
      g.fillRect(x + 4, h * 0.36, w / n * 0.42, h * 0.11);
      g.fillRect(x + (w / n) * 0.45, h * 0.49, w / n * 0.42, h * 0.11);
      if (!isV8) { g.fillRect(x + 2, h * 0.30, w / n * 0.2, h * 0.38); }
    }
  });
  const sideTex = canvas(2048, 256, (g, w, h) => {
    g.fillStyle = '#313238'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#19191b';
    for (const v of [0.02, 0.25, 0.33, 0.47, 0.53, 0.67, 0.75, 0.98]) g.fillRect(0, h * v - 2, w, 4);
    for (let i = 0; i < 72; i++) {
      const x = w * i / 72;
      g.beginPath(); g.moveTo(x, h * 0.26); g.lineTo(x + 8, h * 0.48); g.lineTo(x, h * 0.74);
      g.strokeStyle = '#17191b'; g.lineWidth = 5; g.stroke();
    }
    g.fillStyle = '#585a5d';
    g.font = '700 34px Inter, Arial, sans-serif'; g.textBaseline = 'middle';
    const label = isV8 ? 'PKM GRAND TOURING  ·  285/45 R22  ·  ' : 'PKM TERRA A/T  ·  265/65 R17  ·  ';
    for (let k = 0; k < 2; k++) g.fillText(label, k * w / 2 + 40, h * 0.15);
    g.translate(w, h); g.rotate(Math.PI);
    for (let k = 0; k < 2; k++) g.fillText(label, k * w / 2 + 40, h * 0.15);
  });
  const treadTex = new THREE.CanvasTexture(tread); treadTex.wrapS = THREE.RepeatWrapping;
  const sideMap = srgb(new THREE.CanvasTexture(sideTex)); sideMap.wrapS = THREE.RepeatWrapping;
  for (const m of [M.interior, M.leather, M.aperture]) m.userData.pkmIndoor = true; // no rain or puddles in the cabin
  M.glass.userData.pkmGlass = true; // Fresnel opacity in the shared look: clear head-on, a mirror at grazing angles
  M.tyre = new THREE.MeshStandardMaterial({ color: col('#f1efec'), roughness: 0.79, bumpMap: treadTex, bumpScale: 0.007, map: sideMap });
  M.tyre.userData.pkmTyre = true;
  // Tail lamps: bright light guides and LED cells behind a smoked lens, instead of a flat red block.
  const tailTex = srgb(new THREE.CanvasTexture(canvas(128, 256, (g, w, h) => {
    g.fillStyle = '#300605'; g.fillRect(0, 0, w, h);
    for (let y = 12; y < h; y += 36) {
      const gr = g.createLinearGradient(0, y, 0, y + 12); gr.addColorStop(0, '#ff5a40'); gr.addColorStop(0.5, '#ffd6c8'); gr.addColorStop(1, '#ff3420');
      g.fillStyle = gr; g.fillRect(10, y, w - 20, 11);
    }
    g.fillStyle = 'rgba(0,0,0,.4)'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 2, h);
  })));
  Object.assign(M.tail, { map: tailTex, emissiveMap: tailTex }); M.tail.color = col('#c8c8c8');
  M.rim = new THREE.MeshPhysicalMaterial({ color: col(isV8 ? '#c1c7ca' : '#888d90'), metalness: 0.74, roughness: isV8 ? 0.22 : 0.30, clearcoat: 0.44, envMapIntensity: 1.45 });

  // emblem
  const emblemTex = srgb(new THREE.CanvasTexture(canvas(256, 256, (g, w) => {
    const r = w / 2;
    const gr = g.createLinearGradient(0, 0, w, w); gr.addColorStop(0, '#f3f3f3'); gr.addColorStop(0.5, '#9b9b9b'); gr.addColorStop(1, '#e8e8e8');
    g.fillStyle = gr; g.beginPath(); g.arc(r, r, r - 4, 0, 7); g.fill();
    g.fillStyle = '#121212'; g.beginPath(); g.arc(r, r, r - 22, 0, 7); g.fill();
    g.fillStyle = '#d9c7a3'; g.font = '800 82px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('PKM', r, r + 4);
  })));
  M.emblem = new THREE.MeshStandardMaterial({ map: emblemTex, metalness: 0.25, roughness: 0.32, envMapIntensity: 1.45 });

  const root = new THREE.Group(); root.name = 'PKM ' + S.name;
  const car = new THREE.Group(); car.rotation.y = -Math.PI / 2; root.add(car); // inner frame -> +z forward
  const body = new THREE.Group(); car.add(body); // sprung mass (pitch / roll / heave)
  const clickable = [];

  const add = (geo, mat, parent = body, cast = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m; };
  const boxAt = (w, h, d, x, y, z, mat, parent = body) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, parent); m.position.set(x, y, z); return m; };
  const rbox = (w, h, d, r, mat, parent = body) => { // rounded box via extrude
    const s = new THREE.Shape(); const x = -w / 2, y = -h / 2; r = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3);
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    const b = Math.min(r, d / 2 - 1e-3) * 0.9;
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(1e-3, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: compact ? 1 : 2, curveSegments: compact ? 3 : 5 });
    g.translate(0, 0, -(d - 2 * b) / 2);
    return add(g, mat, parent);
  };

  // Indexed lofts preserve the direction of the highlight on stamped sheet metal and glazing.
  // A regular grid avoids triangulating two dozen skinny triangles into a shared corner normal.
  function loft(cols, rows, point, flip = false) {
    const xyz = [], indices = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      xyz.push(...point(i / cols, j / rows));
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
      if (flip) indices.push(a, c, b, b, c, d); else indices.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    g.setIndex(indices); g.computeVertexNormals();
    return g;
  }

  // weld coincident vertices so deformed extrusions shade smoothly
  function weld(g0) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const pos = g.attributes.position, n = pos.count;
    const groups = new Map(), keys = new Array(n);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const faceN = [], directions = [];
    for (let f = 0; f < n / 3; f++) {
      a.fromBufferAttribute(pos, f * 3); b.fromBufferAttribute(pos, f * 3 + 1); c.fromBufferAttribute(pos, f * 3 + 2);
      const normal = c.sub(b).cross(a.sub(b)).clone();
      faceN.push(normal); directions.push(normal.clone().normalize());
    }
    for (let i = 0; i < n; i++) {
      const k = Math.round(pos.getX(i) * 2e3) + '_' + Math.round(pos.getY(i) * 2e3) + '_' + Math.round(pos.getZ(i) * 2e3);
      keys[i] = k; let arr = groups.get(k); if (!arr) groups.set(k, arr = []); arr.push(i);
    }
    const nrm = new Float32Array(n * 3), cos = Math.cos(0.62), t = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const u = directions[(i / 3) | 0]; t.set(0, 0, 0);
      for (const j of groups.get(keys[i])) { const fj = faceN[(j / 3) | 0]; if (u.dot(directions[(j / 3) | 0]) > cos) t.add(fj); }
      t.normalize(); nrm[i * 3] = t.x; nrm[i * 3 + 1] = t.y; nrm[i * 3 + 2] = t.z;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    return g;
  }
  // half-width of the body at (x, y): plan-view rounding at the ends and tumblehome
  const xF = S.front, xR = S.rear;
  function halfW(x, y, glass) {
    let s = 1;
    s -= 0.11 * sstep(xF - 0.55, xF, x) ** 1.4;
    s -= 0.06 * sstep(xR + 0.45, xR, x) ** 1.4;
    if (glass) s -= 0.15 * Math.max(0, Math.min(1, (y - belt) / (roof - belt)));
    else { s -= 0.035 * sstep(belt - 0.3, belt, y); s -= 0.03 * sstep(0.7, S.sill, y); }
    return hw * s;
  }
  function resample(shape, segs) {
    const pts = shape.getPoints(segs), out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]; out.push(a);
      const d = a.distanceTo(b), n = Math.floor(d / 0.1);
      for (let k = 1; k < n; k++) out.push(a.clone().lerp(b, k / n));
    }
    if (out.length > 1 && out[0].distanceTo(out[out.length - 1]) < 1e-4) out.pop();
    return new THREE.Shape(out);
  }
  function refine(g, maxLen, iters) {
    let pos = Array.from((g.index ? g.toNonIndexed() : g).attributes.position.array);
    for (let it = 0; it < iters; it++) {
      const out = [];
      const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let changed = false;
      for (let f = 0; f < pos.length / 9; f++) {
        const A = P(f * 3), B = P(f * 3 + 1), C = P(f * 3 + 2);
        const sab = len(A, B) > maxLen, sbc = len(B, C) > maxLen, sca = len(C, A) > maxLen;
        const tri = (x, y, z) => out.push(...x, ...y, ...z);
        const n = sab + sbc + sca; if (n) changed = true;
        if (n === 0) tri(A, B, C);
        else if (n === 3) { const ab = mid(A, B), bc = mid(B, C), ca = mid(C, A); tri(A, ab, ca); tri(ab, B, bc); tri(ca, bc, C); tri(ab, bc, ca); }
        else if (n === 1) { if (sab) { const m = mid(A, B); tri(A, m, C); tri(m, B, C); } else if (sbc) { const m = mid(B, C); tri(A, B, m); tri(A, m, C); } else { const m = mid(C, A); tri(A, B, m); tri(m, B, C); } }
        else { // two edges split
          if (!sab) { const bc = mid(B, C), ca = mid(C, A); tri(A, B, bc); tri(A, bc, ca); tri(ca, bc, C); }
          else if (!sbc) { const ab = mid(A, B), ca = mid(C, A); tri(A, ab, ca); tri(ab, B, C); tri(ab, C, ca); }
          else { const ab = mid(A, B), bc = mid(B, C); tri(A, ab, C); tri(ab, bc, C); tri(ab, B, bc); }
        }
      }
      pos = out; if (!changed) break;
    }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return ng;
  }
  function extrudeProfile(shape0, width, glass, segs = 28) {
    const bev = glass ? 0.05 : 0.075;
    const shape = resample(shape0, compact ? Math.ceil(segs * 0.65) : segs);
    const g0 = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bev, steps: 1, bevelEnabled: true, bevelThickness: bev, bevelSize: bev * 0.85, bevelOffset: -bev * 0.85, bevelSegments: compact ? 3 : 4, curveSegments: segs });
    const g = refine(g0, compact ? 0.34 : 0.23, 5);
    const p = g.attributes.position, half = width / 2, k = width / W;
    const cap = new Int8Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i) - (width - 2 * bev) / 2;
      if (Math.abs(Math.abs(z) - half) < 1e-4) cap[i] = Math.sign(z);
      p.setZ(i, (z / half) * halfW(x, y, glass) * k);
    }
    const out = weld(g), nn = out.attributes.normal, e = 0.01, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) if (cap[i]) {
      const x = p.getX(i), y = p.getY(i);
      const dx = (halfW(x + e, y, glass) - halfW(x - e, y, glass)) / (2 * e) * k;
      const dy = (halfW(x, y + e, glass) - halfW(x, y - e, glass)) / (2 * e) * k;
      v.set(-dx, -dy, cap[i]).normalize(); nn.setXYZ(i, v.x, v.y, v.z);
    }
    // The shell carries no UVs. Share exact position/normal pairs only
    // after assigning cap normals, preserving every crease and silhouette.
    const ids = new Map(), xyz = [], normals = [], indices = [];
    for (let i = 0; i < p.count; i++) {
      const key = p.getX(i) + ',' + p.getY(i) + ',' + p.getZ(i) + ',' + nn.getX(i) + ',' + nn.getY(i) + ',' + nn.getZ(i);
      let index = ids.get(key);
      if (index === undefined) {
        index = ids.size;
        ids.set(key, index);
        xyz.push(p.getX(i), p.getY(i), p.getZ(i));
        normals.push(nn.getX(i), nn.getY(i), nn.getZ(i));
      }
      indices.push(index);
    }
    const shell = new THREE.BufferGeometry();
    shell.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    shell.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    shell.setIndex(indices);
    return shell;
  }

  // ---------- lower body (tub) ----------
  const arch = (s, cx, dir) => { // dir: +1 travelling forward along the bottom
    const r = S.archR, cy = S.archY;
    const a = Math.asin(Math.min(1, (S.sill - cy) / r));
    if (dir > 0) s.absarc(cx, cy, r, Math.PI - a, a, true);
    else s.absarc(cx, cy, r, a, Math.PI - a, false);
  };
  const tubShape = (x0, x1, top, withFront, withRear, frontArch, rearArch) => {
    const s = new THREE.Shape();
    const sill = S.sill;
    if (withRear) { s.moveTo(x0 + 0.08, sill - 0.02); }
    else s.moveTo(x0, sill);
    if (rearArch) { s.lineTo(-fx - S.archR - 0.01, sill); arch(s, -fx, 1); }
    if (frontArch) { s.lineTo(fx - S.archR - 0.01, sill); arch(s, fx, 1); }
    if (withFront) {
      s.lineTo(x1 - 0.1, sill - 0.04);
      s.quadraticCurveTo(x1 + 0.005, sill - 0.02, x1 + 0.01, sill + 0.14);
      top.front(s);
    } else s.lineTo(x1, sill), s.lineTo(x1, top.h1);
    top.top(s);
    if (withRear) { s.lineTo(x0 + 0.005, top.h0 - 0.06); s.quadraticCurveTo(x0 - 0.01, (top.h0 + sill) / 2, x0 + 0.01, sill + 0.12); s.quadraticCurveTo(x0, sill - 0.02, x0 + 0.08, sill - 0.02); }
    else s.lineTo(x0, sill);
    return s;
  };

  const hoodFront = isV8 ? 1.16 : 1.06;
  const cowlX = isV8 ? 0.92 : 0.96;
  const frontTop = {
    front: (s) => {
      s.lineTo(xF + 0.02, isV8 ? 0.96 : 0.86);
      s.quadraticCurveTo(xF + 0.02, hoodFront + 0.02, xF - 0.08, hoodFront);
    },
  };
  let cabRearX;
  if (!isV8) {
    cabRearX = -1.32;
    frontTop.h0 = belt; frontTop.h1 = belt;
    frontTop.top = (s) => { s.quadraticCurveTo(cowlX + 0.6, belt + 0.03, cowlX, belt); s.lineTo(cabRearX, belt); };
    const cab = new THREE.Shape();
    // cab + front clip
    // The axle sits close to the cab/bed joint. Split the wheel cut-out at
    // each end of that joint; a full arc on the bed alone folds back on itself.
    const cutAngle = x => Math.acos((x + fx) / S.archR);
    const sillAngle = Math.asin((S.sill - S.archY) / S.archR);
    const cabBase = S.archY + S.archR * Math.sin(cutAngle(cabRearX));
    cab.moveTo(cabRearX, cabBase);
    cab.absarc(-fx, S.archY, S.archR, cutAngle(cabRearX), sillAngle, true);
    cab.lineTo(fx - S.archR - 0.01, S.sill); arch(cab, fx, 1);
    cab.lineTo(xF - 0.1, S.sill - 0.04);
    cab.quadraticCurveTo(xF + 0.005, S.sill - 0.02, xF + 0.01, S.sill + 0.14);
    frontTop.front(cab);
    cab.lineTo(cowlX, belt);
    cab.lineTo(cabRearX, belt); cab.lineTo(cabRearX, cabBase);
    add(extrudeProfile(cab, W, false), paint);
    // bed lower + rear arch
    const bedFloor = 0.986, bx0 = xR, bx1 = cabRearX - 0.03;
    const bed = new THREE.Shape();
    bed.moveTo(bx0 + 0.06, S.sill);
    bed.lineTo(-fx - S.archR - 0.01, S.sill);
    bed.absarc(-fx, S.archY, S.archR, Math.PI - sillAngle, cutAngle(bx1), true);
    bed.lineTo(bx1, bedFloor); bed.lineTo(bx0 + 0.02, bedFloor);
    bed.quadraticCurveTo(bx0, bedFloor, bx0, bedFloor - 0.05); bed.lineTo(bx0, S.sill + 0.06); bed.quadraticCurveTo(bx0, S.sill, bx0 + 0.06, S.sill);
    add(extrudeProfile(bed, W, false), paint);
    // bed walls
    for (const side of [-1, 1]) {
      const sh = new THREE.Shape();
      sh.moveTo(bx0 + 0.03, bedFloor - 0.02); sh.lineTo(bx1, bedFloor - 0.02); sh.lineTo(bx1, belt); sh.lineTo(bx0 + 0.03, belt - 0.01);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelOffset: -0.015, bevelSegments: 2 });
      const m = add(g, paint); m.position.z = side > 0 ? halfW(-2, 1.0) - 0.065 : -halfW(-2, 1.0) + 0.015;
      boxAt(bx1 - bx0 - 0.05, 0.035, 0.09, (bx0 + bx1) / 2, belt + 0.01, side * (halfW(-2, 1.0) - 0.04), M.black); // bed rail cap
    }
    boxAt(0.06, belt - bedFloor, W - 0.16, bx1 - 0.02, (belt + bedFloor) / 2, 0, paint); // front bed wall
    boxAt(bx1 - bx0 - 0.1, 0.012, W - 0.2, (bx0 + bx1) / 2, bedFloor + 0.006, 0, M.trim); // liner
    for (let i = 0; i < 6; i++) boxAt(bx1 - bx0 - 0.12, 0.02, 0.05, (bx0 + bx1) / 2, bedFloor + 0.02, -0.65 + i * 0.26, M.trim);
    // sports bar
    for (const side of [-1, 1]) {
      const t = add(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 12), M.black); t.position.set(bx1 - 0.12, belt + 0.2, side * (hw - 0.14));
    }
    const bar = add(new THREE.CylinderGeometry(0.035, 0.035, W - 0.28, 12), M.black); bar.rotation.x = Math.PI / 2; bar.position.set(bx1 - 0.12, belt + 0.41, 0);
    // fender flares
    for (const cx of [fx, -fx]) for (const side of [-1, 1]) {
      const sh = new THREE.Shape(); const r0 = S.archR + 0.005, r1 = S.archR + 0.075;
      sh.absarc(0, 0, r1, Math.PI + 0.12, -0.12, true); sh.absarc(0, 0, r0, -0.12, Math.PI + 0.12, false);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelOffset: -0.012, bevelSegments: 2, curveSegments: 24 });
      const m = add(g, M.trim); m.position.set(cx, S.archY, side > 0 ? halfW(cx, 0.8) - 0.03 : -halfW(cx, 0.8) - 0.03);
    }
  } else {
    cabRearX = xR;
    const sh = new THREE.Shape();
    sh.moveTo(xR + 0.08, S.sill - 0.02);
    sh.lineTo(-fx - S.archR - 0.01, S.sill); arch(sh, -fx, 1);
    sh.lineTo(fx - S.archR - 0.01, S.sill); arch(sh, fx, 1);
    sh.lineTo(xF - 0.1, S.sill - 0.04);
    sh.quadraticCurveTo(xF + 0.005, S.sill - 0.02, xF + 0.01, S.sill + 0.14);
    frontTop.front(sh);
    sh.lineTo(cowlX, belt);
    sh.lineTo(xR + 0.04, belt - 0.01);
    sh.quadraticCurveTo(xR - 0.01, belt - 0.03, xR - 0.005, belt - 0.12);
    sh.lineTo(xR - 0.01, S.sill + 0.12); sh.quadraticCurveTo(xR, S.sill - 0.02, xR + 0.08, S.sill - 0.02);
    add(extrudeProfile(sh, W, false), paint);
  }

  // ---------- greenhouse ----------
  const wsTopX = isV8 ? 0.06 : 0.16, roofRearX = isV8 ? xR + 0.2 : cabRearX + 0.12, ghRearBase = isV8 ? xR + 0.04 : cabRearX + 0.02;
  const ghW = W - 0.06;
  const ghHalf = (x, y) => halfW(x, y, true) * (ghW / W) + 0.004;
  const glazing = [];
  // Retain the same curved glass and the same window seams from the seat.
  // A single low-opacity back face keeps markings and traffic signals legible.
  const clearGlass = new THREE.MeshBasicMaterial({
    color: col('#b2d4de'), side: THREE.BackSide, transparent: true, opacity: 0.042, depthWrite: false,
  });
  function windowPane(geo, parent = body) {
    const pane = add(geo, M.glass, parent, false);
    glazing.push(pane);
    return pane;
  }
  // The laminated windscreen bows in both directions. Its attachments sample
  // the identical surface, so the wipers follow the curvature without floating.
  const windscreen = (u, v) => {
    const a = 1 - u * 2, y = belt + v * (roof - belt - 0.05);
    const x = cowlX - 0.02 + (wsTopX - cowlX + 0.01) * v;
    return [x + 0.059 * (1 - a * a) + 0.042 * v * (1 - v), y, a * (ghHalf(x, y) - 0.01)];
  };
  const frontGlass = windowPane(loft(20, 9, windscreen));
  frontGlass.name = 'windscreen';
  if (!isV8) windowPane(loft(8, 3, (u, v) => {
    const y = belt + v * (roof - belt - 0.075);
    return [ghRearBase + 0.06 * v, y, (u * 2 - 1) * ghHalf(ghRearBase, y)];
  }));
  // painted roof skin
  const rf = new THREE.Shape();
  rf.moveTo(wsTopX - 0.05, roof - 0.05);
  rf.quadraticCurveTo(wsTopX - 0.18, roof + 0.012, wsTopX - 0.4, roof + 0.008);
  rf.lineTo(roofRearX + 0.25, roof + 0.003);
  rf.quadraticCurveTo(roofRearX + 0.005, roof - 0.004, roofRearX - (isV8 ? 0.09 : 0.05), roof - 0.08);
  rf.lineTo(roofRearX - (isV8 ? 0.06 : 0.02), roof - 0.1);
  rf.lineTo(wsTopX - 0.05, roof - 0.1);
  add(extrudeProfile(rf, ghW + 0.012, true, 16), paint);

  // pillars and window graphics (piano black bands)
  const band = (x0, y0, x1, y1, t, mat, side) => {
    const a = new THREE.Vector3(x0, y0, side * ghHalf(x0, y0)), b = new THREE.Vector3(x1, y1, side * ghHalf(x1, y1));
    const len = a.distanceTo(b);
    const m = add(new THREE.BoxGeometry(len, t, 0.036), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize());
    return m;
  };
  const doorCut = isV8 ? [0.98, -0.25, -1.5] : [0.98, -0.2, cabRearX];
  for (const side of [-1, 1]) {
    // A pillar
    band(cowlX - 0.03, belt + 0.006, wsTopX - 0.062, roof - 0.071, 0.07, paint, side);
    // B pillar
    band(doorCut[1] + 0.02, belt + 0.02, doorCut[1] - 0.04, roof - 0.06, 0.09, M.piano, side);
    if (isV8) { band(doorCut[2], belt + 0.02, doorCut[2] - 0.05, roof - 0.06, 0.12, M.piano, side); band(xR + 0.3, belt + 0.02, roofRearX + 0.05, roof - 0.06, 0.22, paint, side); }
    else band(cabRearX + 0.07, belt + 0.02, roofRearX - 0.02, roof - 0.07, 0.12, paint, side);
    if (isV8) windowPane(loft(5, 5, (u, v) => {
      const y = belt + v * (roof - belt - 0.07);
      const x0 = ghRearBase + 0.12 * v;
      const x = x0 + u * (doorCut[2] - 0.05 * v - x0);
      return [x, y, side * (ghHalf(x, y) - 0.006)];
    }, side < 0));
    // belt seal
    if (isV8) boxAt(doorCut[2] - ghRearBase, 0.03, 0.02, (doorCut[2] + ghRearBase) / 2, belt + 0.008, side * (ghHalf(0, belt + 0.01) + 0.012), M.chrome);
    // DLO chrome surround for the SUV
    if (isV8) band(wsTopX - 0.45, roof - 0.085, xR + 0.45, roof - 0.095, 0.022, M.chrome, side);
  }
  // Parked blades run along the bottom of the glass, just above its surface.
  for (const [from, to] of [[0.08, 0.46], [0.52, 0.90]]) {
    const blades = [0.010, 0.018].map((o, i) => loft(10, 1, (u, v) => {
      const p = windscreen(from + (to - from) * u, 0.036 + 0.031 * u + v * 0.022);
      p[0] += o; return p;
    }, i === 0));
    const tip = new THREE.Vector3(...windscreen((from + to) / 2, 0.057));
    tip.x += 0.023;
    const base = new THREE.Vector3(...windscreen(to - 0.02, 0));
    base.x += 0.036; base.y -= 0.01;
    const arm = new THREE.Vector3().subVectors(tip, base);
    const brace = new THREE.BoxGeometry(arm.length(), 0.013, 0.013)
      .applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), arm.normalize())))
      .translate((base.x + tip.x) / 2, (base.y + tip.y) / 2, (base.z + tip.z) / 2);
    const m = add(pack(THREE, [...blades, brace]), M.black, body, false);
    m.name = 'wiper';
  }

  // ---------- doors, hood, tailgate (opening panels) ----------
  const panels = {};
  function sidePanel(name, x0, x1, side, front) {
    const pivot = new THREE.Group(), w = x1 - x0;
    const zs = side * (halfW((x0 + x1) / 2, 0.85) + 0.002);
    pivot.position.set(x1, 0, zs);
    body.add(pivot);
    const y0 = S.sill + 0.035, y1 = belt - 0.014;
    const bottom = x => {
      const dx = Math.abs(x) - fx, r = S.archR + (isV8 ? 0.029 : 0.08);
      return Math.max(y0, S.archY + Math.sqrt(Math.max(0, r * r - dx * dx)) + 0.008);
    };
    const shellPoint = (u, v) => {
      const x = -w + u * w, base = bottom(x + x1), y = base + (y1 - base) * v;
      const r = (y - y0) / (y1 - y0);
      const edge = Math.min(u * w, (1 - u) * w, y - base, y1 - y);
      const line = 0.015 * Math.exp(-((r - 0.78 + (x + x1) * 0.019) ** 2) / 0.004);
      const crown = 0.022 * Math.sin(r * Math.PI) * (0.78 + 0.22 * Math.sin(u * Math.PI));
      return [x, y, side * (0.006 + crown + line + 0.011 * sstep(0, 0.04, edge))];
    };
    const out = loft(compact ? 12 : 22, compact ? 18 : 26, shellPoint, side < 0);
    const innerPoint = (u, v) => {
      const x = -w + u * w, base = bottom(x + x1);
      return [x, base + (y1 - base) * v, -side * 0.043];
    };
    const inside = loft(12, 1, innerPoint, side > 0);
    // Fold the edges inward. Unlike the previous solid slab, the lining clears the rear tyre.
    const edges = [inside];
    for (const along of [true, false]) for (const end of [0, 1]) {
      const g = loft(along ? 12 : 18, 1, (u, v) =>
        (v ? innerPoint : shellPoint)(along ? u : end, along ? end : u), (along === Boolean(end)) !== (side < 0));
      edges.push(g);
    }
    add(pack(THREE, edges), M.interior, pivot);
    const outer = add(out, paint, pivot);
    const glass = windowPane(loft(8, 7, (u, v) => {
      const y = belt + 0.003 + v * (roof - belt - 0.071);
      const left = x0 + (front || isV8 ? -0.044 : 0.092) * v;
      const right = front ? cowlX - 0.025 + (wsTopX - cowlX - 0.005) * v : x1 - 0.044 * v;
      const x = left + (right - left) * u;
      return [x - x1, y, side * (ghHalf(x, y) - 0.006 + 0.038 * v * (1 - v) * Math.sin(u * Math.PI)) - zs];
    }, side < 0), pivot);
    boxAt(w - 0.002, 0.027, 0.037, -w / 2, belt, side * -0.016, isV8 ? M.chrome : M.black, pivot);
    const x = -w + 0.20;
    const pocket = rbox(0.21, 0.048, 0.015, 0.019, M.trim, pivot);
    pocket.position.set(x, y1 - 0.119, side * 0.047);
    const handle = rbox(0.178, 0.027, 0.032, 0.012, isV8 ? M.chrome : M.satin, pivot);
    handle.position.set(x, y1 - 0.114, side * 0.063);
    // A dark reveal is visible when the door opens. The glass and grab handle are clickable too.
    add(loft(12, 1, (u, v) => {
      const x = x0 + 0.004 + u * (w - 0.008), base = bottom(x);
      return [x, base + v * (y1 - base), zs];
    }, side < 0), M.aperture, body, false);
    pivot.userData = { axis: 'y', open: 0, target: 0, max: side * 1.12 };
    for (const part of [outer, glass, handle, pocket]) part.userData.panel = name;
    clickable.push(outer, glass, handle);
    panels[name] = pivot;
  }
  for (const side of [-1, 1]) {
    const suffix = side < 0 ? 'Left' : 'Right';
    sidePanel('front' + suffix, doorCut[1] + 0.005, doorCut[0], side, true);
    sidePanel('rear' + suffix, doorCut[2] + 0.015, doorCut[1] - 0.005, side, false);
  }

  // hood
  {
    const pivot = new THREE.Group(); pivot.position.set(cowlX - 0.02, belt + 0.004, 0); body.add(pivot);
    const L = xF - 0.12 - cowlX;
    const slope = Math.atan2(hoodFront - belt, L);
    // A continuous pressed bonnet: the centre crown fades into two tapered character lines.
    // It replaces the rectangular power-dome applique and its visible gap above the fenders.
    const hz = halfW(cowlX + L / 2, belt) - 0.055;
    const skin = loft(compact ? 14 : 22, compact ? 26 : 40, (u, v) => {
      const z = 2 * v - 1, a = Math.abs(z);
      const crown = (1 - z * z) * (0.025 + 0.029 * Math.sin(u * Math.PI));
      const ridge = Math.exp(-((a - 0.64 + u * 0.14) ** 2) / 0.009) * Math.sin(u * Math.PI) * 0.021;
      const gap = 0.008 * Math.sin(v * Math.PI) * Math.sin(u * Math.PI);
      return [u * (L + 0.05 * (1 - a * a)), 0.012 + crown + ridge + gap - 0.012 * sstep(0.91, 1, u), z * (hz - u * 0.063)];
    }, true);
    const hood = add(skin, paint, pivot); hood.rotation.z = slope;
    for (const side of [-1, 1]) {
      const edge = loft(20, 1, (u, v) => [
        u * L, v ? 0.012 - 0.012 * sstep(0.91, 1, u) : -0.014, side * (hz - u * 0.063)
      ], side < 0);
      add(edge, M.aperture, pivot).rotation.z = slope;
    }
    const liner = boxAt(L * 0.94, 0.01, 2 * hz - 0.16, L * 0.49, Math.sin(slope) * L * 0.49 + 0.002, 0, M.under, pivot);
    liner.rotation.z = slope;
    pivot.userData = { axis: 'z', open: 0, target: 0, max: 0.9 };
    hood.userData.panel = 'hood'; liner.userData.panel = 'hood'; clickable.push(hood, liner);
    panels.hood = pivot;
    // engine bay
    boxAt(L - 0.2, 0.2, W - 0.5, cowlX + L / 2, Math.min(belt, hoodFront) - 0.16, 0, M.under);
    const eng = rbox(0.6, 0.18, 0.7, 0.04, M.satin); eng.position.set(cowlX + L * 0.55, belt - 0.16, 0);
    const cover = rbox(0.48, 0.05, 0.56, 0.03, M.piano); cover.position.set(cowlX + L * 0.55, belt - 0.07, 0);
  }
  // tailgate / liftgate
  if (!isV8) {
    const pivot = new THREE.Group(); pivot.position.set(xR + 0.02, 0.96, 0); body.add(pivot);
    const tg = rbox(0.06, belt - 0.96, W - 0.08, 0.02, paint, pivot); tg.position.set(0, (belt - 0.96) / 2, 0);
    const handle = boxAt(0.03, 0.04, 0.24, -0.03, belt - 0.96 - 0.08, 0, M.black, pivot);
    const word = wordPlate('VOLTA', 0.6, 0.09); word.position.set(-0.032, 0.11, 0); word.rotation.y = -Math.PI / 2; pivot.add(word);
    pivot.userData = { axis: 'z', open: 0, target: 0, max: Math.PI / 2 };
    tg.userData.panel = 'tailgate'; clickable.push(tg);
    panels.tailgate = pivot;
  } else {
    const pivot = new THREE.Group(); pivot.position.set(roofRearX - 0.05, roof - 0.07, 0); body.add(pivot);
    const h = roof - 0.07 - 0.58;
    const lg = rbox(0.07, h, W - 0.16, 0.04, paint, pivot); lg.position.set(-0.13, -h / 2, 0); lg.rotation.z = -0.06;
    const rg = rbox(0.02, h * 0.36, W - 0.46, 0.04, M.glass, pivot); rg.position.set(-0.17, -h * 0.25, 0); rg.rotation.z = -0.06;
    const spoiler = rbox(0.23, 0.055, W - 0.22, 0.02, paint, pivot); spoiler.position.set(-0.16, 0.005, 0);
    boxAt(0.016, 0.018, 0.46, -0.28, -0.012, 0, M.tail, pivot);
    const wiper = boxAt(0.025, 0.026, 0.55, -0.205, -h * 0.397, 0.09, M.black, pivot); wiper.rotation.x = 0.08;
    for (let i = 0; i < 5; i++) {
      const y = -h * (0.14 + i * 0.047);
      boxAt(0.004, 0.003, W - 0.59, -0.19 + 0.06 * (y + h * 0.25), y, 0, M.trim, pivot);
    }
    const word = wordPlate('REGENT', 0.7, 0.09); word.position.set(-0.175, -h * 0.62, 0); word.rotation.y = -Math.PI / 2; pivot.add(word);
    const em = add(new THREE.CircleGeometry(0.065, 32), M.emblem, pivot); em.position.set(-0.176, -h * 0.52, 0); em.rotation.y = -Math.PI / 2;
    pivot.userData = { axis: 'z', open: 0, target: 0, max: -1.2 };
    lg.userData.panel = 'tailgate'; clickable.push(lg);
    panels.tailgate = pivot;
  }

  function wordPlate(text, w, h) {
    const t = srgb(new THREE.CanvasTexture(canvas(512, 80, (g, cw, ch) => {
      g.clearRect(0, 0, cw, ch); g.fillStyle = '#ffffff';
      g.font = '700 58px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if ('letterSpacing' in g) g.letterSpacing = '22px';
      g.fillText(text, cw / 2, ch / 2 + 2);
    })));
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, transparent: true, metalness: 1, roughness: 0.15, color: col('#e8e8e8') }));
  }

  // ---------- front end ----------
  const front = new THREE.Group(); front.position.set(xF + 0.012, 0, 0); body.add(front);
  const faceY0 = isV8 ? 0.62 : 0.58, faceY1 = hoodFront - 0.05;
  if (isV8) {
    // tall chrome-framed grille with a diamond mesh
    const gt = new THREE.CanvasTexture(canvas(512, 256, (g, w, h) => {
      g.fillStyle = '#050505'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#ffffff'; g.lineWidth = 5;
      for (let x = -h; x < w + h; x += 26) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke(); g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
    }));
    const gm = new THREE.MeshStandardMaterial({ color: col('#9c9fa2'), metalnessMap: gt, metalness: 1, roughness: 0.18, map: srgb(gt) });
    const gw = 1.25, gh2 = faceY1 - faceY0 - 0.05;
    const grille = add(new THREE.PlaneGeometry(gw, gh2), gm, front); grille.rotation.y = Math.PI / 2; grille.position.set(0.024, (faceY0 + faceY1) / 2, 0);
    for (const [w, h, y, z] of [[gw + 0.06, 0.035, faceY1 - 0.02, 0], [gw + 0.06, 0.035, faceY0 + 0.02, 0]]) boxAt(0.03, h, w, 0.01, y, z, M.chrome, front);
    for (const z of [-gw / 2 - 0.015, gw / 2 + 0.015]) boxAt(0.03, gh2 + 0.06, 0.035, 0.022, (faceY0 + faceY1) / 2, z, M.chrome, front);
    const em = add(new THREE.CircleGeometry(0.075, 40), M.emblem, front); em.rotation.y = Math.PI / 2; em.position.set(0.042, (faceY0 + faceY1) / 2 + 0.03, 0);
    // vertical light blades
    for (const side of [-1, 1]) {
      const blade = boxAt(0.03, 0.42, 0.045, -0.005, faceY1 - 0.2, side * (hw - 0.14), M.drl, front);
      const lamp = rbox(0.05, 0.1, 0.32, 0.03, M.piano, front); lamp.position.set(-0.01, faceY1 - 0.06, side * (hw - 0.3));
      for (let i = 0; i < 3; i++) { const p = add(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 20), M.head, front); p.rotation.z = Math.PI / 2; p.position.set(0.02, faceY1 - 0.06, side * (hw - 0.4 + i * 0.09)); }
      boxAt(0.03, 0.18, 0.03, -0.004, faceY1 - 0.4, side * (hw - 0.14), M.amber, front).userData.ind = side;
    }
    // bumper
    const bump = rbox(0.12, 0.26, W - 0.12, 0.06, paint, front); bump.position.set(-0.04, 0.5, 0);
    boxAt(0.02, 0.025, W - 0.5, 0.025, 0.47, 0, M.chrome, front);
    const intake = rbox(0.04, 0.1, 1.2, 0.03, M.black, front); intake.position.set(0.0, 0.43, 0);
  } else {
    // rugged pickup face: bar grille, slim LED headlamps, silver skid plate
    const frame = rbox(0.06, faceY1 - faceY0, 1.12, 0.05, M.piano, front); frame.position.set(0, (faceY0 + faceY1) / 2, 0);
    // The grille has depth: a matte cavity, a honeycomb mesh that catches light on its cell walls,
    // and three rounded titanium bars with a polished lip, standing proud of the frame.
    const gY0 = faceY0 + 0.035, gY1 = faceY1 - 0.035, gH = gY1 - gY0, gW = 1.02, gMid = (gY0 + gY1) / 2;
    const cavity = add(new THREE.PlaneGeometry(gW, gH), M.aperture, front); cavity.rotation.y = Math.PI / 2; cavity.position.set(0.031, gMid, 0);
    const hexTex = new THREE.CanvasTexture(canvas(256, 128, (g, w, h) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 3.2;
      const r = 9, dx = r * Math.sqrt(3), dy = r * 1.5;
      for (let row = -1; row * dy < h + r; row++) for (let colN = -1; colN * dx < w + dx; colN++) {
        const cx = colN * dx + (row % 2 ? dx / 2 : 0), cy = row * dy; g.beginPath();
        for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
        g.closePath(); g.stroke();
      }
    }));
    hexTex.wrapS = hexTex.wrapT = THREE.RepeatWrapping; hexTex.repeat.set(4.2, 1.1);
    // Colour map only, so it shares the number plate's shader (one more variant costs up to 2 s of compile on weak GPUs).
    const hexM = new THREE.MeshStandardMaterial({ color: col('#7a8086'), map: srgb(hexTex), metalness: 0.75, roughness: 0.4 });
    const mesh = add(new THREE.PlaneGeometry(gW - 0.02, gH - 0.02), hexM, front); mesh.rotation.y = Math.PI / 2; mesh.position.set(0.036, gMid, 0);
    const titanium = new THREE.MeshStandardMaterial({ color: col('#565b60'), metalness: 0.9, roughness: 0.28 });
    for (let i = 0; i < 3; i++) {
      const y = gY0 + gH * (0.2 + i * 0.3);
      const bar = rbox(0.055, 0.052, gW - 0.04, 0.022, titanium, front); bar.position.set(0.05, y, 0);
      const lip = rbox(0.012, 0.009, gW - 0.08, 0.004, M.chrome, front); lip.position.set(0.078, y + 0.02, 0);
    }
    const post = rbox(0.05, gH, 0.07, 0.02, titanium, front); post.position.set(0.05, gMid, 0);
    const em = add(new THREE.CircleGeometry(0.07, 40), M.emblem, front); em.rotation.y = Math.PI / 2; em.position.set(0.09, gY0 + gH * 0.5, 0); // proud of the middle bar's polished lip
    for (const side of [-1, 1]) {
      const unit = rbox(0.073, 0.159, 0.407, 0.028, M.piano, front);
      unit.position.set(-0.023, faceY1 - 0.077, side * (hw - 0.3));
      const surround = rbox(0.063, 0.186, 0.377, 0.018, M.trim, front);
      surround.position.set(-0.043, faceY1 - 0.082, side * (hw - 0.299));
      const strip = boxAt(0.02, 0.022, 0.36, 0.023, faceY1 - 0.014, side * (hw - 0.3), M.drl, front);
      boxAt(0.016, 0.118, 0.02, 0.024, faceY1 - 0.063, side * (hw - 0.126), M.drl, front);
      for (let i = 0; i < 2; i++) { const p = add(new THREE.CylinderGeometry(0.034, 0.034, 0.02, 20), M.head, front); p.rotation.z = Math.PI / 2; p.position.set(0.012, faceY1 - 0.08, side * (hw - 0.36 + i * 0.12)); }
      boxAt(0.02, 0.03, 0.12, 0.0, faceY1 - 0.15, side * (hw - 0.2), M.amber, front).userData.ind = side;
      // Bumper corner cartridges: recessed fog lamp, intake blades and an outer satin edge.
      const z = side * (hw - 0.243);
      const intake = rbox(0.085, 0.224, 0.251, 0.038, M.trim, front);
      intake.position.set(-0.013, 0.714, z);
      boxAt(0.018, 0.195, 0.214, 0.034, 0.714, z, M.piano, front);
      for (const y of [0.645, 0.79]) boxAt(0.023, 0.01, 0.203, 0.044, y, z, M.satin, front);
      const fog = add(new THREE.CylinderGeometry(0.039, 0.039, 0.028, 18), M.head, front);
      fog.rotation.z = Math.PI / 2; fog.position.set(0.05, 0.714, z);
      const rim = add(new THREE.TorusGeometry(0.046, 0.006, 5, 20), M.satin, front);
      rim.rotation.y = Math.PI / 2; rim.position.set(0.058, 0.714, z);
    }
    const bump = rbox(0.14, 0.24, W - 0.08, 0.05, M.trim, front); bump.position.set(-0.04, 0.48, 0);
    const skid = rbox(0.085, 0.104, 0.99, 0.04, M.satin, front); skid.position.set(0.004, 0.359, 0); skid.rotation.z = -0.42;
    for (let i = -2; i <= 2; i++) boxAt(0.01, 0.029, 0.049, 0.048, 0.36, i * 0.106, M.black, front);
    for (const side of [-1, 1]) {
      const corner = rbox(0.051, 0.068, 0.317, 0.019, titanium, front);
      corner.position.set(0.027, 0.496, side * 0.689);
    }
    for (const z of [-0.4, 0.4]) { const hk = add(new THREE.TorusGeometry(0.035, 0.012, 8, 16), M.caliper, front); hk.position.set(0.04, 0.42, z); hk.rotation.y = Math.PI / 2; }
  }
  for (const side of [-1, 1]) {
    const lampY = faceY1 - (isV8 ? 0.06 : 0.07);
    const lampZ = side * (hw - 0.30);
    const cover = rbox(0.015, isV8 ? 0.11 : 0.13, isV8 ? 0.34 : 0.40, 0.006, M.lens, front);
    cover.position.set(0.044, lampY, lampZ);
    for (let i = 0; i < (isV8 ? 3 : 2); i++) {
      const ring = add(new THREE.TorusGeometry(0.035, 0.004, 5, 16), M.satin, front);
      ring.rotation.y = Math.PI / 2;
      const ly = lampY - (isV8 ? 0 : 0.01), lz = side * (hw - (isV8 ? 0.4 : 0.36) + i * (isV8 ? 0.09 : 0.12));
      ring.position.set(0.034, ly, lz);
      // Projector: a chrome reflector bowl behind a domed condenser lens, like a real LED module.
      const bowl = add(new THREE.SphereGeometry(0.031, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.chrome, front);
      bowl.rotation.z = Math.PI / 2; bowl.position.set(0.006, ly, lz);
      const lensDome = add(new THREE.SphereGeometry(0.022, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.lens, front);
      lensDome.rotation.z = -Math.PI / 2; lensDome.position.set(0.026, ly, lz);
    }
  }
  // number plates
  // Ghana-style plate: white reflective face, flag strip with GH, black embossed characters
  const plateTex = srgb(new THREE.CanvasTexture(canvas(1040, 224, (g, w, h) => {
    const r = 18;
    g.fillStyle = '#fbfbf7'; g.beginPath(); g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.fill();
    const sheen = g.createLinearGradient(0, 0, 0, h); sheen.addColorStop(0, 'rgba(255,255,255,.6)'); sheen.addColorStop(1, 'rgba(0,0,0,.06)'); g.fillStyle = sheen; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#111'; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = '#ce1126'; g.fillRect(30, 30, 92, 54); g.fillStyle = '#fcd116'; g.fillRect(30, 84, 92, 54); g.fillStyle = '#006b3f'; g.fillRect(30, 138, 92, 54);
    g.fillStyle = '#000'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 7 : 17; g.lineTo(76 + Math.cos(a) * rr, 111 + Math.sin(a) * rr); } g.fill();
    g.fillStyle = '#111'; g.font = '800 30px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('GH', 76, 214 - 6);
    g.font = '800 138px Inter, Arial, sans-serif'; g.textBaseline = 'middle'; if ('letterSpacing' in g) g.letterSpacing = '4px';
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillText('BU 0858-26', w / 2 + 72, h / 2 + 10);
    g.fillStyle = '#111'; g.fillText('BU 0858-26', w / 2 + 70, h / 2 + 7);
  })));
  const plateM = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 });
  const pf = add(new THREE.PlaneGeometry(0.52, 0.112), plateM, front, false); pf.rotation.y = Math.PI / 2; pf.position.set(0.075, isV8 ? 0.5 : 0.5, 0);

  // ---------- rear end ----------
  const rear = new THREE.Group(); rear.position.set(xR - 0.012, 0, 0); body.add(rear);
  const tails = [], brakes = [];
  if (isV8) {
    for (const side of [-1, 1]) {
      const t = boxAt(0.04, 0.62, 0.08, 0, belt + 0.05, side * (hw - 0.07), M.tail, rear); tails.push(t);
      const t2 = boxAt(0.04, 0.05, 0.28, 0, belt + 0.33, side * (hw - 0.2), M.tail, rear); tails.push(t2);
      boxAt(0.042, 0.12, 0.05, 0.003, belt - 0.12, side * (hw - 0.08), M.amber, rear).userData.ind = side;
      boxAt(0.042, 0.08, 0.05, 0.003, belt - 0.22, side * (hw - 0.08), M.reverse, rear);
      const ex = add(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 18, 1, true), M.chrome, rear); ex.rotation.z = Math.PI / 2; ex.position.set(0, 0.4, side * 0.55);
    }
    const bump = rbox(0.14, 0.24, W - 0.1, 0.06, paint, rear); bump.position.set(0.04, 0.52, 0);
    boxAt(0.02, 0.025, W - 0.6, -0.03, 0.6, 0, M.chrome, rear);
  } else {
    for (const side of [-1, 1]) {
      const t = rbox(0.05, 0.42, 0.11, 0.03, M.tail, rear); t.position.set(0, belt - 0.2, side * (hw - 0.06)); tails.push(t);
      boxAt(0.052, 0.08, 0.08, 0.004, belt - 0.34, side * (hw - 0.06), M.amber, rear).userData.ind = side;
      boxAt(0.052, 0.06, 0.08, 0.004, belt - 0.07, side * (hw - 0.06), M.reverse, rear);
    }
    const bump = rbox(0.16, 0.18, W - 0.1, 0.04, M.satin, rear); bump.position.set(0.03, 0.52, 0);
    const step = boxAt(0.1, 0.03, 0.4, 0.02, 0.62, 0, M.black, rear);
    const ex = add(new THREE.CylinderGeometry(0.035, 0.035, 0.2, 14, 1, true), M.satin, rear); ex.rotation.z = Math.PI / 2; ex.position.set(0.05, 0.36, 0.55);
    // third brake light on cab
    const hb = boxAt(0.03, 0.03, 0.42, cabRearX + 0.05 - (xR - 0.012), roof - 0.02, 0, M.tail, rear); brakes.push(hb);
  }
  const pr = add(new THREE.PlaneGeometry(0.52, 0.112), plateM, rear, false); pr.rotation.y = -Math.PI / 2; pr.position.set(isV8 ? -0.04 : -0.06, isV8 ? 0.72 : 0.7, 0);

  // ---------- mirrors, steps, rails, antenna ----------
  for (const side of [-1, 1]) {
    const m = new THREE.Group(); m.position.set(cowlX - 0.2, belt + 0.1, side * (halfW(cowlX, belt) + 0.04)); body.add(m);
    const arm = boxAt(0.06, 0.04, 0.08, 0, -0.03, 0, M.black, m);
    const housing = rbox(0.12, 0.2, 0.26, 0.05, isV8 ? M.chrome : paint, m); housing.position.set(-0.01, 0.04, side * 0.15);
    const glassM = add(new THREE.PlaneGeometry(0.22, 0.16), M.chrome, m); glassM.rotation.y = -Math.PI / 2; glassM.position.set(-0.075, 0.04, side * 0.15);
    boxAt(0.04, 0.015, 0.12, 0.03, -0.045, side * 0.2, M.amber, m).userData.ind = side;
    m.userData.side = side; panels['mirror' + (side < 0 ? 'Left' : 'Right')] = m;
    // running board / tube step
    const st = isV8 ? rbox(doorCut[0] - doorCut[2] + 0.05, 0.04, 0.17, 0.02, M.piano) : add(new THREE.CylinderGeometry(0.03, 0.03, doorCut[0] - doorCut[2], 14), M.black);
    if (!isV8) st.rotation.z = Math.PI / 2;
    st.position.set((doorCut[0] + doorCut[2]) / 2, S.sill - 0.08, side * (hw - 0.07));
    if (isV8) { const rail = add(new THREE.CylinderGeometry(0.018, 0.018, 2.3, 10), M.chrome); rail.rotation.z = Math.PI / 2; rail.position.set(-1.0, roof + 0.05, side * (hw - 0.22));
      for (const x of [-2.1, 0.1]) boxAt(0.06, 0.05, 0.04, x, roof + 0.025, side * (hw - 0.22), M.black); }
  }
  const fin = rbox(0.18, 0.06, 0.06, 0.025, M.piano); fin.position.set(roofRearX + 0.25, roof + 0.03, 0);
  // underbody, axles, exhaust
  boxAt(xF - xR - 0.6, 0.12, W - 0.5, (xF + xR) / 2, S.sill - 0.02, 0, M.under);
  if (!isV8) { const ax = add(new THREE.CylinderGeometry(0.05, 0.05, S.track - 0.2, 12), M.under); ax.rotation.x = Math.PI / 2; ax.position.set(-fx, S.tyreR, 0);
    const diff = add(new THREE.SphereGeometry(0.14, 16, 12), M.under); diff.position.set(-fx, S.tyreR, 0); }

  // ---------- interior ----------
  const interior = new THREE.Group(); body.add(interior);
  const dashX = cowlX - 0.28;
  const dash = rbox(0.42, 0.22, W - 0.26, 0.08, M.interior, interior); dash.position.set(dashX, belt + 0.02, 0);
  const dashTop = rbox(0.3, 0.05, W - 0.3, 0.02, M.trim, interior); dashTop.position.set(dashX + 0.05, belt + 0.14, 0);
  const cabinAccent = new THREE.MeshStandardMaterial({ color: col(isV8 ? '#73523b' : '#3e4845'), roughness: isV8 ? 0.38 : 0.7 });
  cabinAccent.userData.pkmIndoor = true;
  boxAt(0.028, 0.053, W - 0.38, dashX - 0.22, belt + 0.02, 0, cabinAccent, interior);
  for (const z of [-0.68, -0.18, 0.27, 0.68]) {
    boxAt(0.022, 0.078, 0.12, dashX - 0.236, belt + 0.055, z, M.black, interior);
    for (let i = -1; i <= 1; i++) boxAt(0.012, 0.005, 0.105, dashX - 0.251, belt + 0.055 + i * 0.018, z, M.satin, interior);
  }
  // displays
  const clusterCanvas = document.createElement('canvas'); clusterCanvas.width = 512; clusterCanvas.height = 192;
  const clusterTex = srgb(new THREE.CanvasTexture(clusterCanvas));
  const screenM = new THREE.MeshStandardMaterial({ map: clusterTex, emissive: col('#ffffff'), emissiveMap: clusterTex, emissiveIntensity: 0.9, roughness: 0.3 });
  const cluster = add(new THREE.PlaneGeometry(isV8 ? 0.38 : 0.34, 0.126), screenM, interior, false);
  cluster.position.set(dashX - 0.175, belt + 0.208, -0.38); cluster.rotation.y = -Math.PI / 2;
  const binnacle = rbox(0.044, 0.15, isV8 ? 0.41 : 0.37, 0.016, M.trim, interior);
  binnacle.position.set(dashX - 0.141, belt + 0.208, -0.38);
  const pedestal = rbox(0.136, 0.094, isV8 ? 0.41 : 0.37, 0.018, M.trim, interior);
  pedestal.position.set(dashX - 0.105, belt + 0.137, -0.38);
  // Centre screen: a live map while driving, a quiet brand page in the showroom.
  const navCanvas = document.createElement('canvas'); navCanvas.width = 512; navCanvas.height = 290;
  const navTex = srgb(new THREE.CanvasTexture(navCanvas));
  const info = add(new THREE.PlaneGeometry(0.3, 0.17), screenM.clone(), interior, false);
  // angled toward the driver, as most centre screens are
  info.position.set(dashX - 0.2, belt + 0.12, -0.03); info.rotation.y = -Math.PI / 2 - 0.32;
  info.material.map = info.material.emissiveMap = navTex; info.material.emissiveIntensity = 0.75;
  const navIdle = (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#0e1211'); gr.addColorStop(1, '#192019'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#BBA783'; g.font = '600 18px Inter, Arial'; g.textAlign = 'left'; g.fillText('PKM MOTORS', 34, 58);
    g.fillStyle = '#F2F0EA'; g.font = '700 34px Inter, Arial'; g.fillText(S.name, 32, 118);
    g.fillStyle = '#9A948B'; g.font = '500 20px Inter, Arial'; g.fillText(isV8 ? 'V8 · 10-speed · AWD' : '2.8 turbo-diesel · 4×4', 34, 154);
    g.strokeStyle = '#2b342e'; g.lineWidth = 2; g.beginPath(); g.moveTo(34, 196); g.lineTo(w - 34, 196); g.stroke();
    g.fillStyle = '#93AE7C'; g.font = '500 18px Inter, Arial'; g.fillText('Map starts when you drive', 34, 238);
  };
  let navLast = -Infinity, navLive = false;
  function drawNav(paint) {
    const now = performance.now();
    if (!paint) { if (navLive) { navLive = false; navIdle(navCanvas.getContext('2d'), 512, 290); navTex.needsUpdate = true; } return; }
    if (now - navLast < 110) return; navLast = now; navLive = true;
    const g = navCanvas.getContext('2d'); g.save(); paint(g, 512, 290); g.restore(); navTex.needsUpdate = true;
  }
  navIdle(navCanvas.getContext('2d'), 512, 290); navTex.needsUpdate = true;
  // steering wheel
  const wheelPivot = new THREE.Group(); wheelPivot.position.set(dashX - 0.29, belt - 0.016, -0.38); wheelPivot.rotation.z = -0.42; interior.add(wheelPivot);
  const steer = new THREE.Group(); wheelPivot.add(steer);
  const rim = add(new THREE.TorusGeometry(0.185, 0.018, 12, 40), M.leather, steer); rim.rotation.y = Math.PI / 2;
  const hub = rbox(0.05, 0.1, 0.12, 0.03, M.interior, steer);
  for (const a of [0, 2.1, -2.1]) { const sp = boxAt(0.018, 0.15, 0.026, 0, 0, 0, M.trim, steer); sp.position.set(0, Math.cos(a) * -0.09, Math.sin(a) * 0.09); sp.rotation.x = a; }
  const hb2 = add(new THREE.CircleGeometry(0.032, 24), M.emblem, steer); hb2.position.x = -0.03; hb2.rotation.y = -Math.PI / 2;
  const column = add(new THREE.CylinderGeometry(0.03, 0.04, 0.3, 10), M.trim, wheelPivot); column.rotation.z = Math.PI / 2; column.position.x = 0.15;
  // seats
  const seat = (x, z, wide) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); interior.add(g);
    const base = rbox(0.5, 0.12, wide, 0.05, M.leather, g); base.position.set(0, S.sill + 0.25, 0);
    const back = rbox(0.12, 0.6, wide, 0.05, M.leather, g); back.position.set(-0.25, S.sill + 0.55, 0); back.rotation.z = 0.2;
    if (wide < 0.7) { const hr = rbox(0.08, 0.16, 0.26, 0.04, M.leather, g); hr.position.set(-0.32, S.sill + 0.92, 0); hr.rotation.z = 0.2; }
    return g;
  };
  const seatX = doorCut[1] + 0.48;
  seat(seatX, -0.38, 0.52); seat(seatX, 0.38, 0.52);
  if (isV8) { seat(-0.55, -0.4, 0.54); seat(-0.55, 0.4, 0.54); seat(-1.75, 0, 1.5); }
  else seat(doorCut[1] - 0.45, 0, 1.45);
  const console_ = rbox(0.9, 0.18, 0.22, 0.05, M.interior, interior); console_.position.set(seatX + 0.1, S.sill + 0.3, 0);
  const shifter = rbox(0.07, 0.08, 0.05, 0.02, M.chrome, interior); shifter.position.set(seatX + 0.35, S.sill + 0.42, 0);
  const floor = boxAt(cowlX - cabRearX - 0.2, 0.02, W - 0.25, (cowlX + cabRearX) / 2, S.sill + 0.05, 0, M.trim, interior);
  const headliner = boxAt(cowlX - ghRearBase - 0.7, 0.02, ghW - 0.35, (wsTopX + roofRearX) / 2, roof - 0.12, 0, M.leather, interior);
  headliner.material = new THREE.MeshStandardMaterial({ color: col(isV8 ? '#cdbfae' : '#3c3d3e'), roughness: 0.9 });
  headliner.material.userData.pkmIndoor = true;
  // Dome lamp: an emissive diffuser, not a point light. Every extra real light is compiled into
  // every lit shader in the scene, so cabin and brake glows are drawn, not simulated.
  const domeM = new THREE.MeshStandardMaterial({ color: col('#d8d2c6'), emissive: col('#ffe9cc'), emissiveIntensity: 0, roughness: 0.4 });
  boxAt(0.16, 0.012, 0.3, seatX - 0.2, roof - 0.135, 0, domeM, interior).castShadow = false;
  const ambient = boxAt(0.01, 0.006, W - 0.45, dashX - 0.2, belt - 0.02, 0, new THREE.MeshStandardMaterial({ color: col('#BBA783'), emissive: col('#BBA783'), emissiveIntensity: 0 }), interior);
  // The mirror hangs in front of the driver, high enough that the central
  // forward cone stays clear. Use the existing environment, not a second render.
  const [mirrorX, mirrorY, mirrorZ] = windscreen(0.646, 0.787);
  const mount = new THREE.Group();
  mount.position.set(mirrorX - 0.030, mirrorY, mirrorZ);
  mount.rotation.y = -0.23; interior.add(mount);
  const mirrorWidth = isV8 ? 0.126 : 0.140;
  rbox(0.028, 0.042, mirrorWidth, 0.013, M.black, mount);
  const reflector = new THREE.MeshStandardMaterial({
    color: col('#697d86'), metalness: 0.93, roughness: 0.15, envMapIntensity: 0.72,
    // Diffuse, dim glass tone remains visible before the scene's probe is ready.
    emissive: col('#647b84'), emissiveIntensity: 0.20,
  });
  reflector.userData.pkmIndoor = true;
  const mirrorFace = add(new THREE.PlaneGeometry(mirrorWidth - 0.016, 0.031), reflector, mount, false);
  mirrorFace.position.x = -0.0142; mirrorFace.rotation.y = -Math.PI / 2;
  mirrorFace.name = 'rear-view glass';
  const stem = boxAt(0.042, 0.050, 0.020, mirrorX - 0.031, mirrorY + 0.042, mirrorZ, M.black, interior);
  stem.rotation.z = -0.43; stem.castShadow = false;

  // Trim the inside of the A pillars so the painted pillar never reads as a flat slab from the seat.
  const pillarTrim = new THREE.MeshStandardMaterial({ color: col(isV8 ? '#b7a994' : '#2f3231'), roughness: 0.85 });
  pillarTrim.userData.pkmIndoor = true;
  for (const side of [-1, 1]) {
    const a = new THREE.Vector3(cowlX - 0.05, belt + 0.03, side * (ghHalf(cowlX - 0.05, belt + 0.03) - 0.04));
    const b = new THREE.Vector3(wsTopX - 0.01, roof - 0.09, side * (ghHalf(wsTopX - 0.01, roof - 0.09) - 0.04));
    const m = add(new THREE.BoxGeometry(a.distanceTo(b), 0.075, 0.03), pillarTrim, interior, false);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.sub(a).normalize());
  }

  // Keep the well dark without hiding the tyres. The previous hollow arches exposed the far
  // wheel and a bright strip of floor as the camera dropped towards the axle.
  for (const axle of [fx, -fx]) for (const side of [-1, 1]) {
    const r = S.archR - 0.003;
    const liner = loft(24, 1, (u, v) => {
      const a = u * Math.PI;
      return [axle + r * Math.cos(a), S.archY + r * Math.sin(a), side * (hw - 0.02 - v * 0.43)];
    }, side < 0);
    const backing = new THREE.CircleGeometry(r, 24, 0, Math.PI);
    if (side < 0) backing.rotateY(Math.PI);
    backing.translate(axle, S.archY, side * (hw - 0.45));
    const lip = loft(32, 1, (u, v) => {
      const a = u * Math.PI, rad = r + (v ? 0.018 : -0.01);
      return [axle + rad * Math.cos(a), S.archY + rad * Math.sin(a), side * (hw + 0.002)];
    }, side > 0);
    add(pack(THREE, [liner, lip, backing]), M.under);
  }

  // ---------- wheels ----------
  const wheels = [];
  const tyreGeo = (() => {
    const r = S.tyreR, w = S.tyreW, rr = r * (isV8 ? 0.72 : 0.62), pts = [];
    const n = compact ? 9 : 18;
    pts.push(new THREE.Vector2(rr, -w / 2 + 0.02));
    for (let i = 0; i <= n; i++) { // sidewall bulge to tread shoulder
      const t = i / n, rad = rr + (r - 0.02 - rr) * t, bul = Math.sin(t * Math.PI) * 0.018 + 0.01 * t;
      pts.push(new THREE.Vector2(rad, -w / 2 - bul));
    }
    pts.push(new THREE.Vector2(r - 0.005, -w / 2 + 0.01), new THREE.Vector2(r, -w / 2 + 0.03), new THREE.Vector2(r, w / 2 - 0.03), new THREE.Vector2(r - 0.005, w / 2 - 0.01));
    for (let i = n; i >= 0; i--) { const t = i / n, rad = rr + (r - 0.02 - rr) * t, bul = Math.sin(t * Math.PI) * 0.018 + 0.01 * t; pts.push(new THREE.Vector2(rad, w / 2 + bul)); }
    pts.push(new THREE.Vector2(rr, w / 2 - 0.02));
    const g = new THREE.LatheGeometry(pts, compact ? 44 : 64);
    // LatheGeometry distributes UVs by control point; most points describe the sidewalls.
    // Align tread UVs to the actual shoulder, not to the point index.
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const j = i % pts.length, k = Math.min(j, pts.length - 1 - j);
      const t = k <= n + 1 ? 0.26 * k / (n + 1) : k === n + 2 ? 0.29 : 0.31;
      uv.setY(i, j < pts.length / 2 ? t : 1 - t);
    }
    g.rotateX(Math.PI / 2); // axle along z
    return g;
  })();
  const rimR = S.tyreR * (isV8 ? 0.72 : 0.62);
  function makeWheel(side) {
    const g = new THREE.Group();
    const tyre = add(tyreGeo, M.tyre, g);
    // barrel
    const barrel = add(new THREE.CylinderGeometry(rimR, rimR, S.tyreW - 0.03, 40, 1, true), M.rim, g); barrel.rotation.x = Math.PI / 2;
    const lip = add(new THREE.TorusGeometry(rimR - 0.004, 0.008, 8, 48), M.rim, g); lip.position.z = side * (S.tyreW / 2 - 0.02);
    // Tapered, slightly concave spokes. The light breaks along each bevel and the rotor
    // stays visible through the gaps instead of being hidden by a solid inner cone.
    const n = isV8 ? 10 : 6, depth = S.tyreW / 2 - 0.021;
    const spoke = loft(4, 4, (u, v) => {
      const f = u * 2 - 1;
      const a = (isV8 ? 0.023 : 0.041) * (1 - 0.52 * v);
      const z = depth - 0.028 * Math.sin(Math.PI * v) - 0.016 * Math.abs(f) ** 3;
      return [a * f + 0.012 * v * v, 0.04 + (rimR - 0.045) * v, side * z];
    }, side < 0);
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI;
      const sp = add(spoke, M.rim, g); sp.rotation.z = a;
      if (isV8 || !compact) {
        const fork = sp.clone(); fork.rotation.z = a + (isV8 ? 0.166 : 0.219);
        fork.scale.x = isV8 ? 0.67 : 0.36; g.add(fork);
      }
    }
    const cap = add(new THREE.CylinderGeometry(0.065, 0.07, 0.03, 32), M.rim, g); cap.rotation.x = Math.PI / 2; cap.position.z = side * (S.tyreW / 2 - 0.025);
    const em = add(new THREE.CircleGeometry(0.05, 32), M.emblem, g); em.position.z = side * (S.tyreW / 2 - 0.008); if (side < 0) em.rotation.y = Math.PI;
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const nut = add(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 6), M.chrome, g); nut.rotation.x = Math.PI / 2; nut.position.set(Math.cos(a) * 0.085, Math.sin(a) * 0.085, side * (S.tyreW / 2 - 0.022)); }
    return g;
  }
  for (const [x, side, isFront] of [[fx, -1, true], [fx, 1, true], [-fx, -1, false], [-fx, 1, false]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, S.tyreR, side * S.track / 2); car.add(pivot);
    const spin = makeWheel(side); pivot.add(spin);
    // Rotor follows the hub, caliper stays on the upright. Concentric
    // machined rings catch the strip lighting through the spokes.
    if (!compact) for (const r of [rimR - 0.052, rimR - 0.068, 0.109]) {
      const ring = add(new THREE.TorusGeometry(r, 0.0014, 3, 40), M.chrome, spin);
      ring.position.z = side * 0.025;
      ring.castShadow = false;
    }
    const disc = add(new THREE.CylinderGeometry(rimR - 0.04, rimR - 0.04, 0.03, 32), M.disc, spin); disc.rotation.x = Math.PI / 2; disc.position.z = side * 0.01;
    const cal = rbox(0.15, 0.078, 0.065, 0.02, M.caliper, pivot); cal.position.set(isFront ? -0.09 : 0.09, rimR - 0.092, side * 0.023); cal.rotation.z = isFront ? 0.6 : -0.6;
    wheels.push({ pivot, spin, front: isFront, side, baseY: S.tyreR, x, z: side * S.track / 2 });
  }

  // ---------- head / tail lights (real light sources) ----------
  const headLights = [];
  if (opts.lights !== false) {
    for (const side of [-1, 1]) {
      const sl = new THREE.SpotLight(0xfff6ea, 0, 70, 0.48, 0.5, 1.6);
      sl.position.set(xF - 0.05, faceY1 - 0.06, side * (hw - 0.3));
      sl.target.position.set(xF + 12, 0, side * 1.2);
      body.add(sl, sl.target); headLights.push(sl);
    }
  }
  // Brake glow on the ground behind the car: an additive decal instead of a point light.
  const glowTex = new THREE.CanvasTexture(canvas(128, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w * 0.08, h / 2, 2, w * 0.08, h / 2, w * 0.92);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }));
  const rearGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, W * 1.15), new THREE.MeshBasicMaterial({
    color: col('#ff2a14'), map: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  rearGlow.rotation.set(-Math.PI / 2, 0, Math.PI); rearGlow.position.set(xR - 1.25, 0.018, 0); rearGlow.renderOrder = 3; rearGlow.visible = false;
  car.add(rearGlow);

  // collect indicator materials per side (cloned so each side blinks alone)
  const indMats = { '-1': M.amber.clone(), '1': M.amber.clone() };
  body.traverse((o) => { if (o.isMesh && o.userData.ind) o.material = indMats[o.userData.ind]; });
  const brakeMat = M.tail.clone();
  for (const t of brakes) t.material = brakeMat;

  // ---------- baked contact shadow: soft darkening where the car meets the ground ----------
  {
    const L = xF - xR + 0.7, Wd = W + 0.55;
    const t = new THREE.CanvasTexture(canvas(256, 128, (g, w, h) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const blob = (cx, cy, rx, ry, a) => { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 1); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.save(); g.translate(cx, cy); g.scale(rx, ry); g.translate(-cx, -cy); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 1, 0, 7); g.fill(); g.restore(); };
      // The chassis blocks ambient light along the wheelbase even
      // when the key light is behind the car.
      for (const centre of [0.32, 0.5, 0.68]) blob(w * centre, h / 2, w * 0.33, h * 0.49, 0.87);          // body footprint
      for (const x of [fx, -fx]) for (const side of [-1, 1]) {
        const cx = w * (0.5 + (x - (xF + xR) / 2) / L), cy = h * (0.5 + side * S.track / (2 * Wd));
        blob(cx, cy, w * 0.099, h * 0.175, 0.91); // soft penumbra
        blob(cx, cy, w * 0.038, h * 0.087, 1); // compressed contact patch
      }
    }));
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(L, Wd), new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: t, transparent: true, depthWrite: false, opacity: 0.91, polygonOffset: true, polygonOffsetFactor: -4 }));
    contact.rotation.x = -Math.PI / 2; contact.position.set((xF + xR) / 2, 0.012, 0); contact.renderOrder = 2;
    car.add(contact);
  }

  // ---------- merge static siblings that share a material (far fewer draw calls) ----------
  function mergeStatic(node) {
    for (const child of [...node.children]) if (!child.isMesh && child.children.length) mergeStatic(child);
    const groups = new Map();
    for (const m of node.children) {
      if (!m.isMesh || m.userData.panel || Array.isArray(m.material) || m.material.transparent) continue;
      const key = m.material.uuid + (m.castShadow ? 's' : 'n');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const parts = list.map((m) => {
        m.updateMatrix();
        return m.geometry.clone().applyMatrix4(m.matrix);
      });
      const merged = pack(THREE, parts);
      const mesh = new THREE.Mesh(merged, list[0].material);
      mesh.castShadow = list[0].castShadow; mesh.receiveShadow = true;
      for (const m of list) node.remove(m);
      node.add(mesh);
    }
  }
  mergeStatic(car);

  // ---------- public API ----------
  const state = { head: false, brake: false, reverse: false, left: false, right: false, hazard: false, interiorGlow: 0 };
  function setCabinView(active) {
    for (const glass of glazing) glass.material = active ? clearGlass : M.glass;
    state.interiorGlow = active;
  }
  function setPaint(hex, metal) {
    paint.color.copy(col(hex));
    paint.metalness = metal ?? paint.metalness;
    flake.value = paint.metalness > 0.5 ? 0.32 : 0.1;
    paint.roughness = metal > 0.5 ? 0.26 : 0.325;
    paint.clearcoatRoughness = metal > 0.5 ? 0.13 : 0.155;
  }
  // A parked car takes its lamps out of the scene, so the light count (and every compiled shader) stays the same.
  function setLightsActive(active) { for (const l of headLights) l.visible = active; }
  function togglePanel(name, force) {
    const p = panels[name]; if (!p) return false;
    if (name.startsWith('mirror')) { p.userData.target = (force ?? !p.userData.target) ? 1 : 0; return !!p.userData.target; }
    p.userData.target = (force ?? p.userData.target === 0) ? 1 : 0;
    return p.userData.target === 1;
  }
  for (const k of ['mirrorLeft', 'mirrorRight']) panels[k].userData = { side: panels[k].userData.side, open: 0, target: 0 };

  let blinkT = 0;
  function update(dt, s = {}) {
    // panels ease toward targets
    for (const [name, p] of Object.entries(panels)) {
      const u = p.userData; if (u.open === undefined) continue;
      const speed = name === 'hood' || name === 'tailgate' ? 2.2 : 3.2;
      u.open += (u.target - u.open) * Math.min(1, dt * speed);
      if (name.startsWith('mirror')) p.rotation.y = u.side * 1.1 * u.open;
      else if (u.axis === 'y') p.rotation.y = u.max * easeOut(u.open);
      else p.rotation.z = u.max * easeOut(u.open);
    }
    // lights
    const nightish = s.night ? 1 : 0;
    M.head.emissiveIntensity = state.head ? 3 : 0.10;
    M.drl.emissiveIntensity = s.engine === false && !state.head ? 0.45 : 3.2;
    for (const l of headLights) l.intensity = state.head ? (s.lightScale ?? 1) * 60 * LS : 0;
    const brake = state.brake;
    M.tail.emissiveIntensity = brake ? 5 : (state.head || s.engine) ? 1.2 : 0.15;
    brakeMat.emissiveIntensity = brake ? 6 : 0.05;
    rearGlow.material.opacity = brake ? (s.night ? 0.5 : 0.12) : 0; rearGlow.visible = brake;
    M.reverse.emissiveIntensity = state.reverse ? 4 : 0;
    blinkT += dt;
    const on = (blinkT % 0.74) < 0.4;
    const L = (state.left || state.hazard) && on, R = (state.right || state.hazard) && on;
    indMats['-1'].emissiveIntensity = L ? 6 : 0;
    indMats['1'].emissiveIntensity = R ? 6 : 0;
    ambient.material.emissiveIntensity = s.engine ? 1.5 : 0;
    domeM.emissiveIntensity = state.interiorGlow ? (nightish ? 2.4 : 1.2) : 0;
    return (state.left || state.right || state.hazard) ? on : null;
  }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  let clusterLast = -Infinity;
  function drawCluster(speedKmh, rpm, gear) {
    const now = performance.now(); if (now - clusterLast < 100) return; clusterLast = now;
    const g = clusterCanvas.getContext('2d'), w = 512, h = 192;
    g.fillStyle = '#07090a'; g.fillRect(0, 0, w, h);
    const accent = isV8 ? '#a7c9e4' : '#dab985';
    const arcGauge = (cx, frac, label, val) => {
      const angle = Math.PI * (0.8 + 1.4 * Math.max(0, Math.min(1, frac)));
      g.strokeStyle = '#222'; g.lineWidth = 12; g.beginPath(); g.arc(cx, 110, 70, Math.PI * 0.8, Math.PI * 2.2); g.stroke();
      g.strokeStyle = frac > 0.86 ? '#dc795e' : accent;
      g.beginPath(); g.arc(cx, 110, 70, Math.PI * 0.8, angle); g.stroke();
      if (!isV8) {
        g.strokeStyle = '#fcf0db'; g.lineWidth = 3; g.beginPath();
        g.moveTo(cx + Math.cos(angle) * 53, 110 + Math.sin(angle) * 53);
        g.lineTo(cx + Math.cos(angle) * 80, 110 + Math.sin(angle) * 80); g.stroke();
      }
      g.fillStyle = '#F2F0EA'; g.font = '700 40px Inter, Arial'; g.textAlign = 'center'; g.fillText(val, cx, 122);
      g.fillStyle = '#9A948B'; g.font = '500 16px Inter, Arial'; g.fillText(label, cx, 150);
    };
    arcGauge(120, speedKmh / (isV8 ? 220 : 180), 'km/h', Math.round(speedKmh));
    arcGauge(392, rpm / S.redline, 'rpm ×1000', (rpm / 1000).toFixed(1));
    g.fillStyle = accent; g.font = '700 34px Inter, Arial'; g.textAlign = 'center'; g.fillText(gear, 256, 112);
    g.font = '600 15px Inter, Arial'; g.fillText(S.name.toUpperCase(), 256, 145);
    clusterTex.needsUpdate = true;
  }

  const vehicle = {
    spec: S, root, car, body, wheels, steer, interior, panels, clickable, state, materials: M,
    setPaint, togglePanel, update, drawCluster, drawNav, setCabinView, setLightsActive,
    driverEye: new THREE.Vector3(seatX - 0.237, Math.min(roof - 0.20, belt + 0.41), -0.38), // high and just ahead of the headrest
    dims: { length: xF - xR, width: W, height: roof, front: xF, rear: xR },
  };
  // Baked ambient occlusion, sliced over idle frames so it never holds up the first picture.
  vehicle.occlusion = opts.occlusion === false ? Promise.resolve(null) : bakeVehicleOcclusion(THREE, vehicle, { compact, sliceMs: opts.occlusionSliceMs ?? 6 });
  return vehicle;
}
