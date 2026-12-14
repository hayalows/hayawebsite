const { chromium } = require(process.env.PW);
(async () => {
  const b = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  await p.goto('http://localhost:8001/accra3d/?debug' + (process.argv[2] || ''));
  await p.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
  await p.waitForFunction(() => /ready|failed|no bounds/.test(window.__accra.skyVisStatus), null, { timeout: 120000 }).catch(() => {});
  console.log(await p.evaluate(() => window.__accra.skyVisStatus + ' ' + (window.__accra.skyVisibility ? JSON.stringify({ ms: Math.round(window.__accra.skyVisibility.ms), dims: window.__accra.skyVisibility.dims, box: window.__accra.skyVisibility.box.map(Math.round) }) : '')));
  await p.waitForTimeout(2000);
  for (const [name, pos, t] of [['street', [-16, 2.2, -70], [-6, 1.5, 0]], ['corner', [30, 6, -150], [-40, 0, -60]], ['aerial', [-160, 70, 260], [0, 0, 0]]]) {
    for (const on of [1, 0]) {
      await p.evaluate(([pos, t, on]) => { const { camera, controls, look } = window.__accra; camera.position.set(...pos); controls.target.set(...t); controls.update(); look.uniforms.pkmVisOn.value = on; controls.dispatchEvent({ type: 'change' }); document.querySelector('#info')?.classList.add('hide'); }, [pos, t, on]);
      await p.waitForTimeout(1200);
      await p.screenshot({ path: `shots/vis-${name}-${on ? 'on' : 'off'}.png` });
    }
  }
  console.log('errors', JSON.stringify(errs.slice(0, 3)));
  await b.close();
})();
