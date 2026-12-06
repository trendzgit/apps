import { readdir, stat, readFile, writeFile, mkdir, copyFile, rename, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sourceRoot = path.join(root, 'models');
const outputRoot = path.join(root, 'models-optimized');
const viteOutputRoot = path.join(root, 'public', 'models-optimized');
const manifestPath = path.join(sourceRoot, 'asset-manifest.json');
const force = process.argv.includes('--force');

let manifest;
try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); }
catch { console.error('Asset manifest missing. Run `npm run assets:sync` first.'); process.exit(1); }

const assets = manifest.assets || [];
if (!assets.length) {
  console.error('Manifest contains no model assets. Nothing to compress.');
  process.exit(1);
}

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['--yes', '@gltf-transform/cli@4.5.1', 'optimize', ...args], {
      stdio: 'inherit', shell: process.platform === 'win32',
    });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`glTF Transform exited with code ${code}`)));
  });
}

async function fileExists(file) {
  try { return (await stat(file)).size > 12; } catch { return false; }
}

const optimized = { ...(manifest.optimized || {}) };
let completed = 0;
let savedBytes = 0;

for (const asset of assets) {
  const input = path.resolve(sourceRoot, asset.sourcePath);
  const output = path.resolve(outputRoot, asset.optimizedPath.replace(/^models-optimized\//, ''));
  const viteOutput = path.resolve(viteOutputRoot, asset.optimizedPath.replace(/^models-optimized\//, ''));
  if (!(await fileExists(input))) {
    console.error(`Missing source: ${asset.sourcePath}. Run npm run assets:sync.`);
    process.exitCode = 1;
    break;
  }
  if (!force && optimized[asset.key] && await fileExists(output) && await fileExists(viteOutput)) {
    console.log(`Already optimized: ${asset.key}`);
    completed++;
    continue;
  }

  await mkdir(path.dirname(output), { recursive: true });
  const temporary = `${output}.tmp.glb`;
  await rm(temporary, { force: true });
  if (force) await rm(output, { force: true });
  const textureSize = asset.kind === 'vehicle' ? '2048' : '1024';
  const before = (await stat(input)).size;
  console.log(`\nOptimizing ${asset.key} (${(before / 1048576).toFixed(2)} MB, texture max ${textureSize}px)...`);

  try {
    // Keep the transform intentionally conservative. Meshopt changes the
    // encoded vertex payload, not the scene's authored vertex positions.
    // Avoid simplification, palette conversion and auto-instancing: they can
    // alter silhouettes/material structure or generate a new instancing layout.
    const args = [
      input, temporary,
      '--compress', 'meshopt',
      '--texture-compress', 'ktx2',
      '--texture-size', textureSize,
      '--simplify', 'false',
      '--instance', 'false',
      '--palette', 'false',
    ];
    if (asset.kind === 'vehicle') {
      // Vehicle runtime logic searches for named wheel nodes and animates them.
      // Preserve the node hierarchy and mesh boundaries for these models.
      args.push('--flatten', 'false', '--join', 'false');
    } else {
      // Static scenery has no animated node dependencies. Joining compatible
      // same-material meshes may reduce draw calls without merging materials.
      args.push('--flatten', 'true', '--join', 'true');
    }
    await run(args);
    const after = (await stat(temporary)).size;
    if (after <= 12) throw new Error('Optimizer produced an empty file');
    await rm(output, { force: true });
    await rename(temporary, output);
    await mkdir(path.dirname(viteOutput), { recursive: true });
    await copyFile(output, viteOutput);
    optimized[asset.key] = asset.optimizedPath;
    savedBytes += before - after;
    completed++;
    console.log(`${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB (${((before - after) / 1048576).toFixed(2)} MB change)`);
  } catch (error) {
    await rm(temporary, { force: true });
    console.error(`Optimization failed for ${asset.key}: ${error.message}`);
    console.error('Original mirrored files are untouched. Check npm/npx network access and the glTF Transform/Sharp install, then retry.');
    process.exitCode = 1;
    break;
  }
}

if (process.exitCode !== 1) {
  manifest.optimized = optimized;
  manifest.optimization = {
    tool: '@gltf-transform/cli 4.5.1',
    geometry: 'meshopt',
    textures: 'KTX2 / Basis Universal',
    generatedAt: new Date().toISOString(),
  };
  const json = JSON.stringify(manifest, null, 2) + '\n';
  await writeFile(manifestPath, json);
  await mkdir(path.join(root, 'public', 'models'), { recursive: true });
  await writeFile(path.join(root, 'public', 'models', 'asset-manifest.json'), json);
  console.log(`\nOptimization finished: ${completed}/${assets.length} assets processed.`);
  console.log(`Net transfer-size change: ${(savedBytes / 1048576).toFixed(2)} MB (negative means larger).`);
  console.log('Original files in models/ and public/models/ remain unchanged. Optimized copies are in models-optimized/.');
  console.log('Run `npm run assets:verify`, then inspect all three maps before deploying.');
}
