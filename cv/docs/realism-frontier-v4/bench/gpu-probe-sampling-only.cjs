// GPU cost of wet-mode reflections: main frame (+ one probe face) vs main frame with the probe off.
const { chromium } = require(process.env.PW);
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:8001/accra3d/?debug&weather=' + (process.argv[2] || 'wet'));
  await page.waitForFunction(() => window.__accra && document.body.dataset.sceneState === 'ready', null, { timeout: 180000 });
  await page.waitForTimeout(8000);
  const res = await page.evaluate(async () => {
    const { renderer, scene, camera, look, probe } = window.__accra;
    const gl = renderer.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const real = renderer.render.bind(renderer); renderer.render = () => {};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const eye = new window.__accra.THREE.Vector3();
    const views = [[[-16, 2.2, -70], [-6, 1.5, 0]], [[30, 6, -150], [-40, 0, -60]], [[-160, 70, 260], [0, 0, 0]]];
    const frame = (withProbe) => {
      if (withProbe && !window.__filled) { window.__filled = 1; renderer.render = real; for (let f = 0; f < 6; f++) { look.setProbe(null); eye.set(camera.position.x, -Math.max(camera.position.y, 1.2), camera.position.z); probe.update(scene, eye, []); } look.setProbe(probe.texture, probe.eye); renderer.render = () => {}; } else if (withProbe) look.setProbe(probe.texture, probe.eye);
      else if (!withProbe) look.setProbe(null);
      real(scene, camera);
    };
    const time = async (withProbe) => { const v = []; for (let k = 0; k < 12; k++) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); frame(withProbe); gl.endQuery(tq.TIME_ELAPSED_EXT); while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await sleep(3); if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) v.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); } v.sort((a, b) => a - b); return v[v.length >> 2]; };
    const out = { on: [], off: [] };
    for (let r = 0; r < 6; r++) for (const on of [true, false]) {
      let sum = 0; for (const [p, t] of views) { camera.position.set(...p); camera.lookAt(...t); camera.updateMatrixWorld(); for (let i = 0; i < 6; i++) frame(on); sum += await time(on); }
      out[on ? 'on' : 'off'].push(+(sum / views.length).toFixed(1));
    }
    return out;
  });
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  console.log('probe on ', res.on.join(' '), ' median', med(res.on)); console.log('probe off', res.off.join(' '), ' median', med(res.off));
  await browser.close();
})();
