import { readdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const roots = [path.join(root, 'public', 'models'), path.resolve(root, '..', 'models')];
const files = new Set();
async function walk(dir) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (entry.isFile() && /\.(glb|gltf)$/.test(entry.name)) files.add(full);
  }
}
for (const dir of roots) await walk(dir);
if (!files.size) {
  console.error('No mirrored .glb files found. Run `npm run assets:sync` first.');
  process.exit(1);
}

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['--yes', '@gltf-transform/cli', ...args], { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`gltf-transform exited ${code}`)));
  });
}

let done = 0;
for (const file of files) {
  const before = (await stat(file)).size;
  const isGltf = file.endsWith('.gltf');
  const output = isGltf ? file.replace(/\.gltf$/, '.glb') : file;
  const temp = `${output}.optimized.glb`;
  try {
    // Meshopt geometry + KTX2 textures. Requires the KTX-Software `ktx` CLI on PATH.
    await run(['optimize', file, temp, '--compress', 'meshopt', '--texture-compress', 'ktx2', '--texture-size', '1024']);
    const { rename } = await import('node:fs/promises');
    await rename(temp, output);
    const after = (await stat(output)).size;
    console.log(`${path.relative(root, file)}: ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB (${path.relative(root, output)})`);
    done++;
  } catch (error) {
    console.error(`Compression failed for ${file}: ${error.message}`);
    process.exitCode = 1;
    break;
  }
}
console.log(`Compressed ${done}/${files.size} GLB files.`);
