# Phase 8 — Lighting and Sky

Implemented on top of the corrected Phase 7 cockpit build.

## Changes
- Cascaded shadow maps on medium/high/ultra tiers (2 cascades on medium, 3 on high/ultra); low tier retains the original single directional shadow.
- Camera-frustum updates keep the cascades centred on the active view.
- Cockpit render layer is included in the cascaded-light layers.
- Procedural environment is converted to a PMREM environment map and refreshed periodically as the day/night cycle changes.
- Exposure adapts smoothly from daytime to night.
- SMAA anti-aliasing on medium and higher tiers.
- Restrained selective bloom on high and ultra tiers.
- Quality tiers: `?q=low`, `?q=medium`, `?q=high`, `?q=ultra`. Mobile/touch devices default to medium; low-end CPUs default to low.

## Validation
- `node --check` passed for the modified JavaScript modules.
- Full Vite build, browser visual testing, and performance benchmarking were not completed in this environment because dependency installation did not finish.
- First test on desktop with `?q=high`; test mobile with default medium and compare `?q=low` if frame rate drops.
