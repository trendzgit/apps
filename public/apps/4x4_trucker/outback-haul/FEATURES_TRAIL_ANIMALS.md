# River & Ridge: trail extension, rocks, splash, animals

## Trail
- **Far-side switchbacks.** The trail now continues past the old end (-178, -386) down the east flank of the ridge in three hairpins, adding about 210 m (trail total about 775 m).
- **Grade:** the new section climbs at most 21%. The existing hillside reaches about 30%, so the new section is gentler.
- **Clearance:** road parts more than 60 m apart along the road stay at least 16.7 m apart, measured without the known crossing below. The river and farmyards are not crossed.
- **Known crossing (not changed):** the hillside loop crosses the ford approach near (-312, -349). It is a 90-degree junction, not a merge, so it is not a driving hazard. Say if you want it moved.

## Rocks
- **Stream rocks are now solid.** There are 80 river rocks (was 54). The ones in the channel have colliders, so the car can no longer drive through them. None are placed on the ford crossing or within 4 m of the road.
- **Trail boulders.** 26 new solid boulders sit beside the hillside road, at least 5.6 m from every part of it. The car on the road (up to 3.05 m with the shoulder) cannot touch one.
- **Bank rocks** are unchanged, and are scenery only.

## Water splash
- **Bigger spray:** particles are about 1.7 times larger, rise up to about 2 times higher, live 0.7 to 0.9 s (was 0.46 to 0.62 s), and spread wider.
- **Burst on entry:** driving into the water above 1.5 m/s throws six sprays from the front of the car, plus wakes. It fires once per entry, not every frame.
- **Pool:** 20 sprites on desktop (was 12), 6 on low-quality devices (was 4).

## Animals
- **Models:** Kenney Cube Pets, CC0, from the pinned asset repository. Each has idle, eat, walk and run clips.
- **Herds:** 9 animals in 4 herds (3 cows, 2 deer, 2 pigs, 2 foxes) on desktop; 4 animals on low-quality devices. Herds are placed in the open fields, away from farmyards, roads and the river.
- **Behaviour:** animals graze, wander a few metres, and run directly away when the car comes within 8 to 13 m. They stay within 14 m of their herd and never step onto the road or the river. Behaviour lives in `animalBehaviour.js`, separate from rendering, and has its own tests.
- **Loading:** models load from the CDN after the map appears, so animals pop in a moment later. If the models cannot load (offline), the herds are skipped and the game still runs.
- **Cost:** each animal is a skinned model with about 8 mesh parts, so each adds roughly 8 draw calls. The desktop herd is about 70 draw calls when all are on screen. Consider this on phones.

## Checks
- `npm run check` passes: lint, 29 unit tests, production build, entry sync and the phase2 validator.
- Tests were checked against deliberate breakage: moving a switchback onto the old road makes the separation test fail; letting the splash burst fire every frame makes its test fail.
- Green Valley load work (build plus minimap), measured in Node on the development machine: about 0.42 s before this round, about 0.61 s now, mostly from the longer trail and the extra placement.

## Not verified in a browser
- Animal facing. `facing` in `animalBehaviour.js` is 0 for every species. If an animal walks backwards, set that species' `facing` to `Math.PI`.
- How the splash, the boulders and the switchbacks look on screen.
- Animal loading from the CDN (the sandbox is offline).
- Frame rate on phones with animals and the bigger splash.
