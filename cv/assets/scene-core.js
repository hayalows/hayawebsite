// Keep each original vertex (including seam normals and UVs) once. Never
// weld by position: the polished edges and window reveals need hard normals.
export function pack(THREE, parts) {
  let vertices = 0, corners = 0, colored = false;
  for (const g of parts) {
    vertices += g.attributes.position.count;
    corners += g.index?.count ?? g.attributes.position.count;
    colored ||= !!g.attributes.color;
  }
  const result = new THREE.BufferGeometry();
  const index = vertices < 65535 ? new Uint16Array(corners) : new Uint32Array(corners);
  const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const color = colored ? new Float32Array(vertices * 3).fill(1) : null;
  let base = 0, cursor = 0;
  for (const g of parts) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const a = g.attributes, n = a.position.count, src = g.index?.array;
    position.set(a.position.array, base * 3);
    normal.set(a.normal.array, base * 3);
    if (a.uv) uv.set(a.uv.array, base * 2);
    if (a.color) color.set(a.color.array, base * 3);
    if (src) for (let i = 0; i < src.length; i++) index[cursor++] = base + src[i];
    else for (let i = 0; i < n; i++) index[cursor++] = base + i;
    base += n;
  }
  result.setIndex(new THREE.BufferAttribute(index, 1));
  for (const [name, data] of Object.entries({ position, normal, uv, color })) {
    if (data) result.setAttribute(name, new THREE.BufferAttribute(data, name === 'uv' ? 2 : 3));
  }
  return result;
}

// Seconds between consecutive active frames. Require sustained headroom
// before restoring pixels, and ignore first-frame compilation and idle gaps.
export function resolutionBudget(max, apply) {
  let ratio = max, elapsed = 0, frames = 0, fast = 0;
  const floor = Math.min(max, 0.72);
  return dt => {
    if (!dt || dt > 1) { elapsed = frames = fast = 0; return; }
    frames++;
    elapsed += dt;
    if (elapsed < 1 || frames < 4) return;
    const fps = frames / elapsed;
    fast = fps > 55 ? fast + 1 : 0;
    frames = elapsed = 0;
    const next = fps < 44 ? Math.max(floor, ratio * 0.82)
      : fast >= 4 ? Math.min(max, ratio + 0.1) : ratio;
    if (next !== ratio) { fast = 0; apply(ratio = next); }
  };
}
