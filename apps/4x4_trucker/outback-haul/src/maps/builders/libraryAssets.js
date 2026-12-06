import { Box3, Color, ConeGeometry, CylinderGeometry, Group, InstancedMesh, MeshLambertMaterial, Object3D, Vector3, SRGBColorSpace } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createSpatialInstanceTiles, spatiallyTileFallbacks } from './spatialTiles.js';

// Kenney's 1,883-model CC0 library, mirrored as self-contained GLB files.
// GLB keeps each model's materials/textures embedded and works with the project's current Three.js GLTFLoader.
export const KENNEY_LIBRARY_BASE = 'https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@main/';
const ASSET_BASE = `${import.meta.env.BASE_URL || './'}models/`;
let activeLoads = 0;
const loadQueue = [];
const MAX_PARALLEL_MODEL_LOADS = 3;
const ktx2ByRenderer = new WeakMap();
function withLoadSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeLoads++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        activeLoads--;
        loadQueue.shift()?.();
      });
    };
    if (activeLoads < MAX_PARALLEL_MODEL_LOADS) run();
    else loadQueue.push(run);
  });
}
const dummy = new Object3D();
const sizeVector = new Vector3();

function loadUrl(loader, url) {
  return new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
}

function loadAsset(loader, file) {
  return withLoadSlot(async () => {
    // Prefer the project-owned copy. If it has not been synced yet, retain the
    // original CDN as a resilient fallback while the project migrates assets.
    const localUrl = new URL(`${ASSET_BASE}${file}`, document.baseURI).href;
    try { return await loadUrl(loader, localUrl); }
    catch (localError) {
      try { return await loadUrl(loader, `${KENNEY_LIBRARY_BASE}${file}`); }
      catch (remoteError) {
        remoteError.message = `${file}: local and remote model loads failed (${localError.message}; ${remoteError.message})`;
        throw remoteError;
      }
    }
  });
}

/** Build low-cost, tile-aware distant tree impostors. The detailed GLB stays nearby;
 * a simple trunk + canopy silhouette is used beyond the configured LOD distance. */
function addTreeLod({ assetGroup, sources, placements, spec, heightAt, tag, tileSize = 100 }) {
  const height = spec.targetHeight || 6;
  const leaf = spec.recolor?.leafsGreen || [0.34, 0.52, 0.28];
  const leafColor = new Color().setRGB(leaf[0], leaf[1], leaf[2], SRGBColorSpace);
  const trunkColor = new Color(0x60452f);
  const foliageMat = new MeshLambertMaterial({ color: leafColor });
  const trunkMat = new MeshLambertMaterial({ color: trunkColor });
  const foliage = new InstancedMesh(new ConeGeometry(0.62, 0.72, 5), foliageMat, placements.length);
  const trunk = new InstancedMesh(new CylinderGeometry(0.075, 0.12, 0.42, 5), trunkMat, placements.length);
  foliage.name = `${tag}-lod-foliage`; trunk.name = `${tag}-lod-trunk`;
  const dummy = new Object3D();
  placements.forEach((p, i) => {
    const h = height * (p.scale ?? 1);
    const y = heightAt(p.x, p.z) + (p.yOffset ?? 0);
    dummy.position.set(p.x, y + h * 0.70, p.z);
    dummy.rotation.set(0, p.yaw ?? 0, 0);
    dummy.scale.set(h * 0.72, h, h * 0.72); dummy.updateMatrix(); foliage.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, y + h * 0.19, p.z);
    dummy.scale.set(h * 0.42, h, h * 0.42); dummy.updateMatrix(); trunk.setMatrixAt(i, dummy.matrix);
  });
  for (const mesh of [foliage, trunk]) {
    mesh.instanceMatrix.needsUpdate = true; mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.frustumCulled = true;
  }
  const foliageTiles = createSpatialInstanceTiles(foliage, tileSize, foliage.name);
  const trunkTiles = createSpatialInstanceTiles(trunk, tileSize, trunk.name);
  const trunkByKey = new Map(trunkTiles.map((tile) => [tile.userData.spatialTileKey, tile]));
  const pairs = foliageTiles.map((far) => ({ far, farTrunk: trunkByKey.get(far.userData.spatialTileKey) }));
  const nearTiles = sources.flatMap((source) => createSpatialInstanceTiles(source, tileSize, source.name));
  const nearByKey = new Map();
  for (const tile of nearTiles) {
    if (!nearByKey.has(tile.userData.spatialTileKey)) nearByKey.set(tile.userData.spatialTileKey, []);
    nearByKey.get(tile.userData.spatialTileKey).push(tile);
  }
  for (const pair of pairs) {
    pair.near = nearByKey.get(pair.far.userData.spatialTileKey) || [];
    for (const tile of pair.near) tile.visible = true;
    pair.far.visible = false;
    pair.farTrunk && (pair.farTrunk.visible = false);
    assetGroup.add(pair.far); if (pair.farTrunk) assetGroup.add(pair.farTrunk);
  }
  // Any tile without a far counterpart remains detailed rather than disappearing.
  const paired = new Set(pairs.flatMap((p) => p.near));
  for (const tile of nearTiles) if (!paired.has(tile)) assetGroup.add(tile);
  const distance = spec.lodDistance || 170;
  const distanceSq = distance * distance;
  const controller = (cameraPosition) => {
    for (const pair of pairs) {
      const center = pair.far.userData.spatialTileCenter;
      if (!center) continue;
      const wasFar = pair.far.visible;
      const threshold = distance * (wasFar ? 0.92 : 1.08);
      const far = center.distanceToSquared(cameraPosition) > threshold * threshold;
      for (const tile of pair.near) tile.visible = !far;
      pair.far.visible = far;
      if (pair.farTrunk) pair.farTrunk.visible = far;
    }
  };
  return controller;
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
  const fallbackRoots = spatiallyTileFallbacks(group, fallback, 100);

  const loader = new GLTFLoader();
  loader.setCrossOrigin('anonymous');
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (group.userData.renderer) {
    let ktx2 = ktx2ByRenderer.get(group.userData.renderer);
    if (!ktx2) {
      ktx2 = new KTX2Loader();
      ktx2.setTranscoderPath(new URL(`${import.meta.env.BASE_URL || './'}basis/`, document.baseURI).href);
      ktx2.detectSupport(group.userData.renderer);
      ktx2ByRenderer.set(group.userData.renderer, ktx2);
    }
    loader.setKTX2Loader(ktx2);
  }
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
  const lodControllers = [];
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
      const modelInstances = [];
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
        modelInstances.push(instances);
        prepared.push(geometry);
      }
      if (spec.lod === 'tree') {
        lodControllers.push(addTreeLod({ assetGroup, sources: modelInstances, placements: modelPlacements, spec, heightAt, tag: `${spec.id}-lod` }));
      } else {
        for (const instances of modelInstances) {
          for (const tile of createSpatialInstanceTiles(instances, 100, instances.name)) assetGroup.add(tile);
        }
      }
    }

    if (!assetGroup.children.length) throw new Error(`${category} produced no instanced meshes`);
    group.add(assetGroup);
    if (lodControllers.length) {
      group.userData.lodControllers ||= [];
      group.userData.lodControllers.push(...lodControllers);
    }
    for (const root of fallbackRoots) if (root) root.visible = false;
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
