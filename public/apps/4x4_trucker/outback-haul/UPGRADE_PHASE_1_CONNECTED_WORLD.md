# Upgrade phase 1 - one connected world

Every map is now one real road away from every other map, so free roam can cross the whole world without the map menu.

## What was wrong

The maps were already linked in code (Outback - Green Valley - Metro City), but you could not tell:

* no road reached any border - you drove across open country towards an invisible edge;
* Outback and Metro City could only reach each other by detouring through Green Valley;
* a crossing stopped the car dead and switched cruise control and lane assist off;
* the signs that mentioned other maps had no road to point along.

## What changed

**One world graph** - `src/maps/world.js` is the single place that says how maps join. Three links, a triangle, so every map is one gateway from every other map:

| Link | Leaves | Arrives |
|---|---|---|
| `valley-outback` | Green Valley, east side | Outback, west side |
| `valley-city` | Green Valley, north side | Metro City, south side |
| `city-outback` | Metro City, north side | Outback, south side |

Each link has an `along` coordinate shared by both ends (all three are `0`), so the two roads meet at the same point on the border. Crossings (`edges.js`), roads, gantries, the map-card chips and the tests are all derived from this table. A malformed table (sides not opposite, `along` mismatch, a side linked twice) throws at start-up.

**Gateway roads** in every map, running from the hub to the border and off the edge of the world:

* Outback: Dusty Creek to the border (Green Valley), and the main road south of the spawn to the border (Metro City).
* Green Valley: Maple Farm to both borders (the east road swings south of the barn and silo).
* Metro City: the central avenue carried on through the turf margin in the same 12 m asphalt.

They are ordinary roads: painted/drawn, followed by lane assist, shown on the minimap, and kept clear of trees.

**Level ground at every border** (`gateFlatten`): terrain is flattened to height 0 within 55 m of each gateway on both sides, so the road does not jump when you cross.

**Gantries** (`builders/gateways.js`): an overhead sign 40 m inside every border. Cars about to leave see the next map's name; cars that have just arrived see "WELCOME TO ...". The posts are solid.

**Crossing keeps you moving**: the car arrives at the speed it left at, with cruise control and lane assist as they were, and a "Welcome to X - you drove in from Y" message. Lane assist and cruise no longer slow down for a "road end" at a gateway (`GridLaneGuide.exits`, `PolylineRoadGuide.openEdge`).

**Map cards** show "Roads lead to ..." for each map. Hitting a map edge with no gateway shows "End of the map" instead of stopping silently.

## Test it

```
cd outback-haul
npm install
npm run dev          # open the address Vite prints
```

Quick crossings - these start you 120 m inside a border, on the gateway road, facing out:

```
?map=outback&gate=farmland     ?map=outback&gate=city
?map=farmland&gate=outback     ?map=farmland&gate=city
?map=city&gate=farmland        ?map=city&gate=outback
```

For each one: hold Up/W (or press **V** for cruise and **K** for lane assist first).

1. About 40 m before the border you pass under a gantry whose face names the next map.
2. "Driving into X..." appears, a short load, then **"Welcome to X"** - and the car is **still moving** at the same speed. If cruise/lane assist were on, they are still on.
3. Ahead of you is a gantry reading "WELCOME TO X", on a road that continues into town.
4. Turn round, drive back out the same way: you return to the first map on its road.

Free roam loop: start anywhere, take the gateway road out, then the next map's other gateway road, and you are back where you began (Green Valley -> Outback -> Metro City -> Green Valley).

Edges with no gateway (for example Outback's other two sides) still stop the car, now with a message.

Automated:

```
npm test            # 91 tests; includes tests/world.test.mjs and tests/gateway-drive.test.mjs
npm run lint
npm run check       # lint + tests + build + entry sync + validators (stops at the 4 known failures below until those are fixed)
```

`gateway-drive` builds each map for real and drives a car with the real physics and lane assist from 120 m inside every gateway, out under the gantry, across the border and on into the next map - in both directions on all three links.

**Known failures that were there before this work** (unrelated, left alone): three `cockpit-view` tests (cockpit covers slightly more of the frame than the 60 % they expect) and one River & Ridge test ("only 0 solid stream rocks placed").

## Notes

* **Left/right in this game.** The world is a normal Three.js world, so when you face +z, +x is on your **left**. The code calls +x "east" (and the minimap draws +x on the left). Compass words are kept out of anything the player reads; signs use arrows computed from the real view (phase 2).
* **Scenery near the new roads changed.** Outback and Green Valley place scenery by random draws that avoid roads, so adding roads re-seeds trees and rocks there. The road layout, towns, hills and spawn points are unchanged. Metro City's layout is unchanged (only edge trees on the gateway were dropped; the random draws are kept).
* **Not checked visually.** This was verified headless (geometry, physics, lane assist, map renders), not in a browser: please look at the gantries (size, text, colours) when you test.
* Existing signposts were left as they were; phase 2 replaces them.

## Files

New: `src/maps/world.js`, `src/maps/builders/gateways.js`, `tests/world.test.mjs`, `tests/gateway-drive.test.mjs`.
Changed: `src/maps/{edges,outback,farmland,city}.js`, `src/engine/laneGuide.js`, `src/game/{game,mapSelect}.js`, `src/style.css`, `tests/helpers/dom-stub.mjs` (canvas `measureText`, which the signposts already needed).

## Adding a map later

Register it in `maps/index.js`, add its links to `WORLD_LINKS`, add its names to `WORLD_MAPS`, and give it a road from its hub to each gateway (see `GATE_ROUTES` in `outback.js`). Tests tell you if anything does not line up.
