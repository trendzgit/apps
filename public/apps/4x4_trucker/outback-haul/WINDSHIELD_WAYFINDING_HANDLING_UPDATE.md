# Windshield, junction signs and steering-grip update

## Cockpit
- Changed the windshield from almost upright to a gentle rearward rake into the cabin, matching the supplied Kia reference more closely.
- The A-pillars and translucent glass pane now share the same slanted plane.
- Raised the upper rim by 5 cm and moved it rearward; the glass has a subtle neutral-white tint (9% opacity) rather than a blue cast.
- Kept the dashboard, left-hand-drive layout, oval wing mirrors, rectangular rear-view mirror and camera offset intact.

## Wayfinding
- Green Valley: added fingerposts at Brook Mill, Hillcrest Barn, Orchard Gate and Stone Bridge, in addition to the Maple Farm and River & Ridge signs already present.
- Metro City: added four district signposts at the Central Station, Market Square, Tech Park and Harbor Docks junction areas. The posts are placed on corner-sidewalk positions rather than in the road lanes.
- Outback: added signs at the Red Rock, Mulga Bore, Coober Flat and Wilga Well branch/town approaches.
- Signs are decorative only. Map boundaries, route transitions and road geometry are unchanged.

## Handling review
- The existing steering response curve, maximum steering angles, suspension, tyre slip-angle falloff and brake-to-drift assist are unchanged.
- A small baseline tyre-grip increase was applied: dry road scale 0.90 -> 1.02 (13.3% firmer) and off-road scale 1.00 -> 1.08 (8% firmer).
- Surface grip values still scale those baselines, so mud, sand and water remain lower-grip than packed road/gravel. The rear-wheel drift-assist multiplier remains 0.72.

## Validation
- `node --check` passed for every JavaScript file under `src`, `tests` and `scripts`.
- `node scripts/check-entry-sync.js` passed.
- `node --test tests/drive-tuning.test.mjs` passed (4 tests, including the new surface-grip regression test).
- The complete suite and browser render were not run: the dependency installation timed out and left `three` / `cannon-es` package directories incomplete. The full Cannon physics handling test therefore remains unverified in this environment.
