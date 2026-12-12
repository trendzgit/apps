import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const staticModels = path.join(root, 'models');
const viteModels = path.join(root, 'public', 'models');
const issues = [];
const sizeOf = async (file) => { try { return (await stat(file)).size; } catch { return 0; } };

async function validGlb(file, bytes) {
  try {
    const header = await readFile(file, { encoding: null }).then((buffer) => buffer.subarray(0, 12));
    return header.toString('ascii', 0, 4) === 'glTF'
      && header.readUInt32LE(4) === 2
      && header.readUInt32LE(8) === bytes;
  } catch {
    return false;
  }
}

let manifest;
try {
  manifest = JSON.parse(await readFile(path.join(staticModels, 'asset-manifest.json'), 'utf8'));
} catch (error) {
  console.error('Asset manifest missing or invalid. Run `npm run assets:sync` first.');
  console.error(error.message);
  process.exit(1);
}

const assets = manifest.assets || [];
console.log(`Checking ${assets.length} model assets in both runtime mirrors...`);
for (const asset of assets) {
  for (const [label, base] of [['static', staticModels], ['Vite public', viteModels]]) {
    const file = path.resolve(base, asset.sourcePath);
    const bytes = await sizeOf(file);
    if (bytes <= 12) {
      issues.push(`${label}: missing or empty ${asset.sourcePath}`);
      continue;
    }
    if (asset.sourcePath.toLowerCase().endsWith('.glb') && !(await validGlb(file, bytes))) {
      issues.push(`${label}: invalid GLB header/length ${asset.sourcePath}`);
    }
  }
}

for (const resource of manifest.resources || []) {
  for (const [label, base] of [['static', staticModels], ['Vite public', viteModels]]) {
    if (!(await sizeOf(path.resolve(base, resource.path)))) {
      issues.push(`${label}: missing external glTF resource ${resource.path}`);
    }
  }
}

const optimizedEntries = Object.entries(manifest.optimized || {});
if (optimizedEntries.length) {
  for (const [, runtimePath] of optimizedEntries) {
    const relative = runtimePath.replace(/^models-optimized\//, '');
    for (const [label, base] of [
      ['static', path.join(root, 'models-optimized')],
      ['Vite public', path.join(root, 'public', 'models-optimized')],
    ]) {
      const file = path.resolve(base, relative);
      const bytes = await sizeOf(file);
      if (!bytes) issues.push(`${label}: missing optimized file ${runtimePath}`);
      else if (relative.toLowerCase().endsWith('.glb') && !(await validGlb(file, bytes))) {
        issues.push(`${label}: invalid optimized GLB ${runtimePath}`);
      }
    }
  }
  for (const [label, base] of [['static', path.join(root, 'basis')], ['Vite public', path.join(root, 'public', 'basis')]]) {
    for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm']) {
      if (!(await sizeOf(path.join(base, file)))) issues.push(`${label}: missing KTX2 transcoder ${file}`);
    }
  }
}

if (issues.length) {
  console.error(`\nAsset verification failed (${issues.length} issue${issues.length === 1 ? '' : 's'}):`);
  for (const issue of issues) console.error(` - ${issue}`);
  process.exitCode = 1;
} else {
  console.log(`Asset verification passed. ${assets.length} models and ${(manifest.resources || []).length} external resources are present.`);
  if (optimizedEntries.length) console.log(`${optimizedEntries.length} optimized models and KTX2 decoder files are present.`);
  else console.log('No optimized variants yet; source model mirrors are ready. Run `npm run assets:compress` to create them.');
}
