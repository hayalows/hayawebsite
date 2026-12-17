// The unsegmented blocks and pitched roofs share two topologies. Construct
// each once, but give every part its own writable arrays. worldUV replaces
// the UVs and pack copies the attributes before any part reaches the scene.
export function cityParts(THREE) {
  const block = new THREE.BoxGeometry(1, 1, 1);
  const pitch = new THREE.ConeGeometry(1, 1, 4, 1).rotateY(Math.PI / 4);
  function part(template) {
    return new THREE.BufferGeometry()
      .setIndex(template.index.clone())
      .setAttribute('position', template.attributes.position.clone())
      .setAttribute('normal', template.attributes.normal.clone());
  }
  return {
    box(w, h, d) {
      const g = part(block), p = g.attributes.position.array;
      // Preserve BoxGeometry's float32 corners *before* translating the
      // center to h/2. Even a small drift can move a facade's UV seam.
      for (let i = 0; i < p.length; i += 3) {
        p[i] *= w;
        p[i + 1] = Math.fround(p[i + 1] * h) + h / 2;
        p[i + 2] *= d;
      }
      return g;
    },
    roof() { return part(pitch); }
  };
}
