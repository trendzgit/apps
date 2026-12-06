import { Color, InstancedMesh, Matrix4 } from 'three';

/** Split one instanced batch into spatially bounded X/Z tiles for frustum culling. */
export function createSpatialInstanceTiles(source, tileSize = 100, name = 'scenery') {
  if (!source?.isInstancedMesh || !source.count) return [];

  const buckets = new Map();
  const matrix = new Matrix4();
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix);
    const tx = Math.floor(matrix.elements[12] / tileSize);
    const tz = Math.floor(matrix.elements[14] / tileSize);
    const key = `${tx},${tz}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  }

  const result = [];
  const tint = new Color();
  for (const [key, indices] of buckets) {
    const tile = new InstancedMesh(source.geometry, source.material, indices.length);
    tile.name = `${name}-tile-${key}`;
    tile.castShadow = source.castShadow;
    tile.receiveShadow = source.receiveShadow;
    tile.renderOrder = source.renderOrder;
    tile.frustumCulled = true;
    for (let j = 0; j < indices.length; j++) {
      const sourceIndex = indices[j];
      source.getMatrixAt(sourceIndex, matrix);
      tile.setMatrixAt(j, matrix);
      if (source.instanceColor) {
        source.getColorAt(sourceIndex, tint);
        tile.setColorAt(j, tint);
      }
    }
    tile.instanceMatrix.needsUpdate = true;
    if (tile.instanceColor) tile.instanceColor.needsUpdate = true;
    tile.computeBoundingSphere();
    result.push(tile);
  }
  return result;
}

export function spatiallyTileInstancedMesh(parent, source, tileSize = 100, name = source.name || 'scenery') {
  const tiles = createSpatialInstanceTiles(source, tileSize, name);
  if (!tiles.length) return tiles;
  for (const tile of tiles) parent.add(tile);
  parent.remove(source);
  return tiles;
}
