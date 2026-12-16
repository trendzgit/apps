# Outback Haul

An open-world delivery driving game for the browser (Three.js r187 + cannon-es), rebuilt from the original
single-file build into a readable, multi-map project.

* **3 maps** - Outback (the original), Metro City (procedural city), Green Valley (farmland)
* Deliver parcels, earn credits, level up **per map**, buy vehicles that work on **every** map
* **Ambient traffic** on the City map: cars drive the road grid, obey traffic lights, turn at junctions, brake for you and honk
* **Pedestrians** on the City map: they walk the sidewalks, wait at kerbs, cross only on red, dodge you, and cars stop for them
* **On foot:** stop and press **E** to climb out (animated doors), run around the city, get back in, or **take a street car**:
  its occupants climb out and run off, and the car becomes yours. Cars you leave behind stay parked and solid.
* Day/night cycle, 4 camera views incl. a working cockpit with gauges and a rear-view mirror
* Touch controls + keyboard. No asset files required.

## Two ways to run it

* **Static, no build (Cloudflare Pages etc.):** serve the folder that contains `index.html` + `outback-haul/`. The entry page loads
  Three.js and cannon-es from jsDelivr through an import map, so the engine modules need internet unless separately self-hosted.
  Model assets can be mirrored locally with `npm run assets:sync`; optimized Meshopt/KTX2 copies are preferred when present.
* **Vite (dev server / bundled build):** from `outback-haul/`, the commands below. Works offline and can produce a single file.

The HUD markup exists in both entry pages (`../index.html` and `index.html`). `npm run check:entries` fails if they drift apart.

## Run it

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # dist/         (multi-file, supports public/models/*.glb)
npm run build:single   # dist-single/  (ONE index.html, like the original)
npm run check:entries  # the two entry pages must have the same HUD markup
npm run assets:sync    # mirror only the models referenced by this project
npm run assets:verify # check static + Vite model mirrors and decoder files
npm run check         # lint + unit tests + production build + entry sync (run before deploying)
npm run test:e2e      # browser smoke tests (needs: npx playwright install chromium)
npm run assets:compress # create optional Meshopt + KTX2 optimized copies
```

Performance checks: open `?bench=1` for the fixed Outback benchmark HUD (Dusty Creek ↔ Red Rock), or `?stats=1` for metrics only. Run the route once to warm up, then repeat it for 60–90 seconds; use **Copy benchmark results** and send the JSON from each phone. Keep browser, quality (`?q=low` / default), camera and route identical. The HUD reports FPS, 5-second average/low, draw calls, triangles, Three.js geometry/texture counts, and an approximate texture-memory estimate (not exact GPU allocation).

URL options: `?map=city` (skip the menu; ids: `outback`, `city`, `farmland`), `?q=low` (no shadows/AA/mirror),
`?traffic=N` (AI cars; `0` = none), `?peds=N` (pedestrians; `0` = none) - low quality uses ~60% of the defaults, `?debug` (exposes `window.__game` for the console, e.g. `__game.update(1/60)` to fast-forward physics).

Controls: arrows / WASD drive, `S` / Down brake or reverse, `R` back to start, `C` camera (on foot: shoulder / high follow toggle; preference remembered), `M` mute, `Esc` map menu, `E` get out / in / take a street car, `V` cruise control (`+`/`-` set speed), `K` lane assist. On a bend, hold brake while steering to loosen the rear axle and initiate a controlled slide.
On foot: WASD / arrows sprint (default), hold `Ctrl` (or the WALK button) to walk, drag to look around, and press `C` to switch between shoulder and high-follow cameras.

## Project layout

```
src/
  main.js                 entry
  config.js               quality flag, save keys
  engine/                 reusable, game-agnostic systems
    stage.js              renderer, scene, camera, lights
    atmosphere.js         sky dome, sun, fog, day/night clock
    physics.js            cannon-es world + terrain heightfield
    vehiclePhysics.js     driving model (engine, steering, grip, flips, collisions)
    driveTuning.js        progressive steering + rear-biased brake-drift response
    colliders.js          spatial-hash of circle/box colliders
    audio.js  particles.js
  vehicles/
    vehicleDefs.js        the 4 vehicles (stats + proportions)  <- add vehicles here
    vehicleModels.js      procedural models + optional .glb loader
    cockpit.js            interior, gauges, steering wheel
  game/
    game.js               wires everything, main loop, map loading, vehicle <-> on-foot modes
    characterController.js  the on-foot character: articulated rig, movement, collisions, door/seat animation
    standingVehicles.js   parked / just-exited cars as obstacles for driving and for AI traffic
    jobs.js               delivery jobs + economy (per-map overrides)
    save.js               save format v2 + migration of the old save
    cameraRig.js  hud.js  input.js  minimap.js  mapSelect.js
  traffic/                ambient traffic (see below)
    gridNetwork.js        lane graph, curved junction paths, signal timing
    trafficSystem.js      the AI: car following, junction control, player interaction, collisions
    trafficCars.js        4 low-poly car types, instanced rendering (~8 draw calls for the whole fleet)
    signalsView.js        traffic-signal masts and lamps
  pedestrians/            pedestrians (see below)
    pedNetwork.js         walkable graph: sidewalk corners, sidewalk edges, zebra crossings
    pedestrianSystem.js   the AI: walking, waiting, crossing, dodging, knock-down, interaction with cars
    pedestrianModels.js   animated low-poly people, instanced (6 draw calls for everyone)
  maps/
    index.js              map registry  <- add maps here
    mapTypes.js           THE MAP CONTRACT (read this first)
    outback.js  city.js  farmland.js  _template.js
    builders/             shared helpers (terrain mesh, ground texture, instancing)
      riverWildlife.js    procedural waterfowl for the Green Valley river
```

## Adding a map

Copy `src/maps/_template.js`, register it in `src/maps/index.js`, open `?map=<id>&debug`.
A map is just data + one `build()` function:

| field | what it does |
|---|---|
| `heightAt(x,z)`, `surfaceAt(x,z)` | terrain height and which `surfaces[]` entry (grip, drag, dust, tyre sound) is under a point |
| `locations` | job pickup/drop-off points |
| `economy` | per-map pay/time/distance tuning (defaults in `game/jobs.js`) |
| `atmosphere` | sky + fog palette |
| `minimapColor(x,z)` | top-down colour; also draws the menu thumbnail |
| `build({group, colliders, low})` | create scenery inside `group` (auto-disposed on map change) and register `colliders.addBox/addCircle` |

Because layout is derived from pure functions, thumbnails/minimaps never need the 3D scene.

## On foot, parking and taking street cars

Added by the project owner; merged here.

* **Exit / enter:** stop (under ~2.5 km/h), press **E**. The door swings open, the driver steps out, and the car stays where you left it.
  Walk back and press **E** to get in again. Every car you've left stays parked in the world until you change map.
* **Take a street car:** stand beside a traffic car and press **E**. It's removed from traffic and becomes yours (a "Stolen ..." vehicle);
  its driver and passengers leave through their own doors and run away. A replacement car re-enters traffic ~25 s later.
* **Solid world:** parked cars block the driven car and AI cars stop for them; on foot you can't walk through buildings, cars or people.
  Walking into pedestrians nudges them aside (no fine, no knock-down); sprinting at them makes them sidestep.
* **Vehicle models:** the four garage vehicles and street cars can load Kenney Car Kit GLBs. A local file is tried first
  (`models/<name>.glb` in the static Pages folder and `public/models/<name>.glb` before a Vite build), then the remote
  `modelUrl` in `vehicleDefs.js`. When optimized assets are present, those are attempted first. If no model loads, the procedural body is kept. See `ASSET_SOURCES.md`.

## Traffic

Maps opt in with a `traffic` block (City does): `traffic: { kind: 'grid', pitch, roadWidth, min, max, count }`.

* **Lane graph:** right-hand traffic, one lane each way per road, quadratic-Bezier turns through junctions.
* **Driving model:** Intelligent Driver Model (IDM) car following. Cars slow for turns, queue behind each other and stop for red lights.
* **Junctions:** signals alternate (11 s green, 2.5 s yellow, 1.5 s all-red) and only one car is inside a junction at a time,
  so cross traffic can never collide. Cars won't enter a junction if the exit lane is full.
* **You:** cars see you as an obstacle in their lane and brake early (stopping ~2 m behind), wait if you block a junction and
  honk if you block the road. You collide with them as oriented boxes; a car you hit stops for ~2.5 s.
* **Performance:** the AI costs about 0.1 ms per frame. Cars live in a ~330 m "bubble" around you; ones that fall behind are
  re-spawned ahead, out of sight, so density stays high where you are.
* Tuning constants (speeds, gaps, light timing) are at the top of `trafficSystem.js` / `gridNetwork.js`.

Not covered yet: lane changes/overtaking, emergency vehicles, traffic on non-grid maps (Outback / Green Valley).

## Pedestrians

Maps opt in with `pedestrians: { count, bubble, fine }` next to a grid `traffic` block (City does). They share the traffic
system's junctions and signal clock.

* **Walkways:** a graph of the four sidewalk corners at every junction. People walk along block sides and choose a random way at
  each corner. They only leave the sidewalk on a zebra crossing.
* **Crossing:** they wait at the kerb until the road they want to cross has been red for long enough to finish (about 10 s left),
  and only when no moving car is near the crossing ("look both ways") and you aren't speeding toward it. Crowds form at corners.
  If the light is about to change mid-crossing they hurry.
* **Cars stop for people:** AI cars see anyone in their path (including on the crossing they're about to turn onto, and they won't
  enter a junction while someone is on it).
* **You:** pedestrians sidestep a car driven at them. If you hit one faster than ~9 km/h they are knocked down (no gore), get back
  up after ~3 s and walk on, you slow slightly and pay a fine (`fine` credits, default 50). Slower contact just nudges them aside.
* **Performance:** ~0.05 ms per frame for 55 people. They live in a ~180 m bubble around you and are re-spawned out of sight.
* Tuning constants are at the top of `pedestrianSystem.js`.

Not covered yet: jaywalking, groups/conversations, people entering buildings or vehicles (taxi fares), pedestrians on the rural maps.

## Adding / tuning vehicles

Edit `src/vehicles/vehicleDefs.js` (order matters: saves store ownership by index; append new ones at the end).
Pay and difficulty live in each map's `economy` block.

## Using free asset packs (Kenney, Quaternius, Poly Haven - all CC0)

* **Vehicles:** export `.glb`, put in `public/models/` (see the README there).
* **City dressing:** `city.js` builds everything procedurally. To swap in Kenney City Kit models, load them with
  `GLTFLoader` inside `build()`, place them, and register a `colliders.addBox` per building.
  Tell me which pack you use and I'll wire it up.
* **Realism:** a Poly Haven HDRI as `scene.environment` + real asphalt/grass textures are the cheapest big upgrade.

## Save data

`localStorage['outbackhaul2'] = { cash, owned[], progress: { <mapId>: { level, earned } }, lastMap }`.
Cash and owned vehicles are shared; levels are per map. An old `outbackhaul1` save is migrated automatically.

## Changes vs. the original build

* **Bug fixed:** switching/buying a vehicle threw an exception (`removeFromWorld()` was called without the world),
  so the new vehicle's physics never replaced the old one. Now it does.
* Collision uses a spatial hash with circle **and box** colliders (needed for city buildings; also faster), and the player is a
  three-circle capsule instead of one circle, so a long car no longer pokes its nose through walls.
* The Outback map uses the same seed and generation order, so terrain, trees and rocks are identical (verified side-by-side). Town sheds now use a box collider instead of a circle.
* Everything that was hard-coded to the single map (towns, surface grip tables, minimap scale, sky palette,
  job balance, home position) is now data on the map.

## Next steps (not built yet)

Police/wanted system, weather, damage, more job types (taxi fares using the pedestrians, races), vehicle upgrades, traffic and pedestrians for the rural maps.

Ambient pedestrian crowds, authored skinned animation clips, jumping, police/wanted system, weather, vehicle damage, more job types (taxi, races), vehicle upgrades, and traffic for the rural maps.


## Gameplay roadmap status

| Feature | Status | Description |
|---|---|---|
| Walking on foot, enter/exit cars | Expanded playable implementation | Overhead follow camera, sprint-by-default movement, hinged vehicle doors, varied procedural pedestrians, and multi-occupant traffic-car takeovers with fleeing passengers. |


## On-foot controls and street vehicles

- Stop your current vehicle and press **E** to exit.
- On foot, **WASD / arrow keys sprint by default**. Hold **Ctrl** on desktop (or the on-screen **WALK** button on mobile) to move at walking pace.
- Move near a street vehicle and press **E** to take it. Its traffic instance is removed, one or more occupants exit through animated doors and flee, and the player receives a drivable vehicle with the matching traffic type and paint.
- Previously used player vehicles remain parked and can be entered again with **E**.
- Street takeovers currently support sedan, hatchback, van, and truck traffic classes.

Kenney Car Kit CC0 GLB vehicle body models are optional runtime enhancements; see [ASSET_SOURCES.md](./ASSET_SOURCES.md). Procedural meshes remain as a fallback if a remote model cannot load.

### Scenic Outback v2 landscape pass

The Outback map's terrain profile has been tuned toward broader, smoother rolling terrain. Gum-tree silhouettes now use smaller, offset foliage clusters and slimmer trunks to reduce the oversized rounded canopy look. This is a visual tuning pass; browser gameplay has not been verified.


### Scenic Outback v4 - trees and landscape depth

The Outback scenery pass keeps the v3 road network and changes only the environment dressing:

* Eucalyptus-style trees now use tapered trunks, spreading limbs, seven varied canopy clusters, and per-instance foliage colour variation.
* Vegetation is placed in loose groves mixed with isolated trees, rather than a uniform scatter.
* Rounded native scrub and smaller grass blades replace the large triangular tufts.
* Three distant ridge layers add depth to the horizon.
* Ground texture repetition and bump strength are reduced, and Outback daylight/fog colours are tuned for a clearer blue-sky landscape.
* The scene is still generated procedurally; it does not download external models or textures and remains suitable for static hosting.

This is a code-validated scenery update. Inspect it in the browser and tune from gameplay screenshots before treating the visual result as final.

### Scenic Outback v5 - CC0 asset-based scenery

The Outback map now attempts to replace its procedural tree, shrub, grass and rock primitives with selected textured Quaternius Stylized Nature MegaKit glTF models. The selected models are from the CC0 asset folder in The Wild Between repository; its MIT game code is not included. Models are instanced by category to limit draw calls. The original procedural models remain as category-level fallbacks and are hidden only after the full corresponding asset set has loaded successfully.

The asset integration keeps the existing map terrain, road network, vehicle positioning, driving physics, traffic and pedestrian systems unchanged. It loads selected nature models over HTTPS from jsDelivr, so an internet connection is required for the detailed asset models. If remote loading fails, the procedural fallback scenery remains visible. See `ASSET_SOURCES.md` for model names, source and licensing details.


### Scenic Outback v6 - open-source world object integration

The Outback map now supplements its nature scenery with a curated selection of CC0 Kenney GLB models from the shared `Hidencod/tge-assets` library: additional tree silhouettes, rural fences and gates, crop rows, fallen logs, utility poles, warning/street signs, small town buildings, parked scenery vehicles, horses, dogs, dumpsters and construction barriers. The runtime loader is `src/maps/builders/libraryAssets.js`; matching models are batched into instanced meshes. Model files remain on the jsDelivr mirror and are fetched at runtime, so an internet connection is required. The full 1,883-model catalog is not loaded; only the small subset listed in `ASSET_SOURCES.md` is requested.

This is an object-dressing upgrade only. Existing Outback road geometry and routes, vehicle spawn and player vehicle, vehicle physics, traffic, pedestrians, map dimensions and gameplay remain unchanged. The new parked cars are scenery and are not registered with traffic AI. Building colliders are added as static town obstacles. If a decorative model category fails to load, the game map should continue to load; the existing procedural tree meshes remain the fallback for the Kenney tree category.

For asset credits, model names, hosting and CC0 notes, see [ASSET_SOURCES.md](./ASSET_SOURCES.md).


### Scenic Outback v6.1 — tree silhouette correction

The Outback tree mix now uses only the slim/tall CC0 Kenney nature models, scaled narrower and slightly smaller. Broad round default/oak tree variants have been removed from this biome. Its procedural fallback now uses smaller elongated foliage clusters and a more open branch pattern. Road geometry, vehicle spawn and gameplay systems are unchanged.

### Scenery notes: loading, collisions, performance

* **Where models come from:** the Outback scenery loads CC0 models (Quaternius nature, Kenney props) from jsDelivr mirrors of GitHub repos.
  If a category can't be fetched (offline, host down) it silently keeps its procedural stand-in and the game plays normally.
  Each category succeeds or fails independently. Switching maps while downloads are in flight is safe: stale results are discarded.
* **Colliders match the models:** `libraryAssets.js` measures each model and hands `onLoaded({ footprint })` the real size of every placement,
  so buildings and parked vehicles get boxes that fit them (they were a fixed 15 x 13 m box, up to ~4 m too large for the small houses,
  and the parked vehicles had none). Colliders are only added when the models actually load.
* **Texture encoding (Quaternius):** this renderer has no sRGB output encoding, so glTF colour textures flagged sRGB came out too dark
  (the rocks were nearly black). `natureAssets.js` re-flags them as linear. The Kenney models are left as they were: they are tuned to look
  richer in the current pipeline and would turn pale if re-flagged. If you ever switch the renderer to sRGB output, remove that line.
* **Scenery on all three maps:** Outback, Green Valley and Metro City now use the same CDN loader with procedural fallbacks.
  Kenney's nature-kit foliage is a minty teal (flat `leafsGreen` / `grass` materials), so each map recolours it with the loader's
  `recolor: { materialName: [r, g, b] }` option: dry olive for the outback, fresh greens for the valley and the city. Bark is darkened
  to brown. Edit the colours in `outback.js`, `farmland.js` and `city.js`.
  * **Outback:** trees recoloured olive; shrubs and grass swapped to cheap Kenney models. `USE_KENNEY_SHRUBS` / `USE_KENNEY_GRASS` at the
    top of `outback.js` switch back to the Quaternius ones (900 / ~820 triangles per instance; their red leaf texture also reads pink).
  * **Green Valley:** five Kenney tree varieties (the old icosphere trees remain as the fallback), 170 bushes, wild flowers along the road verges.
  * **Metro City:** Kenney trees in the parks and the edge ring, plus about 400 new street trees on the kerbs, halfway between the lamps so
    they never touch lamps, signals or the pedestrians' sidewalk lane. Each is solid.
* **Historical pre-Phase-2 performance snapshot** (triangles per frame at `?q=low`, measured with real models under software GL): Outback **211k** (was 415k: shrubs 135k → 10k, grass 115k → 37k), Green Valley **168k** (was 169k), Metro City **166k** (was 127k). The earlier 67–129 draw-call range predates the later spatial tile work; it is not the current benchmark. Phase 2's current culling setup is documented below.
* **Tried and dropped:** corn in Green Valley's crop fields. Spread over the map it reads as stray sticks, and filling a field densely
  costs ~100k triangles. Crop rows would need a ground texture or a much cheaper model.

## Phase 2 — performance and asset foundation

### Runtime work

- Three.js r187 with `WebGLRenderer` remains the rendering baseline.
- Instanced scenery and procedural fallback batches are spatially tiled with a 400 m default. This is the current measured balance between draw-call overhead and how much scenery is submitted.
- City placeholder trees are split into conservative spatial batches. Instance transforms, tree collision placement, and shadow flags are retained.
- Tree impostor/near-far LOD is deliberately disabled. The earlier experiment caused trees to disappear while their collision remained, so the current build keeps the detailed tree representation instead of risking invisible obstacles.
- Repeated model requests share one queue capped at three concurrent loads. The procedural scene appears first; successful model categories replace their matching fallbacks asynchronously. A failed model category does not block the map.
- The 6 December 2026 Outback benchmark supplied by the project owner measured 60 average FPS, 58.8 lowest 5-second sample, 140 draw calls, and 134,738 triangles at 1666×978 / DPR 1.5. This is a user-measured candidate result, not an independently reproduced test and not attributed to any one code change.

### Self-host and optimize model assets

The uploaded project contains the source code and preparation scripts, **not the third-party model binaries**. From `outback-haul/`, run:

```bash
npm install
npm run assets:sync
npm run assets:verify
npm run assets:compress
npm run assets:verify
```

`assets:sync` scans the current source references and mirrors the selected Kenney GLBs, Quaternius glTF models and sidecar files, plus optional vehicle models. It writes the runtime files to both deployment layouts:

- Static Cloudflare Pages: `outback-haul/models/`, `outback-haul/models-optimized/`, and `outback-haul/basis/`.
- Vite build: `outback-haul/public/models/`, `outback-haul/public/models-optimized/`, and `outback-haul/public/basis/`.

Runtime lookup order is optimized local model → raw local model → upstream URL. Procedural scenery and procedural vehicle models remain the fallback when optional model downloads fail. The generated `models/asset-manifest.json` maps raw model keys to optimized copies.

`assets:compress` uses `@gltf-transform/cli` 4.5.1 with Meshopt geometry compression and KTX2/Basis texture compression. It writes **separate** optimized copies; raw originals are not overwritten. Scenery textures are capped at 1024 px and vehicle textures at 2048 px. It disables geometry simplification and automatic instancing/palette conversion. For vehicle GLBs it also preserves the scene hierarchy and mesh boundaries because runtime code looks up named wheel nodes. For static scenery, compatible same-material meshes may be joined to reduce render submissions. Keep an eye on model appearance after compression; lossy texture compression can still affect visual quality.

The first sync/compression run needs network access to the model sources and the npm package registry. The compression CLI uses its Node/Sharp dependencies; a separate KTX-Software command-line installation is not part of this workflow. To regenerate optimized copies after updating source assets, run `npm run assets:compress -- --force`.

For the native static Pages deployment, publish the complete `4x4_trucker/` folder so the root `index.html` and its `outback-haul/` folder remain together. Do not publish `node_modules/`. Alternatively, run `npm run build` and publish `outback-haul/dist/` as a separate Vite deployment.

### Validation boundary

`npm run validate:phase2` checks JavaScript syntax, entry-page parity and the discovered asset inventory without downloading third-party files. The project ZIP has no downloaded model binaries, so `assets:sync`, KTX2 compression, and binary asset verification still need to be run with network access. The package has not passed a Vite production build or live browser checks in this environment; desktop/iPhone and all-three-map visual validation remain deployment checks.

## Phase 5 — Driving hero effects

Phase 5 adds wheel-positioned dust on loose surfaces, outward/backward water spray at submerged wheels, and expanding surface ripples rendered in one instanced batch. It does not change vehicle physics, water levels, route geometry or map layouts. Water splash/ripple effects are disabled in low-quality mode. See `../PHASE5_CHANGELOG.md` for validation details and known browser-test limits.

## Connected world (free roam)

Every map joins the others by gateway roads: Green Valley - Outback - Metro City - Green Valley. `src/maps/world.js` is the single table that defines the links; crossings, roads, gantries and map-card chips derive from it. See `UPGRADE_PHASE_1_CONNECTED_WORLD.md` (test with `?map=outback&gate=farmland`).
