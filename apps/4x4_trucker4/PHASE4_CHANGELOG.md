# Phase 4 — Environment Density & Variety

## Scope
This is a focused world-detail pass for **Green Valley's River & Ridge route**. Outback and Metro City are intentionally unchanged; their existing scenery systems are already map-specific and changing them in the same pass would make visual/performance regressions harder to isolate.

## Included
- Increased the variety and count of riverbank stones, with muted per-instance color variation and low-poly silhouettes.
- Added instanced shrubs along the riverbanks, kept clear of the drivable trail.
- Added small grass/reed tufts along damp banks and the hillside trail shoulders.
- Added small submerged pebbles to give the shallow riverbed more visible scale and variation.
- Added small ridge outcrops along the upper trail to break up the bare hillside silhouette.
- All new decorative details are instanced in four batches, do not cast/receive shadows, and do not create physics colliders.
- Low-quality mode uses reduced instance counts. The four existing physical ford-rock colliders and the Phase 3 lighting / Phase 2 culling work are unchanged.

## Performance intent
- Add only four instanced draw batches in normal Green Valley quality mode (shrubs, grass/reeds, submerged pebbles and ridge outcrops).
- No per-instance Mesh objects, new textures, external assets, or animation loops are added.
- Detail is reduced in low-quality mode.
- The river rock batch remains one draw call; only its instance count and per-instance tint variety change.

## Deployment
No npm step is required for the existing static GitHub / Cloudflare Pages deployment. Replace `apps/4x4_trucker/` with the contents of the ZIP's inner `4x4_trucker/` folder, preserving folder structure.

## Validation performed
- Phase 2 source validator passed (57 JavaScript files syntax-checked; 47-model asset inventory check passed).
- Entry-page synchronization check passed.
- Additional direct syntax checks passed for all 56 JavaScript files under `src/` and `scripts/`.
- ZIP integrity checked after packaging.

## Not verified here
- No Vite production build was run because dependencies are not installed in this environment.
- No live browser gameplay, visual comparison, draw-call capture, or desktop/iPhone FPS test was available.
- Added foliage, pebble placement, and outcrop appearance still require in-game visual review. Decorative shrubs/grass/outcrops intentionally have no collision; the ford's four configured rock obstacles retain their existing collision bodies.
