# River & Ridge route — Green Valley

## How to start

Open the map chooser, find **Green Valley**, and select the **River & Ridge** route button. Clicking the Green Valley card itself still starts the original Maple Farm free-roam spawn. The Home control returns to whichever spawn was selected.

## Included in this visual-tuning pass

- A west-to-east approach track leading to a shallow, north-south river crossing.
- A visibly carved riverbed with a deeper shallow-water section and a shallower rocky ford.
- A lightweight transparent water surface with scrolling flow streaks.
- Wheel-position water splashes, using a small pooled sprite effect. Splashes are disabled in low-quality mode.
- Water, rocky-ford and packed-hillside surface settings that change tyre grip, rolling resistance and road-noise response.
- A winding dirt trail climbing a broad hillside to a ridge viewpoint.
- The ford section of the trail is lowered just under the water surface so it reads as a submerged rocky crossing rather than a raised causeway.
- The riverbed is tinted with muted sand-and-stone colors; the water surface is more transparent and less glossy.
- The trail is narrowed from 8.3 m to 6.4 m overall, with surface classification adjusted to match.
- The new route is shown in Green Valley's minimap / map-selection thumbnail.
- Existing tree placements are preserved apart from trees inside the new trail/water clearance corridor, where they are omitted so they do not obstruct the route or leave invisible tree colliders.

## Physics and visual scope

The river remains a shallow-water driving effect, not a fluid simulation. The vehicle continues to ride the existing Cannon-es heightfield riverbed; the water applies surface grip and drag changes, and the pooled splash sprites respond to wheel positions. There is no buoyancy, water damage, deformable mud, or dynamic current force in this pass.

The ridge is part of Green Valley's height function, so the terrain mesh and physics heightfield use the same elevations. The trail is a visual ribbon following the same terrain height function.

## Validation status

- 57 JavaScript files passed `node --check`.
- `scripts/validate-phase2.js` passed its source validation and 47-model inventory check.
- `scripts/check-entry-sync.js` passed; static and Vite entry-page body markup remains synchronized.
- ZIP integrity check passed.
- Browser gameplay, desktop/iPhone frame-rate impact, and visual appearance still require testing after deployment. External CDN modules could not be resolved in this environment, so a live browser run was not possible here.

No npm installation is required to deploy this version to the existing static Cloudflare Pages setup.
