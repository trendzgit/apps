# Phase 8: wide-view cockpit, calm driving, more trees, a human character

All four items in this phase are covered by tests; run `npm test`. Two failures predate this work and are unrelated
(the "expected number of procedural objects" check in `tests/route.test.mjs`).

## 1. Cockpit: ~83 % outside view

| | before | after (16:9) |
|---|---|---|
| Outside view | 63 % | ~80 % (cars; 77 % truck), 79 %+ on 20:9 phones |
| Centre strip covered | 54 % | ~27 % |
| Vertical FOV | 70 | 74 (`COCKPIT_FOV` in `game/cameraRig.js`) |

`vehicles/cockpit.js` (car branch) was rebuilt around a "wide view" layout: dash line 53 cm below the eye
(`DASH_DROP`), a bonnet falling away at 30 deg (`BONNET_FALL`), roof and windscreen header out of frame, 3 cm
A-pillar tubes, a 13.5 cm wheel set low and a 32 x 12.8 cm instrument cluster seen through its upper opening. The
gloves are smaller and sit just under 9 and 3 o'clock, so only a hint shows at the bottom corners.
`tests/helpers/cockpit-coverage.mjs` is a small software rasteriser that projects the real cockpit geometry through
the real camera and counts pixels, so `tests/cockpit-view.test.mjs` can fail the build if the dash creeps back up.
Tune with the constants at the top of `cockpit.js` and read the number from `node --test tests/cockpit-view.test.mjs`.

The upper windscreen rim is back in view, with the rear-view mirror (original size) hanging from it, slim A-pillars
that lean slightly outward to the rim, and a roof rail running back above the side window so the side view past the
windscreen stays small. A little bonnet shows past the dash. The whole interior is stretched 16 % taller about the
driver's eye line (`INTERIOR_STRETCH`; the world is not affected). The dashboard carries a square CarPlay / Android
Auto style screen (`NAV_SIZE`, 22 cm) with its own 512 px map (`Minimap.drawInto`, roads as bright lines), the speed,
and CRUISE / LANE chips; the round HUD minimap is hidden in cockpit view so the map lives on the dash only.

The cluster also shows cruise control: a green marker on the speedometer at the set speed, "CRUISE nn", and a lane
icon (green = steering, amber = needs you, grey = standby).

## 2. Calm driving

Probing the physics showed the tyres saturate at ~8.3 m/s^2 and a full-lock key press reaches that at 108 km/h with
only ~10 % of lock, which is why key steering felt twitchy. New, in `engine/`:

- `driveTuning.js`: `comfortSteerLimit` (steering capped by lateral acceleration, `COMFORT.lateralAccel` = 5.5),
  `shapeSteering` / `shapePedal` (key presses ramp instead of snapping), `engineAccel` (shared with the physics so
  the cruise controller can invert it).
- `driverAssist.js`: `DriverAssist` wraps the keys each frame and returns the input for `VehiclePhysics.step`.
  - **Cruise control** (V, +/-): 20-120 km/h, comfort limits of 1.5 m/s^2 up / 2.2 down with jerk limiting, bend
    speed from road curvature (`sqrt(3.0 / curvature)`), slows for the end of a road, follows traffic at a 1.8 s
    gap, stops short of obstacles and pedestrians, hard-brakes and cancels if physics demands more than 7 m/s^2.
  - **Lane assist** (K): pure-pursuit steering with a speed-scaled look-ahead onto the lane centre. Any steering
    input hands control straight back; it blends in over 1 s after 0.8 s of hands-off.
- `laneGuide.js`: `PolylineRoadGuide` (Outback, Green Valley) and `GridLaneGuide` (City, right-hand lanes). A map opts
  in with `laneGuide` (documented in `maps/mapTypes.js`). `hazards.js` finds the nearest obstacle on the predicted path.
- `VehiclePhysics.step` now accepts optional analogue `thr` / `brk` (0..1); `th` / `br` behave exactly as before.

Measured on the real physics (tests/driver-assist.test.mjs): cruise settles within 0.2 km/h of 80 with peak
acceleration 1.2 m/s^2; lane assist drives the whole Outback road to Red Rock within 0.9 m of the centre at a peak
1.5 m/s^2 lateral; an obstacle ahead at 86 km/h is stopped for with 4.9 m to spare.

Not done yet (next phases): lane changes with indicator, lane-aware routing at junctions (the City guide runs
straight through), speed-limit signs, a night-time "highway hypnosis" camera with softer head motion.

## 3. Trees

- Outback: 148 -> 488 trees (high) and 92 -> 222 (low). The original 148 keep their positions (their random stream is
  untouched). New trees are placed with their own stream (`makeRng(90210)`) as road-side stands separated by
  clearings plus denser groves, never closer than 10.5 m to a road, never overlapping. A third species (`tree-small`,
  a bushy mallee) and per-instance tints add variety (`placement.tint` in `libraryAssets.js`).
- Green Valley: up to 170 more trees along the gravel lanes (537 total), clear of the river trail.
- City: unchanged.

## Travelling between maps

The 🗺 button (top right) or **Esc** opens the map menu. Driving a car off a linked edge also travels
(`maps/edges.js`): Outback west -> Green Valley; Green Valley east -> Outback and north -> City; City south ->
Green Valley. Outback and City are not directly linked; go through Green Valley. On foot the edge is a wall.
The player's character is a single default look (no character selection exists yet).

## 4. Character

`game/characterRig.js` replaces the box-and-cylinder dummy: ~7.5 heads tall (1.78 m), lathe-turned torso, jacket shell
with hood and cuffs over a tee, jeans, sneakers, jaw/nose/ears/hair, optional shades, beard, cap, beanie, bag. The gait
(`animateRig`) is driven by ground speed: stride length grows with speed so feet don't skate, the pelvis bobs and
sways against counter-rotating shoulders, knees and elbows bend, running leans forward, idle breathes and shifts its
weight, and the body banks into turns. `CharacterController` now eases the body toward its heading instead of
snapping. The joint names (hips, spine, chest, neck, head, arms, forearms, legs, shins, feet) are the ones a skinned
rig has, so a Mixamo or Quaternius model can replace the meshes later.

## Recommended tools and assets

The game is Three.js + cannon-es in the browser, so Unity or Unreal would be a rewrite, not an upgrade. Stay on the
web stack unless you want to leave the browser.

**Staying on the web stack (recommended next steps)**
- Blender (free) for modelling and rigging; Rigify or Auto-Rig Pro for rigs; export glTF 2.0 (.glb).
- Characters: Mixamo (free rigs plus walk/run/idle/drive/enter-car animations, check its licence terms),
  Quaternius "Universal Base Characters" and Kenney "Animated Characters" (CC0), Ready Player Me, MakeHuman (CC0).
  Load with `GLTFLoader` + `AnimationMixer`; keep the procedural rig as the fallback, as the cars already do.
- Environment: Poly Haven (CC0 HDRIs, PBR textures, scanned plants and rocks), ambientCG (CC0 PBR textures), Quaternius
  and Kenney Nature kits (already used), Sketchfab with the CC filter.
- Trees: Blender "Sapling Tree Gen" (free) or Botaniq (paid) for hero trees, Poly Haven for scanned ones; keep many
  low-poly instances (the project's `InstancedMesh` tiling) and add billboards or impostors for the distance.
- Pipeline: `gltf-transform` / `gltfpack` for Draco/meshopt and KTX2 textures (the repo already ships Basis support).
- Physics upgrade path: Rapier (WASM) for a raycast vehicle with better tyre models if you outgrow cannon-es.

**If you move to a full engine**
- Unity (URP/HDRP): Cinemachine for cameras, Spline package for road paths and lane keeping, Animation Rigging,
  Terrain + Tree system or SpeedTree, vehicle physics from Edy's Vehicle Physics, NWH Vehicle Physics or Realistic Car
  Controller, Synty POLYGON packs for fast art, Mixamo/Character Creator for people.
- Unreal Engine 5: Chaos Vehicles, MetaHuman Creator for GTA-grade people, Fab (Quixel Megascans) for photoreal
  trees and rocks, the PCG framework and Nanite foliage for forests, Mass AI / Mass Traffic for ambient traffic,
  Lumen for lighting.

Prices, licences and store availability change; check each asset's licence before shipping.
