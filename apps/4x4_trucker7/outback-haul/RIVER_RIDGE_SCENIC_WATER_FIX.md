# River & Ridge — Water Visibility, Flow & Switchback Fix

Built on the latest scenic-flow update.

## Water rendering
- Fixed the root cause of the invisible water: the old transparent flow texture was also the base water material, making most of the surface transparent.
- Split the river into a consistently visible translucent blue water body and a separate animated transparent flow overlay.
- Added low-amplitude animated vertex movement so the surface no longer reads as a static flat sheet.
- Increased the downstream grade to 1.8% and strengthened/lengthened directional flow streaks.
- Wakes and spray now render above the animated flow layer to avoid depth overlap.

## Splash and wake reliability
- Low-quality mode retains a small four-sprite splash pool instead of disabling splashes completely.
- The emission threshold supports slow low-range crawling.
- Wake count remains reduced in low-quality mode and uses one instanced draw batch.

## Hillside road
- Replaced the near-looping path with three clearer traverses and two broad hairpin turns.
- Kept the drivable surface narrow (about 4.7 m) and added compact gravel shoulders for visual definition.
- Increased Green Valley terrain/physics sampling from 200 to 240 divisions to better follow the hillside curves.
- Strengthened the local ridge profile so the road has more meaningful climbing and descending sections.

## Preserved
- Original maps and Green Valley farm spawn.
- River & Ridge trailhead and shallow ford location.
- 4L, suspension, steering, wheel collision obstacles, vehicle handling and Phase 2 culling.
- No new external model or texture downloads.

## Validation limits
- JavaScript syntax, Phase 2 source validation, entry-page synchronization and ZIP integrity are checked.
- No live WebGL browser run, visual screenshot comparison or device FPS test is available in this environment.
