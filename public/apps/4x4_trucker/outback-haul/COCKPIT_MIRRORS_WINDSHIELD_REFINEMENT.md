# Cockpit mirror and windshield refinement

## Changes

- Increased the windshield rake by moving the upper glass edge farther back into the cabin. The tint plane now uses the same lean direction as the A-pillars, so the pane follows the actual windshield frame.
- Applied a subtle neutral-white tint to the windshield (17% opacity).
- Moved the rectangular rear-view mirror upward to sit just below the upper windshield rim, shortening its stalk and clearing more of the forward centre view.
- Added dedicated left and right mirror cameras and render targets. Both oval wing mirrors now show their own rear/outboard scene feed instead of a static blue surface.
- Kept the rear-view mirror's rear-facing feed. The rear mirror updates every second frame; one wing mirror alternates each capture pass to keep rendering overhead controlled.
- Low-quality mode still has reflections, using reduced-size targets instead of disabling them.

## Files changed

- `src/vehicles/cockpit.js`
- `src/game/cameraRig.js`
- `src/game/game.js`
- `src/config.js` (quality-mode comment only)

## Checks

- JavaScript syntax checks passed for all changed JavaScript files.
- Entry-page synchronization check passed.
- The full Node test suite could not complete in this workspace because the bundled `node_modules/three` and `node_modules/cannon-es` folders are incomplete, and ESLint/Vite binaries are absent. This is an environment limitation; browser rendering and live mirror output still need an in-game check.
