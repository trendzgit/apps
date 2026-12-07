import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { collectAssetInventory } from './asset-manifest.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sourceRoot = path.join(root, 'src');

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== 'dist-single') out.push(...await walk(full));
    } else if (/\.(?:js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = await walk(root);
const failures = [];
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) failures.push(`${path.relative(root, file)}\n${result.stderr || result.stdout}`);
}

const entryCheck = spawnSync(process.execPath, [path.join(here, 'check-entry-sync.js')], { encoding: 'utf8' });
if (entryCheck.status !== 0) failures.push(`Entry sync check failed\n${entryCheck.stderr || entryCheck.stdout}`);

const inventory = await collectAssetInventory(sourceRoot);
const keys = inventory.assets.map((asset) => asset.key);
const duplicateKeys = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
if (duplicateKeys.length) failures.push(`Duplicate asset keys: ${duplicateKeys.join(', ')}`);
if (!inventory.assets.length) failures.push('No referenced model assets were discovered.');
for (const asset of inventory.assets) {
  if (!asset.key || !asset.sourcePath || !asset.optimizedPath || !asset.url) failures.push(`Incomplete manifest entry: ${JSON.stringify(asset)}`);
  if (asset.sourcePath.startsWith('/') || asset.sourcePath.split('/').includes('..')) failures.push(`Unsafe source path: ${asset.sourcePath}`);
  if (asset.optimizedPath.startsWith('/') || asset.optimizedPath.split('/').includes('..')) failures.push(`Unsafe optimized path: ${asset.optimizedPath}`);
}

console.log(`Syntax-checked ${files.length} JavaScript files.`);
if (entryCheck.status === 0) process.stdout.write(entryCheck.stdout.trim() + '\n');
console.log(`Asset inventory: ${inventory.kenney.length} Kenney + ${inventory.nature.length} Quaternius + ${inventory.vehicles.length} optional vehicle models (${inventory.assets.length} total).`);
if (failures.length) {
  console.error(`\nPhase 2 source validation failed (${failures.length} issue(s)):`);
  for (const failure of failures) console.error(`\n- ${failure}`);
  process.exitCode = 1;
} else {
  console.log('Phase 2 source validation passed. This does not download assets, run compression, build Vite, or test the browser game.');
}
