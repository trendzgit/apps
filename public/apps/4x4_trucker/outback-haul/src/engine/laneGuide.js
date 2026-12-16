/**
 * Road guidance for the driver assists. A map exposes `laneGuide` (see maps/mapTypes.js); the assists call
 * `guide.probe(x, z, heading)` every frame and get back where the vehicle sits relative to the lane, which point
 * on the lane to aim at, and how sharply the road bends ahead.
 *
 * Probe result (null when there is no road to follow):
 *   offset     metres the vehicle is LEFT of the lane centre (negative = right)
 *   target     {x, z} point on the lane centre `lookahead` metres ahead
 *   curvature  largest |1/radius| over the next ~60 m
 *   endsIn     metres until the lane ends (Infinity if it carries on past the lookahead)
 *   halfWidth  half the drivable width
 *
 * Headings follow the game's convention: forward = (sin h, cos h), left = (cos h, -sin h).
 */

const CELL = 24;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Winding roads described as polylines (Outback, Green Valley). Several routes may meet at junctions. */
export class PolylineRoadGuide {
  /**
   * @param routes     array of arrays of {x, z}
   * @param halfWidth  half road width (m)
   * @param laneShift  metres to shift the aim line to the left of the centre (negative: right), default centre
   * @param openEdge   a route that ends at or beyond this |x| or |z| runs on into the next map (a gateway road), so the
   *                   guide does not treat its end as a dead end and cruise control does not slow for it
   */
  constructor(routes, { halfWidth = 4, laneShift = 0, openEdge = Infinity } = {}) {
    this.halfWidth = halfWidth;
    this.laneShift = laneShift;
    this.openEdge = openEdge;
    this.routes = routes.map((pts) => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      return { pts, cum, length: cum[cum.length - 1] };
    });
    this.grid = new Map();
    this.routes.forEach((route, r) => {
      for (let i = 0; i + 1 < route.pts.length; i++) {
        const a = route.pts[i], b = route.pts[i + 1];
        const pad = halfWidth + 30;
        const x0 = Math.floor((Math.min(a.x, b.x) - pad) / CELL), x1 = Math.floor((Math.max(a.x, b.x) + pad) / CELL);
        const z0 = Math.floor((Math.min(a.z, b.z) - pad) / CELL), z1 = Math.floor((Math.max(a.z, b.z) + pad) / CELL);
        for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
          const key = ix + ',' + iz;
          if (!this.grid.has(key)) this.grid.set(key, []);
          this.grid.get(key).push({ r, i });
        }
      }
    });
    this.last = null; // {r, dir}: sticks to the road the vehicle is on at forks
  }

  /** Point on route r at arc length s (clamped) plus its travel tangent for direction dir (+1 or -1). */
  _at(r, s, dir) {
    const { pts, cum, length } = this.routes[r];
    s = Math.max(0, Math.min(length, s));
    let i = 0;
    while (i + 2 < pts.length && cum[i + 1] < s) i++;
    const a = pts[i], b = pts[i + 1], seg = cum[i + 1] - cum[i] || 1;
    const t = (s - cum[i]) / seg;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: ((b.x - a.x) / seg) * dir, tz: ((b.z - a.z) / seg) * dir };
  }

  /** Is there another route starting/ending near (x, z) that carries on in about the direction (tx, tz)? */
  _continuation(x, z, tx, tz, exceptRoute) {
    let best = null, bestScore = 0.5;
    this.routes.forEach((route, r) => {
      if (r === exceptRoute) return;
      for (const atStart of [true, false]) {
        const end = atStart ? route.pts[0] : route.pts[route.pts.length - 1];
        if (Math.hypot(end.x - x, end.z - z) > 9) continue;
        const dir = atStart ? 1 : -1;
        const p = this._at(r, atStart ? 4 : route.length - 4, dir);
        const score = p.tx * tx + p.tz * tz;
        if (score > bestScore) { bestScore = score; best = { r, dir, s: atStart ? 0 : route.length }; }
      }
    });
    return best;
  }

  probe(x, z, h, lookahead = 20) {
    const cands = this.grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL));
    if (!cands) return null;
    const fx = Math.sin(h), fz = Math.cos(h);
    let best = null, bestScore = Infinity;
    for (const { r, i } of cands) {
      const { pts, cum } = this.routes[r];
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
      const px = a.x + dx * t, pz = a.z + dz * t;
      const d = Math.hypot(x - px, z - pz);
      const len = Math.sqrt(len2);
      const align = (dx / len) * fx + (dz / len) * fz; // +1 along the route, -1 against it
      // a road we drive along beats a crossing road; sticking to the previous road stops flip-flopping at forks
      const score = d + (1 - Math.abs(align)) * 14 + (this.last && this.last.r === r ? -2.5 : 0);
      if (score < bestScore) bestScore = score;
      else continue;
      best = { r, i, t, px, pz, d, dir: align >= 0 ? 1 : -1, s: cum[i] + t * len, tx: (dx / len) * (align >= 0 ? 1 : -1), tz: (dz / len) * (align >= 0 ? 1 : -1), align };
    }
    if (!best || best.d > this.halfWidth + 20 || Math.abs(best.align) < 0.3) return null;
    this.last = { r: best.r, dir: best.dir };

    const left = { x: best.tz, z: -best.tx };
    const offset = (x - best.px) * left.x + (z - best.pz) * left.z - this.laneShift;

    // walk ahead along the road (hopping to a continuing route at junctions) for the aim point and the curvature
    let r = best.r, dir = best.dir, s = best.s;
    let travelled = 0, target = null, endsIn = Infinity, curvature = 0;
    let prev = this._at(r, s, dir), prevHeading = Math.atan2(prev.tx, prev.tz);
    const total = Math.max(lookahead, 60);
    for (let step = 2; step <= total && travelled < total; step += 2) {
      let ns = s + dir * 2;
      const route = this.routes[r];
      if (ns < 0 || ns > route.length) {
        const here = this._at(r, Math.max(0, Math.min(route.length, ns)), dir);
        const next = this._continuation(here.x, here.z, here.tx, here.tz, r);
        if (!next) {
          const open = Math.max(Math.abs(here.x), Math.abs(here.z)) >= this.openEdge;
          if (!open) endsIn = Math.min(endsIn, travelled);
          break;
        }
        r = next.r; dir = next.dir; ns = next.s;
      }
      s = ns;
      travelled += 2;
      const p = this._at(r, s, dir);
      const heading = Math.atan2(p.tx, p.tz);
      curvature = Math.max(curvature, Math.abs(wrap(heading - prevHeading)) / 2);
      prevHeading = heading;
      if (!target && travelled >= lookahead) target = { x: p.x + p.tz * this.laneShift, z: p.z - p.tx * this.laneShift };
      prev = p;
    }
    if (!target) target = { x: prev.x + prev.tz * this.laneShift, z: prev.z - prev.tx * this.laneShift };
    return {
      offset, target, curvature, endsIn, halfWidth: this.halfWidth,
      headingError: wrap(Math.atan2(best.tx, best.tz) - h),
    };
  }
}

/**
 * Square road grid with right-hand lanes (the City map). Keeps the lane the vehicle is in and runs straight through
 * junctions; the driver steers to turn, and the guide picks the new street up once the vehicle lines up with it.
 */
export class GridLaneGuide {
  /**
   * @param exits  streets that carry on past the grid (gateway roads): [{ alongX, at, dir, reach }] where `alongX` says the
   *               street runs along x, `at` is its centre line, `dir` is +1/-1 for the way out, and `reach` is how far
   *               (|coordinate|, m) it runs. Without an exit, a street ends where the grid does and cruise slows for it.
   */
  constructor({ pitch, laneOffset = 3, roadWidth = 12, min = -5, max = 5, exits = [] }) {
    Object.assign(this, { pitch, laneOffset, halfWidth: roadWidth / 2, min, max, exits });
  }

  probe(x, z, h, lookahead = 20) {
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // +x, +z, -x, -z (gridNetwork.js numbering)
    const fx = Math.sin(h), fz = Math.cos(h);
    let d = 0, bestDot = -2;
    dirs.forEach(([dx, dz], i) => { const dot = dx * fx + dz * fz; if (dot > bestDot) { bestDot = dot; d = i; } });
    if (bestDot < Math.cos(35 * Math.PI / 180)) return null; // not lined up with any street
    const [dx, dz] = dirs[d];
    const along = dx !== 0; // travelling along x: the lane's coordinate is z
    const rx = [0, -1, 0, 1][d], rz = [1, 0, -1, 0][d]; // unit vector to the right of travel
    const shift = along ? rz * this.laneOffset : rx * this.laneOffset;
    const cross = along ? z : x;
    const k = Math.round((cross - shift) / this.pitch);
    if (k < this.min || k > this.max) return null;
    const lane = k * this.pitch + shift;
    const lanePoint = (s) => ({ x: along ? s : lane, z: along ? lane : s });
    const here = along ? x : z, sign = dx + dz;
    const exit = this.exits.find((e) => e.alongX === along && e.at === k * this.pitch && e.dir === sign);
    const extent = exit ? exit.reach : this.max * this.pitch + this.halfWidth;
    // a street that leaves the grid through a gateway runs on into the next map, so it never "ends"
    const endsIn = exit ? Infinity : sign > 0 ? extent - here : here + extent;
    const target = lanePoint(here + sign * Math.min(lookahead, Math.max(2, exit ? Infinity : endsIn)));
    const leftX = Math.cos(h), leftZ = -Math.sin(h);
    const p = lanePoint(here);
    return {
      offset: (x - p.x) * leftX + (z - p.z) * leftZ, target, curvature: 0,
      endsIn: endsIn > 60 ? Infinity : endsIn, halfWidth: this.halfWidth / 2,
      headingError: Math.atan2(dx, dz) - h,
    };
  }
}
