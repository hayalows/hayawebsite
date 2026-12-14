// A/B GPU frame cost of two builds of Accra with identical frozen cameras.
// usage: node gpuab.cjs [rounds] [query]  -> prints median ms/frame per view, per build, and saves
// a screenshot of each view (shots/gpuab/<build>-<view>.png) for visual parity.
const { chromium } = require(process.env.PW);
const fs = require('fs'), path = require('path');
const VIEWS = { street: [[-30, 9, -40], [40, 4, 60]], overview: [[-160, 70, 260], [0, 0, 0]], jubilee: [[-120, 40, -180], [10, 20, -60]] };
const BUILDS = { before: 'http://localhost:8002', after: 'http://localhost:8001' };
const rounds = +(process.argv[2] || 3), query = process.argv[3] || '';
fs.mkdirSync(path.join(__dirname, 'shots/gpuab'), { recursive: true });
(async () => {
  const res = {};
  for (let r = 0; r < rounds; r++) for (const [name, base] of Object.entries(BUILDS)) {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base + '/accra3d/?debug' + query);
    await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
    await page.waitForTimeout(8000); // later build stages and the first env refresh
    for (const [view, [p, t]] of Object.entries(VIEWS)) {
      const ms = await page.evaluate(async ([p, t]) => {
        const { renderer, scene, camera } = window.__accra;
        const gl = renderer.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        if (!window.__real) { window.__real = renderer.render.bind(renderer); renderer.render = () => {}; }
        // the page's own frame path (prepass where the build has one)
        const frame = () => (window.__accra.prepass && window.__accra.prepass.enabled ? window.__accra.prepass.render(scene, camera) : window.__real(scene, camera));
        if (window.__accra.prepass) { const pp = window.__accra.prepass; const r0 = renderer.render; renderer.render = window.__real; window.__frame = () => { renderer.render = window.__real; pp.render(scene, camera); renderer.render = () => {}; }; }
        camera.position.set(...p); camera.lookAt(...t); camera.updateMatrixWorld();
        const draw = window.__frame || (() => window.__real(scene, camera));
        for (let i = 0; i < 4; i++) draw();
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), vals = [];
        for (let k = 0; k < 16; k++) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); draw(); gl.endQuery(tq.TIME_ELAPSED_EXT);
          while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await sleep(3); if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) vals.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
        vals.sort((a, b) => a - b); return vals[vals.length >> 2]; // 25th percentile: least affected by clock throttling
      }, [p, t]);
      (res[view] ??= { before: [], after: [] })[name].push(+ms.toFixed(1));
      if (r === 0) { await page.evaluate(() => (window.__frame || (() => window.__real(window.__accra.scene, window.__accra.camera)))()); await page.screenshot({ path: path.join(__dirname, 'shots/gpuab', `${name}${query.replace(/[^a-z]/g, '')}-${view}.png`) }); }
    }
    await browser.close();
  }
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  for (const [v, x] of Object.entries(res)) console.log(v.padEnd(9), 'before', x.before.join(' '), '-> median', med(x.before), '| after', x.after.join(' '), '-> median', med(x.after), `| ${((1 - med(x.after) / med(x.before)) * 100).toFixed(0)}% less`);
})();
