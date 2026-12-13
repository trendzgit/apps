# Round 3: suspension, tyres and map edge transitions

## Suspension (src/engine/suspensionTuning.js, vehiclePhysics.js)
- **Springs and dampers are derived from targets.** The chosen bounce frequency (1.5 Hz by default, per vehicle in `suspensionHz`) and damping ratios (0.3 compression, 0.4 rebound) set each axle's stiffness and damping, with the front taking 55% of the weight. The old typed-in numbers worked out to damping ratios of roughly 0.5 to 0.8 by calculation, which is overdamped.
- **Measured in simulation:** bounce 1.8 Hz (the target is 1.5 Hz; pitch and roll coupling makes it run about 20% high) and damping ratio 0.42. Both are in the realistic 4x4 range.
- **Anti-roll bars** act between the wheels of each axle, applied on every physics substep. In a steady corner at 12 m/s the body rolls 2.6 degrees without them and 1.3 degrees with them.
- **Body roll.** The roll influence was 0.035 to 0.05, so the body barely rolled (0.08 degrees in a corner). It is now 0.6, which gives the 2.6 degrees above.

## Tyres (suspensionTuning.js, vehiclePhysics.js)
- **Friction coefficient.** The solver's friction limit was 2.2 to 2.45, which allowed 2.4 g of lateral grip. That is an arcade figure. It is now about 1.0 on gravel and 0.9 on tarmac, so a full-lock snap gives 0.84 g on gravel and 0.49 g on mud.
- **Peak then slide.** A wheel keeps full grip up to a slip angle of about 6 degrees. Beyond that it slides, and its grip falls to 82% of peak. This is applied through the solver's friction limit, so the car loses grip gradually, not in a step.
- **Unchanged:** acceleration from 0 to 20 m/s (3.8 s, the same as before) and the climb of a 25% ramp (the same as before, because the engine power is the limit, not grip).

## Map edge transitions (src/maps/edges.js, game.js)
- **Links.** Green Valley's east edge leads to Outback, and its north edge leads to the City. Outback's west edge and the City's south edge lead back to Green Valley. The links are reciprocal, and tests check this.
- **Arrival.** The car appears on the matching edge of the next map, at the same position along it. The home button still returns to each map's own spawn.
- **Only the car transitions.** On foot the boundary still stops you, and unlinked edges keep the old boundary.
- **Trigger.** The transition fires 6 m inside the boundary, before the invisible wall would stop the car.

## Checks
- `npm run check` passes: lint, 39 unit tests, build, entry sync and the phase2 validator.
- The physics tests run headless against cannon directly. They cover bounce frequency and damping, anti-roll bars, tyre grip and peak lateral grip.
- The edge tests cover reciprocal links, detection, arrival points and clamping.

## Known issues (not changed in this round)
- **Coasting deceleration is about 0.27 g.** A car coasting at 12 m/s slows to a stop in about five seconds. A real 4x4 coasts at roughly 0.05 to 0.1 g. The original code does the same, so it is a drivetrain item for the next round.
- **Transient snap.** A full-lock snap still produces a brief lateral spike. It is now about 0.8 g, which is realistic.

## Not verified in a browser
- **Map transitions:** the loading screen, and whether the roads and terrain line up at the edges. The neighbouring map was not designed to meet this one, so the car may arrive on open ground or a road that does not connect.
- **How the suspension and grip feel on screen.** The tests show the physics is realistic in numbers, not how it feels to drive.
- **Frame rate on phones** after this round. The physics cost is unchanged, but this has not been measured.
