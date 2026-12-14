// In-page A/B (same page, same camera, variants alternated 6x) for the new Accra build.
const { chromium } = require(process.env.PW);
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:8001/accra3d/?debug' + (process.argv[2] || ''));
  await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  const res = await page.evaluate(async () => {
    const { renderer, scene, camera, look } = window.__accra;
    const gl = renderer.getContext(), px = new Uint8Array(4);
    const real = renderer.render.bind(renderer); renderer.render = () => {};
    const mats = new Set(); scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => mats.add(m)); });
    let cube = null; mats.forEach((m) => { if (m.userData?.pkmEnv && m.envMap) cube = m.envMap; });
    const rough = [...mats].filter((m) => m.isMeshStandardMaterial && !m.envMap);
    const sh = look.uniforms.pkmShOn.value, wz = look.uniforms.pkmWeather.value.z;
    const T = window.__accra.THREE, type0 = renderer.shadowMap.type;
    const recompile = () => mats.forEach((m) => { m.needsUpdate = true; });
    const V = {
      current: [() => {}, () => {}],
      pcf: [() => { renderer.shadowMap.type = T.PCFShadowMap; recompile(); }, () => { renderer.shadowMap.type = type0; recompile(); }],
      noShadows: [() => { renderer.shadowMap.enabled = false; recompile(); }, () => { renderer.shadowMap.enabled = true; recompile(); }],
    };
    const views = [[[-30, 9, -40], [40, 4, 60]], [[-160, 70, 260], [0, 0, 0]], [[-120, 40, -180], [10, 20, -60]]];
    const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!tq) return { error: 'no timer query' };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // GPU time of one frame from a TIME_ELAPSED query, independent of the CPU clock.
    const time = async () => {
      const qs = [];
      for (let i = 0; i < 10; i++) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); real(scene, camera); gl.endQuery(tq.TIME_ELAPSED_EXT); qs.push(q); }
      const vals = [];
      for (const q of qs) { while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await sleep(4); if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) vals.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
      vals.sort((a, b) => a - b); return vals[vals.length >> 1] ?? NaN;
    };
    const out = {}; for (const k in V) out[k] = [];
    for (let r = 0; r < +(window.__R || 12); r++) for (const k in V) {
      V[k][0](); for (const [p, t] of views) { camera.position.set(...p); camera.lookAt(...t); camera.updateMatrixWorld(); real(scene, camera); }
      let sum = 0; for (const [p, t] of views) { camera.position.set(...p); camera.lookAt(...t); camera.updateMatrixWorld(); real(scene, camera); sum += await time(); }
      out[k].push(+(sum / views.length).toFixed(1)); V[k][1]();
    }
    return { out, rough: rough.length, total: mats.size, cube: !!cube };
  });
  if (res.error) { console.log(res.error); await browser.close(); return; }
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const q = (a, f) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) * f)]; };
  for (const k in res.out) console.log(k.padEnd(8), 'min', q(res.out[k], 0), ' p25', q(res.out[k], 0.25), ' median', q(res.out[k], 0.5), ' n', res.out[k].length);
  console.log('materials', res.total, 'rough (SH)', res.rough, 'cube found', res.cube);
  await browser.close();
})();
