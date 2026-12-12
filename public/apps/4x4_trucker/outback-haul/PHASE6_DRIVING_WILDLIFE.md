# Phase 6 — driving feel, rock traversal and river wildlife

## Driving response
- Restored more steering authority at speed; the steering curve now bottoms out at 58% of the low-speed angle instead of 38%.
- Brake + steering at more than 3.6 m/s activates a rear-biased drift assist. The two front wheels retain braking and steering authority while rear grip is reduced, so the vehicle can rotate into a corner and recover when the brake is released.
- Reduced chassis angular damping on the SUV and lighter vehicles so yaw is not suppressed as heavily.
- Increased default wheel travel to 0.64 m rest length / 0.68 m maximum travel. Anti-roll force is reduced on off-road surfaces so individual wheels can articulate over uneven ground.

## River rocks
- Channel stones now use rounded static 3D sphere bodies at the physical riverbed height. They are no longer flat top-down colliders that push the whole vehicle sideways.
- The rocks are partially embedded in the bed and expose a rounded upper surface for the wheel raycasts to climb.
- The four larger ford stones remain as separate, deliberately positioned physical obstacles.

## Wildlife
- Added a small deer/fox population on dry riverbanks and the lower ridge, using the existing flee-and-wander behaviour.
- Added a few low-poly ducks that float and bob on the water, drift gently downstream, and paddle away when the vehicle approaches.
- Waterfowl are procedural and local; they do not require external downloads or add physics bodies. Low-quality mode uses fewer ducks and land animals.

## Validation notes
- Added isolated tests for steering response, brake distribution and drift activation.
- Extended map tests to verify that river rocks are represented by 3D sphere bodies and that waterfowl spawn inside the channel.
- Full browser and physics-suite validation still needs to be run in the project's normal npm environment; dependencies could not be fully installed in this workspace.
