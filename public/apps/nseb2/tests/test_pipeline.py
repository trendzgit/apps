"""End-to-end test of the daily pipeline, with no real network, B2 or tejhq involved.

    pip install boto3 pyarrow duckdb "moto[server]" flask
    python tests/test_pipeline.py          (or: pytest tests/test_pipeline.py)

It starts
  * a fake tejhq upstream (one half behaves like R2 with plain ETags, the other half like Hugging Face:
    HEAD answers 302 + X-Linked-ETag, and the CDN target returns a different ETag on every request)
  * a fake S3 (moto server) with versioning enabled, to prove that unchanged bytes never create a new version
then runs sync_tejhq_sha_dedup.py and build_serving.py as real subprocesses, several days in a row.
"""
import collections
import datetime as dt
import hashlib
import io
import json
import math
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import boto3
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parent.parent
SYNC = ROOT / "pipeline" / "sync_tejhq_sha_dedup.py"
BUILD = ROOT / "pipeline" / "build_serving.py"
BUCKET = "nse-test"
PREFIX = "serve/v1"
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"

SPLIT_DAY = dt.date(2025, 6, 2)      # AAA: 2-for-1 split, factor 0.5 before this day
RENAME_DAY = dt.date(2025, 9, 1)     # BBB -> CCC (same ISIN)
DELIST_AFTER = dt.date(2025, 1, 31)  # DDD stops trading
FIRST_DAY, LAST_DAY = dt.date(2024, 1, 1), dt.date(2026, 12, 9)


# ------------------------------------------------------------------ test data


def weekdays(start, end):
    day = start
    while day <= end:
        if day.weekday() < 5:
            yield day
        day += dt.timedelta(days=1)


def base_price(offset, i):
    return round(100 + 40 * offset + 10 * math.sin(i / 20) + i * 0.05, 2)


def make_rows(last_day):
    """Rows as tejhq would publish them: raw OHLC plus adj_factor_cumulative / adj_close."""
    rows = []
    for i, day in enumerate(weekdays(FIRST_DAY, last_day)):
        def add(symbol, series, isin, price, volume=1000, factor=1.0):
            rows.append(dict(
                date=day, symbol=symbol, series=series, isin=isin, name=symbol + " Ltd",
                open=round(price * 0.99, 2), high=round(price * 1.02, 2), low=round(price * 0.97, 2), close=price,
                last=price, prev_close=price, volume=volume, turnover=price * volume, trades=10 + i,
                adj_factor_cumulative=factor, adj_close=price * factor,
            ))
        # AAA: split. Raw prices are twice as high before the split; the factor brings them back.
        aaa = base_price(0, i)
        if day < SPLIT_DAY:
            add("AAA", "EQ", "INE111A01011", round(aaa * 2, 2), factor=0.5)
        else:
            add("AAA", "EQ", "INE111A01011", aaa)
        aaa_row = rows[-1]
        if i % 50 == 0:
            add("AAA", "N1", "INE111A01011", 99999.0)          # non-equity series must be ignored
        if i == 100:
            aaa_row.update(close=0.0)                          # junk row: close = 0 must be dropped
        # BBB renamed to CCC, same ISIN
        add("BBB" if day < RENAME_DAY else "CCC", "EQ", "INE222B01022", base_price(1, i))
        # M&M: contains an ampersand
        add("M&M", "EQ", "INE333C01033", base_price(2, i))
        # DDD: delisted
        if day <= DELIST_AFTER:
            add("DDD", "EQ", "INE444D01044", base_price(3, i))
        # EEE: EQ every day, plus a bogus BE row with higher volume on some days (EQ must win)
        add("EEE", "EQ", "INE555E01055", base_price(4, i), volume=500)
        if i % 10 == 0:
            add("EEE", "BE", "INE555E01055", 7777.0, volume=900000)
        # GGG: no ISIN at all (pre-2012 style rows)
        add("GGG", "EQ", None, base_price(5, i))
    return rows


SCHEMA_RAW = pa.schema([
    ("date", pa.date32()), ("symbol", pa.string()), ("series", pa.string()), ("isin", pa.string()), ("name", pa.string()),
    ("open", pa.float64()), ("high", pa.float64()), ("low", pa.float64()), ("close", pa.float64()),
    ("last", pa.float64()), ("prev_close", pa.float64()), ("volume", pa.int64()), ("turnover", pa.float64()), ("trades", pa.int64()),
])
SCHEMA_ADJ = SCHEMA_RAW.append(pa.field("adj_factor_cumulative", pa.float64())).append(pa.field("adj_close", pa.float64()))


def parquet_bytes(rows, schema):
    table = pa.Table.from_pylist([{k: r[k] for k in schema.names} for r in rows], schema=schema)
    buffer = io.BytesIO()
    pq.write_table(table, buffer)
    return buffer.getvalue()


def build_upstream_files(last_day):
    rows = make_rows(last_day)
    files = {}
    for year in sorted({r["date"].year for r in rows}):
        year_rows = [r for r in rows if r["date"].year == year]
        files[f"nse/year={year}/nse_{year}.parquet"] = parquet_bytes(year_rows, SCHEMA_RAW)
        files[f"prices_adjusted/nse_{year}.parquet"] = parquet_bytes(year_rows, SCHEMA_ADJ)
        files[f"actions/nse_{year}.parquet"] = parquet_bytes(
            [dict(exchange="NSE", symbol="AAA", isin="INE111A01011", company="AAA Ltd", ex_date=SPLIT_DAY, type="split")],
            pa.schema([("exchange", pa.string()), ("symbol", pa.string()), ("isin", pa.string()), ("company", pa.string()),
                       ("ex_date", pa.date32()), ("type", pa.string())]))
    files["symbol_history/nse.parquet"] = parquet_bytes(
        [dict(exchange="NSE", isin="INE222B01022", symbol="CCC", valid_from=RENAME_DAY, valid_to=last_day, trading_days=10)],
        pa.schema([("exchange", pa.string()), ("isin", pa.string()), ("symbol", pa.string()), ("valid_from", pa.date32()),
                   ("valid_to", pa.date32()), ("trading_days", pa.int64())]))
    universe = [
        # newest rebalance wins. BBB is the OLD symbol of CCC: the build must map it through the ISIN.
        ("2026-12-01", 1, "AAA", "INE111A01011"), ("2026-12-01", 2, "BBB", "INE222B01022"), ("2026-12-01", 3, "M&M", "INE333C01033"),
        ("2026-12-01", 4, "EEE", "INE555E01055"), ("2026-12-01", 5, "GGG", None),
        ("2026-11-02", 1, "DDD", "INE444D01044"),
    ]
    files["universe/nse_liquid.parquet"] = parquet_bytes(
        [dict(exchange="NSE", rebalance_date=dt.date.fromisoformat(d), valid_to=dt.date(2026, 12, 31), rank=r, symbol=s, isin=i,
              name=s, avg_turnover_63d=1e9) for d, r, s, i in universe],
        pa.schema([("exchange", pa.string()), ("rebalance_date", pa.date32()), ("valid_to", pa.date32()), ("rank", pa.int64()),
                   ("symbol", pa.string()), ("isin", pa.string()), ("name", pa.string()), ("avg_turnover_63d", pa.float64())]))
    return files


# ------------------------------------------------------------ fake services


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Upstream:
    """Fake tejhq. mode 'direct' behaves like R2; 'redirect' like Hugging Face (302 + X-Linked-ETag)."""

    def __init__(self):
        self.files = {}      # key -> {"data": bytes, "mode": str, "tag": str}
        self.counts = collections.Counter()
        self.trading_date = "2026-12-09"
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def _reply(self, status, headers=None, body=b""):
                self.send_response(status)
                for name, value in (headers or {}).items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            def handle_any(self):
                outer.counts[(self.command, self.path.split("/", 2)[1] if "/" in self.path else self.path)] += 1
                path = unquote(self.path)
                if path == "/v1/status":
                    return self._reply(200, {"Content-Type": "application/json"},
                                       json.dumps({"ok": True, "data": {"trading_date": outer.trading_date}}).encode())
                if path.startswith("/resolve/main/"):
                    key = path[len("/resolve/main/"):]
                    file = outer.files.get(key)
                    if not file:
                        return self._reply(404)
                    if file["mode"] == "direct":
                        return self._reply(200, {"ETag": f'"{file["tag"]}"'}, file["data"])
                    return self._reply(302, {"Location": f"/cdn/{key}", "X-Linked-ETag": f'"{file["tag"]}"', "ETag": '"gitblob"'})
                if path.startswith("/cdn/"):
                    file = outer.files.get(path[len("/cdn/"):])
                    if not file:
                        return self._reply(404)
                    return self._reply(200, {"ETag": f'"{uuid.uuid4().hex}"'}, file["data"])  # CDN ETag flaps on purpose
                return self._reply(404)

            do_GET = do_HEAD = handle_any

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def base(self):
        return f"http://127.0.0.1:{self.port}"

    def publish(self, files):
        for key, data in sorted(files.items()):
            mode = "direct" if zlib.crc32(key.encode()) % 2 == 0 else "redirect"  # stable per key
            tag = hashlib.md5(data).hexdigest() if mode == "direct" else hashlib.sha256(data).hexdigest()
            self.files[key] = {"data": data, "mode": mode, "tag": tag}

    def cdn_gets(self):
        return self.counts[("GET", "cdn")]


# ----------------------------------------------------------------- scenario


def run(script, env, *args, expect_ok=True):
    result = subprocess.run([sys.executable, str(script), *args], env=env, capture_output=True, text=True, timeout=300)
    if expect_ok and result.returncode != 0:
        raise AssertionError(f"{script.name} {args} failed ({result.returncode})\n--- stdout\n{result.stdout}\n--- stderr\n{result.stderr}")
    return result


def versions(s3, key):
    return len(s3.list_object_versions(Bucket=BUCKET, Prefix=key).get("Versions", []))


def get_json(s3, key):
    return json.loads(s3.get_object(Bucket=BUCKET, Key=key)["Body"].read())


def test_pipeline_end_to_end():
    upstream = Upstream()
    files = build_upstream_files(LAST_DAY)
    upstream.publish(files)
    n_files = len(files)

    moto_port = free_port()
    moto = subprocess.Popen([sys.executable, "-m", "moto.server", "-H", "127.0.0.1", "-p", str(moto_port)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        endpoint = f"http://127.0.0.1:{moto_port}"
        for _ in range(100):
            try:
                urllib.request.urlopen(endpoint + "/moto-api/", timeout=1)
                break
            except Exception:
                time.sleep(0.2)
        s3 = boto3.client("s3", endpoint_url=endpoint, aws_access_key_id="testing", aws_secret_access_key="testing", region_name="us-east-1")
        s3.create_bucket(Bucket=BUCKET)
        s3.put_bucket_versioning(Bucket=BUCKET, VersioningConfiguration={"Status": "Enabled"})

        env = {**os.environ, "B2_ENDPOINT": endpoint, "B2_KEY_ID": "testing", "B2_APP_KEY": "testing", "B2_BUCKET": BUCKET,
               "TEJ_SRC": f"{upstream.base}/resolve/main", "TEJ_STATUS_URL": f"{upstream.base}/v1/status",
               "NIFTY_CSV_URLS": f"{upstream.base}/nope.csv", "AWS_DEFAULT_REGION": "us-east-1"}
        sync = ["--from-year", "2024", "--exchanges", "nse"]

        # ---- 1. first sync: everything is uploaded; HEAD on the HF-style files must NOT hit the CDN
        r = run(SYNC, env, *sync)
        assert f"{n_files} file(s) uploaded" in r.stdout, r.stdout
        redirect_files = sum(1 for f in upstream.files.values() if f["mode"] == "redirect")
        assert upstream.cdn_gets() == redirect_files, "HEAD must not follow the redirect; only real downloads may touch the CDN"
        manifest = get_json(s3, "_manifest.json")
        assert len(manifest) == n_files and all(len(v["sha256"]) == 64 for v in manifest.values())
        print(f"ok 1  first sync uploaded {n_files} files; no CDN traffic during HEAD checks")

        # ---- 2. nothing changed: no downloads at all, even though the CDN ETag changes on every request
        gets_before = upstream.cdn_gets() + upstream.counts[("GET", "resolve")]
        r = run(SYNC, env, *sync)
        assert "0 file(s) uploaded" in r.stdout and f"{n_files} unchanged by ETag" in r.stdout, r.stdout
        assert upstream.cdn_gets() + upstream.counts[("GET", "resolve")] == gets_before
        print("ok 2  second sync is a pure no-op (0 downloads)")

        # ---- 3. changed ETag but identical bytes: downloaded, verified, NOT re-uploaded (no new B2 version)
        key_2026 = "prices_adjusted/nse_2026.parquet"
        v_before = versions(s3, key_2026)
        key_2025 = "prices_adjusted/nse_2025.parquet"
        upstream.files[key_2025]["tag"] = "totally-new-tag"
        r = run(SYNC, env, *sync)
        assert "same    prices_adjusted/nse_2025.parquet" in r.stdout and "0 file(s) uploaded" in r.stdout and "1 identical-content" in r.stdout, r.stdout
        assert versions(s3, key_2025) == 1
        print("ok 3  ETag flap with identical bytes -> SHA-256 dedup, no new object version")

        # ---- 4. a new trading day arrives AND one old file is corrupt: reported, exit code 1, the rest still processed
        files2 = build_upstream_files(dt.date(2026, 12, 10))  # a new trading day arrives
        upstream.publish({k: v for k, v in files2.items() if k.endswith("_2026.parquet") or "year=2026" in k})
        upstream.files["actions/nse_2024.parquet"]["data"] = b"this is not parquet"
        upstream.files["actions/nse_2024.parquet"]["tag"] = "bad"
        r = run(SYNC, env, *sync, expect_ok=False)
        assert r.returncode == 1 and "FAILED" in r.stderr and "actions/nse_2024.parquet" in r.stderr, (r.stdout, r.stderr)
        assert "2 file(s) uploaded" in r.stdout, r.stdout  # nse_2026 and prices_adjusted_2026 (the new day) still synced
        assert versions(s3, key_2026) == v_before + 1
        assert "actions/nse_2024.parquet" in get_json(s3, "_manifest.json") and get_json(s3, "_manifest.json")["actions/nse_2024.parquet"]["etag"] != '"bad"'
        print("ok 4  corrupt file fails loudly (exit 1) but the new trading day was still mirrored")

        # fix upstream again, so the mirror ends fully consistent
        upstream.files["actions/nse_2024.parquet"] = {"data": files["actions/nse_2024.parquet"], "mode": "direct", "tag": "fixed"}
        run(SYNC, env, *sync)

        # ---- 5. dry-run: reports what would happen, changes nothing
        changed = parquet_bytes([dict(exchange="NSE", symbol="AAA", isin="INE111A01011", company="AAA Ltd", ex_date=SPLIT_DAY, type="bonus")],
                                pq.read_schema(io.BytesIO(files["actions/nse_2025.parquet"])))
        upstream.publish({"actions/nse_2025.parquet": changed})
        before, v_actions = get_json(s3, "_manifest.json"), versions(s3, "actions/nse_2025.parquet")
        r = run(SYNC, env, *sync, "--dry-run")
        assert "would-upload actions/nse_2025.parquet" in r.stdout, r.stdout
        assert get_json(s3, "_manifest.json") == before and versions(s3, "actions/nse_2025.parquet") == v_actions
        run(SYNC, env, *sync)  # now for real
        assert versions(s3, "actions/nse_2025.parquet") == v_actions + 1
        print("ok 5  --dry-run leaves bucket and manifest untouched")

        # ================= serving layer =================
        # ---- 6. first build: no official list reachable -> liquid fallback; check data semantics
        r = run(BUILD, env)
        out = r.stdout
        assert "serving layer is live" in out, out
        keys = {o["Key"] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"{PREFIX}/ohlc/").get("Contents", [])}
        assert keys == {f"{PREFIX}/ohlc/{s}.json" for s in ("AAA", "CCC", "M&M", "EEE", "GGG")}, keys

        aaa = get_json(s3, f"{PREFIX}/ohlc/AAA.json")
        assert list(aaa) == ["symbol", "exchange", "currency", "adjusted", "source", "asOf", "bars", "data"], list(aaa)
        assert aaa["symbol"] == "AAA" and aaa["adjusted"] is True and aaa["currency"] == "INR" and aaa["exchange"] == "NSE"
        assert aaa["bars"] == len(aaa["data"]) and aaa["asOf"] == aaa["data"][-1]["date"] == "2026-12-10"
        dates = [r["date"] for r in aaa["data"]]
        assert dates == sorted(dates) and len(set(dates)) == len(dates), "dates must be strictly ascending"
        assert list(aaa["data"][0]) == ["date", "open", "high", "low", "close", "volume"]
        # split continuity: adjusted close just before and after the split day follows the underlying smooth curve
        by_date = {r["date"]: r for r in aaa["data"]}
        idx = {d.isoformat(): i for i, d in enumerate(weekdays(FIRST_DAY, dt.date(2026, 12, 10)))}
        for day in ("2025-05-30", "2025-06-02", "2025-06-03"):   # before / on / after the 2-for-1 split
            underlying = base_price(0, idx[day])
            row = by_date[day]
            # all four prices must sit on the underlying curve (ADX needs high/low, not just close)
            assert math.isclose(row["close"], underlying, rel_tol=1e-6), (day, row)
            assert math.isclose(row["open"], underlying * 0.99, abs_tol=0.011), (day, row)
            assert math.isclose(row["high"], underlying * 1.02, abs_tol=0.011), (day, row)
            assert math.isclose(row["low"], underlying * 0.97, abs_tol=0.011), (day, row)
            assert row["volume"] == 1000
        assert all(r["close"] < 5000 for r in aaa["data"]), "N1-series row (99999) leaked into the data"
        junk_day = [d for d, i in idx.items() if i == 100][0]
        assert junk_day not in by_date, "the close=0 junk row must be dropped"
        print("ok 6a adjusted OHLC is continuous through the split; junk and non-EQ series dropped")

        ccc = get_json(s3, f"{PREFIX}/ohlc/CCC.json")
        assert ccc["data"][0]["date"] == "2024-01-01" and ccc["bars"] == len(idx), "CCC must carry BBB's history (ISIN stitching)"
        assert f"{PREFIX}/ohlc/BBB.json" not in keys and f"{PREFIX}/ohlc/DDD.json" not in keys
        eee = get_json(s3, f"{PREFIX}/ohlc/EEE.json")
        assert len(eee["data"]) == len({r["date"] for r in eee["data"]}) and all(r["close"] < 5000 for r in eee["data"]), "EQ must beat BE"
        mm = get_json(s3, f"{PREFIX}/ohlc/M&M.json")
        assert mm["symbol"] == "M&M"
        ggg = get_json(s3, f"{PREFIX}/ohlc/GGG.json")
        assert ggg["bars"] == len(idx)
        print("ok 6b rename stitched via ISIN, EQ preferred over BE, M&M and ISIN-less rows handled, delisted symbol excluded")

        meta = get_json(s3, f"{PREFIX}/meta.json")
        assert meta["last_bar_date"] == "2026-12-10" and meta["symbol_count"] == 5 and meta["upstream_trading_date"] == "2026-12-09"
        assert len(meta["inputs_fingerprint"]) == 64
        symbols = get_json(s3, f"{PREFIX}/symbols.json")
        assert symbols["official"] is False and symbols["symbols"] == ["AAA", "CCC", "EEE", "GGG", "M&M"], symbols
        assert symbols["missing_from_dataset"] == [] and "liquid" in symbols["source"]
        print("ok 6c meta.json + liquid fallback list (old symbol BBB mapped to CCC through its ISIN)")

        # ---- 7. nothing changed -> cheap no-op, only checked_at moves
        versions_before = {k: versions(s3, k) for k in keys}
        time.sleep(1.1)
        r = run(BUILD, env)
        assert "inputs unchanged" in r.stdout, r.stdout
        assert {k: versions(s3, k) for k in keys} == versions_before
        meta2 = get_json(s3, f"{PREFIX}/meta.json")
        assert meta2["checked_at"] > meta["checked_at"] and meta2["built_at"] == meta["built_at"]
        print("ok 7  unchanged inputs -> build is a no-op; checked_at refreshed")

        # ---- 8. official list available (committed CSV): picked up, flagged official
        csv = ROOT / "tests" / "_nifty_test.csv"
        csv.write_text("Company Name,Industry,Symbol,Series,ISIN Code\n" + "\n".join(
            f"Co {i},Industry,{'AAA' if i == 0 else 'M&M' if i == 1 else 'ZZ' + str(i)},EQ,INE{i:09d}" for i in range(170)))
        try:
            r = run(BUILD, env, "--nifty-csv", str(csv), "--force")
            symbols = get_json(s3, f"{PREFIX}/symbols.json")
            assert symbols["official"] is True and symbols["count"] == 170 and "AAA" in symbols["symbols"]
            assert "ZZ2" in symbols["missing_from_dataset"] and "AAA" not in symbols["missing_from_dataset"]
            # later NSE is unreachable and the CSV is gone: the last official list must be kept, with a warning
            run(BUILD, env, "--force")
            kept = get_json(s3, f"{PREFIX}/symbols.json")
            assert kept["official"] is True and kept["count"] == 170 and "could not be refreshed" in kept["warning"]
        finally:
            csv.unlink(missing_ok=True)
        print("ok 8  official Nifty list used; if NSE blocks later, the last official list is kept with a warning")

        # ---- 9. a new trading day lands upstream -> sync + build -> only changed files are uploaded
        upstream.trading_date = "2026-12-11"
        files3 = build_upstream_files(dt.date(2026, 12, 11))
        upstream.publish({k: v for k, v in files3.items() if "2026" in k})
        run(SYNC, env, *sync)
        r = run(BUILD, env)
        assert "5 changed" in r.stdout and "meta.json written" in r.stdout, r.stdout
        assert get_json(s3, f"{PREFIX}/meta.json")["last_bar_date"] == "2026-12-11"
        assert get_json(s3, f"{PREFIX}/ohlc/CCC.json")["asOf"] == "2026-12-11"
        print("ok 9  next day: sync + build publish the new bar")

        # ---- 10. scope=all includes the delisted symbol
        run(BUILD, env, "--scope", "all")
        assert get_json(s3, f"{PREFIX}/ohlc/DDD.json")["asOf"] == "2025-01-31"
        s3.delete_object(Bucket=BUCKET, Key=f"{PREFIX}/ohlc/DDD.json")
        print("ok 10 --scope all adds delisted symbols")

        # ---- 11. guards: an obviously broken upstream (symbol count collapses / date regresses) is refused BEFORE any upload
        meta_now = get_json(s3, f"{PREFIX}/meta.json")
        meta_now["symbol_count"] = 100  # pretend 100 symbols were live before: now only 5 -> >20% drop
        s3.put_object(Bucket=BUCKET, Key=f"{PREFIX}/meta.json", Body=json.dumps(meta_now).encode())
        keys_before = {o["Key"]: versions(s3, o["Key"]) for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=PREFIX).get("Contents", [])}
        # a changed fingerprint is needed for the build to run; simulate a new upstream publish
        manifest = get_json(s3, "_manifest.json")
        manifest["prices_adjusted/nse_2026.parquet"]["sha256"] = "f" * 64
        s3.put_object(Bucket=BUCKET, Key="_manifest.json", Body=json.dumps(manifest).encode())
        r = run(BUILD, env, expect_ok=False)
        assert r.returncode != 0 and "Refusing to publish" in (r.stderr + r.stdout), (r.stdout, r.stderr)
        assert {o["Key"]: versions(s3, o["Key"]) for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=PREFIX).get("Contents", [])} == keys_before
        print("ok 11 safety guard refuses a >20% symbol drop and uploads nothing")

        # ---- 12. contract with the Pages Functions: serve what the pipeline wrote through the signature-verifying mock
        #         B2 and run the real handlers + the UI's parsing rules against it (needs node)
        if shutil.which("node"):
            with tempfile.TemporaryDirectory() as dump:
                paginator = s3.get_paginator("list_objects_v2")
                for page in paginator.paginate(Bucket=BUCKET, Prefix=PREFIX):
                    for obj in page.get("Contents", []):
                        target = Path(dump) / obj["Key"]
                        target.parent.mkdir(parents=True, exist_ok=True)
                        s3.download_file(BUCKET, obj["Key"], str(target))
                mock = subprocess.Popen([sys.executable, str(ROOT / "tests" / "mock_b2_server.py"), "--root", dump, "--bucket", BUCKET],
                                        stdout=subprocess.PIPE, text=True)
                try:
                    port = int(mock.stdout.readline().split()[1])
                    result = subprocess.run(["node", str(ROOT / "tests" / "contract.mjs"), str(port)],
                                            capture_output=True, text=True, timeout=120)
                    assert result.returncode == 0, result.stdout + result.stderr
                    print(result.stdout.strip())
                finally:
                    mock.terminate()
        else:
            print("skip 12 (node not installed)")

        print("\nALL PIPELINE CHECKS PASSED")
    finally:
        moto.terminate()


if __name__ == "__main__":
    test_pipeline_end_to_end()
