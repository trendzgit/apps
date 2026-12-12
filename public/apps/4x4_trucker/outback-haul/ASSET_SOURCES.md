# Third-party asset sources and licences

## Kenney Car Kit (CC0 1.0)

The game can load selected Kenney Car Kit vehicle bodies as GLB models at runtime. Kenney's official Car Kit page lists 45 assets and a Creative Commons CC0 licence; the pack page also advertises glTF format. CC0 allows reuse, modification and commercial use without requiring attribution.

- Official asset page: https://kenney.nl/assets/car-kit
- Official pack download / format and licence details: https://kenney-assets.itch.io/car-kit

The current game config points to these public GLB mirrors for convenience:

| In-game use | Model | Source page |
|---|---|---|
| Starting SUV | SUV | https://flockbay.com/assets/suv/ |
| Street sedan | Sedan | https://flockbay.com/assets/sedan/ |
| Street hatchback | Hatchback Sports | https://flockbay.com/assets/hatchback-sports/ |
| Street van | Delivery | https://flockbay.com/assets/delivery/ |
| Street truck | Truck | https://flockbay.com/assets/truck/ |

These GLB files can be mirrored locally by `npm run assets:sync`. Runtime loading prefers the local mirrored file and falls back to the original `api.flockbay.com` URL. The original procedural vehicle meshes are retained if a model fails to load. Keep the included CC0 notice and any source-pack license files when distributing mirrored models.

Optional credit: `Vehicle models by Kenney (Kenney.nl), CC0 1.0.` Attribution is not required by CC0 but is appreciated.

## Hosting note: don't depend on a third-party URL

The `modelUrl` entries in `src/vehicles/vehicleDefs.js` remain the last fallback. Run `npm run assets:sync` to mirror the referenced GLBs locally as
`<model>.glb` (the `model` field of each vehicle, e.g. `seltos-style-suv.glb`):

* static entry page: `outback-haul/models/`
* Vite public folder before build: `outback-haul/public/models/`

The Kenney Car Kit itself is CC0 and can be downloaded from kenney.nl.

## Outback nature scenery (selected Quaternius models, CC0 1.0)

Outback v5 can load a curated subset of the Quaternius Stylized Nature MegaKit through the public `assets/quaternius-nature/` folder in The Wild Between repository. The model files themselves are CC0 1.0, as stated in that repository's `assets/quaternius-nature/LICENSE.txt`; the Wild Between game's MIT code is not copied into Outback Haul.

- Runtime model host (pinned to a commit in `src/maps/builders/assetSources.js`): https://cdn.jsdelivr.net/gh/anandin/the-wild-between@<commit>/assets/quaternius-nature/
- Source repository: https://github.com/anandin/the-wild-between
- Asset license notice: https://raw.githubusercontent.com/anandin/the-wild-between/main/assets/quaternius-nature/LICENSE.txt
- Selected models: `TwistedTree_2`, `TwistedTree_4`, `TwistedTree_5`, `CommonTree_3`, `CommonTree_4`, `CommonTree_5`, `DeadTree_2`, `Bush_Common`, `Bush_Common_Flowers`, `Grass_Common_Tall`, `Grass_Wispy_Short`, `Rock_Medium_1`, and `Rock_Medium_2`.
- Source pack: Quaternius Stylized Nature MegaKit, standard/free model set. The repo's license note says the standard pack contains 68 of the 116 models; all are CC0 1.0.

The selected Quaternius models used by the current Outback fallback path include textured bark, alpha-cut foliage, grass, and rocks; they are loaded as instanced meshes by `src/maps/builders/natureAssets.js`. They begin as ordinary glTF sources and are mirrored with their referenced buffers and textures by `npm run assets:sync`. Optional Meshopt/KTX2 optimized GLBs are produced separately by `npm run assets:compress`.

**Runtime note:** runtime loading prefers locally mirrored model files, then falls back to jsDelivr. If the remote files cannot be reached and the local mirror has not been prepared, Outback retains its procedural scenery rather than failing to load.


## Outback world objects (selected Kenney models, CC0 1.0)

Outback v6 adds a curated set of environment props from Kenney's CC0 model packs. The models are mirrored in the `Hidencod/tge-assets` repository as self-contained GLB files with embedded material/texture data. The repository catalog lists 1,883 models across 19 packs; Outback uses only the models listed below, not the entire catalog.

- Original asset author / publisher: https://kenney.nl/assets (individual packs are linked below).
- Model mirror and catalog: https://github.com/Hidencod/tge-assets
- Catalog: https://raw.githubusercontent.com/Hidencod/tge-assets/main/catalog.json
- Runtime host (pinned to a commit in `src/maps/builders/assetSources.js`, not `@main`): `https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@<commit>/`
- Upstream licence: CC0 1.0 (the Kenney model packs).

Selected models used by Outback v6:

| In-game category | GLB model files |
|---|---|
| Outback trees | `nature-kit/tree-thin.glb`, `tree-tall.glb` (narrowly scaled for an open mallee/eucalypt silhouette) |
| Rural fencing | `nature-kit/fence-simple.glb`, `fence-planks.glb`, `fence-gate.glb` |
| Crops and fallen timber | `nature-kit/crops-wheatstageb.glb`, `log-large.glb` |
| Utility poles and road signs | `city-kit-roads/electricity-pole-single.glb`, `road-sign-warning.glb`, `road-sign-stop.glb`, `road-sign-street.glb` |
| Town buildings | `city-kit-suburban/building-type-a.glb`, `building-type-c.glb`, `building-type-h.glb`, `building-type-k.glb` |
| Parked farm / town vehicles | `car-kit/suv.glb`, `truck-flat.glb`, `tractor.glb`, `van.glb` |
| Farm animals | `prototype-kit/animal-horse.glb`, `animal-dog.glb` |
| Town utility details | `city-kit-roads/dumpster.glb`, `construction-barrier.glb` |

The asset loader is in `src/maps/builders/libraryAssets.js`. It loads selected GLBs as instanced meshes, with per-category failure handling. The tree category retains procedural trees as a fallback; optional decoration categories remain absent when a request fails. No third-party game code has been copied. The object placement code is original Outback integration code.

**Runtime note:** `npm run assets:sync` mirrors the referenced GLBs into the local static and Vite asset folders. Runtime loading prefers the local copy and keeps the jsDelivr URL as a last fallback. The source ZIP does not include the model binaries; keep the upstream CC0 notices when mirroring or redistributing them.

### Placement scope and gameplay safety

The selected buildings, signs, poles, fences, parked vehicles, crops, logs and animals are scenery objects only. The parked vehicles do not enter the traffic simulation. The existing player SUV, road meshes, road paths, handling, vehicle physics, traffic and pedestrian systems are not replaced by these assets. Town buildings receive simple static box colliders; the other added props are decorative.


## Outback v6.1 tree-shape correction

The Outback biome no longer uses Kenney's broad `tree-default`, `tree-detailed`, or `tree-oak` models. It uses only `tree-thin` and `tree-tall`, with narrower horizontal scale and slightly reduced target heights. The procedural fallback was also reshaped to use a taller trunk, lighter branch structure, and small elongated leaf clusters rather than seven large round crown lobes. Other maps and the rest of the v6 world props are unchanged.

## Added in the all-maps scenery pass (Kenney Nature Kit, CC0, via the same jsDelivr mirror)

`tree-default`, `tree-oak`, `tree-fat`, `tree-small`, `tree-detailed` (Green Valley, Metro City), `plant-bushlarge`, `plant-bushdetailed`,
`plant-bush`, `plant-bushsmall`, `plant-flattall` (bushes), `grass`, `grass-large`, `grass-leafs` (Outback tufts), `flower-yellowa`,
`flower-purplea`, `flower-reda` (Green Valley). All are in `packs/nature-kit/`. Foliage colours are overridden in code (see README).



## Phase 2 local asset pipeline

Run `npm run assets:sync` from `outback-haul/` to discover the model references in the current source files and mirror only those assets. The resulting `models/asset-manifest.json` drives the runtime preference order: optimized local model, original local model, then upstream CDN. The static Pages mirror lives in `outback-haul/models/` (matching the root entry page's base URL); Vite uses `outback-haul/public/models/`.

Run `npm run assets:compress` after syncing to create Meshopt geometry + KTX2/Basis texture variants in separate `models-optimized/` folders. The raw model files are not overwritten. `npm run assets:verify` checks both deployment mirrors, GLB headers, external glTF buffers/textures, optimized variants, and the Three.js Basis decoder. The uploaded source package does not bundle third-party model binaries; retain the asset license notices above when mirroring them.
