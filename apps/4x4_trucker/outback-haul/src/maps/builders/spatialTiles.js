import { Color, Group, InstancedMesh, Matrix4 } from 'three';

// 400 m scenery tiles reduce InstancedMesh batch fragmentation while retaining coarse frustum culling.
// Keep tree LOD disabled until a replacement is validated against gameplay colliders.
export const DEFAULT_SCENERY_TILE_SIZE = 400;

/** Split one instanced batch into spatially bounded X/Z tiles for frustum culling. */
export function createSpatialInstanceTiles(source, tileSize = DEFAULT_SCENERY_TILE_SIZE, name = 'scenery') {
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
    tile.userData.spatialTileKey = key;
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
    // Give tall/wide models a little conservative margin so they do not pop at tile/frustum edges.
    if (tile.boundingSphere) tile.boundingSphere.radius += Math.max(6, tileSize * 0.04);
    tile.userData.spatialTileCenter = tile.boundingSphere?.center?.clone?.() || null;
    result.push(tile);
  }
  return result;
}

export function spatiallyTileInstancedMesh(parent, source, tileSize = DEFAULT_SCENERY_TILE_SIZE, name = source.name || 'scenery') {
  const tiles = createSpatialInstanceTiles(source, tileSize, name);
  if (!tiles.length) return tiles;
  for (const tile of tiles) parent.add(tile);
  parent.remove(source);
  return tiles;
}

/** Replace map-owned fallback InstancedMeshes with the same tile-bounded layout.
 * Returns roots that can be hidden atomically after the matching streamed asset loads. */
export function spatiallyTileFallbacks(parent, sources, tileSize = DEFAULT_SCENERY_TILE_SIZE) {
  return (sources || []).map((source) => {
    if (!source?.isInstancedMesh || !source.count || !source.parent) return source;
    const tiles = createSpatialInstanceTiles(source, tileSize, `${source.name || 'fallback'}-fallback`);
    if (!tiles.length) return source;
    const root = new Group();
    root.name = `${source.name || 'fallback'}-spatial-fallback`;
    for (const tile of tiles) root.add(tile);
    parent.remove(source);
    parent.add(root);
    return root;
  });
}
