# Phase 0 + Phase 1 implementation notes

## What changed

### Phase 0 — measurement

- `?bench=1` opens the Outback map directly and shows the performance HUD.
- `?stats=1` shows the same live metrics without the route instructions.
- The fixed manual route is Dusty Creek (spawn near x=0, z=-12) to Red Rock (x=260, z=180), then back along the same main road.
- Metrics: current FPS, rolling 5-second average and lowest one-second sample, draw calls, triangles, geometry/texture counts, and an approximate decoded texture-memory estimate.
- **Texture MB is an estimate**, calculated from image dimensions at roughly RGBA8 with mipmap overhead. It is not a GPU-driver memory reading.
- Use **Copy benchmark results** after the warm-up lap and 60–90 seconds of repeat driving.

Recommended comparison procedure:
1. Use the same phone, browser, quality setting, and camera for each repeat.
2. Run `?bench=1&q=high` and, if needed, repeat with `?bench=1&q=low` as a separate test.
3. Drive the route once to warm up. Then repeat for 60–90 seconds.
4. Copy the results and record the phone model/browser alongside them.
5. Repeat on two or three real phones.

The original budgets (300k visible triangles, 200 draw calls, 150 MB texture memory, 15 MB first load) remain **provisional targets**, not measured or validated limits. Use the browser Network panel with cache disabled to measure first-load transfer; cross-origin resource timing may not expose complete byte counts to the in-game HUD.

## Phase 1 — renderer migration

- Updated npm and static CDN import-map references from Three.js r128 to r187.0.
- Kept `WebGLRenderer`; no WebGPU path was introduced.
- Replaced `PCFSoftShadowMap` with `PCFShadowMap`.
- Replaced the removed legacy texture `encoding` / `LinearEncoding` use with `colorSpace` / `NoColorSpace`.
- Set the renderer output color space explicitly to sRGB.
- Updated the custom atmosphere shader to include the output color-space conversion chunk.
- Marked legacy hand-authored RGB palette values as sRGB inputs where they are assigned through `setRGB`, to reduce unintended color shifts.

## Validation status

- All JavaScript files pass `node --check`.
- The two HTML entry pages pass `npm run check:entries`.
- `package.json` and `package-lock.json` agree on Three.js `0.187.0`.
- A full Vite build and live browser/device validation have **not** been completed in this environment because dependency installation timed out.
- The project does not currently contain a formal automated gameplay regression suite. Complete the manual checks below before calling Phase 1 done.

## Manual regression gate

Check all three maps (Outback, City, Farmland):
- map loads and returns to map selection
- vehicle starts, accelerates, brakes, reverses, steers, and collides correctly
- camera views and cockpit work
- exit vehicle, walk, enter own vehicle, and take a street car
- City traffic, traffic lights, and pedestrians behave
- day/night cycle, fog, sky, and shadows look correct
- remote GLB models load; procedural fallbacks still work if a model request fails
- compare screenshots from the old r128 build and the new r187 build at the same map, time, camera, and quality

Do not begin Phase 2 artwork or optimization until the new renderer passes this gate and the real-phone baseline is captured.
