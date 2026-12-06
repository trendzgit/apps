# Phase 2A — Spatial scenery culling

## Implemented
- Added `src/maps/builders/spatialTiles.js`.
- Added 100 m X/Z spatial partitioning for instanced meshes created by the remote GLB nature/library asset loaders.
- Each generated tile is a separate `InstancedMesh` with a tight computed bounding sphere and `frustumCulled = true`.
- Instance transforms, per-instance colours, shadow flags and render order are preserved.
- The original procedural fallback meshes are unchanged and still toggle correctly when a remote asset category loads or fails.
- No vehicle physics, roads, map placement, controls, terrain, or art assets were intentionally changed.

## Not yet implemented
- Distance-based tree LOD / impostors.
- Tiling of procedural fallback meshes (kept intact to preserve async fallback visibility behaviour).
- Progressive map streaming / unload of distant map tiles.
- Self-hosting the selected GLB assets.
- Meshopt/Draco geometry compression and KTX2 texture compression.

## Validation required
1. Deploy the complete `4x4_trucker` folder; keep the root entry and `outback-haul/` together.
2. Confirm all three maps load and that scenery is not missing or duplicated.
3. Drive around Outback, city and farmland; look for popping at tile boundaries and verify distant scenery disappears only when outside the camera view.
4. Re-run `?bench=1` on the same desktop and iPhone route. Compare FPS, draw calls and triangles with the Phase 0/1 baseline.
5. Test once with network throttling or remote asset requests blocked to verify procedural fallbacks remain visible.

The phase is intentionally labelled 2A: spatial culling is implemented, but the broader Phase 2 checklist is not complete until LOD, loading strategy and compression are separately addressed and measured.
