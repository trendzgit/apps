# Mirror and wayfinding refresh

This update builds on the left-hand-drive cockpit project.

## Cockpit

- Side mirror housings are now wider, horizontal black ovals, with matching inset glass.
- Each wing mirror has a small individual tilt so the pair feels less mechanically perfect, matching the supplied reference.
- The upper windshield rim is raised slightly, from 0.57 m to 0.61 m above the cockpit eye datum.
- The rectangular rear-view mirror and the existing camera setback/height are retained.
- No full roof panel was added: covering the top of the windshield with a roof section would hide more of the forward view than the requested small top-edge strip.

## World wayfinding

A reusable procedural signpost builder adds double-sided, readable destination boards:

- Green Valley: directions to Metro City, Outback, and River & Ridge.
- River & Ridge: a trailhead marker beside the trail approach.
- Outback: signs back toward Green Valley and the destinations reached through it.
- Metro City: southbound signs toward Green Valley, Outback, and River & Ridge.

These are visual navigation cues only. Existing map boundaries, transition logic, roads, and driving physics are unchanged.

## Files changed

- `src/vehicles/cockpit.js`
- `src/maps/builders/directionSigns.js` (new)
- `src/maps/farmland.js`
- `src/maps/outback.js`
- `src/maps/city.js`

## Validation

All source JavaScript files pass `node --check`, and `node scripts/check-entry-sync.js` passes. Full Node tests and a Vite build were not run because `npm ci` timed out before dependencies were installed in this environment.
