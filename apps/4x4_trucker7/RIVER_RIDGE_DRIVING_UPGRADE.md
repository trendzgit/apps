# River & Ridge — Off-road Driving Upgrade

This update builds on the River & Ridge visual-tuning package.

## Driving changes

- Longer and more compliant per-wheel suspension travel for the SUV, Ute, truck and quad.
- Vehicle-specific spring stiffness, damping and roll influence.
- Progressive steering: full response at crawling speeds, reduced steering angle as speed rises.
- All four wheels remain driven. Green Valley off-road surfaces receive a modest torque bias.
- Added a selectable low-range transfer mode (4L): 1.62x drive torque, a 38% top-speed target, and a small traction-slip increase. High range (4H) remains the default.
- Shift between 4H and 4L below 8 km/h. Use the on-screen 4H/4L button or press `L` on a keyboard.

## River rock interaction

- Added four small, staggered boulders to the shallow ford.
- Each visible boulder has a matching static Cannon sphere collider, so the raycast wheels can ride up and over it.
- The spheres are registered as map-owned physics bodies and removed when the map unloads. They do not persist into City or Outback.
- The existing shallow-water surface, ripple animation, splash effects, river channel and route geometry remain in place.

## Deployment

No npm step is required for the static Cloudflare Pages deployment. Replace the current `apps/4x4_trucker/` folder with the ZIP's inner `4x4_trucker/` folder and commit it.

## Validation and limitations

- JavaScript syntax check passed for 57 JavaScript files.
- Both HTML entry-page HUD bodies match.
- Phase 2 source/asset-manifest validation passed.
- ZIP integrity check passed.
- The game was not run in a live browser here. Suspension feel, sphere-wheel contact, handling balance and mobile frame rate need an in-game test. These are tuning values, not a certified vehicle simulation.
