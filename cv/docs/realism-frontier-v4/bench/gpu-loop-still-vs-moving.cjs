// Real loop cost in wet mode with the probe scheduler: GPU time of everything the page draws per
// rAF tick (timer query spans the whole frame), camera still vs camera moving, probe on vs off.
const { chromium } = require(process.env.PW);
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:8001/accra3d/?debug&weather=wet');
  await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  const res = await page.evaluate(async () => {
    const { renderer, camera, controls, look } = window.__accra, gl = renderer.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sample = async (moving, probeOff) => {
      const vals = [];
      const origSet = look.setProbe; if (probeOff) look.setProbe = () => { origSet.call(look, null); };
      for (let k = 0; k < 40; k++) {
        if (moving) { camera.position.x += 0.6; controls.target.x += 0.6; controls.update(); }
        const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        gl.endQuery(tq.TIME_ELAPSED_EXT);
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await sleep(2);
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) vals.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
      }
      look.setProbe = origSet;
      vals.sort((a, b) => a - b); return +vals[vals.length >> 1].toFixed(1);
    };
    camera.position.set(-16, 2.2, -70); controls.target.set(-6, 1.5, 0); controls.update(); await sleep(1500);
    const out = {};
    for (const [k, m, off] of [['still, probe', false, false], ['still, no probe', false, true], ['moving, probe', true, false], ['moving, no probe', true, true]]) { out[k] = []; }
    for (let r = 0; r < 3; r++) for (const [k, m, off] of [['still, probe', false, false], ['still, no probe', false, true], ['moving, probe', true, false], ['moving, no probe', true, true]]) out[k].push(await sample(m, off));
    return out;
  });
  for (const k in res) console.log(k.padEnd(18), res[k].join(' '));
  await browser.close();
})();
