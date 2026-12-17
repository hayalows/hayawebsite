// Keep the still and the links usable while the actual scene boots. The GL
// context is created ONCE, on the canvas that three.js will use, after the
// browser can paint. No engine/geometry downloads for a browser without GL.
const intro = document.querySelector('.scene-intro');
const preview = document.querySelector('.scene-preview');
const stage = document.querySelector('#stage');
const controls = document.querySelector('[data-scene-controls]');
const status = intro.querySelector('[role="status"]');
const retry = intro.querySelector('[data-scene-retry]');
const open = intro.querySelector('[data-scene-open]');
const studio = intro.dataset.scene === 'studio';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);
let phase = 'loading';
let remaining = 30000, started, deadline;
// Secondary terrain/lighting work must not starve the crossfade callback.
let reveal;
const revealed = new Promise(resolve => { reveal = resolve; });
function stopClock() {
  if (deadline !== undefined) {
    clearTimeout(deadline);
    remaining -= performance.now() - started;
    deadline = undefined;
  }
}
function visibilityChanged() {
  stopClock();
  // Frames pause in background tabs. Do not count that as a load failure.
  if (document.hidden || phase !== 'loading') return;
  started = performance.now();
  deadline = setTimeout(() => shell.fail('3D is taking too long to load. You can try again.'), remaining);
}
function stopLoading() {
  stopClock();
  document.removeEventListener('visibilitychange', visibilityChanged);
}
function showStills() {
  const modes = intro.querySelector('[data-stills]');
  if (!modes) return;
  modes.hidden = false;
  const sources = {volta: 'drive-studio', regent: 'regent'};
  const spec = modes.querySelector('[data-still-spec]');
  const select = (id) => {
    const path = '/assets/posters/' + sources[id];
    if (preview.getAttribute('src') !== path + '-1600.webp?v=3') {
      preview.srcset = path + '-900.webp?v=3 900w, ' + path + '-1600.webp?v=3 1600w';
      preview.src = path + '-1600.webp?v=3';
    }
    preview.alt = id === 'volta' ? 'The Volta pickup in the PKM showroom' : 'The Regent SUV in the PKM showroom';
    spec.textContent = id === 'volta' ? '2.8 L turbo-diesel · 150 kW · 500 Nm' : '6.2 L V8 · 313 kW · 624 Nm';
    for (const button of modes.querySelectorAll('[data-still]')) button.setAttribute('aria-pressed', button.dataset.still === id);
  };
  for (const button of modes.querySelectorAll('[data-still]')) button.addEventListener('click', () => select(button.dataset.still));
  let model = params.get('car');
  if (!model) {
    try { model = JSON.parse(localStorage.getItem('pkm.drive.car')); } catch {}
  }
  select(model === 'regent' ? 'regent' : 'volta');
}
const shell = {
  reducedMotion, revealed,
  get running() { return phase !== 'failed'; },
  progress(message) { if (phase === 'loading') status.textContent = message; },
  yieldFrame() { return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0))); },
  watchCanvas(canvas) {
    canvas.addEventListener('webglcontextlost', () => shell.fail('The 3D view lost its graphics connection.'), { once: true });
  },
  ready() {
    if (phase !== 'loading') return;
    stopLoading();
    // Do not dismiss the text route or hijack the next key press when the
    // interactive scene becomes ready while the visitor uses the still view.
    if (open && (intro.contains(document.activeElement) || intro.querySelector('details[open]'))) {
      phase = 'awaiting';
      document.body.dataset.sceneState = 'awaiting';
      status.textContent = 'The 3D view is ready.';
      open.hidden = false;
      if (document.activeElement === retry) open.focus({ preventScroll: true });
      retry.hidden = true;
      return;
    }
    activate();
  },
  fail(message) {
    if (phase === 'failed') return;
    const hadSceneFocus = controls.contains(document.activeElement) || stage.contains(document.activeElement) || document.activeElement === open;
    phase = 'failed';
    stopLoading();
    // A native modal stays in the top layer even when its parent is hidden.
    // Close scene dialogs before revealing the recovery links and moving focus.
    for (const region of [controls, stage]) {
      for (const dialog of region.querySelectorAll('dialog[open]')) dialog.close();
    }
    controls.hidden = stage.hidden = true;
    if (open) open.hidden = true;
    stage.setAttribute('inert', '');
    stage.setAttribute('aria-hidden', 'true');
    intro.hidden = preview.hidden = retry.hidden = false;
    intro.removeAttribute('inert');
    document.body.dataset.sceneState = 'failed';
    status.textContent = message;
    if (studio) showStills();
    reveal();
    if (hadSceneFocus) retry.focus({ preventScroll: true });
  },
};
function activate(focusCanvas = false) {
  phase = 'ready';
  document.body.dataset.sceneState = 'ready';
  stage.removeAttribute('inert');
  stage.removeAttribute('aria-hidden');
  const canvas = shell.gl.canvas;
  canvas.tabIndex = 0;
  if (studio && !canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', '3D showroom. Drag to orbit, scroll to zoom, click a door to open it.');
  controls.hidden = false;
  // Retain temporary compatibility with an old HTML file lacking the button.
  if (focusCanvas || intro.contains(document.activeElement)) canvas.focus({ preventScroll: true });
  intro.setAttribute('inert', '');
  const done = () => {
    if (phase === 'ready') intro.hidden = preview.hidden = true;
    reveal();
  };
  if (reducedMotion.matches) done(); else setTimeout(done, 720);
}
open?.addEventListener('click', () => {
  if (phase === 'awaiting') activate(true);
});
document.addEventListener('visibilitychange', visibilityChanged);
visibilityChanged();
shell.progress('Loading the 3D view…');
retry.href = location.href;

function preload(href, asFetch = false) {
  const link = document.createElement('link');
  link.rel = asFetch ? 'preload' : 'modulepreload';
  if (asFetch) { link.as = 'fetch'; link.crossOrigin = 'anonymous'; }
  link.href = href;
  document.head.appendChild(link);
}

async function start() {
  await shell.yieldFrame();
  if (!shell.running) return;
  const canvas = studio ? document.querySelector('#view') : document.createElement('canvas');
  const opts = { alpha: false, antialias: true, powerPreference: 'high-performance' };
  const gl = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts);
  if (!gl || gl.isContextLost()) return shell.fail('3D graphics are unavailable in this browser.');
  shell.gl = gl;
  if (studio) {
    const { chooseEngine } = await import('/l200/src/engine-choice.js?v=2');
    let saved;
    try { saved = JSON.parse(localStorage.getItem('pkm.drive.quality')); } catch {}
    const engine = chooseEngine(params.get('quality') || saved || 'auto', gl);
    window.__pkmEngine = engine;
    // Ask for the chosen engine, shared vehicle code and baked light in
    // parallel. The second renderer and the unused courses stay off the wire.
    preload(engine === 'modern' ? '/l200/studio-high.js?v=3' : '/accra3d/engine.min.js?v=4');
    preload('/l200/pkm-drive.js?v=20');
    if (engine === 'legacy' && window.DecompressionStream && (params.get('mood') || 'studio') === 'studio' && params.get('mode') !== 'drive') {
      preload('/l200/studio-probe-v4.bin', true);
    }
    const { startStudio } = await import('/l200/studio.js?v=21');
    if (shell.running && !gl.isContextLost()) await startStudio(shell);
    else shell.fail('The 3D view lost its graphics connection.');
  } else {
    preload('/accra3d/engine.min.js?v=4');
    preload('/accra3d/motion.js?v=3');
    if (['volta', 'regent'].includes(params.get('drive'))) {
      preload('/l200/pkm-drive.js?v=20');
      preload('/accra3d/drive-mode.js?v=21');
    }
    const { startAccra } = await import('/accra3d/city.min.js?v=23');
    if (shell.running && !gl.isContextLost()) await startAccra(shell);
    else shell.fail('The 3D view lost its graphics connection.');
  }
}
try {
  await start();
} catch (error) {
  console.error(error);
  const graphics = /WebGL|graphics context/i.test(error.message);
  shell.fail(graphics ? '3D graphics are unavailable in this browser.' : 'The 3D view couldn’t load. You can try again.');
}
