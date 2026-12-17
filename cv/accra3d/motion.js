const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const asphalt = { name: 'asphalt', height: 0.03, mu: 1.02, rough: 0.035 };
const pavers = { name: 'pavers', height: 0.18, mu: 0.85, rough: 0.16 };
const grass = { name: 'grass', height: 0.2, mu: 0.55, rough: 0.27 };
const lawn = { ...grass, height: 0.02 };
const stone = { ...pavers, height: 0.08 };
const dirt = { name: 'dirt', height: 0.02, mu: 0.64, rough: 0.43 };
const drain = { name: 'drain', height: 0.015, mu: 0.68, rough: 0.48 };
const inBox = (x, z, west, east, north, south) => x >= west && x <= east && z >= north && z <= south;
const smoothstep = (t) => t * t * (3 - 2 * t);

function landmarkSurface(x, z) {
  if (inBox(x, z, 29, 359, -481, -209)) {
    // Jubilee's driveway and roundabout are built in the landmark's rotated local frame.
    const across = z + 345, approach = 170 - x;
    const fountain = Math.hypot(across, approach - 78);
    if (fountain > 15.5 && fountain < 24.5) return asphalt;
    if (inBox(across, approach, -6, 6, 80, 144) || inBox(across, approach, -35, 35, 41, 61) ||
      inBox(Math.abs(across), approach, 50, 70, 37, 67)) return stone;
    return lawn;
  }
  if (inBox(x, z, 24, 214, 285, 452)) {
    if (inBox(x, z, 82, 122, 299, 321) || inBox(x, z, 106, 158, 415, 449) || inBox(x, z, 146.5, 153.5, 286, 426)) return asphalt;
    if (inBox(x, z, 93, 142, 335, 389) || inBox(x, z, 24, 93, 358.5, 365.5)) return stone;
    return lawn;
  }
  return dirt;
}

export function createRoadSurface(road, roadXAt, terrace) {
  return (x, z) => {
    const offset = x - roadXAt(z);
    const junction = Math.abs(z - road.Zi) < 18.5;
    const crossRoad = Math.abs(x - road.Xc) > 18.5;
    const width = Math.abs(junction && crossRoad ? z - road.Zi : offset);
    let surface;
    if (junction && !crossRoad) {
      surface = Math.abs(offset) > 9.25 && Math.abs(z - road.Zi) > 9.25 ? pavers : asphalt;
    } else if (width < 2) surface = grass;
    else if (width < 9) surface = asphalt;
    else if (!junction && offset > 0 && width < 20 && (Math.abs(z + 345) < 9 || Math.abs(z - 362) < 7)) surface = asphalt;
    else if (width < 12.25) surface = pavers;
    else if (width < 13.1) surface = drain;
    else surface = landmarkSurface(x, z);

    if (terrace && x > 18) {
      const edge = Math.max(Math.abs(x - terrace.c.x) - terrace.hx, Math.abs(z - terrace.c.z) - terrace.hz);
      if (edge < 5) return { ...stone, height: Math.max(stone.height, terrace.h * smoothstep(clamp(1 - edge / 5, 0, 1))) };
    }
    return surface;
  };
}

// Swept separating axes for two oriented footprints. Relative centre p -> d,
// unit forward vectors f and g, half lengths a/c and half widths b/e.
// Rotations are sampled on the simulator's 120 Hz clock, not at display rate.
// The swept interval catches a crossing even when both endpoints are clear.
export function boxContact(px, pz, dx, dz, fx, fz, a, b, gx, gz, c, e) {
  const parallel = Math.abs(fx * gx + fz * gz), side = Math.abs(fx * gz - fz * gx);
  let entry = -Infinity, exit = 1, nx, nz, correction;
  let depth = Infinity, ox, oz;
  function axis(x, z, limit) {
    const start = px * x + pz * z, end = dx * x + dz * z;
    if ((start >= limit && end >= limit) || (start <= -limit && end <= -limit)) return false;
    const overlap = limit - Math.abs(end);
    if (overlap < depth) {
      const sign = end < 0 ? -1 : 1;
      ox = sign * x; oz = sign * z; depth = overlap;
    }
    const delta = end - start;
    if (Math.abs(delta) > 1e-9) {
      const sign = delta < 0 ? 1 : -1;
      const near = (sign * limit - start) / delta;
      if (near > entry) {
        entry = near; nx = x * sign; nz = z * sign;
        correction = limit - end * sign;
      }
      exit = Math.min(exit, (-sign * limit - start) / delta);
    }
    return exit > entry;
  }
  if (!axis(fx, fz, a + c * parallel + e * side) || !axis(fz, -fx, b + c * side + e * parallel) ||
      !axis(gx, gz, c + a * parallel + b * side) || !axis(gz, -gx, e + a * side + b * parallel)) return null;
  // Existing overlap (a spawn or a turn) separates along the shallowest axis.
  if (entry < 0) {
    if (depth <= 0) return null;
    nx = ox; nz = oz;
  } else depth = correction;
  // Midpoint of the shared edge along the contact tangent. Symmetric impacts
  // do not spin the car; clipping the front and rear corners twists opposite ways.
  const r = a * Math.abs(fz * nx - fx * nz) + b * Math.abs(fx * nx + fz * nz);
  const s = c * Math.abs(gz * nx - gx * nz) + e * Math.abs(gx * nx + gz * nz);
  const offset = nx * dz - nz * dx;
  const arm = (Math.max(-r, -offset - s) + Math.min(r, -offset + s)) * 0.5;
  return { nx, nz, depth, arm };
}

// The drive controller may tick several times per displayed frame. Predict the
// visible cars over that interval so a slow frame doesn't freeze a neighbour.
export function trafficContact(vehicles, x, z, yaw, half, radius, prevX = x, prevZ = z, dt = 0, elapsed = 0) {
  if (!vehicles.length) return null;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  let best = null;
  for (const car of vehicles) {
    const position = car.display ?? car.pos, heading = car.displayYaw ?? car.yaw;
    const gx = Math.cos(heading), gz = -Math.sin(heading);
    const vx = gx * car.v, vz = gz * car.v;
    const dx = x - position.x - vx * elapsed, dz = z - position.z - vz * elapsed;
    const px = prevX - position.x - vx * (elapsed - dt), pz = prevZ - position.z - vz * (elapsed - dt);
    if (Math.min(dx, px) > 8 || Math.max(dx, px) < -8 || Math.min(dz, pz) > 8 || Math.max(dz, pz) < -8) continue;
    const hit = boxContact(px, pz, dx, dz, fx, fz, half + radius, radius, gx, gz, car.length * 0.5, car.radius);
    if (!hit || (best && best.depth >= hit.depth)) continue;
    // Traffic follows a lane: only the impulse along its path can change its speed.
    hit.vx = vx; hit.vz = vz; hit.kind = 'vehicle';
    // Only live lane vehicles own a mutable speed. Parked or externally
    // positioned objects remain fixed, even if a player leans on the throttle.
    if (car.lane) hit.car = car;
    hit.alignment = gx * hit.nx + gz * hit.nz;
    hit.mass = car.kind === 'bus' ? 3400 : car.kind === 'suv' ? 2100 : 1450;
    best = hit;
  }
  return best;
}

// Keep the camera and look-at splines on the same parameter while spacing camera travel by distance.
export function sampleArc(pointAt, segments = 512) {
  const distances = new Float64Array(segments + 1);
  let previous = pointAt(0);
  for (let i = 1; i <= segments; i++) {
    const next = pointAt(i / segments);
    distances[i] = distances[i - 1] + Math.hypot(next.x - previous.x, next.y - previous.y, next.z - previous.z);
    previous = next;
  }
  const length = distances[segments];
  return {
    progressAt(t) {
      const sample = clamp(t, 0, 1) * segments, lo = Math.floor(sample);
      if (lo === segments || !length) return clamp(t, 0, 1);
      return (distances[lo] + (distances[lo + 1] - distances[lo]) * (sample - lo)) / length;
    },
    parameterAt(progress) {
      const distance = clamp(progress, 0, 1) * length;
      if (!length) return clamp(progress, 0, 1);
      if (distance === length) return 1;
      let lo = 0, hi = segments;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (distances[mid] <= distance) lo = mid; else hi = mid;
      }
      const span = distances[hi] - distances[lo];
      return (lo + (span ? (distance - distances[lo]) / span : 0)) / segments;
    },
  };
}
