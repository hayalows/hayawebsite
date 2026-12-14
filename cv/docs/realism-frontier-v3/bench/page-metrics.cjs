// Before/after harness for Drive Studio and Accra 3D.
// usage: node measure.cjs <baseUrl> <label> [gpu|swiftshader]
// Instruments WebGL from navigation: draw calls, triangles per frame, buffer uploads,
// texture uploads, shader programs; times to ready; JS heap; frame times while active.
const { chromium } = require(process.env.PW || 'playwright');
const fs = require('fs'), path = require('path');
const base = process.argv[2] || 'http://localhost:8001', label = process.argv[3] || 'run', mode = process.argv[4] || 'gpu';
const out = path.join(__dirname, 'shots', label); fs.mkdirSync(out, { recursive: true });

const INSTRUMENT = `(() => {
  const S = window.__gl = { draws: 0, tris: 0, buffer: 0, texture: 0, programs: 0, frames: [], frameDraws: [], frameTris: [], renderer: '' };
  let fd = 0, ft = 0;
  const prim = (mode, count) => mode === 4 ? count / 3 : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue; const p = C.prototype;
    const wrap = (name, fn) => { const o = p[name]; if (!o) return; p[name] = function (...a) { fn.call(this, a); return o.apply(this, a); }; };
    wrap('drawElements', (a) => { S.draws++; fd++; const t = prim(a[0], a[1]); S.tris += t; ft += t; });
    wrap('drawArrays', (a) => { S.draws++; fd++; const t = prim(a[0], a[2]); S.tris += t; ft += t; });
    wrap('drawElementsInstanced', (a) => { S.draws++; fd++; const t = prim(a[0], a[1]) * a[4]; S.tris += t; ft += t; });
    wrap('drawArraysInstanced', (a) => { S.draws++; fd++; const t = prim(a[0], a[2]) * a[3]; S.tris += t; ft += t; });
    wrap('bufferData', (a) => { const d = a[1]; S.buffer += typeof d === 'number' ? d : d?.byteLength ?? 0; });
    wrap('bufferSubData', (a) => { S.buffer += a[2]?.byteLength ?? 0; });
    wrap('texImage2D', (a) => { const d = a[a.length - 1]; if (a.length >= 9) S.texture += (a[3] * a[4] * 4); else if (d && d.width) S.texture += d.width * d.height * 4; });
    wrap('texStorage2D', (a) => { S.texture += a[3] * a[4] * 4 * (a[1] > 1 ? 1.33 : 1); });
    wrap('linkProgram', () => { S.programs++; });
  }
  S.phases = []; const t0 = performance.now();
  const watch = () => { const el = document.querySelector('.scene-intro [role="status"]'); if (!el) return setTimeout(watch, 20);
    S.phases.push([Math.round(performance.now() - t0), el.textContent]);
    new MutationObserver(() => S.phases.push([Math.round(performance.now() - t0), el.textContent])).observe(el, { childList: true, characterData: true, subtree: true }); };
  document.addEventListener('DOMContentLoaded', watch);
  let last = 0;
  const tick = (t) => { if (fd) { S.frames.push(last ? t - last : 0); S.frameDraws.push(fd); S.frameTris.push(ft); } last = t; fd = 0; ft = 0; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})();`;

const args = mode === 'gpu'
  ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--disable-gpu-vsync', '--disable-frame-rate-limit']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const scenarios = [
  { name: 'l200-desktop', url: '/l200/?quality=high', vp: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { name: 'l200-desktop-auto', url: '/l200/', vp: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { name: 'l200-desktop-drive', url: '/l200/?quality=high&mode=drive', vp: { width: 1440, height: 900 }, dpr: 1, mobile: false, drive: true },
  { name: 'l200-mobile', url: '/l200/', vp: { width: 390, height: 844 }, dpr: 2, mobile: true },
  { name: 'l200-mobile-drive', url: '/l200/?mode=drive', vp: { width: 390, height: 844 }, dpr: 2, mobile: true, drive: true },
  { name: 'accra-desktop', url: '/accra3d/', vp: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { name: 'accra-mobile', url: '/accra3d/', vp: { width: 390, height: 844 }, dpr: 2, mobile: true },
];
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

(async () => {
  const browser = await chromium.launch({ headless: true, args, executablePath: process.env.CHROME || undefined });
  const prior = path.join(out, 'results.json'); const results = fs.existsSync(prior) ? JSON.parse(fs.readFileSync(prior, 'utf8')) : {};
  for (const sc of scenarios) {
    if (only && !only.test(sc.name)) continue;
    const ctx = await browser.newContext({ viewport: sc.vp, deviceScaleFactor: sc.dpr, isMobile: sc.mobile, hasTouch: sc.mobile });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(INSTRUMENT);
    const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
    const t0 = Date.now();
    await page.goto(base + sc.url, { waitUntil: 'load' });
    let ready = null;
    try { await page.waitForFunction(() => document.body.dataset.sceneState === 'ready' || document.body.dataset.sceneState === 'failed' || window.__ready, null, { timeout: 60000, polling: 50 }); ready = Date.now() - t0; } catch { ready = 'timeout'; }
    const state = await page.evaluate(() => document.body.dataset.sceneState || (window.__ready ? 'ready' : '?'));
    await page.waitForTimeout(2500);
    const atReady = await page.evaluate(() => ({ draws: __gl.draws, tris: __gl.tris, buffer: __gl.buffer, texture: __gl.texture, programs: __gl.programs }));
    await page.screenshot({ path: path.join(out, sc.name + '.png') });
    // active sampling window: hold throttle when driving, otherwise orbit drag
    await page.evaluate(() => { __gl.frames = []; __gl.frameDraws = []; __gl.frameTris = []; });
    if (sc.drive) {
      await page.keyboard.down('w'); await page.waitForTimeout(3000);
      await page.keyboard.down('a'); await page.waitForTimeout(1500); await page.keyboard.up('a');
      await page.waitForTimeout(1500); await page.keyboard.up('w');
      await page.screenshot({ path: path.join(out, sc.name + '-moving.png') });
    } else {
      const cx = sc.vp.width / 2, cy = sc.vp.height / 2;
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let i = 0; i < 60; i++) { await page.mouse.move(cx + Math.sin(i / 10) * 200, cy + Math.cos(i / 14) * 40); await page.waitForTimeout(80); }
      await page.mouse.up();
    }
    const active = await page.evaluate(() => {
      const f = __gl.frames.filter((x) => x > 0).sort((a, b) => a - b), n = f.length;
      const avg = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
      return { frames: n, fps: n ? 1000 / avg(f) : 0, p50ms: f[Math.floor(n * 0.5)] ?? 0, p95ms: f[Math.floor(n * 0.95)] ?? 0,
        drawsPerFrame: avg(__gl.frameDraws), trisPerFrame: avg(__gl.frameTris), maxTris: Math.max(0, ...__gl.frameTris) };
    });
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    const res = await page.evaluate(() => performance.getEntriesByType('resource').reduce((s, r) => ({ bytes: s.bytes + (r.encodedBodySize || 0), n: s.n + 1 }), { bytes: 0, n: 0 }));
    const gpu = await page.evaluate(() => { try { const g = document.createElement('canvas').getContext('webgl'); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); } catch { return '?'; } });
    const engine = await page.evaluate(() => window.__pkmEngine || 'r128');
    const phases = await page.evaluate(() => __gl.phases);
    results[sc.name] = { state, phases, readyMs: ready, engine, gpu, atReady, active, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), resources: res, errors: errors.slice(0, 5) };
    console.log(sc.name, JSON.stringify(results[sc.name]));
    await ctx.close();
  }
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close();
})();
