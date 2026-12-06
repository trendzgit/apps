# Phase 2 — Performance foundation

## Implemented in this package

- 100 m spatial tiling for loaded instanced GLB scenery.
- 100 m spatial tiling for procedural fallback InstancedMeshes, so the no-network state is also frustum-culled.
- City street lamps, bulbs, and ground-glow instances are spatially tiled instead of forcing frustum culling off.
- Distance-based tree LOD for Outback, Metro City, and Green Valley. Nearby tiles retain detailed GLB tree meshes; distant tiles switch to low-poly instanced trunk/canopy silhouettes. Hysteresis reduces threshold flicker.
- Repeated GLB model loads are limited to three concurrent requests. Map scenery appears immediately from procedural fallbacks; each category replaces its fallback only after all models in that category load successfully.
- GLB loading prefers a local project mirror, then falls back to the upstream asset URL.
- Added an asset sync script for referenced Kenney GLBs, Quaternius glTF models and their external resources, and vehicle GLBs.
- Added a compression script using glTF Transform: Meshopt geometry compression and KTX2 texture compression (requires the KTX-Software `ktx` CLI).
- Meshopt decoding and KTX2 transcoding are enabled for map assets and vehicle models. The sync script copies Three.js Basis transcoder files for KTX2 runtime support.

## Verification performed here

- `node --check` passed for all JavaScript files under `src/` and `scripts/`.
- `node scripts/check-entry-sync.js` passed.
- `package.json` parses successfully.

## Not verified in this environment

- `npm ci` did not finish before the environment timeout, so a Vite production build could not be run.
- Asset mirroring could not run because the execution environment could not resolve `cdn.jsdelivr.net` (DNS/network unavailable).
- Meshopt/KTX2 compression was therefore not executed; the script and runtime decoder support are included for execution on the project owner's machine.
- Tree LOD appearance, tile transitions, mobile frame rate, and actual transfer/memory savings still require browser/device testing.

## Owner-side one-time asset setup

From `outback-haul/`:

```bash
npm install
npm run assets:sync
# Install KTX-Software and ensure `ktx` is on PATH.
npm run assets:compress
npm run build
```

Keep a Git checkpoint before `assets:compress`; it replaces mirrored GLBs with optimized versions. Review all three maps after compression.


## Phase 2B — instancing batch consolidation (benchmark candidate)

- Confirmed repeated scenery already uses `THREE.InstancedMesh`; the high draw-call count came from splitting each instanced source into many spatial tile batches.
- Increased the shared scenery tile size from 200 m to 400 m to reduce batch fragmentation and draw-call overhead while retaining spatial frustum culling.
- Kept detailed tree rendering, shadows, and existing gameplay colliders unchanged. Tree impostor/LOD switching remains disabled.
- This is a benchmark candidate, not a claimed performance pass: larger tiles may increase visible triangles because more scenery in each visible tile is submitted. Compare draw calls, triangles, FPS, pop-in, and collision behavior against the 200 m checkpoint.
