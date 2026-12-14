# Drive Studio source

`/l200/` is Drive Studio: two original PKM Motors vehicles (the Volta pickup and the Regent V8 SUV), a showroom and an outdoor proving ground. The same vehicles, physics and engine audio also power the drive mode in `/accra3d/`.

| File | What it does |
| --- | --- |
| `vehicles.js` | Builds both vehicles with three.js primitives. Uses only APIs that exist from r128 to current, so both pages can share it. |
| `physics.js` | Dynamic bicycle model, longitudinal and lateral load transfer to each tyre (front-biased roll stiffness), tyre load sensitivity, per-tyre surface grip, torque curves and an automatic gearbox. |
| `audio.js` | Synthesised engine (diesel or V8), turbo, horn, indicators, doors, tyre squeal and wind. |
| `drive.js` | Input (keyboard, touch, gamepad), cameras, dust, skid marks and the shared HUD. |
| `occlusion.js` | Bakes ambient occlusion into each vehicle in the browser: voxel grid plus short rays from every vertex, sliced over idle frames. |
| `world.js` | The PKM showroom and the Kumasi proving ground. |
| `studio.js` | Drive Studio page logic, UI and Easter eggs. |
| `accra.js` | Exports the shared modules for Accra 3D, which loads the driving bundle on demand. |

## Build

```sh
npm i --no-save --package-lock=false three@0.187.0 three128@npm:three@0.128.0 esbuild@0.25.12 playwright
PATH="$PWD/node_modules/.bin:$PATH" sh build.sh
npx esbuild src/studio-high.js --bundle --format=esm --minify --outfile=studio-high.js
```

Run the commands from `cv/l200/` after editing the source. The generated bundles are committed, because the site has no build step.

Engines: `engine-choice.js` (and the matching early script in `index.html`) gives capable computers the modern renderer (`studio-high.js`: reflective floor, night glow). Phones and weak graphics chips get Accra's three.js r128, which is often already cached. `legacy.js` teaches r128 modern colour rules, and the studio scales r128's environment light to match (0.45 in the showroom, 1.6 outdoors), so both engines render the same scene the same way. `tests/studio-engine.test.cjs` checks the colour match against modern three.js.


The shared geometry and resolution controls live in `cv/assets/scene-core.js`. The build also compiles Accra's scene and its reduced r128 namespace. Keep the published filenames and query versions in sync with the HTML preload links and scene shell.

If the showroom reflection rig changes, serve `cv/` on port 8001 and run `node bake.cjs` from `cv/l200/` with Playwright Chromium installed. Set CHROME to use another Chromium executable. Bump the probe URL in src/probe.js and rebuild. A missing probe, unsupported decompression or slow response falls back to the full live bake. Other lighting presets always use live lighting.

## Rendering notes

- `cv/assets/lookdev.js` is the shared look for both pages and both engines. It patches every lit material once, so it adds no shader programs: baked vertex occlusion (`pkmOcclusion`) applied to ambient and reflected light, and height fog with sun scattering in place of flat fog. Tune it with `setAtmosphere` and `setSun`. A material with its own shader step uses `look.extend(material, key, fn)` instead of `onBeforeCompile`.
- Shader compiling is the largest first-visit cost on Windows (ANGLE turns every program into D3D bytecode). `warmShaders()` in `studio.js` compiles every program the next frames need in parallel while the loader or the veil is up. That includes the variants for the floor mirror and the night composer, whose render targets skip tone mapping and so need their own programs. Rendering pauses until they are ready. If you add a render target, add it there.
- Light budget: every real light makes every lit shader longer. The light engine (r128) keeps one shadowed key light and the hemisphere light in the showroom. The rim, fill and sign glow live in the reflection environment as studio flags, plus an additive wash on the oak wall. The modern engine keeps them as lamps. Car interior and brake glows, and the track's street lamps, are emissive surfaces and additive decals rather than lights.
- The occlusion bake starts once the car is built and runs in 6 ms slices. Until a slice lands, meshes render without occlusion. `vehicle.occlusion` resolves when the bake is done, and `vehicle.occlusionStats` holds the timings, including the longest slice and step.
- Sky light, weather and Fresnel glass also live in `lookdev.js`. Accra turns on sky light with `look.enable({ sky: true })`, and weather on the first wet or rainy choice. The studio turns on neither, so its shaders are unchanged. Vehicle interior materials set `userData.pkmIndoor` and stay dry. See `cv/docs/realism-frontier-v3.md`.
- `holdOcclusion(promise)` delays every sliced occlusion bake until the promise settles. The studio holds it until its start-up shaders are compiled.
- Accra also uses `assets/sky-visibility.js` (sky visibility for every point, baked on the GPU at load and relit live by the sky) and `assets/reflection-probe.js` (wet-road reflections from a camera mirrored under the road). See `cv/docs/realism-frontier-v4.md`.
