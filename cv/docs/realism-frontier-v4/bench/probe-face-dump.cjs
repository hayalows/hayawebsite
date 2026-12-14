const { chromium } = require(process.env.PW); const fs = require('fs');
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:8001/accra3d/?debug&weather=wet');
  await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  const data = await page.evaluate(async () => {
    const { camera, controls, probe, renderer } = window.__accra;
    camera.position.set(-16, 2.2, -70); controls.target.set(-6, 1.5, 0); controls.update();
    await new Promise((r) => setTimeout(r, 1500));
    const n = probe.target.width, buf = new Uint8Array(n * n * 4), c = document.createElement('canvas'); c.width = n * 6; c.height = n; const g = c.getContext('2d');
    for (let f = 0; f < 6; f++) { renderer.readRenderTargetPixels(probe.target, 0, 0, n, n, buf, f); const img = g.createImageData(n, n);
      for (let y = 0; y < n; y++) img.data.set(buf.subarray((n - 1 - y) * n * 4, (n - y) * n * 4), y * n * 4); g.putImageData(img, f * n, 0); }
    return c.toDataURL('image/png').split(',')[1];
  });
  fs.writeFileSync('shots/probe-faces.png', Buffer.from(data, 'base64'));
  await browser.close();
})();
