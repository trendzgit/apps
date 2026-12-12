// The game has TWO entry pages with the same HUD markup:
//   ../index.html (static / Cloudflare Pages, import map)   and   ./index.html (Vite dev/build).
// If you change the HUD in one, change the other. `npm run check:entries` fails when they drift apart.
import { readFileSync, existsSync } from 'node:fs';

const bodyOf = (file) => {
  const html = readFileSync(file, 'utf8');
  return html
    .slice(html.indexOf('<body>') + 6)
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<\/body>[\s\S]*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const staticEntry = new URL('../../index.html', import.meta.url);
const viteEntry = new URL('../index.html', import.meta.url);
if (!existsSync(staticEntry)) {
  console.log('No static entry one level up (../index.html) - nothing to compare.');
} else if (bodyOf(staticEntry) !== bodyOf(viteEntry)) {
  console.error('HUD markup differs between ../index.html and index.html. Keep them identical (apart from <script>/<head>).');
  process.exitCode = 1;
} else {
  console.log('Entry pages are in sync.');
}
