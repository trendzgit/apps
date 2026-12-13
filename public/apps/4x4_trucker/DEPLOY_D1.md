# Accounts, cloud saves and the road to a marketplace (Cloudflare D1)

## What this adds
- `functions/api/[[route]].js` - Pages Function for `/api/*`: register, login, logout, profile (`/me`), cloud save (`/save`).
- `migrations/0001_init.sql` - D1 tables `players`, `sessions`, `saves`.
- `outback-haul/src/game/cloudSave.js` - the 👤 button and sign-in panel, merge on sign-in, autosave ~2.5 s after every save.

Guests still play from `localStorage`. Progress made as a guest is claimed by the first account that signs in on that device.
On sign-in the save with more progress wins (cash + 500 per vehicle + 1000 per level); a stale device can never overwrite a newer cloud save (409 + `rev`).
Signing out wipes the local copy so the next player on a shared device starts clean (the progress is in the cloud).

## One-time setup
```bash
npx wrangler login
npx wrangler d1 create outback-haul           # paste the printed database_id into wrangler.toml
npx wrangler d1 migrations apply outback-haul --remote
```
Dashboard route instead: Workers & Pages > D1 > create > Console > paste `migrations/0001_init.sql`; then the Pages project > Settings > Bindings > add a D1 binding named `DB`.

## Try it locally
```bash
npx wrangler d1 migrations apply outback-haul --local
npx wrangler pages dev . --d1 DB=outback-haul     # open the printed URL and tap 👤
```
Plain `npm run dev` in `outback-haul/` has no `/api`, so the game stays guest-only there.

## Deploy
Git integration (framework preset None, empty build command, output directory = repo root) or `npx wrangler pages deploy .`

## Security notes
- Passwords: PBKDF2-SHA256, 100k iterations (the Workers maximum), per-user salt. Sessions: random token, stored hashed, HttpOnly + SameSite=Lax cookie, 30 days.
- If sign-in fails with Error 1102 on the Workers Free plan (CPU limit), lower `ITERATIONS` in the function or move to the Paid plan.
- Add a rate-limiting rule for `/api/login` and `/api/register` (Cloudflare dashboard > Security > WAF > Rate limiting rules).
- Saves are client-authoritative for now, so a determined player can edit their cash. Fine for single-player; fix it before real money is involved (step 4).
- Before public launch: privacy policy, account deletion/export, email verification and password reset (e.g. via Resend).

## Roadmap sketch
1. **Garage (credits only):** `garage_items(player_id, vehicle_id, mods_json)`. Mods: paint, wheels, bull bar, light bar, decals, engine/suspension stages. Purchases move to the server (`POST /api/shop/buy` prices from a server-side catalogue and writes a `ledger` row).
2. **Marketplace (credits only):** `listings(id, seller_id, item_id, price, status)` plus `POST /api/market/list|buy`; escrow in one D1 batch so it is atomic; a 5-10% fee is a useful credit sink.
3. **Income, lowest risk first:** cosmetic packs and a supporter pack via Stripe Checkout (a Pages Function creates the session, a webhook grants the items); optional rewarded ads. Do not allow cash-out or real-money trading between players: that brings payments, tax and age-rule obligations.
4. **Server-authoritative jobs:** the server issues a delivery and checks time/distance before paying out.
