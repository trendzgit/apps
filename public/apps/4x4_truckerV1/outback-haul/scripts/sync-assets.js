import { readFile, mkdir, writeFile, copyFile, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectAssetInventory } from './asset-manifest.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sourceRoot = path.join(root, 'src');
// The static entry has <base href="./outback-haul/">, so its runtime URL is outback-haul/models/.
// Vite copies public/models/ to dist/models/.
const mirrorRoots = [path.join(root, 'models'), path.join(root, 'public', 'models')];
const basisSource = path.join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const force = process.argv.includes('--force');

function safeJoin(base, relative) {
  const target = path.resolve(base, relative);
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error(`Unsafe asset path: ${relative}`);
  return target;
}

async function existsWithSize(file) {
  try { return (await stat(file)).size > 12; } catch { return false; }
}

async function fetchBuffer(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength <= 12) throw new Error(`Unexpectedly small response (${bytes.byteLength} bytes)`);
      return bytes;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
    }
  }
  throw new Error(`Failed after 3 attempts: ${url}\n${lastError?.message || lastError}`);
}

async function mirrorUrl(url, relativePath) {
  const targets = mirrorRoots.map((base) => safeJoin(base, relativePath));
  const existing = [];
  if (!force) {
    for (const target of targets) if (await existsWithSize(target)) existing.push(target);
  }
  if (existing.length) {
    const source = existing[0];
    for (const target of targets) {
      if (!(await existsWithSize(target))) {
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(source, target);
      }
    }
    return { downloaded: false, bytes: (await stat(source)).size };
  }

  const bytes = await fetchBuffer(url);
  for (const target of targets) {
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.download.tmp`;
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  }
  return { downloaded: true, bytes: bytes.byteLength };
}

async function mirrorNatureResources(asset) {
  const relative = asset.sourcePath;
  const gltfPath = safeJoin(mirrorRoots[0], relative);
  if (!(await existsWithSize(gltfPath))) return [];
  const gltf = JSON.parse(await readFile(gltfPath, 'utf8'));
  const uris = [...(gltf.buffers || []), ...(gltf.images || [])]
    .map((item) => item.uri)
    .filter((uri) => uri && !/^(data:|https?:)/i.test(uri));
  const resources = [];

  for (const uri of [...new Set(uris)]) {
    const normalized = path.posix.normalize(uri.replaceAll('\\', '/'));
    const targetRelative = path.posix.normalize(path.posix.join(path.posix.dirname(relative), normalized));
    // Sidecars may live in a shared folder within models/nature, but must never
    // escape the nature asset root or resolve to an absolute filesystem path.
    if (path.posix.isAbsolute(normalized) || targetRelative === '..' || targetRelative.startsWith('../') || !targetRelative.startsWith('nature/')) {
      throw new Error(`Unsafe external resource path in ${asset.name}: ${uri}`);
    }
    const sourceUrl = new URL(uri, asset.url).href;
    const result = await mirrorUrl(sourceUrl, targetRelative);
    resources.push({ path: targetRelative, url: sourceUrl, bytes: result.bytes });
    console.log(`${result.downloaded ? 'Downloaded' : 'Present'} nature resource ${targetRelative} (${(result.bytes / 1024).toFixed(0)} KB)`);
  }
  return resources;
}

async function copyBasisTranscoders() {
  const names = ['basis_transcoder.js', 'basis_transcoder.wasm'];
  const targets = [path.join(root, 'basis'), path.join(root, 'public', 'basis')];
  let copied = 0;
  for (const name of names) {
    const source = path.join(basisSource, name);
    if (!existsSync(source)) continue;
    for (const dir of targets) {
      await mkdir(dir, { recursive: true });
      const target = path.join(dir, name);
      if (force || !(await existsWithSize(target))) await copyFile(source, target);
    }
    copied++;
  }
  if (copied !== names.length) {
    console.warn('Basis transcoder files were not fully copied. Run npm install first, then npm run assets:sync again.');
  }
  return copied;
}

const inventory = await collectAssetInventory(sourceRoot);
const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: 'src/ asset references',
  assets: inventory.assets,
  resources: [],
  optimized: {},
};
let downloaded = 0;
let totalBytes = 0;

for (const asset of inventory.assets) {
  const result = await mirrorUrl(asset.url, asset.sourcePath);
  if (result.downloaded) downloaded++;
  totalBytes += result.bytes;
  console.log(`${result.downloaded ? 'Downloaded' : 'Present'} ${asset.kind}: ${asset.sourcePath} (${(result.bytes / 1024).toFixed(0)} KB)`);
  if (asset.kind === 'nature') manifest.resources.push(...await mirrorNatureResources(asset));
}

const basisFiles = await copyBasisTranscoders();
for (const base of mirrorRoots) {
  await mkdir(base, { recursive: true });
  await writeFile(path.join(base, 'asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

console.log(`\nAsset mirror complete: ${inventory.kenney.length} Kenney GLBs, ${inventory.nature.length} Quaternius glTFs, ${inventory.vehicles.length} vehicle GLBs.`);
console.log(`${downloaded} model files newly downloaded; approximately ${(totalBytes / 1048576).toFixed(2)} MB of model files present.`);
console.log(`Basis transcoder files copied: ${basisFiles}/2.`);
console.log('Runtime mirrors: outback-haul/models/ (static Pages) and outback-haul/public/models/ (Vite build).');
console.log('Run `npm run assets:verify` before deploying.');
