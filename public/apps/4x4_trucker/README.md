# Outback Haul — Cloudflare Pages deployment

The static game entry page is `index.html`. Its modules, stylesheet and optional local model assets live in `outback-haul/`. Keep the complete `4x4_trucker` folder together when deploying; do not publish only the HTML file.

## Cloudflare Pages

- Framework preset: **None**
- Build command: **leave empty**
- Build output directory: the repository root (or `.` when this folder is the project root)
- Runtime: static HTML, CSS, and JavaScript modules; no npm build is required

The entry page uses an import map to load Three.js r187 and cannon-es from jsDelivr. An internet connection is required for those runtime libraries. Selected scenery and vehicle GLBs can be mirrored into the project using the Phase 2 asset scripts; local model copies are preferred, with remote URLs retained as fallback. Procedural scenery and vehicle meshes remain available when optional models fail to load.

## Controls

- Stop your current vehicle and press **E** to exit.
- On foot, movement defaults to **sprint**. Use **WASD** or **arrow keys**; hold **Ctrl** to walk more slowly.
- Press **E** beside your parked player vehicle to get back in.
- Press **E** beside a street vehicle to take it. The driver and any passengers exit through animated doors; the traffic vehicle is removed from traffic and becomes player-controlled.
- Previously used player vehicles remain parked in the world and can be re-entered.
- On foot, press **C** to toggle between the close over-the-shoulder camera and the original high follow camera; the last choice is remembered. Drag on the scene to look around.
- **Calm drive** (while driving): **V** cruise control on/off (sets the current speed), **+** / **-** change the set speed by 5 km/h, **K** lane assist (centres the car in its lane on Outback, Green Valley and City roads). The same controls are on-screen buttons (CC, +, -, LKA). Braking cancels cruise; holding the accelerator overrides it; steering takes over from lane assist and it resumes a moment after you let go. Cruise slows for bends and stops short of obstacles, traffic and pedestrians. Add `?comfort=0` to the URL for the old raw key steering.
- Vehicle doors swing open and close during entry and exit. On a street-car takeover, the occupants leave through their seat doors and run away.

## Available player vehicles

The garage catalogue includes a Seltos-style SUV (starting vehicle), Ute (300 cr), Road Truck (700 cr), and Quad (1,000 cr). Ambient street traffic includes sedans, hatchbacks, vans, and trucks that can be taken over on foot. Earn credits through delivery jobs, buy garage vehicles with the 🛒 button, and use 🚙 to cycle through vehicles you own. Garage ownership is saved in the browser.

## Open-source vehicle assets

Selected body models use Kenney Car Kit GLB assets (CC0 1.0). The asset preparation script mirrors the model files locally and retains the original upstream URLs as fallbacks. See `outback-haul/ASSET_SOURCES.md` for specific models, sources, and licence notes.

## Traffic and pedestrians (City map)

Metro City has ambient traffic (right-hand lanes, traffic lights, junction control; cars brake for you and for people) and about 55
pedestrians who walk the sidewalks, wait at kerbs, cross on red and sidestep a speeding car. Hitting a pedestrian with a vehicle
knocks them down (no gore) and costs a 50 cr fine. Parked cars are solid for you and for AI traffic.

URL options: `?traffic=N` and `?peds=N` set the AI car / pedestrian counts (0 = none); `?q=low` uses fewer by default.
`npm run check:entries` (in `outback-haul/`) verifies `index.html` and `outback-haul/index.html` share the same HUD markup.

## Open-source Outback nature scenery

Outback v5 loads selected CC0 Quaternius nature models (trees, bushes, grasses and rocks) from the public `assets/quaternius-nature/` folder in The Wild Between repository. The game's existing procedural scenery is retained as a fallback if model assets fail to load. The asset loader creates InstancedMeshes using Three.js r187. The `outback-haul/` asset scripts can mirror source GLBs and sidecar textures/buffers locally; see `outback-haul/ASSET_SOURCES.md` for model names and licensing.

## Open-source Outback world objects (v6)

Scenic Outback v6 uses a curated group of 25 Kenney CC0 GLB model variants from the nature, city roads, suburban, car and prototype packs. Added scenery includes four tree models, rural fence panels and gates, power poles, three road-sign types, four small building styles, parked farm/town vehicles, horses, dogs, wheat crops, fallen logs and town utility details. The asset script mirrors only the selected subset referenced by the code from the public `Hidencod/tge-assets` jsDelivr mirror; it does not download or load the full 1,883-model catalog. See `outback-haul/ASSET_SOURCES.md` for model paths, asset origins and licence notes.

These are scenery objects, not replacements for the player SUV or traffic system. Existing road routes and geometry, driving physics, traffic, pedestrians and vehicle placement are retained. The assets are loaded asynchronously; if a category cannot be fetched from the local mirror or remote fallback, the procedural category remains visible where available.


## Outback v6.1 tree silhouette correction

The Outback map removes Kenney's broad `tree-default`, `tree-detailed` and `tree-oak` models from the main tree mix. It now selects `tree-thin` and `tree-tall`, applies reduced horizontal scale and lower overall size, and reduces tree density for a more open Australian woodland. The fallback tree geometry was also changed from seven large spherical crown lobes to smaller elongated foliage clusters on lighter, branching trunks. Road geometry, player vehicle position and driving systems are unchanged.


## Phase 0 benchmark

Open `/apps/4x4_trucker/?bench=1` (or `?stats=1` for metrics only). Benchmark route is the Outback main road from Dusty Creek (spawn near x=0, z=-12) to Red Rock (x=260, z=180), then back. Warm up with one run, then drive the same route for 60–90 seconds and copy the HUD results on each test phone. Keep quality, camera, browser and route consistent.

## Phase 2 — performance and asset foundation

- Three.js r187 / WebGLRenderer is the active renderer.
- Instanced scenery and procedural fallback batches use 400 m spatial tiles by default. City placeholder trees are also divided into spatial batches. Tree impostor LOD is disabled after a previous test caused invisible collisions.
- Repeated GLB requests share a queue capped at three concurrent loads. The procedural world becomes playable first; local/remote scenery categories replace fallbacks asynchronously.
- The supplied Outback benchmark on 6 December 2026 measured 60 average FPS, 58.8 lowest 5-second sample, 140 draw calls and 134,738 triangles at 1666×978 / DPR 1.5. Treat this as the owner's measured candidate baseline, not an independently reproduced result.

### Prepare local scenery assets

From `outback-haul/`, run `npm install`, then `npm run assets:sync` and `npm run assets:verify`. This mirrors the model references currently used by the code into both static Pages (`models/`) and Vite (`public/models/`) locations, including external glTF sidecars and Basis decoder files. It discovers only referenced assets, not the full upstream catalogs.

Run `npm run validate:phase2` for source-only checks. Optional optimization: run `npm run assets:compress` and `npm run assets:verify`. This writes separate Meshopt/KTX2 variants under `models-optimized/` and `public/models-optimized/`; raw source files remain unchanged. Vehicle node hierarchies are preserved so named wheel nodes continue to work. More details and verification limits are documented in `outback-haul/PHASE2_CHANGELOG.md`.

The uploaded source package does not include third-party model binaries. The first asset-preparation run requires network access to the sources and npm registry. Actual binary compression and browser validation must be run after preparation; do not treat the source ZIP alone as proof that those steps passed.

## Latest environment update — Phase 4

Phase 4 adds lightweight instanced riverbank shrubs, grass/reeds, submerged pebbles, varied river stones and hillside ridge outcrops to Green Valley's River & Ridge route. Decorative detail is reduced in low-quality mode and does not add gameplay colliders. See `PHASE4_CHANGELOG.md` for scope and validation status.

## Phase 5 — Driving hero effects

Phase 5 adds wheel-positioned dust on loose surfaces, outward/backward water spray at submerged wheels, and expanding surface ripples rendered in one instanced batch. It does not change vehicle physics, water levels, route geometry or map layouts. Water splash/ripple effects are disabled in low-quality mode. See `PHASE5_CHANGELOG.md` for validation details and known browser-test limits.


## Accounts and cloud save (Cloudflare D1)

The 👤 button signs players in and keeps cash, vehicles and level progress in a D1 database via `functions/api/`. Guests still save to the browser. Setup, local testing and the garage / marketplace roadmap are in `DEPLOY_D1.md`.
