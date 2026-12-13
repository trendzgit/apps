# Next phases — Garage, upgrades, marketplace and small online revenue

The safest route is to build the garage first, then a very small curated marketplace. Avoid starting with public user listings or real-money purchases: that brings moderation, fraud, support and payment complexity before the game has proven repeat players.

## Phase 10 — Garage and vehicle upgrades (first priority)

**Player experience**
- Add a garage screen showing owned vehicles as rotatable previews, with name, class, basic specs and current setup.
- Allow players to select a vehicle, rename it, choose paint, apply decals and save a preset.
- Introduce clearly grouped upgrade slots: tyres, suspension, engine, gearbox/low-range, recovery gear, lighting and storage.
- Show before/after values and a short test-drive button before spending credits.
- Keep upgrades optional and preserve the stock setup as a one-click reset.

**Data model to prepare now**

```js
save.garage = {
  selectedVehicleId: 'seltos-style-suv',
  vehicles: {
    'seltos-style-suv': {
      nickname: '',
      paint: '#b3131f',
      decalId: 'outback-haul',
      upgrades: { tyres: 'stock', suspension: 'stock', engine: 'stock', recovery: 'stock' },
      presets: []
    }
  }
};
```

Keep catalogue definitions separate from applied vehicle state. Each upgrade should declare its cost, compatible vehicle classes, stat deltas, visual asset and version. Apply the same data model to player-owned vehicles and preview vehicles, instead of hard-coding every garage option into the physics code.

**Suggested progression**
- Earned credits unlock practical, balanced upgrades and basic cosmetic choices.
- Cosmetic changes should be visible on the vehicle itself: paint, decals, wheels, roof accessories, lights and cargo styling.
- Performance changes should have trade-offs (for example, more suspension travel can change road handling) rather than unlimited stat boosts.

## Phase 11 — Curated marketplace MVP

Start with a developer-curated catalogue, not an open player-to-player marketplace:

1. Vehicle skins, paint finishes and decal packs.
2. Wheel and tyre visual packs.
3. Roof racks, bull bars, lights, recovery gear and cargo accessories.
4. A small number of themed vehicle packs once the base garage works.

Keep the first marketplace cosmetic-only. It is easier to balance, avoids pay-to-win complaints and allows the base game to stay fully playable without purchases.

**Backend separation**
- Cloudflare Worker: authenticated API, catalogue delivery, checkout session creation and entitlement verification.
- Cloudflare D1: player accounts, ownership/entitlements, order references, catalogue metadata and moderation state.
- Backblaze B2 or Cloudflare R2: versioned preview images and downloadable cosmetic assets. Keep asset manifests and file hashes in D1.
- Keep the current local save for offline play, but treat server-side entitlements as authoritative for anything purchased with real money.
- Never trust a browser-provided price, purchase flag, cash balance or entitlement. Validate purchases server-side and make grants idempotent.

## Phase 12 — Monetization without turning the game into a business overhead

A sensible order to test small revenue streams:

- **Supporter pack:** a low-priced optional bundle of cosmetics and a supporter badge. This is the simplest first experiment once checkout and entitlement checks exist.
- **Cosmetic mini-packs:** themed paint/decal/wheel combinations, sold individually rather than forcing subscriptions.
- **Creator packs later:** only after a moderation and licensing process exists for submitted assets.
- **Ads only after traffic exists:** keep them outside driving controls and never block a delivery or force a video to continue playing.

Do not sell competitive performance advantages. Do not add a subscription until there is recurring value that players request. There is no predictable income guarantee; first validate that players return, finish jobs and use the garage.

## Practical release gates

- Garage is reliable and save/load works across refreshes.
- At least a few cosmetic items are worth showing off, and all items have clear screenshots and descriptions.
- Checkout, refunds, entitlement reconciliation and support workflow are tested before money is accepted.
- Privacy notice, terms, asset ownership/licensing and age-appropriate purchase UX are reviewed before public launch.
- Measure active players, returning players, completed deliveries, garage usage and conversion before expanding the catalogue.

## Current boundary

Phase 9 implements local profiles and portable saves only. It does **not** yet implement accounts, cloud sync, a garage UI, online listings, checkout or real-money purchases. Those are deliberately separate phases so the current static Cloudflare Pages game remains simple and free to host while its core loop is tested.
