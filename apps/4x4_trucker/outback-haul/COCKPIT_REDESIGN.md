# Cockpit redesign (modern compact-SUV interior)

The first-person view in `src/vehicles/cockpit.js` was rebuilt to follow a modern compact-SUV cabin.

* **Panoramic display**: one curved black-glass hood holding a digital instrument cluster (speed dial with a live arc,
  rpm dial, P R N D gear row, trip / timer / average speed, cruise + lane-assist telltales) and an infotainment screen
  (status bar with the game clock, live minimap, app grid, speed / cruise / lane chips).
* **Camera**: on the car's centre line, slightly farther back and higher, like a photo taken from the middle of the cabin.
  The position lives in `cockpitEye(def)` in cockpit.js and is used by `CameraRig` and the coverage tests.
* **Steering wheel**: flat-bottom leather rim, three spokes with button pods, a generic "OUTBACK" hub badge (no real brand).
* **Dash**: deep soft-touch dash with a speaker grille, grey trim band and chrome line, a thin centre vent strip with the
  red hazard button, a climate / media panel with two knobs, round chrome side vents, an engine start button and a gear selector.
* **Cabin**: thicker grey A pillars, a headliner rim, a rounded-rectangle rear-view mirror with a sensor pod, black oval wing
  mirrors, door cards with a speaker grille and window switches.
* The quad keeps its handlebars (it only gets the restyled cluster).

## Tuning

* `DASH_DROP` (cockpit.js): how far below the driver's eye the dash top sits. Smaller = more dashboard, larger = more road.
* `SHOW_HANDS` (cockpit.js): off by default (an empty wheel, as in the reference photo). Set to `true` for gloved hands and
  forearms; from the centred camera the forearms are quite prominent.
* `VIEW_BACK` (cockpit.js): how far behind the design eye point the camera sits. Larger = wheel closer to the middle of the frame. `VIEW_UP` raises the view slightly without changing the cabin geometry.
* The driver sits on the left (`seatX = 0.36`), with the passenger seat and dashboard layout mirrored for left-hand drive.
* The interior now covers ~40 % of a 16:9 frame (it was ~20 %). `tests/cockpit-view.test.mjs` limits were updated to match.
* `cameraRig.update` now accepts `clock` (the game clock text) and passes it to the cockpit for the infotainment clock.
