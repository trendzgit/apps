# Review fixes (River & Ridge, procedural scatter, build tooling)

This pass works through the review in order: confirmed bugs first, then the measurable performance
costs, then the tooling that was missing. Every change below was checked by code or by a numeric test
against the real game code. Nothing here has been run in a browser; see "Not verified" at the end.

## Bugs fixed

1. **A hay bale sat on the hillside road.** Procedural bales (and rocks) were only kept off farm yards and
   roads. They now also keep at least 7 m from the trail and out of the river channel
   (`farmland.js`, `riverRidgeRouteClear`). Before: 1 bale 2.5 m from the trail centreline. After: 0.
2. **A rock sat in the river channel.** Same fix. Before: 1 rock in the river. After: 0. Tree
   placement is unchanged (376 trees, same positions).
3. **Kenney bushes and wild flowers had no route check at all.** They now keep 4 m from the trail and
   out of the river. (Visual only, but they were drawn across the road.)
4. **Road ribbons were drawn 8.5 cm above the surface the car drives on.** The car drives on the physics
   heightfield, which follows the analytic terrain to within 0.7 cm (median). The dry trail and shoulder
   ribbons are now drawn from the physics surface (`PhysicsWorld.surfaceHeight`), with a 3 cm lift for
   z-fighting. Before: ribbon +8.5 cm. After: +3.00 cm, exact at every vertex.
5. **Drawn terrain and physics disagreed on steep banks.** Cannon's heightfield splits each cell
   bottom-left to top-right; the terrain mesh split top-left to bottom-right. The mesh now uses cannon's
   split, so the drawn ground and the driving surface are identical. Before: up to 30 cm apart (about
   2% of driving samples more than 5 cm apart). After: 0.00 cm.
6. **GLB wheels were bound to the physics wheels by node name, and a missing name hid the wheels.** The
   wheel nodes are now found by name containing "wheel", and matched to physics corners by where they
   sit. If four wheels cannot be identified cleanly, the procedural wheels stay visible instead of
   disappearing. (The old name order did match the physics convention when the names were right, so this
   is mainly a safety fix.)
7. **Suspension travel on GLB vehicles was scaled by the wrong axis.** Wheel travel was divided by
   `max(scaleX, scaleZ)`; it must be divided by `scaleY`. Wheels under-travelled whenever those axes differ.

## Performance

- **Trail distance has a threshold cutoff and a bounds-pruned scan** (`riverRidgeTrailDistance`). Every
  caller only compares against a threshold of 13 m or less, so the cutoff returns the same answers.
  Verified against the original full scan on 4,000 points and at five cutoffs.
- **Green Valley load-time CPU** (Node, this machine): build 706 ms → 315 ms; terrain colour pass
  1016 ms → 200 ms (the terrain colour pass is inside "build"); minimap raster 1061 ms → 105 ms.
  Build plus minimap, the main-thread load work: about 1.8 s → 0.4 s.
- **Per-frame surface lookup** (`surfaceAt`, called every frame): 8.75 µs → 1.18 µs per call, with
  identical results on 20,000 random points.
- **HUD** writes speed and clock to the DOM only when the displayed value changes.

## Tooling and cleanup

- **Pinned remote model sources.** The two jsDelivr sources were on `@main`, so upstream changes reached
  the game with no change here. They are now pinned to commit SHAs in one module, `assetSources.js`,
  which the runtime and `scripts/asset-manifest.js` both import. 41 of 47 model URLs are pinned.
  The six vehicle models on `api.flockbay.com` are still unpinned; that host could not be checked from
  the build environment, and the models should be self-hosted (see below).
- **One GLTF loader factory** (`createModelLoader` in `modelAssetLoader.js`) replaces three copies of the
  Meshopt/KTX2 setup in `vehicleModels.js`, `libraryAssets.js` and `natureAssets.js`.
- **Dead code removed:** `addTreeLod` (never called), the `lod`/`lodDistance` config it fed, the
  never-set `lodControllers` hook, an unused variable, and unused imports.
- **Copied river constants** in `farmland.js` now import `FORD_Z`, `RIVER_Z_MIN` and `RIVER_Z_MAX`.
- **Lint:** `eslint.config.js` (flat config). `npm run lint` passes; unused variables are errors.
- **Tests:** `npm test` runs 16 Node unit tests with no new dependency (`node:test`). They cover route
  clearance, the terrain/physics agreement, the ribbon height, the trail-distance equivalence and wheel
  binding. A DOM stub lets the map builders run under Node and blocks network access.
- **Browser smoke tests:** `tests/e2e/smoke.spec.js` (Playwright) loads each map, runs frames, checks for
  page errors, and drives the River & Ridge route. Run with `npm run test:e2e`.
- **`npm run check`** runs lint, tests, the production build, the entry-page sync and the phase2 validator.

## Not verified here

- **No browser run.** The sandbox could not download Chromium, so the smoke tests have not been run,
  and nothing has been looked at on screen. Visual results (ribbon look, tyre contact, wheels on the
  Kenney models) and frame rate on phones still need a check in the game.
- **Vehicle GLBs** were not available here, so the wheel binding is tested only with synthetic nodes.
- **Measurements** are from Node on this machine, not from a phone.

## Deliberately not done yet (and why)

- **Water animation on the GPU** (currently ~0.4 ms of CPU per frame). This needs a visual check.
- **Particle sprites** (up to ~50 draw calls). Replacing them with one instanced billboard system, or
  three.quarks (MIT, peer `three >= 0.182`), changes what the effects look like.
- **Rear-view mirror** re-renders the scene every other frame in cockpit view. Changing the cadence is a
  visual trade-off.
- **Single deployment path.** The static root entry duplicates the HUD and the Vite build; switching
  Cloudflare Pages to `npm run build` would remove `check-entry-sync.js`. Left in place because the
  deployment setup should be changed deliberately.
- **Self-host the six Kenney vehicle GLBs** from kenney.nl instead of `api.flockbay.com`.
- **Engine.** cannon-es's latest release is 0.20.0 (2022). Rapier's `DynamicRayCastVehicleController` is
  the maintained alternative, but its WASM adds about 1.2 MB gzipped, so it is not a casual swap.
- **Split `game.js`** (686 lines) into vehicle, on-foot and map-loading modules.
