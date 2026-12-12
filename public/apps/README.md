# NSE RSI/ADX app: Backblaze B2 data pipeline

Daily NSE end-of-day data flows **tejhq → B2 → Cloudflare Pages Functions → your UI**. The UI is unchanged
apart from four small lines (see "UI changes").

```
 tejhq (Hugging Face / R2)          GitHub Actions, 3x per weekday               Cloudflare Pages
 published 19:00-22:00 IST   --->   1. sync_tejhq_sha_dedup.py  (raw Parquet)     /api/nse/history/:symbol  --> index.html
                                    2. build_serving.py         (JSON per symbol) /api/nse/symbols
                                              |                                   /api/nse/status
                                              v                                   /api/nse/health
                                     Backblaze B2 bucket (private)  <--- signed reads (read-only key)
```

## What is in this folder, and where it goes

Copy the contents into your project root. Cloudflare routes come from the file paths, so keep them exactly.

| Path | Notes |
|---|---|
| `index.html` | your UI with four one-line edits (see "UI changes") |
| `functions/api/nse/history/[symbol].js`, `symbols.js`, `health.js` | **replace** your current files of the same names |
| `functions/api/nse/status.js` | new: feeds the UI's freshness indicator |
| `functions/_lib/b2.js`, `freshness.js` | new: zero-dependency B2 client (SigV4 via WebCrypto) and the freshness logic |
| `pipeline/sync_tejhq_sha_dedup.py` | your mirror script, hardened for CI |
| `pipeline/build_serving.py`, `requirements.txt` | new: builds the per-symbol JSON the app reads |
| `.github/workflows/daily-sync.yml` | the daily schedule |
| `tests/` | optional, see "Tests" |

## Bucket layout

| Key | What it is |
|---|---|
| `_manifest.json` | mirror manifest: upstream ETag + SHA-256 of every file (same format as before) |
| `nse/year=YYYY/nse_YYYY.parquet`, `bse/...` | raw bhavcopy, unadjusted |
| `prices_adjusted/nse_YYYY.parquet` | raw OHLC plus `adj_factor_cumulative` and `adj_close` |
| `actions/`, `symbol_history/`, `universe/` (and `metrics/` with `--with-metrics`) | the other tejhq tables |
| `serve/v1/ohlc/<SYMBOL>.json` | **what the app reads**: one back-adjusted history per symbol, in the exact payload the UI expects |
| `serve/v1/symbols.json` | picker list: official Nifty 200 when NSE allows the download, else the 200 most liquid stocks |
| `serve/v1/meta.json` | last bar date, build time, last check time, fingerprint of the inputs |
| `serve/v1/_manifest.json` | SHA-256 per serving object, so unchanged files are not uploaded again |

Raw keys match upstream, so DuckDB can query them directly (see "Using the data for other things").

## One-time setup

**1. Backblaze B2**
- Keep the bucket **private**. The browser never talks to B2, so no CORS or public access is needed.
- Bucket settings, Lifecycle Settings: **Keep only the last version of the file**. Without it every re-upload
  (the current-year Parquet files, the symbol JSONs) keeps its old versions and storage grows.
- Create two application keys restricted to this bucket:
  `pipeline` (Read and Write, used by GitHub Actions) and `web` (**Read Only**, used by Cloudflare).
- Note the endpoint shown on the bucket, for example `https://s3.us-west-004.backblazeb2.com`.

**2. GitHub** (a **private** repo is recommended, see "Gotchas")
- Settings, Secrets and variables, Actions: add `B2_KEY_ID`, `B2_APP_KEY` (the `pipeline` key), `B2_BUCKET`, `B2_ENDPOINT`.
- Actions, *Daily NSE data sync*, Run workflow. The first run takes several minutes: it re-checks every file and builds every symbol file.
  The existing `_manifest.json` is reused; see "Switching from the old script".

**3. Cloudflare Pages** (Settings, Variables and Secrets, Production and Preview), then redeploy:

| Name | Type | Value |
|---|---|---|
| `B2_ENDPOINT` | text | `https://s3.<region>.backblazeb2.com` |
| `B2_BUCKET` | text | bucket name |
| `B2_KEY_ID` | secret | `web` key ID (Read Only) |
| `B2_APP_KEY` | secret | `web` key |
| `DATA_SOURCE` | text, optional | `auto` (default: B2, Yahoo only as fallback), `b2` (B2 only), `yahoo` (old behaviour) |
| `NSE_HOLIDAYS` | text, optional | weekday market holidays as `YYYY-MM-DD,YYYY-MM-DD` (for example `2027-01-26`); avoids a false "stale" notice |
| `B2_PREFIX`, `B2_REGION` | text, optional | only if you changed `SERVE_PREFIX` or use a non-standard endpoint host |

**4. Verify**
```bash
curl "https://YOUR-SITE/api/nse/health?deep=1"      # b2.ok true, last_bar_date
curl -i "https://YOUR-SITE/api/nse/history/TCS"     # x-data-source: b2
curl "https://YOUR-SITE/api/nse/history/M%26M"      # symbols with & work
curl "https://YOUR-SITE/api/nse/status"             # is_current, last_bar_date, lag_sessions
```
Once you are happy, set `DATA_SOURCE=b2` so a B2 problem is visible instead of silently served from Yahoo.
Rolling back is just `DATA_SOURCE=yahoo` (no redeploy of code, only of variables).

## Daily operation

| UTC cron | IST | Purpose |
|---|---|---|
| `17 15 * * 1-5` | 20:47 | early attempt (tejhq usually has the day by then) |
| `43 16 * * 1-5` | 22:13 | main run, after tejhq's own 21:30 retry |
| `23 2 * * 2-6` | 07:53 | catch-up if the evening runs were early or failed |

A run with nothing new should take a minute or two: the mirror sends HEADs and downloads nothing, and the serving
build sees an unchanged fingerprint and only refreshes `checked_at`. When tejhq's file for the current year
changes, the mirror uploads it and the build regenerates the symbol files (about 100 bytes per bar, so a few
hundred MB for all active symbols, uploaded in parallel).

- **Failure behaviour:** the mirror continues past a bad file, exits non-zero at the end, and the build step is
  skipped, so serving files are never built from a half-updated set of adjusted-price files. GitHub notifies the
  person who last edited the workflow when a scheduled run fails (if their notification settings allow it).
- **Safety guards:** the build refuses (before uploading anything) to publish if the last bar date moves
  backwards or the symbol count drops by more than 20%. `--force` overrides.
- **Freshness in the UI:** `/api/nse/status` compares `last_bar_date` with the latest session expected from
  22:30 IST. A gap that matches tejhq's own latest date (a market holiday) of up to two sessions is still "current".

Useful flags: `sync_tejhq_sha_dedup.py --dry-run | --force | --exchanges nse | --with-metrics | --src URL`,
`build_serving.py --dry-run | --force | --only TCS,INFY | --scope all | --active-days N | --nifty-csv FILE`.

## Data semantics (worth knowing before you trust a signal)

- Prices are raw OHLC multiplied by tejhq's `adj_factor_cumulative`: adjusted for splits, bonuses **and dividends**
  (the same total-return style as the Yahoo `adjclose` logic it replaces). Demergers, rights issues, buybacks and
  mergers are not adjusted, so a demerger date can show a gap in RSI/ADX.
- `volume` is the raw traded volume, not adjusted for splits.
- Series EQ, BE and BZ only, one row per symbol per day (EQ wins). History starts in 2010.
- A renamed company keeps one history: symbols are stitched through the ISIN, so `ETERNAL` includes its `ZOMATO` years.
- "Active" means a bar within the last 15 days of the newest date. Delisted symbols are skipped (`--scope all` adds them).
- Symbols that are not in the B2 set (for example a manual entry) still work in `auto` mode through the Yahoo fallback.

## Using the data for other things

The raw layer is plain Parquet with upstream's key layout. Generic DuckDB httpfs settings for an S3-compatible store (adjust endpoint and region):
```sql
INSTALL httpfs; LOAD httpfs;
SET s3_endpoint='s3.us-west-004.backblazeb2.com';  SET s3_region='us-west-004';
SET s3_url_style='path';  SET s3_access_key_id='...';  SET s3_secret_access_key='...';
SELECT date, symbol, close * adj_factor_cumulative AS adj_close
FROM read_parquet('s3://YOUR-BUCKET/prices_adjusted/nse_*.parquet') WHERE symbol = 'TCS' ORDER BY date;
```
For new app features add another builder next to `build_serving.py` that writes under a new prefix (for example
`serve/v1/screener/latest.json` from `metrics/nse_latest.parquet`) and read it with `b2GetJson()` from `functions/_lib/b2.js`.

## UI changes (index.html)

Four single-line edits, everything else untouched: the `legacy` source now asks `/api/nse/status` (falling back
to the old stub if the route is missing), a stale dataset shows "Dataset ends YYYY-MM-DD" and the existing
notice, "Refresh data" re-checks freshness first, and the footer text no longer says Yahoo.

## Switching from the old script

- The manifest format is unchanged. HEAD requests now read `X-Linked-ETag` instead of following Hugging Face's
  redirect, so the **first run re-downloads every file once**; SHA-256 then proves they are identical and nothing
  is re-uploaded (no new B2 versions).
- `--src https://data.tejhq.dev` (or `TEJ_SRC`) switches to the R2 mirror, if its keys match the Hugging Face layout.

## Gotchas

- **Fixed along the way:** the original history function returned HTTP 400 for every symbol containing `&`
  (`M&M`, `M&MFIN`, ...) because Pages leaves route params percent-encoded and the UI sends `M%26M`.
- GitHub **disables scheduled workflows in public repos after 60 days without repository activity**, and cron can
  start late at busy times. A private repo avoids the first problem; the three daily runs cover the second.
- NSE sometimes blocks datacenter IPs. If the Nifty 200 download fails, the build keeps the last official list, or
  falls back to the 200 most liquid stocks. Commit `pipeline/nifty200.csv` (from NSE's site, refreshed after the
  March/September reconstitution) to pin the official list.
- tejhq data is "free for personal and research use". Serving it from a public web app may count as redistribution;
  check the NSE and BSE terms before you open the app up.
- Edge caching uses the Cache API (15 minutes). Where the runtime does not support it the app simply reads B2 each time.

## Tests

```bash
# Functions: SigV4 identical to botocore, failover logic, cache, freshness.
# Needs Node 20.19+/22.7+ (or add {"type":"module"} to package.json) and python3 with boto3.
node --test tests/sigv4.test.mjs tests/functions.test.mjs

# Whole pipeline against a fake tejhq and a fake S3, plus a contract check of the Functions against its output.
pip install boto3 pyarrow duckdb "moto[server]" flask
python tests/test_pipeline.py
```

Add `.dev.vars` (local Cloudflare secrets) and `node_modules/` to your `.gitignore`.
