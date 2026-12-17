const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const engine = { window: {}, console };
runInNewContext(readFileSync(join(__dirname, '../accra3d/engine.min.js'), 'utf8'), engine);
const T = engine.window.THREE;
const parts = import('../accra3d/city-parts.js');

function equalShape(actual, original) {
  for (const key of ['position', 'normal']) {
    assert.deepEqual(actual.attributes[key].array, original.attributes[key].array, key);
  }
  assert.deepEqual(actual.index.array, original.index.array);
}
test('Accra block and roof templates preserve exact city vertices, normals and indices', async () => {
  const { cityParts } = await parts, { box, roof } = cityParts(T);
  for (let i = 0; i < 256; i++) {
    const w = 10 + i * 0.034, h = i % 7 === 0 ? 0.05 : 4 + i * 0.239, d = 10 + i * 0.059;
    const place = g => g.rotateY(i * 0.031).translate(877 - i * 3.9, 0.3 + i * 0.909, i * 5.135 - 600);
    const pitched = g => place(g.scale(w * 0.78, 2.4, d * 0.78));
    equalShape(place(box(w, h, d)), place(new T.BoxGeometry(w, h, d).translate(0, h / 2, 0)));
    equalShape(pitched(roof()), pitched(new T.ConeGeometry(1, 1, 4, 1).rotateY(Math.PI / 4)));
  }
});

test('mutating and disposing a city part does not affect another part or a future build', async () => {
  const { cityParts } = await parts, first = cityParts(T), next = cityParts(T);
  for (const key of ['box', 'roof']) {
    const make = factory => factory[key](13.45, 8.78, 15.99);
    const a = make(first), b = make(first);
    a.scale(2, 3, 4).rotateY(0.9);
    a.index.array.fill(0);
    a.dispose();
    equalShape(b, make(next));
    equalShape(make(first), make(next));
  }
});
