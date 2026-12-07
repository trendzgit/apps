# River & Ridge — Downhill Flow, Switchback Road & Wake Fix

Built on the Phase 5 water-wake tuning package.

## Scenic changes
- Reshaped the river centreline into a broader meander with a counter-bend.
- Added a gentle 1.2% downstream grade to the channel and feathered it into the banks so the riverbed and banks follow the water.
- Animated the flow texture downstream along the river's length.
- Narrowed the hillside trail ribbon to approximately 4.8 m and reshaped it into an S-bend with two switchbacks.
- Updated Green Valley's bank coloring to follow the new river centreline.

## Water wake fix
- Wake effects now remain enabled in low-quality mode, using a reduced four-instance wake batch and no spray sprites.
- Lowered the movement threshold so slow 4L crawling speeds can generate wakes.
- Raised wake planes above the animated water surface to avoid depth overlap.
- Increased texture contrast and material opacity enough to make the broken wake visible, while retaining its tapered, non-circular shape.

## Preserved
- Existing ford location and spawn point.
- Existing water and vehicle surface classes.
- Existing ford collision rocks, vehicle physics, 4L and steering settings.
- Outback and City map content.

## Validation
Source syntax and ZIP integrity checks are run before packaging. Live browser rendering and desktop/iPhone FPS still require deployment testing.
