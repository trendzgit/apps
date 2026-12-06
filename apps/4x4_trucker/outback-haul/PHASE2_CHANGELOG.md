# Phase 2 — Performance and asset foundation

## Runtime/performance work retained

- Three.js r187 with `WebGLRenderer` remains the rendering baseline.
- Spatially tiled instanced scenery uses a 400 m default tile size. This is the current measured compromise between draw-call overhead and visible scenery submission.
- Procedural fallbacks are spatially tiled and remain visible until their matching asset category has loaded successfully.
- City placeholder tree trunks and crowns are divided into conservative spatial batches. Tree instance transforms, shadow flags, and collision circles are preserved.
- Experimental near/far tree impostor switching remains disabled. This avoids the earlier invisible-collision problem; detailed trees and their colliders remain aligned.
- Repeated map models are instanced. A shared model-loading queue limits all map model requests to three concurrent loads, rather than allowing multiple map asset systems to create independent download spikes.
- Scenery fallbacks render first; optimized local assets replace them asynchronously. Failed asset loads leave the procedural fallback in place.

## Asset pipeline included in this package

- `scripts/asset-manifest.js` discovers the exact Kenney GLBs, Quaternius glTF models, and optional vehicle GLBs referenced by the current source files.
- `npm run assets:sync` mirrors the referenced binaries to the correct static Pages path (`outback-haul/models/`) and Vite public path (`outback-haul/public/models/`). The static path was corrected to match the root entry page's `<base href="./outback-haul/">` and the runtime loaders.
- The sync step copies the Three.js r187 Basis transcoder files into `outback-haul/basis/` and `outback-haul/public/basis/` for KTX2 support.
- `npm run assets:compress` creates separate optimized copies under `models-optimized/` and `public/models-optimized/`. Original mirrored files are never overwritten.
- Optimized files use Meshopt geometry compression, KTX2/Basis Universal textures, a 1024 px texture cap for scenery, and 2048 px for vehicle models. Geometry simplification, automatic instancing, and palette conversion are disabled. Vehicle hierarchy/mesh boundaries are preserved for named wheel-node animation; compatible static scenery meshes may be joined by material.
- An asset manifest maps each raw model to its optimized counterpart. Runtime loading prefers an optimized local model, then the raw local model, and finally the upstream URL.
- Nature glTF sidecar buffers and textures are mirrored into the corresponding local directory.
- `npm run assets:verify` validates the source mirrors, GLB headers, external glTF resources, optimized outputs, and Basis decoder files.

## Owner-side asset preparation

The uploaded project ZIP intentionally contains source code and scripts, not third-party model binaries. From `outback-haul/` run:

```bash
npm install
npm run assets:sync
npm run assets:verify
```

For compressed models, run the included CLI workflow (it pulls the pinned glTF Transform CLI on first use through `npx`; Node/Sharp dependencies are provided by that package):

```bash
npm run assets:compress
npm run assets:verify
npm run build
```

The sync step requires network access to the asset sources listed in `ASSET_SOURCES.md`. The compression step requires network access the first time `npx` retrieves `@gltf-transform/cli@4.5.1`. Use `npm run assets:compress -- --force` to rebuild optimized files after changing a source asset. Keep the optimized and raw model directories in the static deployment, or Vite's `dist/` build, as appropriate.

## Verification boundaries

- JavaScript syntax, asset inventory discovery, manifest logic, and archive integrity can be checked locally without downloading assets.
- Actual model mirroring, KTX2 compression, Vite production build, browser visuals, and desktop/iPhone performance are not marked as passed unless run on the deployment environment with the real model files.
- The 140-draw-call Outback benchmark supplied on 2026-12-06 is the user's measured candidate baseline. Do not attribute that entire improvement to the City-only culling change; compare the exact deployed revision and repeat all three map tests.
