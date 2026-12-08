import { test, expect } from '@playwright/test';

// Errors caused by the sandbox or a blocked CDN are expected offline and are not game bugs.
const ignorable = /fetch|Failed to load|network|jsdelivr|flockbay|ERR_/i;

for (const map of ['outback', 'city', 'farmland']) {
  test(`${map} loads and runs frames without errors`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto(`/?map=${map}&debug&traffic=0&peds=0`);
    await page.waitForFunction(() => window.__game && window.__game.map, null, { timeout: 60_000 });
    // Drive the simulation directly for a few seconds of game time.
    await page.evaluate(() => { for (let i = 0; i < 300; i++) window.__game.update(1 / 60); });

    expect(errors.filter((e) => !ignorable.test(e))).toEqual([]);
  });
}

test('River & Ridge route loads, and the car stays on the drivable surface', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?map=farmland&debug&traffic=0&peds=0');
  await page.waitForFunction(() => window.__game && window.__game.map);
  await page.evaluate(() => {
    const g = window.__game;
    const route = g.MAPS.find((m) => m.id === 'farmland').routes[0];
    g.loadMap(g.MAPS.find((m) => m.id === 'farmland'), route.id);
  });
  await page.waitForFunction(() => window.__game.map && window.__game.state.x < -400, null, { timeout: 60_000 });
  await page.evaluate(() => { for (let i = 0; i < 120; i++) window.__game.update(1 / 60); });
  const ok = await page.evaluate(() => {
    const g = window.__game, s = g.state;
    // The chassis must be finite and sitting near the ground it is supposed to rest on.
    return Number.isFinite(s.x) && Number.isFinite(s.y) && Math.abs(s.y - g.map.heightAt(s.x, s.z)) < 3;
  });
  expect(ok).toBe(true);
  expect(errors.filter((e) => !ignorable.test(e))).toEqual([]);
});
