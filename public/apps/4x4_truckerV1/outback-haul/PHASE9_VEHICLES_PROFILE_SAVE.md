# Phase 9 — Fleet styling, driver profile and persistent progress

## Implemented

- Added the Outback Haul door emblem to each player-drivable vehicle. The decals are attached to the animated doors and remain visible when an optional GLB body replaces the procedural fallback.
- Reworked procedural Ute and Road Truck bodies with painted shells, tinted glazing, mirrors, grille details, headlamps, tail lamps, side steps, wheel hubs and wheel arches.
- Rebuilt the Quad as a compact ATV-style vehicle with a seat, handlebar, rack, nerf bars and four detailed wheels.
- Improved instanced road traffic with separate windscreen/side-window shapes, mirrors, wheel hubs, bumpers and more distinct van/truck bodies. Traffic remains instanced to keep draw-call overhead low.
- Added a Driver Profile panel with a driver name and optional call sign.
- Added manual save, automatic save every 12 seconds, save on tab close/backgrounding, and automatic resume of the last map, vehicle and world position.
- Added JSON export/import so a player can carry a save to another browser or device.
- Migrated the existing v1 and v2 save formats into v3 without discarding earned credits, owned vehicles or map levels.

## Save behavior and limits

The current implementation uses browser `localStorage`. It preserves profile details, cash, ownership, map levels and the last vehicle/map/position on the same browser profile. The JSON backup is the transfer/recovery path.

This is not a login or cloud account. Saves do not automatically synchronize between phones, PCs or browsers. Cloud synchronization belongs with the future account/backend phase; do not treat client-side `localStorage` as trusted purchase or marketplace data.

## Validation

- `tests/save.test.mjs` covers v1/v2 migration, profile/session persistence, JSON backup round-trip and invalid backup rejection.
- `node --check` is used for the modified JavaScript modules.
- `npm run check:entries` confirms the static Cloudflare entry and Vite entry keep matching HUD markup.
- A full Vite build/test/lint run requires the project dependencies from `package-lock.json`. Dependency installation could not be completed in this environment, so the full build is not claimed as passed.
