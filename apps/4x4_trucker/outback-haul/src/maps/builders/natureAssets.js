import { Box3, Group, InstancedMesh, NoColorSpace, Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createSpatialInstanceTiles, spatiallyTileFallbacks } from './spatialTiles.js';

// Selected Quaternius Stylized Nature MegaKit models, distributed as CC0 assets
// in The Wild Between repository. The original game/code is not imported here.
export const NATURE_ASSET_BASE =
  'https://cdn.jsdelivr.net/gh/anandin/the-wild-between@main/assets/quaternius-nature/';

const VERSION_TAG = 'outback-haul-v5-20261126';
const ktx2ByRenderer = new WeakMap();
const dummy = new Object3D();

function loadUrl(loader, url) {
  return new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
}

function loadModel(loader, name) {
  const localBase = `${import.meta.env.BASE_URL || './'}models/nature/${name}/${name}`;
  const localGlb = new URL(`${localBase}.glb`, document.baseURI).href;
  const localGltf = new URL(`${localBase}.gltf`, document.baseURI).href;
  return loadUrl(loader, localGlb)
    .catch(() => loadUrl(loader, localGltf))
    .catch(() => loadUrl(loader, `${NATURE_ASSET_BASE}${name}.gltf?v=${VERSION_TAG}`));
}

/**
 * Loads a set of ordinary glTF (not meshopt/KTX2) models and creates one or more
 * InstancedMeshes per source model. That keeps the asset pack compatible with the
 * game's existing modern Three.js GLTFLoader and avoids one draw call per tree.
 *
 * placements are pre-authored by the map and include {x,z,yaw,scale,model}.
 * Procedural meshes are hidden only after every model in the category succeeded.
 */
export async function addInstancedNatureSet({
  group,
  specs,
  placements,
  heightAt,
  low,
  fallbacks = [],
  category = 'nature',
}) {
  if (!placements.length || !specs.length) return false;
  const fallbackRoots = spatiallyTileFallbacks(group, fallbacks, 100);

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
  // Local mirrored glTFs are preferred; loadModel falls back to the upstream source.

  let loaded;
  try {
    loaded = await Promise.all(specs.map((spec) => loadModel(loader, spec.name)));
  } catch (error) {
    console.warn(`[Outback] ${category} assets could not be loaded; procedural fallback retained.`, error);
    return false;
  }

  // A map change may have disposed its group while the remote files were loading.
  if (!group.parent) return false;

  const assetGroup = new Group();
  assetGroup.name = `outback-${category}-assets`;
  const prepared = [];

  try {
    for (let modelIndex = 0; modelIndex < specs.length; modelIndex++) {
      const spec = specs[modelIndex];
      const gltf = loaded[modelIndex];
      const modelPlacements = placements.filter((placement) => placement.model === spec.name);
      if (!modelPlacements.length) continue;

      const root = gltf.scene || gltf.scenes?.[0];
      if (!root) throw new Error(`${spec.name} contains no glTF scene`);
      root.updateMatrixWorld(true);
      const bounds = new Box3().setFromObject(root);
      const groundOffset = Number.isFinite(bounds.min.y) ? bounds.min.y : 0;
      const sourceMeshes = [];
      root.traverse((node) => {
        if (node.isMesh && node.geometry && node.material) sourceMeshes.push(node);
      });
      if (!sourceMeshes.length) throw new Error(`${spec.name} contains no mesh geometry`);

      for (const source of sourceMeshes) {
        // This legacy asset pipeline expects untagged linear sampling, so glTF colour textures (flagged sRGB by the loader) get decoded to linear and
        // never re-encoded: dark textures such as the rocks came out near-black. Treat them as linear so they look as authored.
        const map = source.material.map;
        if (map && map.colorSpace !== NoColorSpace) { map.colorSpace = NoColorSpace; map.needsUpdate = true; }
        const geometry = source.geometry.clone();
        geometry.applyMatrix4(source.matrixWorld);
        geometry.translate(0, -groundOffset, 0);
        if (!geometry.attributes.normal) geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        const instances = new InstancedMesh(geometry, source.material, modelPlacements.length);
        instances.name = `${spec.name}-instances`;
        for (let i = 0; i < modelPlacements.length; i++) {
          const placement = modelPlacements[i];
          const scale = (placement.scale ?? 1) * (spec.scale ?? 1);
          dummy.position.set(placement.x, heightAt(placement.x, placement.z) + (placement.yOffset ?? 0), placement.z);
          dummy.rotation.set(0, placement.yaw ?? 0, 0);
          dummy.scale.set(scale * (spec.scaleX ?? 1), scale * (spec.scaleY ?? 1), scale * (spec.scaleZ ?? 1));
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

    if (!assetGroup.children.length) throw new Error(`${category} asset set produced no instanced meshes`);
    group.add(assetGroup);
    for (const fallback of fallbackRoots) if (fallback) fallback.visible = false;
    console.info(`[Outback] Loaded ${category} asset set (${assetGroup.children.length} instanced mesh parts).`);
    return true;
  } catch (error) {
    for (const geometry of prepared) geometry.dispose();
    console.warn(`[Outback] ${category} asset setup failed; procedural fallback retained.`, error);
    return false;
  }
}
