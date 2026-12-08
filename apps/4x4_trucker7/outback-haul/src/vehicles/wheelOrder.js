// Wheel binding for GLB vehicle models. Pure functions, so they can be tested without a renderer.
//
// VehiclePhysics gives each physics wheel a corner index:
//   0 = (-x, -z)   1 = (-x, +z)   2 = (+x, -z)   3 = (+x, +z)
// (x = right/left across the car, z = along it, forward is +z.) A visual wheel must be bound to the
// same corner so its suspension travel and steering match the physics wheel it belongs to.

/** Node names are not trusted for this: any node whose name contains "wheel" is a candidate. */
export function findWheelNodes(root) {
  const hits = [];
  root.traverse((node) => {
    if (node !== root && /wheel/i.test(node.name || '')) hits.push(node);
  });
  // Keep only the outermost hit: a wheel group that holds a tyre mesh named "wheel..." is one wheel.
  const isInside = (node, ancestor) => {
    for (let p = node.parent; p; p = p.parent) if (p === ancestor) return true;
    return false;
  };
  return hits.filter((node) => !hits.some((other) => other !== node && isInside(node, other)));
}

/**
 * entries: [{ node, x, z }] where (x, z) is the wheel centre relative to the car's centre.
 * Returns the nodes ordered by corner index, or null unless there are exactly four wheels, one per
 * corner. Returning null lets the caller keep the procedural wheels rather than guess.
 */
export function orderWheelsByCorner(entries) {
  if (entries.length !== 4) return null;
  const slots = [null, null, null, null];
  for (const e of entries) {
    if (!Number.isFinite(e.x) || !Number.isFinite(e.z) || e.x === 0 || e.z === 0) return null;
    const index = (e.x > 0 ? 2 : 0) + (e.z > 0 ? 1 : 0);
    if (slots[index]) return null;
    slots[index] = e;
  }
  return slots.every(Boolean) ? slots.map((e) => e.node) : null;
}
