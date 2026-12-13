# Round 4: braking, coasting, body pitch and drivable arrivals

## Brakes and coasting (src/engine/vehiclePhysics.js)
- **Unit bug fixed.** The brake and coast forces were in newtons, but cannon's `setBrake` takes an impulse per physics step. They are now converted with `FIXED_STEP`.
- **Coasting.** Deceleration is now 0.044 g, down from 0.26 g. The old figure meant a car rolling at 12 m/s stopped in about five seconds.
- **Braking.** 20 m/s to rest now takes 22.6 m, which is about 0.9 g. The original code stopped in 11.8 m, about 1.7 g, which real tyres cannot do.
- **Pitch under hard braking.** The original code pitched the nose down by up to 48 degrees under hard braking, which is a near-flip. It is now 2.3 degrees.

## Body pitch (from the physics, no visual trick)
- Acceleration lifts the nose 2.7 degrees, and braking dips it 2.3 degrees. Both come from the physics.

## Map-edge arrivals (src/maps/edges.js, game.js)
- **Drivable arrival.** The car is placed at the nearest drivable spot along the arrival edge: not water, and not on a bank steeper than about 20%. If nothing nearby qualifies, it arrives at the original point rather than failing.
- **Current arrivals** land on packed dirt or grass: Outback's west and Green Valley's east edges, and the City's south and Green Valley's north edges.

## Checks
- `npm run check` passes: lint, 43 unit tests (including 3 new drivetrain tests), build, entry sync and the phase2 validator.

## Not done
- **Drivetrain.** The engine uses a straight-line power falloff, with no torque curve and no gears. That is acceptable for an arcade-leaning 4x4, but a real torque curve and gearbox would change the feel most.
- **Road alignment at edges.** The car arrives on drivable ground, but not necessarily on a road that joins the one it left.
- **Textures and lighting.** Not chosen for this round.
- **Not verified in a browser.** The numbers come from headless physics. Feel, arrival visuals and frame rate still need checking on screen.
