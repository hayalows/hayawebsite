# Realism Frontier v4: Afterlight, and a lighting model that can move (2026-12-14)

Continues from v3 (#25). Production at `ed245a5` is the baseline for every comparison here.

## What Afterlight does, and where it stops

The [case study](https://developers.openai.com/blog/building-afterlight-with-astra) and the [playable pool hall](https://afterlight-piscine-des-ormes.openai.chatgpt.site) describe this pipeline:

- **Offline lighting.** A CPU path tracer, written in C++, traces about 768 samples per lightmap pixel with up to five bounces. It bakes diffuse global illumination into lightmaps, plus a probe grid for objects without lightmaps. One bake took about 41 minutes.
- **Sun.** The sun is a single shadow map, and it does not move.
- **Reflections.** Glossy tiles use reflection probes. Puddles and the floor use a planar mirror camera placed under the floor, re-rendered as the player moves.
- **One runtime bounce.** The flashlight adds a single bounce of light, computed on the GPU.

The write-up names the limits itself:

- moving the sun, opening a wall or changing the room means another bake;
- a day/night cycle would have had to be planned from the first prompt.

It gives no figures for load size, frame rate or memory.

Accra is the opposite problem: an outdoor city with moving daylight, three weather states and traffic. Baking *light* offline, as Afterlight does, would freeze all of that. So v4 bakes only what does not change (geometry and visibility), keeps light fully dynamic, and does the baking in the browser in about 55 ms of GPU time.

| | Afterlight | Accra v4 |
| --- | --- | --- |
| Diffuse indirect light | Lightmaps + probes from a 768 spp, 5-bounce path tracer (offline, ~41 min) | Live SH sky × a baked sky-visibility volume, plus a one-bounce term (in the browser: about 55 ms of GPU time on an integrated GPU) |
| Sun | Fixed; moving it needs a re-bake | Free: time of day, overcast, rain |
| Mirror reflections | Planar mirror camera per frame | Planar mirror captured into a cube map, one face at a time, only when the view changes |
| Glossy reflections | Reflection probes | Cube map from the sky (glossy materials); street probe on wet ground |
| What a re-bake costs | Minutes, offline | Nothing at run time; the volume is rebuilt at every page load |
| Multi-bounce accuracy | Path traced, five bounces | One-bounce estimate (a limitation) |

## What changed

### 1. Sky-visibility volume (`assets/sky-visibility.js`)

Light reaching a point equals sky × visibility, so only visibility is baked. The sky half stays live: v3's nine-coefficient sky projection, refreshed whenever the sun or weather changes.

- **Height map.** One top-down orthographic depth render of the static city. Traffic, rain, points and lines are hidden for it.
- **Bake pass.** Full-screen GPU draws, one layer per frame, in which every pixel is a probe: 285 × 235 columns × 7 layers on desktop, 10 m apart horizontally (14 m on phones) and 6 m vertically. Each pixel:
  - marches the height map along 8 azimuths, stretching each step 1.6× out to 140 m;
  - keeps the highest horizon elevation α per 45° wedge;
  - integrates the cosine-weighted visible sky for five axes (an *ambient cube*: +y, ±x, ±z), exactly per wedge:
    - up: ∫ sin el · cos el d el · Δφ = cos²α / 2 · Δφ
    - horizontal axis ψ: ((π/2 − α)/2 − sin 2α / 4) · 2 sin(Δφ/2) · max(0, cos(φ_mid − ψ))
    - Each is divided by its open-sky value (π for up, π/2 for a horizontal axis).
    - Wedge edges fall on the axes' zero crossings, so the clipped cosine is integrated exactly, including the sin(Δφ/2)/(Δφ/2) factor.
- **Shading.** A surface with normal n reads O(n) = n.x²·V±x + n.z²·V±z + n.y²·(n.y > 0 ? V+y : 1), sampled half a probe out along its normal.
  - Sky light is scaled by O plus a one-bounce term for the hidden part: E = E_sky · (O + 0.3 (1 − O)).
  - The hemisphere light is scaled the same way.
  - Specular sky light is scaled by O in the reflected direction.
- **Buried probes.** A probe inside a building is lifted onto its roof, so walls never pull in darkness.

Nothing is read back to the CPU: the render target *is* the volume.

### 2. Wet-road reflections (`assets/reflection-probe.js`)

- **Planar mirror in a cube.** The street is captured into a 256 px cube map from the camera mirrored in the road (x, −y, z). Seen from there, the city is exactly its own reflection. So for a ground point P, the lookup along (P − mirrored eye) is a true planar reflection at any distance, the same geometry as Afterlight's mirror camera.
- **Rough surfaces.** The ripple- or roughness-bent normal adds an offset: d = normalize(P − E′) + (R − reflect(V, up)). Raised flat surfaces such as roofs fall back to the plain reflected direction.
- **Streaks instead of blocks.**
  - Rough wet asphalt smears reflections vertically, so four taps are spread along the vertical, with per-pixel jitter from interleaved gradient noise (Jimenez 2014).
  - A single heavily mip-biased tap magnified a coarse box-filtered mip into visible blocks.
  - Puddles stay sharp.
- **Capture scheduling.** One face every other frame, only while the camera moves, every 2 s for traffic, or to finish a cycle. The downward face is never captured (ground reflections never look down) and taps are clamped above the horizon.
- **No shader variants.** The cube uses the screen's colour encoding, so three.js reuses the screen's programs and compiles nothing extra.

### 3. Fixes from the Codex review of #25, and a math audit

| Issue | Effect | Fix |
| --- | --- | --- |
| Glass Fresnel used `−vViewPosition`. In three.js, `vViewPosition` already points from surface to camera. | The cosine was negative and clamped, so every window got full Fresnel opacity (0.48 → about 0.89 head-on). | Use `vViewPosition`. |
| SH reflections reflected the surface-to-camera vector. | Rough surfaces sampled the wrong hemisphere: roads seen from above reflected the sky below the horizon. | `reflect(−normalize(vViewPosition), n)`, as three.js does. The v3 horizon heuristic was partly compensating for this. |
| Azimuth integration evaluated cos φ at the wedge centre. | Horizontal terms too large by 1.1%. | Exact factor 2 sin(Δφ/2). |
| SH L1 visibility (first version of the volume). | A canyon wall facing the opposite building read as 0.62 visible; the exact value is 0.25. | Replaced by the ambient-cube basis. It is exact on its axes, and the brute-force check shows < 1% error on every axis for four geometries. |

`tests/sky-math.test.cjs` checks all of these against brute-force numerical integration and concrete geometry.

Audited and found correct:

- the fog ray transform (`mvPosition * mat3(viewMatrix)` is the transpose);
- the exponential height-fog integral;
- the cube-texel solid angle in the sky projection;
- the SH basis constants and irradiance band weights;
- the cosine-weighted AO directions;
- the tyre load-transfer signs;
- the wet probe's incident vector.

## Measurements

One laptop: Windows 11, Intel UHD 620, Chrome with `--use-angle=d3d11`, CPU often throttled to 798 MHz. GPU times come from `EXT_disjoint_timer_query_webgl2`, alternated within one page and reported as medians. Scripts are in `cv/docs/realism-frontier-v4/bench/`.

| What | Result |
| --- | --- |
| Sky-visibility bake, CPU version (first attempt) | 8.1 s of main-thread time for 0.73 M probes. Rejected. |
| Sky-visibility bake, GPU version | 53–55 ms of GPU time in total (7 layers of 5–9 ms, timer queries) for 470 k probes, spread over 7 frames. CPU: about 0.25 s once to compile its shader, then under 1 ms per layer. |
| Volume, run-time cost | about 1 ms GPU per frame (median 28.1 vs 27.1 ms, Accra at 1440 × 900) |
| Volume, memory | 570 × 1645 RGBA8, about 3.7 MB on desktop (14 m probes on phones, about 1.9 MB) |
| Wet probe, sampling | about 1 ms GPU per frame (median 41.9 vs 41.0 ms) |
| Wet probe, capture | about 6 ms GPU per captured face at 512 px; at 256 px with one face every other frame, about 3–6 ms per frame while the camera moves (estimate from per-face timings) |
| Wet probe, still view | the same as no probe within noise (sampling only, plus a refresh every 2 s) |
| Wet probe, first version | 512 px, a face every frame: +10 ms per frame (48.8 vs 39.1 ms). Rejected. |

The probe runs only in *After rain* and *Rain*, and only on desktop GPUs. Phones keep v3's sky light on wet ground.

## Failures along the way

- **White road.** The shader read the probe colour while the probe was off. Mixing an undefined global at weight 0 still propagates NaN, which D3D renders white. Fixed by initialising it.
- **Feedback loop.** Wet materials sampled the probe while it was being rendered into. The GPU dropped those draws, leaving half the faces empty. Fixed by unbinding the probe during capture.
- **Wrong placement.** The first probe sat at the camera and was sampled as if everything were infinitely far, so a tree's reflection landed under the bus. The mirrored-eye capture makes placement exact.
- **Milky roads.** With the volume on, mixing 40% open-sky SH reflection into wet ground turned it milky. The probe now supplies the whole wet reflection.
- **NaN bounds.** An empty geometry's bounding sphere made the volume's bounds NaN. Fixed with a guard.
- **A misleading timing.** The first GPU bake "took" 0.3–0.8 s, but that only measured CPU submission. Timing each layer later showed multi-second wall times, which turned out to be the page's own slow frames between layers. Timer queries finally gave the real cost: about 8 ms per layer.
- **Codex review of #26** found two more problems, both now fixed:
  - **Mirrored reflections.** The probe was sampled with an x flip that r128 does not use for render-target cubes, so reflections were mirrored left to right.
  - **Missing instances.** Accra compacts instanced batches to the main camera's view, so the height map and the probe faces missed every instance outside it. Both now cull for their own camera and restore the main camera's batches afterwards.
- **Wedge count and march.** 12 wedges, 1.32× steps and 6 m probes were about 4× the work of the shipped 8 wedges, 1.6× steps and 10 m probes, for no visible difference in soft sky occlusion.

## Limitations

- **2.5D only.** The height map cannot see under overhangs, inside covered walkways or below the footbridge; those read as open or as roof.
- **One bounce.** Bounce light is a single constant-albedo term, not path traced.
- **Flat ground only.** The mirrored-eye reflection is exact for ground at y ≈ 0. Raised flat surfaces use the plain reflected direction, which is approximate.
- **Lag after a jump.** After a camera jump, reflections refresh within about 10 frames.
- **Accra only.** The volume and the street probe are not used in Drive Studio, where the showroom is a fixed interior and the track is open ground.
- **Devices.** Measured on one laptop with integrated graphics, not on real phones.

## Before and after

![Rain: v3 vs v4](realism-frontier-v4/accra-rain-v3-v4.jpg)
![After rain: v3 vs v4](realism-frontier-v4/accra-wet-v3-v4.jpg)
![Volta glass: Fresnel fix](realism-frontier-v4/volta-glass-fix.jpg)

## Rollback

Revert the merge commit on `main`, or promote the `ed245a5` deployment in Vercel.
