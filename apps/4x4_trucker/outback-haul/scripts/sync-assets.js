import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const projectRoot = path.resolve(root, '..');
const sourceRoot = path.join(root, 'src');
const publicModels = path.join(root, 'public', 'models');
const staticModels = path.join(projectRoot, 'models');
const kenneyBase = 'https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@main/';
const natureBase = 'https://cdn.jsdelivr.net/gh/anandin/the-wild-between@main/assets/quaternius-nature/';

async function walk(dir) {
  const entries = await (await import('node:fs/promises')).readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (/\.(js|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = await walk(sourceRoot);
const kenney = new Set();
const nature = new Set();
const vehicleModels = new Map();
for (const file of files) {
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/file:\s*['"](packs\/[^'"]+\.glb)['"]/g)) kenney.add(match[1]);
  for (const match of source.matchAll(/nk\(['"]([^'"]+)['"]\)/g)) kenney.add(`packs/nature-kit/${match[1]}.glb`);
  if (file.endsWith('vehicleDefs.js')) {
    for (const match of source.matchAll(/model:\s*['"]([^'"]+)['"](?:(?!\}).){0,220}?modelUrl:\s*['"]([^'"]+\.glb)['"]/gs)) vehicleModels.set(match[1], match[2]);
  }
  if (file.endsWith('outback.js') || file.endsWith('farmland.js')) {
    for (const match of source.matchAll(/name:\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      if (/^(Rock_|Bush_|Grass_)/.test(match[1])) nature.add(match[1]);
    }
  }
}

async function fetchTo(url, target) {
  if (existsSync(target)) return false;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, new Uint8Array(await response.arrayBuffer()));
  return true;
}

async function mirror(relative, base, natureModel = false) {
  const targetA = path.join(publicModels, natureModel ? 'nature' : '', natureModel ? relative : relative);
  const targetB = path.join(staticModels, natureModel ? 'nature' : '', natureModel ? relative : relative);
  const url = `${base}${relative}`;
  let downloaded = false;
  for (const target of [targetA, targetB]) downloaded = (await fetchTo(url, target)) || downloaded;
  return downloaded;
}

let count = 0;
for (const file of [...kenney].sort()) {
  if (await mirror(file, kenneyBase)) count++;
}
for (const [model, url] of vehicleModels) {
  for (const target of [path.join(publicModels, `${model}.glb`), path.join(staticModels, `${model}.glb`)]) {
    if (await fetchTo(url, target)) count++;
  }
}
for (const name of [...nature].sort()) {
  const rel = `${name}/${name}.gltf`;
  const target = path.join(publicModels, 'nature', rel);
  const targetStatic = path.join(staticModels, 'nature', rel);
  const url = `${natureBase}${name}.gltf`;
  let downloaded = false;
  for (const baseTarget of [target, targetStatic]) downloaded = (await fetchTo(url, baseTarget)) || downloaded;
  if (!existsSync(target) && existsSync(targetStatic)) { await mkdir(path.dirname(target), { recursive: true }); await copyFile(targetStatic, target); }
  if (!existsSync(targetStatic) && existsSync(target)) { await mkdir(path.dirname(targetStatic), { recursive: true }); await copyFile(target, targetStatic); }
  if (!existsSync(target)) continue;
  const gltf = JSON.parse(await readFile(target, 'utf8'));
  const resources = [...(gltf.buffers || []), ...(gltf.images || [])].map((item) => item.uri).filter((uri) => uri && !/^(data:|https?:)/i.test(uri));
  for (const uri of resources) {
    const safe = path.normalize(uri).replace(/^\.\.(\/|\\)/, '');
    for (const baseTarget of [path.join(publicModels, 'nature', name, safe), path.join(staticModels, 'nature', name, safe)]) {
      if (await fetchTo(new URL(uri, url).href, baseTarget)) downloaded = true;
    }
  }
  if (downloaded) count++;
}

// The Three.js KTX2 transcoder is copied beside the static app and Vite public assets.
const basisSource = path.join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm']) {
  const source = path.join(basisSource, file);
  if (!existsSync(source)) continue;
  for (const targetDir of [path.join(root, 'public', 'basis'), path.join(projectRoot, 'basis')]) {
    await mkdir(targetDir, { recursive: true });
    await copyFile(source, path.join(targetDir, file));
  }
}
console.log(`Asset mirror complete: ${kenney.size} Kenney GLBs + ${nature.size} nature glTFs + ${vehicleModels.size} vehicle models referenced; ${count} new model/resource groups downloaded.`);
console.log('Mirrors: project-root/models (static Pages) and outback-haul/public/models (Vite build).');
