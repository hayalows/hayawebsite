const { chromium } = require(process.env.PW);
const path = require('path'), fs = require('fs');
const out = path.join(__dirname, 'shots', process.argv[2] || 'weather'); fs.mkdirSync(out, { recursive: true });
const base = process.env.BASE || 'http://localhost:8001';
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  for (const w of (process.env.W || 'dry,wet,rain').split(',')) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base + '/accra3d/?debug&weather=' + w);
    await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
    await page.waitForTimeout(9000);
    for (const [name, p, t] of [['street', [-16, 2.2, -70], [-6, 1.5, 0]], ['corner', [30, 6, -150], [-40, 0, -60]]]) {
      await page.evaluate(([p, t]) => { const { camera, controls } = window.__accra; camera.position.set(...p); controls.target.set(...t); controls.update(); }, [p, t]);
      await page.evaluate(() => { document.querySelector('#info')?.classList.add('hide'); document.querySelectorAll('.label, #hint').forEach((e) => e.style.display = 'none'); });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(out, `${w}-${name}.png`) });
    }
    await page.close();
  }
  await browser.close();
})();
