// Per-program compile timing (fresh browser each run = cold GPU shader cache).
// usage: node shaders.cjs <url-path>
const { chromium } = require(process.env.PW);
const INSTR = `(() => {
  const L = window.__progs = []; const src = new WeakMap(); const pend = new WeakMap();
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const p = C.prototype, ss = p.shaderSource, ap = p.attachShader, lk = p.linkProgram, gp = p.getProgramParameter;
    p.shaderSource = function (s, code) { src.set(s, code); return ss.call(this, s, code); };
    const att = new WeakMap();
    p.attachShader = function (pr, s) { (att.get(pr) || att.set(pr, []).get(pr)).push(s); return ap.call(this, pr, s); };
    p.linkProgram = function (pr) { pend.set(pr, performance.now()); return lk.call(this, pr); };
    p.getProgramParameter = function (pr, n) {
      const t0 = pend.get(pr); const r = gp.call(this, pr, n);
      if (t0 !== undefined) { pend.delete(pr); const codes = (att.get(pr) || []).map((s) => src.get(s) || '');
        const frag = codes.find((c) => /gl_FragColor|pc_fragColor|fragColor/.test(c) && !/gl_Position/.test(c)) || codes[1] || '';
        const name = (frag.match(/#define SHADER_NAME (\\S+)/) || [])[1] || (frag.match(/ShaderMaterial|RawShaderMaterial/) || ['custom'])[0];
        const defs = (frag.match(/(#define (USE_\\w+|PHYSICAL|CLEARCOAT|STANDARD)|NUM_\\w+ \\d+|SHADOWMAP_TYPE_\\w+)/g) || []).map((d) => d.replace('#define ', '')).join(' ');
        L.push({ ms: Math.round(performance.now() - t0), name, len: frag.length, defs }); }
      return r;
    };
  }
})();`;
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); await page.addInitScript(INSTR);
  const t0 = Date.now();
  await page.goto('http://localhost:8001' + process.argv[2]);
  await page.waitForFunction(() => document.body.dataset.sceneState === 'ready' || window.__ready, null, { timeout: 120000 });
  console.log('ready', Date.now() - t0);
  const L = await page.evaluate(() => window.__progs);
  L.sort((a, b) => b.ms - a.ms);
  console.log('programs', L.length, 'sum ms', L.reduce((s, x) => s + x.ms, 0));
  for (const x of L.slice(0, +(process.env.N || 14))) console.log(String(x.ms).padStart(6), x.name.padEnd(22), String(x.len).padStart(7), x.defs.slice(0, 260));
  await browser.close();
})();
