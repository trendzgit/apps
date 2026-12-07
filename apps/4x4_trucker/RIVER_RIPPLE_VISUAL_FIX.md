# River Ripple Visual Fix

## What changed
- Removed the large, uniform circular `RingGeometry` ripples that appeared as overlapping target rings behind the vehicle.
- Replaced them with a low-profile, elongated wake plane positioned at each submerged tyre and oriented along the vehicle's direction of travel.
- The wake texture uses broken wavelets and faint irregular trailing streaks, rather than closed concentric circles.
- Wake opacity fades over its lifetime; its shape stretches only slightly along the travel direction instead of expanding radially.
- Reduced the wake emission cadence to limit overlapping effects while retaining the existing pooled, instanced rendering approach.

## Preserved
- Existing shallow-water surface, riverbed, ford, rocks, map layout, vehicle physics, 4H/4L, suspension, steering, splashes and dirt effects.
- One instanced draw batch for the wake effect; no per-frame mesh creation and no external assets.
- Low-quality mode continues to disable the route water effects.

## Validation
- `node scripts/validate-phase2.js`: passed; syntax-checked all 57 JavaScript files, confirmed entry-page synchronization, and inventoried the 47 referenced model assets.
- This environment did not run the game in a live browser, so the final visual appearance and FPS still need confirmation in the deployed game.
