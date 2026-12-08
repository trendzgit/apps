# Phase 7 — Cockpit Realism

Implemented on the Phase 6 build.

## Changes

- Lowered the dashboard line and reduced the dash shell thickness.
- Removed the raised instrument binnacle and hood; the gauge cluster now sits flush on the dash lip.
- Recessed and reduced the centre display housing.
- Raised the windscreen top/header and reduced the mirror housing.
- Changed the bonnet into a sloped surface that falls away from the driver.
- Replaced the flat low-opacity windscreen with a restrained `MeshPhysicalMaterial` glass pane using the scene environment.
- Moved cockpit meshes to render layer 1. The normal world pass renders layer 0, then cockpit mode clears depth and renders layer 1. The global hemisphere and sun lights illuminate both layers.
- Replaced random per-frame camera jitter with smoothed longitudinal pitch, lateral roll, small suspension heave and a decaying impact response.
- Added a small seat-height adjustment in cockpit/dashboard views: `[` lowers the seat and `]` raises it, in 1 cm steps, capped at ±8 cm.

## Compatibility and scope

- No vehicle definition order, save schema, map, input-drive, drivetrain or physics tuning changes.
- Existing cockpit camera FOV remains 70°.
- The quad's handlebar layout is unchanged.
- The cockpit render layer is only used for the interior; the world remains on the default layer.

## Validation

- JavaScript syntax checks pass for the changed source files.
- Full `npm ci`, lint, automated test suite and Vite build could not be completed in this environment because dependency installation did not finish. Run `npm ci` and `npm run check` locally before deployment.
- Verify visually in cockpit mode for each vehicle, especially the truck: the guide's screen-coverage figures are a geometry estimate and still require before/after screenshots.
- Compare `?bench=1` and `?stats=1` on the same route. Cockpit mode now has a second render pass, so compare cockpit FPS separately from chase-camera FPS.
