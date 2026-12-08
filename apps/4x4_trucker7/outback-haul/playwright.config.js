import { defineConfig } from '@playwright/test';

// Browser smoke tests. They build the game and serve the production bundle, so they check what gets deployed.
// Run with: npm run test:e2e   (first time: npx playwright install chromium)
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:4173', viewport: { width: 1280, height: 800 } },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
