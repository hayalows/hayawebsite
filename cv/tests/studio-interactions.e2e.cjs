// Run against the real bundled L200 page: CHROME=/usr/bin/chromium node cv/tests/studio-interactions.e2e.cjs
// Use CV_ROOT=/absolute/path/to/cv to test a different build with the same checks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const cv = path.resolve(process.env.CV_ROOT || path.join(__dirname, '..'));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/analytics-tracker.js') return res.writeHead(204).end();
  const file = path.resolve(cv, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
  if (!file.startsWith(cv + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
const errors = [], failures = [];
async function check(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (error) { failures.push(name); console.log('FAIL ' + name + ': ' + error.message); }
}
async function ready(page) {
  await page.waitForFunction(() => document.body.dataset.sceneState === 'ready');
  assert.equal(await page.locator('[data-scene-controls]').evaluate(el => el.hidden), false);
}
async function showroom(page) {
  await page.waitForFunction(() => document.body.dataset.mode === 'showroom' && !document.body.dataset.driveCamera);
}
async function signPoint(page) {
  return page.evaluate(() => {
    const { showroom, camera } = window.__pkm;
    const r = document.getElementById('view').getBoundingClientRect();
    const location = showroom.sign.getWorldPosition(camera.position.clone()).project(camera);
    return { x: r.x + (location.x + 1) / 2 * r.width, y: r.y + (1 - location.y) / 2 * r.height };
  });
}
const signColour = page => page.evaluate(() => window.__pkm.showroom.signM.emissive.getHex());
const coneHit = page => page.evaluate(() => {
  // Place a synthetic contact beside the cone; the course runs the true
  // impact/flight path. Use real keyboard/menu actions to reset afterwards.
  const course = window.__pkm.course, cone = course.cones[0];
  course.animate(.05, { x: cone.home.x - .2, z: cone.home.z, vx: 8, vy: 0, yaw: 0 });
  return cone.knocked && cone.mesh.position.distanceTo(cone.home) > 0;
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-breakpad', '--disable-background-networking', '--mute-audio',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 700 }, deviceScaleFactor: .625, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(65000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/l200/?debug&mode=drive&quality=low&car=regent');
    await ready(page);
    await check('direct link reaches Regent track, cockpit and accepts first key', async () => {
      assert.equal(await page.getByLabel('Camera view').inputValue(), 'chase');
      assert.equal(await page.locator('#view').evaluate(el => el === document.activeElement), true);
      await page.getByLabel('Camera view').selectOption('cabin');
      assert.equal(await page.locator('body').getAttribute('data-drive-camera'), 'cabin');
      await page.keyboard.down('w');
      try { await page.waitForFunction(() => +document.querySelector('[data-spd]').textContent >= 2); }
      finally { await page.keyboard.up('w'); }
    });
    await check('keyboard R restores the same knocked cone as the reset menu', async () => {
      assert.equal(await coneHit(page), true);
      await page.keyboard.press('r');
      assert.equal(await page.evaluate(() => window.__pkm.course.cones[0].knocked), false);
    });
    await check('menu reset still restores the cone and returns input to the canvas', async () => {
      // Also clean up after the previous check on the old bundle.
      if (!await page.evaluate(() => window.__pkm.course.cones[0].knocked)) assert.equal(await coneHit(page), true);
      await page.getByLabel('More driving controls').click();
      await page.getByRole('button', { name: 'Reset car and cones' }).click();
      assert.equal(await page.evaluate(() => window.__pkm.course.cones[0].knocked), false);
      assert.equal(await page.locator('#view').evaluate(el => el === document.activeElement), true);
    });
    await page.getByRole('button', { name: /Showroom/ }).click();
    await showroom(page);
    await check('keyboard paint selection preserves focus and navigation', async () => {
      const paint = page.locator('[data-paint="1"]');
      await paint.press('Space');
      assert.equal(await paint.getAttribute('aria-pressed'), 'true');
      assert.equal(await paint.evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('[data-paint="2"]').evaluate(el => el === document.activeElement), true);
    });
    await check('right mouse button does not activate an interactive showroom sign', async () => {
      const pt = await signPoint(page), before = await signColour(page);
      assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).id, pt), 'view');
      await page.mouse.click(pt.x, pt.y, { button: 'right' });
      assert.equal(await signColour(page), before);
    });
    await check('ordinary left mouse click still activates the showroom sign', async () => {
      const pt = await signPoint(page), before = await signColour(page);
      await page.mouse.click(pt.x, pt.y);
      assert.notEqual(await signColour(page), before);
    });
    await check('a drag that returns to its starting point does not count as a click', async () => {
      const pt = await signPoint(page), before = await signColour(page);
      // Disable the orbit response for this gesture only. The picking target
      // stays under the cursor, making drag filtering independent of inertia.
      await page.evaluate(() => { window.__pkm.controls.enabled = false; });
      try {
        await page.mouse.move(pt.x, pt.y);
        await page.mouse.down();
        await page.mouse.move(pt.x + 24, pt.y);
        await page.mouse.move(pt.x, pt.y);
        await page.mouse.up();
      } finally { await page.evaluate(() => { window.__pkm.controls.enabled = true; }); }
      assert.equal(await signColour(page), before);
    });
    await check('a genuine tap after a drag still activates the sign', async () => {
      const pt = await signPoint(page), before = await signColour(page);
      await page.mouse.click(pt.x, pt.y);
      assert.notEqual(await signColour(page), before);
    });
    await check('changing graphics after exiting the direct track stays in showroom with latest paint and mood', async () => {
      await page.locator('button[data-mood="night"]').click();
      const paintName = await page.locator('#paintName').textContent();
      const quality = page.getByLabel('Rendering quality');
      await Promise.all([
        page.waitForEvent('domcontentloaded'),
        quality.selectOption('auto'),
      ]);
      await ready(page);
      assert.equal(await page.locator('body').getAttribute('data-mode'), 'showroom');
      assert.equal(await page.locator('#vname').textContent(), 'Regent');
      assert.equal(await page.locator('#paintName').textContent(), paintName);
      assert.equal(await page.locator('button[data-mood="night"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await quality.inputValue(), 'auto');
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
