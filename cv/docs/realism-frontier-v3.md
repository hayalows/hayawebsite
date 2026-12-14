# Realism Frontier v3: weather, sky light and a cheaper frame (2026-12-14)

Continues from #22, #23 and #24. The baseline for every comparison below is production at `6216c67`.

The goal was GTA VI-class realism in a browser, used as a quality bar. Nothing was taken from that game: the cars, the city and every asset are original and built in code. The honest summary: the largest gains in this pass came from light and material response (weather, wetness, sky light, wear) and from GPU cost, not from new geometry.

## What changed

**Accra 3D**
- **Sky light from nine numbers.** Rough surfaces (most of a city) no longer sample the sky's cube map per pixel. Their ambient and reflected sky light comes from a 9-coefficient spherical-harmonic projection of the same sky. Glossy surfaces (glass, water, metal, car paint) keep the cube map.
- **Adaptive depth prepass on desktop GPUs.** Each pixel is shaded once. The prepass also times itself: every half minute or so it compares 45 frames with it against 45 without. It stays only if it is at least 3% faster, so a vsync-bound or CPU-bound machine drops it automatically.
- **Weather.** Scene settings → Weather: *Dry*, *After rain* or *Rain*. `?weather=wet|rain` in the URL works too. The weather shader code compiles on the first wet or rainy choice: it lengthens every lit shader, by about 1.7 s of start-up on an integrated GPU, so the dry city ships without it.
  - With reduced motion, the wet look and the cloud deck stay, but the streaks and ripples do not move.
  - Cabins stay dry: vehicle interiors opt out, and no drop falls within about 2 m of the camera.
  - Rain brings an overcast cloud deck, which also feeds the sky light, so the whole city turns to soft rain light.
  - The rain itself is 9,000 streaks (4,500 on phones) in one draw call with no per-frame uploads.
  - Every surface turns darker, more saturated and glossier.
  - Puddles form in the low spots of flat ground.
  - Raindrop rings ripple the puddles.
- **Wear** (with the weather code). Laterite dust climbs the first metre of every wall, and open ground varies in tone, so no surface reads as one flat colour.

**Drive Studio**
- The pickup's grille gained real depth: a matte cavity, a honeycomb mesh, three rounded titanium bars with polished lips, and a centre post.
- Both cars' headlamps gained projector modules: a chrome reflector bowl behind a domed lens.
- Glass now follows Fresnel: clear head-on, a mirror at grazing angles. The raked windscreen reflects the studio as a real one does.
- **Reduced-motion fix.** The studio draws only when something changes, so with reduced motion nothing requested a frame when the occlusion bake landed. The car stayed unshaded until the first touch. It now asks for a frame.
- **Shader contention fix.** The occlusion bake now waits until start-up shaders are compiled. On Windows both compete for the CPU, and slices used to stretch to 200–580 ms.

**Shared (`assets/`)**
- `lookdev.js`: sky light, weather, wear and Fresnel glass. A page turns sky light and weather on with `look.enable()`. Pages that do not (the showroom) compile exactly the shaders they did before. Every program on a page still carries the same code, so the program count does not grow.
- `weather.js`: the rain.
- `depth-prepass.js`: the adaptive prepass, unit-tested in `tests/depth-prepass.test.cjs`.

## Methods

**Spherical-harmonic sky light.**
- **Projection.** The sky is rendered once per sun change into a 6 × 32² float cube around the origin. Each texel's radiance L(ω) is projected onto the nine real SH basis functions with its solid angle, Δω = (2/N)² / (1 + u² + v²)^{3/2}: c_lm = Σ L(ω) Y_lm(ω) Δω. The sum is normalised so the solid angles total 4π. Texels brighter than 6 (the sun disc, already supplied by the directional light) are clipped.
- **Diffuse.** Irradiance uses Ramamoorthi and Hanrahan's cosine-lobe band weights (π, 2π/3, π/4), which reproduce irradiance from 9 coefficients to within a few percent.
- **Specular.** Radiance in the reflected direction uses band weights exp(−l(l+1)·a), with a = ¼·roughness². A GGX lobe narrows the higher bands less than a cosine lobe, and at roughness 1 this tends to the Lambert weights.
- **Cost.** About 30 multiply-adds per pixel, against two filtered cube-UV lookups with face selection and mip blending.
- **Horizon occlusion.** From street level, buildings hide the bottom of the sky, so reflections whose direction is below about 18° above the horizon are dimmed toward 0.3. Without this, wet ground mirrored an empty horizon and turned uniformly grey.

**Wet surfaces.**
- Porous surfaces darken by up to 50% and gain up to 30% saturation, after Lagarde's *Water drop* series (2013). Roughness drops to at most 0.24, and to 0.02 in puddles.
- Puddles are value noise in world space, combining a 17 m octave and a 2.7 m octave, kept only on surfaces within about 25° of level.
- Ripples: each 0.5 m cell holds at most one expanding ring on its own clock. The ring's slope tilts the normal, so puddles sparkle as rain falls.
- The noise uses an arithmetic hash (Hoskins, *Hash without Sine*). The usual `fract(sin(…))` hash cost far more on Intel GPUs: see the experiments.

**Depth prepass.**
- A colour-less pass writes depth for every opaque, normally blended, front-facing mesh. The full PBR pass then draws with `LessEqual` and shades each pixel once.
- Excluded:
  - cut-outs;
  - blended, transparent, offset and depth-less surfaces;
  - hidden proxies (the override material ignores `material.visible`);
  - back-face-only meshes;
  - anything with a render hook.
- Objects are classified every frame.
- Desktop only. Phone GPUs are tile-based and already remove hidden surfaces, so a prepass would only double the vertex work there.
- While the prepass is on, every opaque mesh is submitted twice, so `renderer.info` and the draw counts in the page metrics below are roughly double the real number of distinct draws. The prepass times itself and switches off where the extra submissions cost more than they save.

**Fresnel glass.** Alpha is raised with Schlick's term, a = mix(a, 1, 0.78·(1 − N·V)⁵), so a reflection keeps its strength instead of fading with the tint.

**Glossy or rough.** A material keeps the cube map if it is physical (clearcoat), metallic (> 0.4), smooth (roughness < 0.5) or see-through (opacity < 0.95). Everything else uses the SH sky light. Classification runs whenever the scene gains objects, before their first frame, so a glossy material compiles once.

**Rain.** Every streak is stored once. The vertex shader moves it with time and wraps it in a 70 × 34 × 70 m box that travels with the camera (positions are taken modulo the box, relative to the camera). Each streak's tail trails up-wind by about one frame's fall, so it reads as motion blur.

## Measurements

All measured on one laptop: Windows 11, Intel UHD Graphics 620, Chrome headless with `--use-angle=d3d11`. The CPU was held at 798 of 1,896 MHz for most of the session, so:

- **GPU numbers** come from `EXT_disjoint_timer_query_webgl2`, with variants alternated inside one page and percentiles reported.
- **Page numbers** are interleaved runs, production then this branch, each in a fresh browser with a cold shader cache.
- "Phone" rows use an emulated 390 × 844 viewport at DPR 2 on the same laptop, not a real phone.

**GPU frame time, Accra, one build, variants alternated in-page** (1440 × 900, three camera views, 12 rounds):

| Variant | min | p25 | median |
| --- | --- | --- | --- |
| SH sky light (new) | 20.3 ms | 25.0 ms | 28.6 ms |
| Cube map on every surface (old path) | 24.6 ms | 27.3 ms | 31.7 ms |
| No depth prepass | 18.6 ms | 20.1 ms | 21.1 ms |
| Depth prepass | 16.1 ms | 17.1 ms | 17.9 ms |
| PCF vs PCF-soft shadows | 25.8 vs 26.0 ms | 31.5 vs 32.2 ms | no difference |

The two pairs were measured in separate sessions, so compare within a pair, not across.

At phone resolution the GPU takes about 5 ms a frame either way (sky light 5.1 vs cube map 5.5 ms median). The phone case is CPU-bound.

**GPU frame time, production vs this branch** (dry weather; frozen cameras; 25th percentile of 16 frames; median of 4 page loads per build):

| View | Production | This branch | Saving |
| --- | --- | --- | --- |
| Street level | 34.5 ms | 33.1 ms | 4 % |
| Overview | 33.7 ms | 25.4 ms | 25 % |
| Jubilee House | 29.6 ms | 23.6 ms | 20 % |

Rain mode costs 10–31% more GPU time than production's dry scene (streaks, ripples, the extra weather code). It is opt-in.

**Page metrics, production → this branch** (two interleaved rounds, both shown):

| Scenario | Ready (s) | FPS while moving | p95 frame (ms) | Draws / frame | Programs |
| --- | --- | --- | --- | --- | --- |
| Accra, desktop | 6.8 / 6.5 → 8.7 / 7.3 | 21.4 / 22.0 → 24.1 / 23.1 | 72 / 69 → 53 / 53 | 310 → 507* | 38 → 35 |
| Accra, phone | 5.1 / 5.4 → see below | 46.5 / 57.6 → see below | 36 / 33 → 40 / 36 | 291 → 291 | 36 → 32 |
| Drive Studio, modern | 8.4 / 9.0 → 8.5 / 10.0 | 26.6 / 25.6 → 24.6 / 25.0 | 67 / 73 → 80 / 87 | 268 → 280 | 50 → 52 |
| Drive Studio, light engine | 9.5 / 9.7 → 10.4 / 9.2 | 48.8 / 47.3 → 49.1 / 44.9 | 49 / 47 → 46 / 49 | 132 → 138 | 16 → 17 |
| Drive Studio, phone | 9.3 / 13.2 → 9.8 / 17.7 | 97.4 / 82.9 → 101.3 / 85.4 | 23 / 29 → 23 / 25 | 128 → 134 | 16 → 17 |

\* Prepass submissions included: about 200 of these draws are depth-only.

In that run, Accra on the phone viewport lost about a fifth of its frame rate. The cause was the sky-light coefficients, uploaded as an array uniform. three.js re-sends array uniforms on every material switch, while single vec3 uniforms are cached. With the coefficients split into nine vec3 uniforms, three more interleaved rounds gave:

| | Ready (s) | FPS |
| --- | --- | --- |
| Production | 12.3 / 6.6 / 6.3 | 43.8 / 45.2 / 55.0 |
| This branch | 9.6 / 7.5 / 6.4 | 50.7 / 44.7 / 49.2 |

That is parity within noise.

**Other measured costs and savings:**

- **Weather code:** about 1.7 s more Accra start-up when compiled in (phone viewport, three rounds: 8.2 s vs 6.5 s). It is now compiled only on the first wet or rainy choice.
- **Occlusion bake (Drive Studio):** it waits until the shader compile is done, so 0–2 slices had run at ready, against up to 32 before. Its longest slice is 32–35 ms, and it uses about 0.5 s of CPU in total.
- **Transfer:** +10 to +13 KB per page.
- **Asset sizes:** no new textures or models. Weather, wear, rain and sky light are all code.
- **Memory:** geometry upload and texture memory are unchanged except Drive Studio's +0.1–0.4 MB, from the grille and lamp meshes. JS heap readings vary by garbage-collection timing and show no trend.

## Before and after

![Accra street: dry, after rain, rain](realism-frontier-v3/accra-weather-street.jpg)
![Accra corner: dry, after rain, rain](realism-frontier-v3/accra-weather-corner.jpg)
![Sky light parity: cube map vs SH](realism-frontier-v3/accra-skylight-parity.jpg)
![Volta front end](realism-frontier-v3/volta-front.jpg)

## Experiments and failures

- **Feature leak into the showroom.** The first version put sky-light and weather code into every lit shader on every page. Drive Studio's ready time jumped past 60 s, because Windows compile time grows with shader length. Fixed with `look.enable()`: the showroom compiles exactly what it did before.
- **Engine detection.** The first sky-light patch picked variable names by searching the shader for `geometry.normal`. At `onBeforeCompile` the shader is still unexpanded `#include` lines, so the search failed and every Accra program failed to compile. Fixed by using identifiers both engines share (`normal`, `vViewPosition`, `roughnessFactor`).
- **`sin()` hash.** With the classic `fract(sin(dot(…)))` hash, the wear term measured as a large share of the frame. The arithmetic hash and one octave instead of two cut wear to about 1–2 ms of GPU time.
- **Black holes from the prepass.**
  - The prepass first kept its exclusion list for a second at a time. Objects that change state at run time (night glows, multiply shadow blobs) then wrote depth they never drew, punching black shapes in the ground. Bisecting objects from real frames found the cause.
  - Fix: blended and hidden materials are excluded, and classification runs every frame.
  - A unit test now covers the rules (`tests/depth-prepass.test.cjs`).
- **Grey wet ground.** Smooth wet ground at street-level angles mirrored the low sky and lost all colour. Horizon occlusion and wet-albedo saturation fixed it.
- **Overcast too bright.** A first cloud deck at about 4× sky luminance lit the city white through the sky light. It is now matched to horizon luminance.
- **Shadow filter.** `PCFShadowMap` vs `PCFSoftShadowMap` made no measurable difference, so the soft filter stays. Shadows in total cost about 5 ms.
- **Timing noise.** The laptop ran at 798 MHz of 1,896 MHz (power or thermal limit) for most of the session. Timings taken across separate page loads swung 2× between identical runs. All GPU comparisons therefore use `EXT_disjoint_timer_query_webgl2`, with variants alternated within one page and percentiles reported. Page-level numbers are interleaved runs, baseline then new, each in a fresh browser.

## Limitations

- **No true reflections of objects.** Wet roads and puddles reflect the sky light and the sun, not the cars and buildings around them. Screen-space or planar reflections would add that, at roughly the cost of a second scene render, which this GPU budget does not allow. A street-level cube probe refreshed one face per frame is the most promising next step.
- **Band-limited sky light.** Nine coefficients cannot show sharp sky features in rough reflections. That is invisible on rough materials, and glossy ones keep the cube map.
- **Accra only, on request.** Weather runs in Accra, and only after a wet or rainy choice. Drive Studio's track has no weather, because the showroom shares its engine instance and would pay the compile cost.
- **Geometry.** Vehicle geometry changed only at the front end (grille and lamps). The bodies are the curved, extruded profiles from earlier passes.
- **Devices.** Measured on one Windows laptop with integrated graphics. The prepass is off on phones, and real phone GPUs were not measured.
- **Two-engine compatibility.** Every shader change must run on both r128 and current three.js, which rules out features only one engine supports.

## Reproducing

The scripts in `cv/docs/realism-frontier-v3/bench/` need Playwright, a Chrome executable (`CHROME`) and the Playwright package path (`PW`). Serve `cv/` on port 8001 (`node serve.cjs <cv> 8001`) and, for A/B tests, a baseline checkout on port 8002. Then:

- `gpu-variants-*.cjs`: in-page GPU A/B of one build.
- `gpu-ab-builds.cjs [rounds] [query]`: GPU-timed comparison of two builds from identical cameras.
- `page-metrics.cjs`: ready time, FPS, draws, triangles, memory and transfer.
- `shader-compile-profile.cjs`: per-program compile times.
- `weather-shots.cjs`: street-level weather screenshots.

`?debug` on Accra exposes the renderer as `window.__accra` for these scripts.

## Rollback

Revert the merge commit on `main` (Vercel redeploys), or promote the previous production deployment (sha `6216c67`) in the Vercel dashboard.
