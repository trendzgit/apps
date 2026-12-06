# Phase 2 tree visibility and draw-call adjustment

## User-reported issue
Trees disappeared while approaching them, but their gameplay collision remained, creating invisible obstacles. Tree shadows were still visible. All maps loaded.

## Changes
- Disabled the experimental near/far tree-impostor switching for now. Detailed tree meshes remain the visible representation at every distance; this removes the known path where a far impostor transition can hide the detailed mesh while its collider remains active.
- Kept spatial frustum culling, but increased default scenery tile size from 100 m to 200 m to reduce per-tile draw-call overhead.
- Added a conservative 6–8 m (minimum 6 m) expansion to each tile's bounding sphere to reduce premature edge culling/pop-in.
- Applied the shared tile size to GLB nature assets, Kenney library assets, procedural fallbacks, and city lights.
- No vehicle physics, collider placement, road layout, terrain, or map geometry intentionally changed.

## Validation required
- Verify trees remain visible when approaching and driving through their locations.
- Confirm no invisible tree collisions remain.
- Check tree shadows and tree visibility on Outback, City, and Farmland.
- Re-run the fixed-route desktop and iPhone benchmarks. The previous desktop result after Phase 2 was 60 average FPS, 56.2 lowest sample, 313 draw calls, 130,874 triangles, and 30.1 MB estimated texture memory.
- The expected draw-call effect from 200 m tiles must be measured; it is not claimed as passed until benchmarked.


## Phase 2B batch consolidation candidate
- Existing GLB and procedural scenery already uses InstancedMesh.
- Shared scenery tile size is now 400 m (was 200 m) to reduce the number of InstancedMesh tile batches/draw calls.
- Tree LOD remains disabled; detailed tree meshes, shadows, and gameplay collider generation are unchanged.
- Benchmark and visual validation are required; larger tiles can increase submitted triangles.
