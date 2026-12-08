import * as CANNON from 'cannon-es';

export const FIXED_STEP = 1 / 60;
const MAX_SUBSTEPS = 3;

/** Thin wrapper around the cannon-es world + the terrain heightfield for the current map. */
export class PhysicsWorld {
  constructor() {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
    this.ground = null;
    this.heightfield = null;
    this.terrainSize = 1000;
    this.mapBodies = [];
    this.heightAt = () => 0;
  }

  /** Build a heightfield body from a map's height function (square, centred on the origin). */
  setTerrain(heightAt, size = 1000, divisions = 200) {
    this.clearMapBodies();
    this.clearTerrain();
    this.heightAt = heightAt;
    this.terrainSize = size;
    const step = size / divisions;
    const data = [];
    for (let i = 0; i <= divisions; i++) {
      const column = [];
      for (let j = 0; j <= divisions; j++) column.push(heightAt(-size / 2 + i * step, size / 2 - j * step));
      data.push(column);
    }
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Heightfield(data, { elementSize: step }) });
    body.position.set(-size / 2, 0, size / 2);
    body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(body);
    this.ground = body;
    this.heightfield = body.shapes[0];
  }

  /**
   * Height of the physics heightfield at world (x, z): the surface the wheels actually rest on.
   * The body is centred on the origin and rotated -90 degrees about X, so its local (x, y) is
   * (x + size/2, size/2 - z) and its local z is height. cannon's own triangle lookup is used, so
   * anything placed on this value (road ribbons, props) lines up with the physics exactly.
   */
  surfaceHeight(x, z) {
    if (!this.heightfield) return this.heightAt(x, z);
    const half = this.terrainSize / 2;
    return this.heightfield.getHeightAt(x + half, half - z, true);
  }

  clearTerrain() {
    if (this.ground) this.world.removeBody(this.ground);
    this.ground = null;
    this.heightfield = null;
  }

  /** Add a static body owned by the current map (e.g. physical river boulders). */
  addMapBody(body) {
    this.world.addBody(body);
    this.mapBodies.push(body);
    return body;
  }

  clearMapBodies() {
    for (const body of this.mapBodies) this.world.removeBody(body);
    this.mapBodies.length = 0;
  }

  step(dt) {
    this.world.step(FIXED_STEP, dt, MAX_SUBSTEPS);
  }
}

export { CANNON };
