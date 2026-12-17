// Run against a local server rooted at cv/. Uses the same legacy colour
// adapter and light rig as the fallback, independent of the saved probe.
const { chromium } = require('playwright');
const { deflateSync } = require('node:zlib');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--enable-unsafe-swiftshader'] });
  try {
    const { encodeProbeSource } = await import('./src/probe-codec.js');
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:8001/l200/src/README.md');
    const bytes = await page.evaluate(async () => {
      await import('/accra3d/engine.min.js');
      const { adaptLegacyThree } = await import('/l200/src/legacy.js');
      const { buildShowroom } = await import('/l200/src/world.js');
      const T = adaptLegacyThree(window.THREE);
      const renderer = new T.WebGLRenderer({ antialias: true });
      renderer.outputEncoding = T.sRGBEncoding;
      renderer.physicallyCorrectLights = true;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      const room = buildShowroom({ THREE: T, quality: 'low', reflections: false });
      const target = new T.PMREMGenerator(renderer).fromScene(room.envScene('studio'), 0.03, 0.1, 100);
      if (target.width !== 768 || target.texture.encoding !== T.RGBEEncoding) throw Error('Unexpected probe format');
      const raw = new Uint8Array(768 * 768 * 4);
      renderer.readRenderTargetPixels(target, 0, 0, 768, 768, raw);
      const out = new Uint8Array(384 * 384 * 3);
      let n = 0;
      for (let y = 0; y < 768; y += 2) for (let x = 0; x < 768; x += 2) for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (const offset of [0, 1, 768, 769]) {
          const i = (y * 768 + x + offset) * 4;
          sum += raw[i + c] * 2 ** (raw[i + 3] - 128) / 255;
        }
        out[n++] = Math.max(0, Math.min(255, Math.round(184 + 20 * Math.log2(sum / 4))));
      }
      if (!out.some(Boolean)) throw Error('Empty environment');
      return Array.from(out);
    });
    writeFileSync(join(__dirname, 'studio-probe-v4.bin'), deflateSync(encodeProbeSource(bytes), { level: 9 }));
  } finally { await browser.close(); }
})();
