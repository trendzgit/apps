# Phase 5 — Optional Driving Hero Effects

## Scope
A restrained polish pass on the existing driving experience. It adds wheel-positioned surface effects without changing vehicle physics, maps, routes, handling, lighting, or scenery placement.

## Included
- Dirt and gravel puffs are emitted from two rear-wheel positions instead of one plume at the vehicle centre.
- Dust puffs drift slightly and expand/fade through the existing fixed sprite pool; the pool size remains 40.
- River splash effects now check the four wheel positions and can emit up to two wheel sprays per pulse when the tyres are in the shallow water.
- Water sprays now travel outward from the wheel and slightly backward relative to vehicle motion, including when reversing.
- Added expanding contact ripples at submerged wheel positions. The ripples use one InstancedMesh batch (one additional draw call while the route is active), not an individual mesh per ripple.
- Splash sprites and ripple effects remain disabled in low-quality mode, matching the existing route effect policy.

## Preserved
- Vehicle power, 4H/4L, steering, suspension and collision settings are unchanged.
- The river layout, water level, shallow-wave texture, riverbed, ford rocks and route trail are unchanged.
- Phase 2 spatial culling and Phase 4 instanced world detail are retained.

## Performance intent
- Reuses the fixed 40-sprite dust pool and fixed 12-sprite water-spray pool.
- Water ripples are pooled and instanced in a single batch rather than allocating meshes during gameplay.
- Water spray emission is capped at two wheels per pulse; low-quality mode disables route splashes/ripples.
- No new external assets, textures or network requests are introduced; particle textures are generated locally with canvas.

## Validation performed
- `node scripts/validate-phase2.js`: passed; 57 JavaScript files syntax-checked, entry pages synchronized, and 47 referenced model assets inventoried.
- `node scripts/check-entry-sync.js`: passed.
- ZIP integrity checked after packaging.

## Not verified here
- No Vite production build or live browser gameplay was run.
- No draw-call capture, desktop benchmark, or iPhone FPS test was performed.
- Spray timing and ripple visibility should be reviewed in-game at the river ford and during reverse driving.
