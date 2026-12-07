# Phase 3 — Lighting and Materials

## Included
- Added a procedural 512×256 equirectangular sky environment. It is generated in the browser, so no HDRI download or extra asset hosting is required.
- Added restrained scene environment lighting for PBR reflections; its intensity follows the existing day/night cycle.
- Added a small shadow-bias adjustment to reduce common shadow acne without increasing shadow-map resolution.
- Converted procedural vehicle paint, glass, chrome, trim and rubber to MeshPhysicalMaterial / MeshStandardMaterial.
- Converted cockpit legacy Phong helper materials to PBR roughness values.
- Converted Metro City's large road, pavement, grass and building surfaces to rough PBR materials. Small city props and low-poly map vegetation retain lightweight Lambert shading.
- Kept Three.js r187, WebGLRenderer, map layouts, vehicle dimensions, handling, colliders, tree visibility and Phase 2 spatial tiling unchanged.

## Deployment
No npm step is required for the static GitHub / Cloudflare Pages deployment. Replace the existing `apps/4x4_trucker/` files with the contents of this release ZIP, preserving the folder structure.

## Validation performed here
- JavaScript syntax checks.
- Entry-page references and ZIP integrity.

## Still requires browser/device validation
- Visual comparison in Outback, Metro City and Green Valley at daytime, dusk and night.
- Desktop and iPhone FPS / draw-call comparison.
- Check for over-bright paint, dark glass, shadow acne, and environment reflection mismatch.
- Check low-quality mode with `?q=low`.

The procedural environment texture is generated at runtime. It is not an HDR image file and does not increase the project's download size. No claim is made that visual or FPS testing has been completed on a real browser/device.
