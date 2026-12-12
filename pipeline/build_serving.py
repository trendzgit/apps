#!/usr/bin/env python3
"""Build the app-facing "serving layer" in B2 from the mirrored tejhq Parquet files.

The Cloudflare Functions never read Parquet. They fetch one small JSON object per symbol:

    serve/v1/ohlc/<SYMBOL>.json   full back-adjusted daily history, in the exact payload the UI expects
    serve/v1/symbols.json         constituent list for the symbol picker
    serve/v1/meta.json            freshness info (last bar date, build time, inputs fingerprint)
    serve/v1/_manifest.json       SHA-256 of every ohlc object (so unchanged files are not re-uploaded)

How it works
  1. Reads _manifest.json (written by sync_tejhq_sha_dedup.py) and fingerprints the Parquet inputs.
     If they match meta.json, nothing upstream changed: only checked_at is refreshed (cheap).
  2. Otherwise downloads prices_adjusted/nse_<year>.parquet, loads them into DuckDB and
       - multiplies raw OHLC by adj_factor_cumulative (adj_close = close * factor, per the dataset card)
       - keeps series EQ/BE/BZ and one row per symbol and day (EQ preferred)
       - stitches renamed symbols together via ISIN, so ETERNAL carries its ZOMATO history
       - keeps symbols that traded recently (--scope active, default) or everything (--scope all)
  3. Uploads only the symbol files whose content changed, then symbols.json, then meta.json LAST,
     so the freshness indicator only flips once the data is in place.

Safety guards (override with --force): refuses to publish when the symbol count drops by more than
20% or the last bar date moves backwards compared with the previous build.

Env:  B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT   (a read+write key for the bucket)
      SERVE_PREFIX     default serve/v1 (must match B2_PREFIX of the Pages project)
      TEJ_STATUS_URL   default https://api.tejhq.dev/v1/status (best effort, may be unreachable)
Deps: pip install boto3 pyarrow duckdb
Run:  python pipeline/build_serving.py [--dry-run] [--force] [--only TCS,INFY]
"""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import math
import os
import re
import sys
import tempfile
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("AWS_REQUEST_CHECKSUM_CALCULATION", "when_required")
os.environ.setdefault("AWS_RESPONSE_CHECKSUM_VALIDATION", "when_required")

import boto3  # noqa: E402
import duckdb  # noqa: E402
from botocore.config import Config  # noqa: E402

BUILD_VERSION = 1  # bump when the output format changes: it is part of the inputs fingerprint
MIRROR_MANIFEST_KEY = "_manifest.json"
SOURCE_LABEL = "TejHQ indian-markets (NSE bhavcopy, back-adjusted) via Backblaze B2"
SYMBOL_RE = re.compile(r"^[A-Z0-9&._-]{1,30}$")
ADJUSTED_KEY_RE = re.compile(r"^prices_adjusted/nse_(\d{4})\.parquet$")
UNIVERSE_KEY = "universe/nse_liquid.parquet"
NIFTY200_URLS = [
    u.strip() for u in os.environ.get(
        "NIFTY_CSV_URLS",  # comma separated; override to pin a mirror of the list
        "https://nsearchives.nseindia.com/content/indices/ind_nifty200list.csv,"
        "https://www.niftyindices.com/IndexConstituent/ind_nifty200list.csv",
    ).split(",") if u.strip()
]
UA = {"User-Agent": "Mozilla/5.0 (compatible; NSE-RSI-ADX-Web/1.0)", "Accept": "text/csv,application/json,*/*"}


def b2_region(endpoint: str) -> str | None:
    """B2 verifies the SigV4 region against the endpoint (s3.us-west-004.backblazeb2.com -> us-west-004)."""
    if os.environ.get("B2_REGION"):
        return os.environ["B2_REGION"]
    match = re.match(r"https?://s3\.([a-z0-9-]+)\.backblazeb2\.com", endpoint)
    return match.group(1) if match else None


# ------------------------------------------------------------------ B2 helpers


def make_s3():
    return boto3.client(
        "s3",
        endpoint_url=os.environ["B2_ENDPOINT"],
        region_name=b2_region(os.environ["B2_ENDPOINT"]),
        aws_access_key_id=os.environ["B2_KEY_ID"],
        aws_secret_access_key=os.environ["B2_APP_KEY"],
        config=Config(retries={"max_attempts": 8, "mode": "standard"}, max_pool_connections=64),
    )


def get_json(s3, bucket: str, key: str, default=None):
    try:
        return json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
    except s3.exceptions.NoSuchKey:
        return default


def put_json(s3, bucket: str, key: str, data) -> None:
    body = json.dumps(data, separators=(",", ":"), sort_keys=True).encode("utf-8")
    s3.put_object(Bucket=bucket, Key=key, Body=body, ContentType="application/json; charset=utf-8")


def step_summary(text: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")


def fingerprint(mirror: dict, scope: str, active_days: int) -> tuple[str, list[str]]:
    """Hash of everything the build depends on: Parquet content, code version and options."""
    keys = sorted(k for k in mirror if ADJUSTED_KEY_RE.match(k) or k == UNIVERSE_KEY)
    digest = hashlib.sha256(f"build-v{BUILD_VERSION}|{scope}|{active_days}\n".encode())
    for key in keys:
        digest.update(f"{key}:{mirror[key].get('sha256', '')}\n".encode())
    return digest.hexdigest(), keys


# ------------------------------------------------------------ upstream / lists


def upstream_trading_date() -> str | None:
    """Newest session tejhq says it has published (best effort; None when unavailable)."""
    url = os.environ.get("TEJ_STATUS_URL", "https://api.tejhq.dev/v1/status")
    try:
        request = urllib.request.Request(url, headers={**UA, "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=20) as response:
            data = json.load(response)
    except Exception as exc:  # noqa: BLE001
        print(f"note: tejhq status unavailable ({exc!r}); continuing without it")
        return None

    def walk(node):
        if isinstance(node, dict):
            for key in ("trading_date", "latest_trading_date", "last_trading_date"):
                value = node.get(key)
                if isinstance(value, str) and re.match(r"^\d{4}-\d{2}-\d{2}", value):
                    return value[:10]
            for value in node.values():
                found = walk(value)
                if found:
                    return found
        elif isinstance(node, list):
            for value in node:
                found = walk(value)
                if found:
                    return found
        return None

    return walk(data)


def parse_symbols_csv(text: str) -> list[str]:
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")))
    rows = list(reader)
    if len(rows) < 2:
        return []
    header = [c.strip().lower() for c in rows[0]]
    if "symbol" not in header:
        return []
    index = header.index("symbol")
    symbols = {row[index].strip().upper() for row in rows[1:] if len(row) > index}
    return sorted(s for s in symbols if SYMBOL_RE.match(s))


def fetch_nifty200(local_csv: Path | None) -> tuple[list[str], str] | None:
    """Official Nifty 200 constituents. NSE sometimes blocks cloud IPs, so a CSV committed to the
    repo (pipeline/nifty200.csv, refreshed when the index is reconstituted) is the second choice."""
    for url in NIFTY200_URLS:
        try:
            request = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(request, timeout=30) as response:
                symbols = parse_symbols_csv(response.read().decode("utf-8-sig", errors="replace"))
            if len(symbols) >= 150:
                return symbols, f"NSE Nifty 200 constituents ({url.split('/')[2]})"
            print(f"note: {url} gave only {len(symbols)} symbols")
        except Exception as exc:  # noqa: BLE001
            print(f"note: could not download {url}: {exc!r}")
    if local_csv and local_csv.is_file():
        symbols = parse_symbols_csv(local_csv.read_text(encoding="utf-8-sig"))
        if len(symbols) >= 150:
            return symbols, f"NSE Nifty 200 constituents (CSV committed to the repo: {local_csv.name})"
    return None


# --------------------------------------------------------------- DuckDB build


def sql_list(paths: list[str]) -> str:
    return "[" + ", ".join("'" + p.replace("'", "''") + "'" for p in paths) + "]"


def load_bars(con, adjusted_files: list[str]) -> None:
    """Create TEMP TABLE bars(sym, d, o, h, l, c, v): back-adjusted, stitched, one row per day."""
    con.execute(f"""
        CREATE TEMP TABLE raw AS
        SELECT CAST("date" AS DATE) AS d,
               upper(trim(symbol)) AS symbol,
               nullif(trim(isin), '') AS isin,
               upper(trim(series)) AS series,
               "open", high, low, "close", volume,
               CASE WHEN adj_factor_cumulative > 0 AND isfinite(adj_factor_cumulative) THEN adj_factor_cumulative
                    WHEN adj_close > 0 AND "close" > 0 AND isfinite(adj_close) THEN adj_close / "close"
                    ELSE 1.0 END AS f
        FROM read_parquet({sql_list(adjusted_files)}, union_by_name = true)
        WHERE upper(trim(series)) IN ('EQ', 'BE', 'BZ')
          AND isfinite("close") AND "close" > 0
          AND isfinite(high) AND high > 0
          AND isfinite(low) AND low > 0
    """)
    # Latest symbol per ISIN: a renamed company (ZOMATO -> ETERNAL) keeps one continuous history.
    con.execute("""
        CREATE TEMP TABLE canon AS
        SELECT isin, arg_max(symbol, d) AS sym FROM raw WHERE isin IS NOT NULL GROUP BY isin
    """)
    con.execute("""
        CREATE TEMP TABLE bars AS
        SELECT sym, d, o, h, l, c, v FROM (
            SELECT COALESCE(canon.sym, raw.symbol) AS sym,
                   raw.d AS d,
                   raw."open" * raw.f AS o,
                   raw.high * raw.f AS h,
                   raw.low * raw.f AS l,
                   raw."close" * raw.f AS c,
                   raw.volume AS v,
                   row_number() OVER (
                       PARTITION BY COALESCE(canon.sym, raw.symbol), raw.d
                       ORDER BY CASE raw.series WHEN 'EQ' THEN 0 WHEN 'BE' THEN 1 ELSE 2 END,
                                raw.volume DESC NULLS LAST
                   ) AS rn
            FROM raw LEFT JOIN canon ON raw.isin = canon.isin
        )
        WHERE rn = 1 AND regexp_matches(sym, '^[A-Z0-9&._-]{1,30}$')
    """)
    con.execute("DROP TABLE raw")


def liquid_symbols(con, universe_file: str | None, limit: int = 200) -> list[str]:
    if not universe_file:
        return []
    rows = con.execute(f"""
        SELECT COALESCE(canon.sym, u.symbol) AS sym
        FROM read_parquet({sql_list([universe_file])}) u
        LEFT JOIN canon ON u.isin = canon.isin
        WHERE u.rebalance_date = (SELECT max(rebalance_date) FROM read_parquet({sql_list([universe_file])}))
          AND u."rank" <= {int(limit)}
        ORDER BY u."rank"
    """).fetchall()
    return sorted({r[0] for r in rows if r[0] and SYMBOL_RE.match(r[0])})


def record_batches(con, sql: str, rows_per_batch: int):
    result = con.execute(sql)
    for name in ("fetch_record_batch", "to_arrow_reader", "fetch_arrow_reader"):
        method = getattr(result, name, None)
        if method:
            return method(rows_per_batch)
    raise RuntimeError("this duckdb version has no Arrow record-batch reader")


def _num(value: float) -> str:
    return format(value, ".8g")  # 8 significant digits: exact enough for any NSE price


def row_json(d: str, o, h: float, l: float, c: float, v) -> str | None:
    if not all(isinstance(x, float) and math.isfinite(x) and x > 0 for x in (h, l, c)):
        return None
    open_text = _num(o) if isinstance(o, float) and math.isfinite(o) and o > 0 else "null"
    volume_text = str(int(v)) if isinstance(v, (int, float)) and math.isfinite(v) else "null"
    return (
        f'{{"date":"{d}","open":{open_text},"high":{_num(h)},"low":{_num(l)},'
        f'"close":{_num(c)},"volume":{volume_text}}}'
    )


def scope_clause(scope: str, active_days: int, only: set[str] | None) -> str:
    where = []
    if scope == "active":
        where.append(
            f"sym IN (SELECT sym FROM bars GROUP BY sym HAVING max(d) >= (SELECT max(d) FROM bars) - {int(active_days)})"
        )
    if only:
        where.append("sym IN (" + ", ".join("'" + s.replace("'", "''") + "'" for s in sorted(only)) + ")")
    return ("WHERE " + " AND ".join(where)) if where else ""


def count_symbols(con, scope: str, active_days: int, only: set[str] | None) -> int:
    clause = scope_clause(scope, active_days, only)
    return con.execute(f"SELECT count(DISTINCT sym) FROM bars {clause}").fetchone()[0]


def iter_symbol_payloads(con, scope: str, active_days: int, only: set[str] | None):
    """Yield (symbol, payload_bytes, bar_count, last_date) for every symbol in scope."""
    clause = scope_clause(scope, active_days, only)
    sql = f"SELECT sym, CAST(d AS VARCHAR), o, h, l, c, v FROM bars {clause} ORDER BY sym, d"

    current, rows, last = None, [], None

    def finish():
        if current is None or not rows:
            return None
        head = (
            f'{{"symbol":{json.dumps(current)},"exchange":"NSE","currency":"INR","adjusted":true,'
            f'"source":{json.dumps(SOURCE_LABEL)},"asOf":"{last}","bars":{len(rows)},"data":['
        )
        return current, (head + ",".join(rows) + "]}").encode("utf-8"), len(rows), last

    for batch in record_batches(con, sql, 200_000):
        columns = [batch.column(i).to_pylist() for i in range(batch.num_columns)]
        for sym, d, o, h, l, c, v in zip(*columns):
            if sym != current:
                out = finish()
                if out:
                    yield out
                current, rows = sym, []
            text = row_json(d, o, h, l, c, v)
            if text:
                rows.append(text)
                last = d
    out = finish()
    if out:
        yield out


class Uploader:
    """Bounded parallel PUTs: memory stays flat no matter how many symbols there are."""

    def __init__(self, s3, bucket: str, workers: int):
        self.s3, self.bucket = s3, bucket
        self.pool = ThreadPoolExecutor(max_workers=workers)
        self.slots = threading.BoundedSemaphore(workers * 3)
        self.lock = threading.Lock()
        self.ok: dict[str, str] = {}
        self.failed: dict[str, str] = {}

    def submit(self, symbol: str, key: str, body: bytes, sha: str) -> None:
        self.slots.acquire()

        def work():
            try:
                self.s3.put_object(
                    Bucket=self.bucket, Key=key, Body=body, ContentType="application/json; charset=utf-8"
                )
                with self.lock:
                    self.ok[symbol] = sha
            except Exception as exc:  # noqa: BLE001
                with self.lock:
                    self.failed[symbol] = repr(exc)
            finally:
                self.slots.release()

        self.pool.submit(work)

    def finish(self) -> None:
        self.pool.shutdown(wait=True)


# ------------------------------------------------------------------------ main


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="build in memory, upload nothing")
    parser.add_argument("--force", action="store_true", help="rebuild even if inputs are unchanged; bypass safety guards")
    parser.add_argument("--scope", choices=["active", "all"], default="active",
                        help="active = symbols with a bar in the last --active-days (default); all = also delisted")
    parser.add_argument("--active-days", type=int, default=15)
    parser.add_argument("--only", default="", help="comma separated symbols (testing): skips symbols.json and meta.json")
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--nifty-csv", default=str(Path(__file__).with_name("nifty200.csv")),
                        help="fallback Nifty 200 CSV if NSE blocks the download")
    args = parser.parse_args()

    only = {s.strip().upper() for s in args.only.split(",") if s.strip()} or None
    bucket = os.environ["B2_BUCKET"]
    prefix = os.environ.get("SERVE_PREFIX", "serve/v1").strip("/")
    s3 = make_s3()
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")

    mirror = get_json(s3, bucket, MIRROR_MANIFEST_KEY, {})
    fp, input_keys = fingerprint(mirror, args.scope, args.active_days)
    adjusted_keys = [k for k in input_keys if ADJUSTED_KEY_RE.match(k)]
    if not adjusted_keys:
        sys.exit("No prices_adjusted/nse_<year>.parquet in the mirror manifest. Run sync_tejhq_sha_dedup.py first.")

    meta_key = f"{prefix}/meta.json"
    old_meta = get_json(s3, bucket, meta_key)
    upstream_date = upstream_trading_date()

    if old_meta and old_meta.get("inputs_fingerprint") == fp and not args.force and not only:
        print(f"serving layer is up to date (last bar {old_meta.get('last_bar_date')}); inputs unchanged")
        if not args.dry_run:
            old_meta["checked_at"] = now
            if upstream_date:
                old_meta["upstream_trading_date"] = upstream_date
            put_json(s3, bucket, meta_key, old_meta)
        step_summary(f"### Serving layer\n\nUp to date, last bar **{old_meta.get('last_bar_date')}** (inputs unchanged).\n")
        return

    with tempfile.TemporaryDirectory() as tmp:
        wanted = adjusted_keys + ([UNIVERSE_KEY] if UNIVERSE_KEY in mirror else [])
        local: dict[str, str] = {}

        def fetch(key: str) -> None:
            path = os.path.join(tmp, key.replace("/", "__"))
            s3.download_file(bucket, key, path)
            local[key] = path

        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(fetch, wanted))  # list() re-raises any download error
        print(f"downloaded {len(wanted)} Parquet files")

        con = duckdb.connect()
        load_bars(con, [local[k] for k in adjusted_keys])
        last_date = con.execute("SELECT CAST(max(d) AS VARCHAR) FROM bars").fetchone()[0]
        if not last_date:
            sys.exit("No usable rows after filtering; refusing to publish an empty dataset.")

        manifest_key = f"{prefix}/_manifest.json"
        served = (get_json(s3, bucket, manifest_key, {}) or {}).get("symbols", {})
        uploader = Uploader(s3, bucket, args.workers)
        stats = {"symbols": 0, "bars": 0, "changed": 0, "skipped": 0}
        seen: set[str] = set()

        # Guards against publishing something obviously broken (partial upstream publish, bad filter).
        # They run BEFORE the first upload so a bad build never touches the live files.
        if old_meta and not args.force and not only:
            if last_date < (old_meta.get("last_bar_date") or ""):
                sys.exit(f"Refusing to publish: last bar {last_date} is older than the published {old_meta['last_bar_date']}. Use --force.")
            expected = count_symbols(con, args.scope, args.active_days, only)
            previous_count = old_meta.get("symbol_count") or 0
            if previous_count and expected < 0.8 * previous_count:
                sys.exit(f"Refusing to publish: {expected} symbols vs {previous_count} previously (>20% drop). Use --force.")

        for symbol, payload, bars, _last in iter_symbol_payloads(con, args.scope, args.active_days, only):
            stats["symbols"] += 1
            stats["bars"] += bars
            seen.add(symbol)
            sha = hashlib.sha256(payload).hexdigest()
            if served.get(symbol) == sha and not args.force:
                stats["skipped"] += 1
                continue
            stats["changed"] += 1
            if not args.dry_run:
                uploader.submit(symbol, f"{prefix}/ohlc/{symbol}.json", payload, sha)
        uploader.finish()

        # --------------------------------------------------- symbols list (picker)
        symbols_doc = None
        if not only:
            available = seen
            found = fetch_nifty200(Path(args.nifty_csv))
            previous = get_json(s3, bucket, f"{prefix}/symbols.json")
            if found:
                symbols, label = found
                symbols_doc = {"symbols": symbols, "official": True, "source": f"{label}, synced {now[:10]}", "fetched_at": now}
            elif previous and previous.get("official"):
                symbols_doc = dict(previous)
                symbols_doc["warning"] = (
                    f"NSE's Nifty 200 list could not be refreshed on {now[:10]}; this is the last official list "
                    f"({previous.get('fetched_at', 'date unknown')[:10]})."
                )
            else:
                liquid = liquid_symbols(con, local.get(UNIVERSE_KEY))
                if liquid:
                    symbols_doc = {
                        "symbols": liquid, "official": False, "fetched_at": now,
                        "source": "200 most liquid NSE stocks (TejHQ universe)",
                        "warning": (
                            "NSE's official Nifty 200 list could not be downloaded, so this is the 200 most liquid NSE "
                            "stocks instead. Commit pipeline/nifty200.csv to the repo to pin the official list."
                        ),
                    }
            if symbols_doc:
                symbols_doc.setdefault("fetched_at", now)
                symbols_doc["missing_from_dataset"] = sorted(set(symbols_doc["symbols"]) - available)
                symbols_doc["count"] = len(symbols_doc["symbols"])

    # ----------------------------------------------------------------- publish
    print(
        f"built {stats['symbols']} symbols / {stats['bars']:,} bars (last bar {last_date}); "
        f"{stats['changed']} changed, {stats['skipped']} unchanged"
    )
    if args.dry_run:
        print("dry-run: nothing uploaded")
        return

    served.update(uploader.ok)
    put_json(s3, bucket, manifest_key, {"version": BUILD_VERSION, "symbols": served})
    if uploader.failed:
        sample = list(uploader.failed.items())[:5]
        step_summary(f"### Serving layer\n\n**{len(uploader.failed)} uploads failed**, meta.json NOT updated: `{sample}`\n")
        sys.exit(f"{len(uploader.failed)} uploads failed (first: {sample}); meta.json left untouched so the next run retries.")

    if only:
        print("--only given: symbols.json and meta.json not touched")
        return

    if symbols_doc:
        put_json(s3, bucket, f"{prefix}/symbols.json", symbols_doc)
        missing = symbols_doc["missing_from_dataset"]
        print(f"symbols.json: {symbols_doc['count']} symbols ({'official' if symbols_doc['official'] else 'fallback'}); "
              f"{len(missing)} not in the dataset{': ' + ', '.join(missing[:12]) if missing else ''}")

    put_json(s3, bucket, meta_key, {
        "schema": 1,
        "built_at": now,
        "checked_at": now,
        "last_bar_date": last_date,
        "symbol_count": stats["symbols"],
        "bar_count": stats["bars"],
        "source": SOURCE_LABEL,
        "adjusted": True,
        "scope": args.scope,
        "inputs_fingerprint": fp,
        "input_files": len(input_keys),
        "upstream_trading_date": upstream_date,
    })
    step_summary(
        f"### Serving layer\n\nPublished **{stats['symbols']}** symbols, last bar **{last_date}** "
        f"({stats['changed']} files uploaded, {stats['skipped']} unchanged).\n"
    )
    print("meta.json written; serving layer is live")


if __name__ == "__main__":
    main()
