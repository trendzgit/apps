/**
 * Looks down the vehicle's predicted path for the nearest thing it would hit: static colliders (trees, rocks,
 * buildings), AI traffic, pedestrians and the cars the player left parked.
 *
 * probe({x, z, h, curvature, halfWidth, halfLength}, reach) -> {gap, speed, kind} | null
 *   gap    bumper-to-obstacle distance (m);   speed  the obstacle's speed along our heading (0 if static)
 */
export function createHazardProbe({ colliders, getTraffic = () => null, getPeds = () => null, getStanding = () => [] }) {
  const along = (dx, dz, h) => dx * Math.sin(h) + dz * Math.cos(h);
  const lateral = (dx, dz, h) => dx * Math.cos(h) - dz * Math.sin(h); // + = left

  return function probe(p, reach) {
    const { x, z, h, curvature = 0, halfWidth, halfLength } = p;
    let best = null;
    const consider = (gap, speed, kind) => {
      if (gap < 0) gap = 0;
      if (!best || gap < best.gap) best = { gap, speed, kind };
    };

    // static colliders (trees, rocks, walls): march along the arc in 1.5 m steps. Not too far: beyond that the
    // predicted arc and the real (curving) road part ways, and a tree beside a bend is not a hazard.
    const staticReach = Math.min(reach, 15 + 2.8 * Math.abs(p.speed ?? 0));
    let px = x + Math.sin(h) * halfLength, pz = z + Math.cos(h) * halfLength, heading = h;
    for (let s = 0; s <= staticReach; s += 1.5) {
      for (const c of colliders.query(px, pz)) {
        if (c.t === 0) {
          const R = c.r + halfWidth;
          if ((px - c.x) ** 2 + (pz - c.z) ** 2 < R * R) { consider(s, 0, 'static'); break; }
        } else if (Math.abs(px - c.x) < c.hw + halfWidth && Math.abs(pz - c.z) < c.hd + halfWidth) { consider(s, 0, 'static'); break; }
      }
      if (best && best.kind === 'static') break;
      heading += curvature * 1.5;
      px += Math.sin(heading) * 1.5;
      pz += Math.cos(heading) * 1.5;
    }

    const agents = (list, speedOf) => {
      for (const a of list) {
        const dx = a.x - x, dz = a.z - z;
        const a0 = along(dx, dz, h);
        const half = a.len ? a.len / 2 : a.length / 2;
        if (a0 < -half || a0 > reach + half + halfLength) continue;
        const lat = lateral(dx, dz, h) - 0.5 * curvature * Math.max(0, a0) ** 2;
        const wid = a.wid ?? a.width;
        if (Math.abs(lat) > halfWidth + wid / 2 + 0.3) continue;
        if (a0 <= 0) continue; // alongside or behind
        consider(a0 - half - halfLength, speedOf(a), 'vehicle');
      }
    };
    const traffic = getTraffic();
    if (traffic) agents(traffic.cars.filter((c) => c.seg && !c.stolen), (c) => Math.max(0, (c.v ?? 0) * Math.cos((c.h ?? h) - h)));
    agents(getStanding(), () => 0);

    const peds = getPeds();
    if (peds) {
      const gap = peds.gapAhead(x, z, Math.sin(h), Math.cos(h), halfWidth, halfLength, reach);
      if (Number.isFinite(gap)) consider(gap, 0, 'pedestrian');
    }
    return best;
  };
}
