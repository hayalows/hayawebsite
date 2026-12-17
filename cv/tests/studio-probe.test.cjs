// The compressed light atlas and its decode must remain lossless through the
// CPU fast path. This is a full byte check, not a perceptual screenshot test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { deflateSync } = require('node:zlib');

const asset = path => readFileSync(join(__dirname, '../l200/', path));
const moduleURL = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const source = asset('src/probe.js').toString().replace("'./probe-codec.js'", "'" + moduleURL(asset('src/probe-codec.js')) + "'");
const codec = import(moduleURL(source));
const THREE = {
  DataTexture: class {
    constructor(data, width, height) { Object.assign(this, {data, width, height}); }
  },
  CubeUVReflectionMapping: 76, RGBEEncoding: 82
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
test('Studio light atlas equals the reference output for actual and edge-case input', async t => {
  const oldWindow = global.window;
  global.window = { DecompressionStream };
  t.after(() => { if (oldWindow === undefined) delete global.window; else global.window = oldWindow; });
  let data;
  t.mock.method(global, 'fetch', async path => {
    assert.equal(path, '/l200/studio-probe-v4.bin');
    return new Response(data);
  });
  const { loadProbe } = await codec;
  const stripes = Uint8Array.from({length:384*384*3}, (_, i) => i & 255);
  const tiles = Uint8Array.from({length:384*384*3}, (_, i) => (i / 24 | 0) & 1 ? 255 : 0);
  // Golden hashes from the previous, direct 9:3:3:1 reference interpolator.
  for (const [wire, digest] of [
    [asset('studio-probe-v4.bin'), '13f6ec9709ef1eb7e6e1d4101870a79a7cb6448ac04625b68da37ae3685386ae'],
    [deflateSync(stripes), 'c0b3dd97bf475b9364398d0386635fc752afe210e217bf3f73506b39d3b71926'],
    [deflateSync(tiles), 'f8a0e515c4d02910288f29e1a6842f223944504d5d740501a8d6568aecee9330']
  ]) {
    data = wire;
    const texture = await loadProbe(THREE);
    assert.ok(texture);
    assert.equal(texture.width, 768); assert.equal(texture.height, 768);
    assert.equal(texture.mapping, THREE.CubeUVReflectionMapping);
    assert.equal(texture.encoding, THREE.RGBEEncoding);
    assert.equal(texture.needsUpdate, true);
    assert.equal(hash(texture.data), digest);
  }
  for (data of [Buffer.of(0), deflateSync(Buffer.alloc(stripes.length + 5)), deflateSync(Buffer.alloc(5))]) {
    assert.equal(await loadProbe(THREE), null, 'invalid data must fall back to live light');
  }
  global.window = {};
  assert.equal(await loadProbe(THREE), null);
});
