import { Box3, Group, InstancedMesh, Object3D, Vector3, SRGBColorSpace } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createSpatialInstanceTiles } from './spatialTiles.js';

// Kenney's 1,883-model CC0 library, mirrored as self-contained GLB files.
// GLB keeps each model's materials/textures embedded and works with the project's current Three.js GLTFLoader.
export const KENNEY_LIBRARY_BASE = 'https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@main/';
const dummy = new Object3D();
const sizeVector = new Vector3();

function loadAsset(loader, file) {
  return new Promise((resolve, reject) => {
    loader.load(`${KENNEY_LIBRARY_BASE}${file}`, resolve, undefined, reject);
  });
}

/**
 * Loads selected CC0 Kenney GLB files and batches identical model pieces with
 * InstancedMesh. Each category fails independently, so an unavailable pack does
 * not prevent Outback from loading. placements use {model,x,z,yaw,scale,yOffset}.
 * onLoaded({footprint}) runs after success; footprint(placement) gives the real {hw,hd} for colliders.
 *
 * spec.recolor = { materialName: [r, g, b] } recolours matching materials (on a clone, so nothing else is affected). Kenney's
 * nature kit uses flat-colour materials - `leafsGreen` and `grass` are a minty teal - so each map retints them for its biome.
 * `label` names the map in log messages and group names.
 */
export async function addInstancedLibrarySet({
  group,
  specs,
  placements,
  heightAt,
  low,
  fallback = [],
  category = 'library-assets',
  onLoaded = null,
  label = 'Outback',
}) {
  const tag = label.toLowerCase().replace(/\s+/g, '-');
  if (!group || !specs?.length || !placements?.length) return false;

  const usedSpecs = specs.filter((spec) => placements.some((p) => p.model === spec.id));
  if (!usedSpecs.length) return false;

  const loader = new GLTFLoader();
  loader.setCrossOrigin('anonymous');
  let loaded;
  try {
    loaded = await Promise.all(usedSpecs.map((spec) => loadAsset(loader, spec.file)));
  } catch (error) {
    console.warn(`[${label}] ${category} could not load from Kenney library; existing scenery retained.`, error);
    return false;
  }

  // The map might have changed while remote models were being fetched.
  if (!group.parent) return false;

  const assetGroup = new Group();
  assetGroup.name = `${tag}-${category}`;
  const prepared = [];
  const footprints = new Map();

  try {
    for (let modelIndex = 0; modelIndex < usedSpecs.length; modelIndex++) {
      const spec = usedSpecs[modelIndex];
      const gltf = loaded[modelIndex];
      const modelPlacements = placements.filter((placement) => placement.model === spec.id);
      const root = gltf.scene || gltf.scenes?.[0];
      if (!root) throw new Error(`${spec.file} contains no glTF scene`);
      root.updateMatrixWorld(true);

      const bounds = new Box3().setFromObject(root);
      const modelHeight = Math.max(0.001, bounds.getSize(sizeVector).y);
      const sizeScale = Number.isFinite(spec.targetHeight) ? spec.targetHeight / modelHeight : (spec.scale ?? 1);
      // world-space footprint of this model at its final scale (used to build matching colliders)
      footprints.set(spec.id, {
        w: sizeVector.x * sizeScale * (spec.scaleX ?? 1),
        d: sizeVector.z * sizeScale * (spec.scaleZ ?? 1),
      });
      const groundOffset = Number.isFinite(bounds.min.y) ? bounds.min.y : 0;
      const sourceMeshes = [];
      root.traverse((node) => {
        if (node.isMesh && node.geometry && node.material) sourceMeshes.push(node);
      });
      if (!sourceMeshes.length) throw new Error(`${spec.file} contains no mesh geometry`);

      for (const source of sourceMeshes) {
        const geometry = source.geometry.clone();
        geometry.applyMatrix4(source.matrixWorld);
        geometry.translate(0, -groundOffset, 0);
        if (!geometry.attributes.normal) geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        let material = source.material;
        const tint = spec.recolor?.[material.name];
        if (tint) {
          material = material.clone();
          material.color.setRGB(tint[0], tint[1], tint[2], SRGBColorSpace);
        }
        const instances = new InstancedMesh(geometry, material, modelPlacements.length);
        instances.name = `${spec.id}-instances`;
        for (let i = 0; i < modelPlacements.length; i++) {
          const placement = modelPlacements[i];
          const scale = sizeScale * (placement.scale ?? 1);
          dummy.position.set(
            placement.x,
            heightAt(placement.x, placement.z) + (placement.yOffset ?? 0),
            placement.z,
          );
          dummy.rotation.set(0, placement.yaw ?? 0, 0);
          dummy.scale.set(
            scale * (spec.scaleX ?? 1),
            scale * (spec.scaleY ?? 1),
            scale * (spec.scaleZ ?? 1),
          );
          dummy.updateMatrix();
          instances.setMatrixAt(i, dummy.matrix);
        }
        instances.instanceMatrix.needsUpdate = true;
        instances.castShadow = !low && spec.castShadow !== false;
        instances.receiveShadow = !low && spec.receiveShadow !== false;
        instances.frustumCulled = true;
        for (const tile of createSpatialInstanceTiles(instances, 100, instances.name)) assetGroup.add(tile);
        prepared.push(geometry);
      }
    }

    if (!assetGroup.children.length) throw new Error(`${category} produced no instanced meshes`);
    group.add(assetGroup);
    for (const mesh of fallback) mesh.visible = false;
    if (typeof onLoaded === 'function') {
      // footprint(placement) -> {hw, hd}: half-extents of the placed, rotated model's bounding box
      const footprint = (placement) => {
        const f = footprints.get(placement.model);
        if (!f) return null;
        const k = placement.scale ?? 1, c = Math.abs(Math.cos(placement.yaw ?? 0)), sn = Math.abs(Math.sin(placement.yaw ?? 0));
        return { hw: (c * f.w * k + sn * f.d * k) / 2, hd: (sn * f.w * k + c * f.d * k) / 2 };
      };
      onLoaded({ footprint });
    }
    console.info(`[${label}] Loaded ${category} from Kenney CC0 library (${assetGroup.children.length} instanced mesh parts).`);
    return true;
  } catch (error) {
    for (const geometry of prepared) geometry.dispose();
    console.warn(`[${label}] ${category} setup failed; existing scenery retained.`, error);
    return false;
  }
}
