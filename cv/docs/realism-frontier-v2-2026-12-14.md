# Realism Frontier v2: Drive Studio and Accra 3D (2026-12-14)

Continues from PR #22 (commit `42efd5d`). That build is the baseline for every number below.

## What changed

**Loading (the biggest win)**
- Drive Studio on the modern engine compiled every lit shader twice. `compileAsync` prepared the variant for the screen, which has tone mapping. The floor mirror (and the night bloom composer) then drew the scene into render targets, which need the variant without tone mapping. That whole second set compiled synchronously on the first frame. `warmShaders()` now compiles every variant the next frames use, in parallel, behind the loader. Rendering pauses until they are ready.
- Track entry (and returning to the showroom) now holds the veil while the new scene's shaders compile in parallel, instead of freezing on the first frames of the drive. `?mode=drive` sets up the track behind the loader.
- Light budget on the light engine (r128, used on phones and weak GPUs, compiles one shader at a time). The showroom's rim and fill spots and the sign's point light moved into the reflection environment as studio flags. A warm additive wash on the oak wall stands in for the sign glow. The car's cabin and brake point lights became an emissive dome lamp and an additive ground glow. The track's three lamp point lights became seven additive light pools, one draw call. Each light removed shortens every lit shader. The modern engine runs on capable GPUs and compiles in parallel, so it keeps the rim, fill and sign lamps for their diffuse modelling.
- The legacy showroom reflection probe was re-baked with the new studio flags (`studio-probe.bin?v=2`).

**Photorealism**
- Baked ambient occlusion for both vehicles (`l200/src/occlusion.js`). The car is voxelised in the browser (5 cm cells; 6 cm on compact devices) and short rays are traced from every vertex against the grid and the ground. Wheels are baked in their own spinning frame. The tread under the arch is darkened in the shader from its world normal, so it stays right while the wheel turns. The bake runs in 6 ms slices over idle frames, so it never delays the first picture.
- Shared look (`assets/lookdev.js`), installed once per three.js instance, adds no shader programs:
  - occlusion applied to ambient, reflected and clearcoat light, and lightly to direct diffuse;
  - height fog integrated exactly along each view ray for an exponential atmosphere, with forward scattering toward the sun.
- Accra gets a Harmattan haze layer about 150 m deep that follows the time of day. The Kumasi track gets ground haze about 40 m deep.

**Physical realism**
- Each tyre now carries its own normal load: longitudinal transfer as before, plus lateral transfer split between the axles by roll stiffness (58 % front by default, `rollStiffnessFront`).
- Tyre load sensitivity (`loadSensitivity`, default 0.16): friction falls as a tyre is pressed harder, so an axle loses grip as load moves across it. The limit settles into progressive understeer, as on a real pickup or SUV.
- Each tyre reads its own surface μ, so two wheels on the verge or on grass give that side less grip.
- Two new tests cover outside-tyre loading, the roll-stiffness split, the lower limit under load sensitivity, and a split-surface stop.

**Cache safety**
- `engine.min.js` was imported without a version, while `/accra3d/*.js` is cached for a day plus a week of stale-while-revalidate. A returning visitor could have paired the old engine with the new scene, which now needs `Vector4` and `Matrix3`. Every changed bundle now has a new `?v=`, and the engine is `?v=2`.

## Measurements

Measured on Windows 11, Chrome (system install, headless, `--use-angle=d3d11`), Intel UHD Graphics 620. Each scenario ran in a fresh browser (cold shader cache), baseline (`42efd5d`) then this branch, one after the other. Mobile rows use an emulated 390 × 844 viewport at DPR 2 on the same laptop GPU. "Ready" is navigation to the scene's ready state. FPS, draws and triangles are sampled for 6 s of activity after ready (orbit drag, or driving with throttle and steering). Geometry upload is total `bufferData` bytes at ready; textures are estimated GPU bytes.

| Scenario | Engine | Ready (s) before → after | Programs | Draws/frame | Triangles/frame | FPS active (p95 ms) | Geometry upload (MB) | Textures (MB) | JS heap (MB) | Transfer (KB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| l200-desktop | modern | 37.1 → 17.9 | 43 → 50 | 268 → 270 | 229k → 229k | 11.6 (184) → 13.8 (156) | 3.86 → 3.98 | 53 → 53 | 32.9 → 36.2 | 899 → 908 |
| l200-desktop-auto | legacy | 32.5 → 18.8 | 18 → 19 | 131 → 133 | 74k → 74k | 18.5 (107) → 28.7 (77) | 2.75 → 3.05 | 21 → 21 | 8.1 → 19 | 859 → 883 |
| l200-desktop-drive | modern | 29.3 → 10.2 | 68 → 40 | 248 → 249 | 450k → 450k | 17.4 (89) → 21.2 (85) | 5.63 → 5.66 | 98 → 59 | 10.8 → 40.5 | 899 → 903 |
| l200-mobile | legacy | 16.0 → 12.7 | 15 → 16 | 126 → 128 | 74k → 74k | 52.8 (40) → 64.7 (43) | 2.71 → 3.02 | 17 → 17 | 7.4 → 14.5 | 830 → 854 |
| l200-mobile-drive | legacy | 27.2 → 17.3 | 36 → 22 | 240 → 242 | 365k → 365k | 47.0 (51) → 51.4 (50) | 4.41 → 4.44 | 30 → 21 | 11.5 → 17.5 | 830 → 854 |
| accra-desktop | r128 | 8.8 → 8.3 | 38 → 38 | 310 → 309 | 1085k → 1065k | 13.4 (103) → 12.2 (147) | 15.31 → 15.31 | 55 → 55 | 29.4 → 49 | 885 → 885 |
| accra-mobile | r128 | 6.5 → 7.2 | 36 → 36 | 287 → 285 | 637k → 624k | 32.5 (67) → 29.2 (71) | 11.91 → 11.91 | 22 → 22 | 18.3 → 11.8 | 782 → 782 |

How to read it:
- **Load time, measured.** Drive Studio on the modern engine: 37.1 → 17.9 s in this run. Track entry on the modern engine: 29.3 → 10.2 s. The weak-GPU path (`l200/` auto-selects the light engine on this laptop): 32.5 → 18.8 s. Emulated phone: 16.0 → 12.7 s (studio) and 27.2 → 17.3 s (track). In a separate quieter run, the modern studio went from 15.0 to 8.4 s, with every lit program compiled before the reveal.
- **Programs.** The track now compiles 40 programs instead of 68, because the showroom is never prepared behind it. The modern studio compiles 7 more programs than before (50 vs 43): compiling for the mirror target also prepares variants for objects that the mirror never shows. That costs a little GPU memory, but compiling in parallel and up front is what moved the 8–9 s stall.
- **Frame rate, measured.** The light-engine studio rose from 18.5 to 28.7 FPS (p95 107 → 77 ms) and the phone studio from 52.8 to 64.7 FPS (headless, uncapped), from fewer lights per pixel. The modern studio rose from 11.6 to 13.8 FPS, and the modern track from 17.4 to 21.2.
- **Accra.** Load time is unchanged within noise (8.8 → 8.3 s desktop, 6.5 → 7.2 s phone). The height fog costs about 8–10 % frame rate (13.4 → 12.2 FPS desktop, 32.5 → 29.2 phone), a real cost for the haze, and a candidate for a quality toggle later.
- **Draws, triangles, transfer.** Draws and triangles are unchanged (±2 draws: the dome lamp, wash and glow decals). Transfer is +9 to +24 KB: the bake code and the new probe.
- **JS heap** at ready rises on Drive Studio (for example 8.1 → 19 MB on the light engine). The occlusion bake is still running at that moment, holding its voxel grid and vertex cache, which are released when it ends. Accra's heap readings swing both ways (29 → 49 MB desktop, 18 → 12 MB phone), which is garbage-collection timing, not a trend.
- **Estimates, not measured:** real-phone GPU behaviour; the bake's duration on phone CPUs (≈2–3 s of background slices, from the laptop's ≈1 s).
- The legacy studio's "Setting up the showroom" phase fell from about 28 s to 2.6 s. That phase includes the environment set-up, and the likely cause is the smaller light set in every shader it compiles. This cause is not isolated.

## Before and after

Same camera, same machine. Baseline on the left.

- Modern studio: lamps kept, occlusion added under the arches and body. ![](realism-frontier-v2/studio-high-hero.jpg)
- Wheel and arch occlusion. ![](realism-frontier-v2/studio-high-wheel.jpg)
- Light engine: flags and wall wash in place of three lamps. The fill highlight on the turntable is gone. ![](realism-frontier-v2/studio-legacy-hero.jpg)
- Track: occlusion and ground haze. ![](realism-frontier-v2/track-high-far.jpg)
- Accra: Harmattan haze layer. ![](realism-frontier-v2/accra-desktop-start.jpg)

## Experiments, failures and tradeoffs

- **Removing all non-key lights on both engines.** Measured legacy-studio ready time fell about 30 % (22.4/24.3 s to 15.9/16.8 s, two runs each). On the modern engine, though, the before/after shots showed flatter body modelling and less of the warm glow on the oak wall. The lamps came back on the modern engine only. On the light engine, the flags in the re-baked probe and the wall wash recover part of the look, but not the moving fill highlight on the turntable, a visible tradeoff on weak devices.
- **Synchronous AO bake.** The first version ran inside `buildVehicle`: 0.7 s on compact settings, 2.4 s at full quality, and it pushed `?quality=high&mode=drive` past the 30 s load deadline. Coarser cells (5 cm), 12 rays instead of 14, a coarser vertex cache and a longer march step cut it to about 1 s of CPU. Slicing it over idle frames took it off the critical path entirely. The four wheels share geometry, but deduplicating them saved little: the body dominates.
- **First attempt at the compile fix.** It targeted only the composer's render target, which exists only at night, so it changed nothing (15.0 s). Dumping and diffusing two same-define programs showed the only difference was `TONE_MAPPING`. That pointed to the floor mirror's render target.
- **Noise.** This laptop (Intel UHD 620, Windows 11, D3D11 through ANGLE) varies by several seconds between identical runs, as its thermals and the GPU process shift. So the table uses interleaved runs, baseline then new, each in a fresh browser with a cold shader cache. Treat single-digit-percent differences as noise.

## Limitations

- Measured on one Windows laptop with integrated graphics, and on emulated phone viewports (390 × 844 at DPR 2) on the same GPU. These were not real phones. Mobile CPU time for the AO bake is an estimate (2–3× the laptop, so about 2–3 s of sliced background work).
- The occlusion is per vertex. Large flat panels with few vertices get soft, low-frequency occlusion only. Contact shadow under the car still comes from the key light's shadow map.
- Meshes render without occlusion until their slice lands: about the first second after the reveal on desktop.
- Follow-up (same day): the voxel step now yields as well, and the vertex cache uses packed numeric keys instead of strings. On an idle page, the bake's longest slice fell from about 150 ms (one unsliced voxel step) to 7–15 ms. Its total CPU fell from about 1 s to 0.25–0.45 s (full and compact settings, three runs each, measured). Slices still stretch to 60–200 ms while the GPU process is compiling shaders on every core. That is CPU contention, not bake work.
- Not done in this pass: contact-hardening floor reflections, a full four-corner suspension integration (the body still uses the modal pitch/roll/heave springs, whose wheel compression already reads per corner), and new vegetation or terrain geometry for the track.

## Rollback

Revert the merge commit on `main` (Vercel redeploys automatically), or promote the previous production deployment (sha `42efd5d`) in the Vercel dashboard.
