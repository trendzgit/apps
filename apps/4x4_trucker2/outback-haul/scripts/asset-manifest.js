import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const KENNEY_BASE = 'https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@main/';
const NATURE_BASE = 'https://cdn.jsdelivr.net/gh/anandin/the-wild-between@main/assets/quaternius-nature/';

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (/\.(js|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export async function collectAssetInventory(sourceRoot) {
  const files = await walk(sourceRoot);
  const kenney = new Set();
  const nature = new Set();
  const vehicles = new Map();

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/file:\s*['"](packs\/[^'"]+\.glb)['"]/g)) kenney.add(match[1]);
    for (const match of source.matchAll(/\bnk\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      kenney.add(`packs/nature-kit/${match[1]}.glb`);
    }

    // Older Quaternius categories use explicit model names instead of Kenney paths.
    if (path.basename(file) === 'outback.js') {
      for (const match of source.matchAll(/name:\s*['"]((?:Rock|Bush|Grass)_[A-Za-z0-9_]+)['"]/g)) {
        nature.add(match[1]);
      }
    }

    if (path.basename(file) === 'vehicleDefs.js') {
      for (const match of source.matchAll(/model:\s*['"]([^'"]+)['"](?:(?!\}).){0,260}?modelUrl:\s*['"]([^'"]+\.glb)['"]/gs)) {
        vehicles.set(match[1], match[2]);
      }
    }
  }

  const kenneyAssets = [...kenney].sort().map((relative) => ({
    kind: 'kenney', key: relative, sourcePath: relative,
    optimizedPath: `models-optimized/${relative}`,
    url: `${KENNEY_BASE}${relative}`,
  }));
  const natureAssets = [...nature].sort().map((name) => ({
    kind: 'nature', name, key: `nature/${name}/${name}.gltf`,
    sourcePath: `nature/${name}/${name}.gltf`,
    optimizedPath: `models-optimized/nature/${name}/${name}.glb`,
    url: `${NATURE_BASE}${name}.gltf`,
  }));
  const vehicleAssets = [...vehicles].sort(([a], [b]) => a.localeCompare(b)).map(([model, url]) => ({
    kind: 'vehicle', model, key: `vehicles/${model}.glb`,
    sourcePath: `${model}.glb`,
    optimizedPath: `models-optimized/vehicles/${model}.glb`,
    url,
  }));

  return {
    kenney: kenneyAssets,
    nature: natureAssets,
    vehicles: vehicleAssets,
    assets: [...kenneyAssets, ...natureAssets, ...vehicleAssets],
  };
}
