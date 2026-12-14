const { test } = require('node:test');
const assert = require('node:assert/strict');

test('mixed batches preserve normals, UVs and vertex colours across seams', async () => {
  const { pack } = await import('../assets/scene-core.js');
  const T = await import('three');
  const box = new T.BoxGeometry(1, 2, 3);
  const leaf = new T.PlaneGeometry().toNonIndexed();
  leaf.setAttribute('color', new T.BufferAttribute(new Float32Array(18).fill(0.25), 3));
  const batch = pack(T, [box, leaf]);
  assert.equal(batch.attributes.position.count, 30);
  assert.equal(batch.index.count, 42);
  assert.equal(batch.index.getX(36), 24);
  assert.equal(batch.attributes.color.getX(23), 1);
  assert.equal(batch.attributes.color.getX(24), 0.25);
  for (const key of ['position', 'normal', 'uv']) {
    const expanded = batch.toNonIndexed().attributes[key].array;
    assert.deepEqual([...expanded], [...box.toNonIndexed().attributes[key].array, ...leaf.attributes[key].array]);
  }
  const large = pack(T, Array(2800).fill(box));
  assert.ok(large.index.array instanceof Uint32Array);
  assert.ok(large.index.getX(large.index.count - 1) > 65535);
});

test('resolution falls under sustained demand, ignores idle, recovers without overshoot', async () => {
  const { resolutionBudget } = await import('../assets/scene-core.js');
  let ratio = 1.5;
  const frame = resolutionBudget(ratio, x => { ratio = x; });
  const run = (n, dt) => { for (let i = 0; i < n; i++) frame(dt); };
  run(100, 2);
  assert.equal(ratio, 1.5);
  run(200, 1 / 24);
  assert.equal(ratio, 0.72);
  run(120, 1 / 60);
  assert.equal(ratio, 0.72);
  run(2600, 1 / 60);
  assert.equal(ratio, 1.5);
});
