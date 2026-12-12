#!/usr/bin/env python3
"""Mirror tejhq's published NSE/BSE Parquet files into a Backblaze B2 bucket.

Source: https://data.tejhq.dev (the same files as huggingface.co/datasets/tejhq/indian-markets).
Keys in our bucket match upstream, so the same DuckDB glob works on both:
    read_parquet('s3://<bucket>/nse/**/*.parquet')

Each run sends a HEAD for every file and downloads only the files whose version tag
changed. After download and Parquet validation, SHA-256 is compared with the manifest. If the
content is identical, the manifest entry is refreshed but no new B2 object version is uploaded.

Licence: exchange-derived data, free for personal and research use. Check the
NSE and BSE terms before redistribution or commercial use.

Env:  B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT
      (e.g. https://s3.us-west-004.backblazeb2.com; use your bucket's region)
      TEJ_SRC  optional upstream base URL (same as --src)
Deps: pip install boto3 pyarrow
Run:  python sync_tejhq_sha_dedup.py --dry-run     # download/validate, upload nothing
      python sync_tejhq_sha_dedup.py               # sync

What changed compared with the first version (the manifest format is unchanged, so an
existing _manifest.json keeps working):
  * HEAD no longer follows redirects. Hugging Face answers HEAD with a 302 whose
    X-Linked-ETag is the file's content hash; urllib used to turn that HEAD into a GET on the
    CDN and compare a CDN-specific ETag. Expect ONE full re-download on the first run after the
    switch: SHA-256 then proves the bytes are identical and nothing is re-uploaded.
  * One bad file no longer stops the run. Files are processed newest year first, failures are
    reported at the end and make the exit code non-zero (so CI turns red), and the manifest is
    still saved for everything that succeeded.
  * Retries with backoff for transient HTTP/network errors; HEAD checks run in parallel.
  * Each local file is deleted as soon as it is handled (a first full backfill used to keep
    every download in the temp directory until the end).
  * prices_adjusted files must contain adj_factor_cumulative and adj_close, because the serving
    layer depends on them. A schema change upstream fails loudly instead of corrupting data.
  * B2 compatibility: boto3 >= 1.36 adds CRC checksum trailers that some S3-compatible
    services reject, so they are switched to "when_required".
  * New options: --src, --exchanges, --with-metrics, --workers, --force.
"""
import argparse
import concurrent.futures
import datetime as dt
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request

# Must be set before boto3 creates a client (older boto3 versions simply ignore them).
os.environ.setdefault("AWS_REQUEST_CHECKSUM_CALCULATION", "when_required")
os.environ.setdefault("AWS_RESPONSE_CHECKSUM_VALIDATION", "when_required")

import boto3  # noqa: E402
import pyarrow.parquet as pq  # noqa: E402
from botocore.config import Config  # noqa: E402


DEFAULT_SRC = "https://huggingface.co/datasets/tejhq/indian-markets/resolve/main"
MANIFEST_KEY = "_manifest.json"
BSE_START = 2024  # BSE moved to the SEBI CMTS bhavcopy format on 2024-07-08
BHAVCOPY_COLS = {
    "date", "symbol", "series", "isin", "open", "high", "low",
    "close", "volume", "turnover",
}
ADJUSTED_COLS = {"adj_factor_cumulative", "adj_close"}
UA = {"User-Agent": "tejhq-mirror/1.1"}
RETRIES = 4


def b2_region(endpoint: str) -> str | None:
    """B2 verifies the SigV4 region against the endpoint (s3.us-west-004.backblazeb2.com -> us-west-004)."""
    if os.environ.get("B2_REGION"):
        return os.environ["B2_REGION"]
    match = re.match(r"https?://s3\.([a-z0-9-]+)\.backblazeb2\.com", endpoint)
    return match.group(1) if match else None


# --------------------------------------------------------------------------- keys


def build_keys(
    from_year: int,
    today: dt.date,
    exchanges: tuple[str, ...] = ("nse", "bse"),
    with_metrics: bool = False,
) -> list[str]:
    """Upstream object keys to mirror. Missing ones (404) are skipped at runtime.

    Order matters: small global tables first, then years newest to oldest, so the files that
    change every day are processed first even if an old file misbehaves.
    """
    keys: list[str] = []
    for ex in exchanges:
        keys.append(f"symbol_history/{ex}.parquet")
        keys.append(f"universe/{ex}_liquid.parquet")
        if with_metrics:
            keys.append(f"metrics/{ex}_latest.parquet")
    for year in range(today.year, from_year - 1, -1):
        for ex in exchanges:
            if ex == "bse" and year < BSE_START:
                continue
            keys.append(f"{ex}/year={year}/{ex}_{year}.parquet")
            keys.append(f"prices_adjusted/{ex}_{year}.parquet")
            keys.append(f"actions/{ex}_{year}.parquet")
            if with_metrics:
                keys.append(f"metrics/{ex}_{year}.parquet")
    return keys


# ----------------------------------------------------------------------- network


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # surface the 3xx response so its headers can be read


_head_opener = urllib.request.build_opener(_NoRedirect)


def _retryable(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in (408, 429, 500, 502, 503, 504)
    return isinstance(exc, (urllib.error.URLError, TimeoutError, ConnectionError, OSError))


def _version_tag(headers) -> str:
    # X-Linked-ETag is Hugging Face's content hash for LFS/Xet files; ETag covers plain
    # servers such as R2; the last fallback keeps the original behaviour.
    return (
        headers.get("X-Linked-ETag")
        or headers.get("ETag")
        or f"{headers.get('Last-Modified')}|{headers.get('Content-Length')}"
    )


def head(url: str) -> str | None:
    """Return the upstream version tag (or fallback tag); None means HTTP 404."""
    request = urllib.request.Request(url, method="HEAD", headers=UA)
    for attempt in range(1, RETRIES + 1):
        try:
            with _head_opener.open(request, timeout=60) as response:
                return _version_tag(response.headers)
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                return _version_tag(exc.headers)
            if exc.code == 404:
                return None
            if attempt == RETRIES or not _retryable(exc):
                raise
        except Exception as exc:  # noqa: BLE001 - network errors are retried below
            if attempt == RETRIES or not _retryable(exc):
                raise
        time.sleep(2 ** attempt)
    raise RuntimeError("unreachable")


def download(url: str, dest: str) -> str:
    """Stream URL to dest and return its SHA-256 hex digest."""
    for attempt in range(1, RETRIES + 1):
        digest = hashlib.sha256()
        try:
            request = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(request, timeout=300) as response, open(dest, "wb") as output:
                while chunk := response.read(1 << 20):
                    output.write(chunk)
                    digest.update(chunk)
            return digest.hexdigest()
        except Exception as exc:  # noqa: BLE001
            if attempt == RETRIES or not _retryable(exc):
                raise
            time.sleep(2 ** attempt)
    raise RuntimeError("unreachable")


# ------------------------------------------------------------------- validation


def validate(path: str, key: str) -> int:
    """Confirm file is readable Parquet with rows and expected bhavcopy columns."""
    parquet = pq.ParquetFile(path)
    rows = parquet.metadata.num_rows
    if rows == 0:
        raise ValueError(f"{key}: zero rows")
    tree = key.split("/", 1)[0]
    names = set(parquet.schema_arrow.names)
    if tree in ("nse", "bse", "prices_adjusted"):
        missing = BHAVCOPY_COLS - names
        if missing:
            raise ValueError(f"{key}: missing columns {sorted(missing)}")
    if tree == "prices_adjusted":
        missing = ADJUSTED_COLS - names
        if missing:
            raise ValueError(f"{key}: missing columns {sorted(missing)}")
    return rows


# --------------------------------------------------------------------- manifest


def load_manifest(s3, bucket: str) -> dict:
    """Load the sync manifest; an absent manifest means this is the first run."""
    try:
        obj = s3.get_object(Bucket=bucket, Key=MANIFEST_KEY)
        data = json.loads(obj["Body"].read())
        if not isinstance(data, dict):
            raise ValueError(f"{MANIFEST_KEY} must contain a JSON object")
        return data
    except s3.exceptions.NoSuchKey:
        return {}


def save_manifest(s3, bucket: str, manifest: dict) -> None:
    body = json.dumps(manifest, indent=2, sort_keys=True).encode("utf-8")
    s3.put_object(
        Bucket=bucket,
        Key=MANIFEST_KEY,
        Body=body,
        ContentType="application/json",
    )


def step_summary(text: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")


# ------------------------------------------------------------------------- main


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--from-year", type=int, default=2010)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="download and validate, but do not upload files or update the manifest",
    )
    parser.add_argument("--src", default=os.environ.get("TEJ_SRC", DEFAULT_SRC),
                        help="upstream base URL (default: Hugging Face resolve/main)")
    parser.add_argument("--exchanges", default="nse,bse",
                        help="comma separated: nse,bse (use nse for an NSE-only app)")
    parser.add_argument("--with-metrics", action="store_true",
                        help="also mirror the metrics/ tree (returns, 52-week range, rolling volume)")
    parser.add_argument("--workers", type=int, default=8, help="parallel HEAD checks")
    parser.add_argument("--force", action="store_true",
                        help="ignore the manifest: download and upload every published file again")
    args = parser.parse_args()

    exchanges = tuple(e.strip().lower() for e in args.exchanges.split(",") if e.strip())
    if not exchanges or any(e not in ("nse", "bse") for e in exchanges):
        parser.error("--exchanges must be nse, bse or nse,bse")
    src = args.src.rstrip("/")

    # Credentials are read only from the environment; never hardcode B2 secrets here.
    bucket = os.environ["B2_BUCKET"]
    s3 = boto3.client(
        "s3",
        endpoint_url=os.environ["B2_ENDPOINT"],
        region_name=b2_region(os.environ["B2_ENDPOINT"]),
        aws_access_key_id=os.environ["B2_KEY_ID"],
        aws_secret_access_key=os.environ["B2_APP_KEY"],
        config=Config(retries={"max_attempts": 8, "mode": "standard"}, max_pool_connections=32),
    )

    manifest = load_manifest(s3, bucket)
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    keys = build_keys(args.from_year, dt.date.today(), exchanges, args.with_metrics)

    uploaded = 0
    would_upload = 0
    identical_content = 0
    unchanged_etag = 0
    not_published = 0
    failures: list[str] = []
    manifest_dirty = False

    print(f"checking {len(keys)} upstream files ({args.workers} parallel HEADs) at {src}", flush=True)

    def safe_head(key: str):
        try:
            return head(f"{src}/{key}")
        except Exception as exc:  # noqa: BLE001 - reported per file below
            return exc

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        etags = dict(zip(keys, pool.map(safe_head, keys)))

    try:
        with tempfile.TemporaryDirectory() as tmp:
            for key in keys:
                url = f"{src}/{key}"
                etag = etags[key]

                if isinstance(etag, Exception):
                    failures.append(f"{key}: HEAD failed: {etag!r}")
                    print(f"FAILED  {key}: HEAD failed: {etag!r}", file=sys.stderr, flush=True)
                    continue

                if etag is None:
                    not_published += 1
                    print(f"skip    {key} (not published)")
                    continue

                previous = {} if args.force else manifest.get(key, {})
                if previous.get("etag") == etag:
                    unchanged_etag += 1
                    continue

                local = os.path.join(tmp, key.replace("/", "__"))
                try:
                    sha256 = download(url, local)
                    rows = validate(local, key)
                    size_mb = os.path.getsize(local) / 1_000_000

                    # ETag changed, but the actual bytes may be identical (for example,
                    # after changing upstream mirrors). Avoid creating another B2 version.
                    if previous.get("sha256") == sha256:
                        identical_content += 1
                        print(
                            f"same    {key}: {rows:,} rows, {size_mb:.1f} MB; "
                            "SHA-256 unchanged, B2 upload skipped"
                        )

                        if not args.dry_run:
                            refreshed = dict(previous)
                            refreshed["etag"] = etag
                            refreshed["sha256"] = sha256
                            refreshed["rows"] = rows
                            if refreshed != previous:
                                manifest[key] = refreshed
                                manifest_dirty = True
                        continue

                    if args.dry_run:
                        would_upload += 1
                        print(
                            f"would-upload {key}: {rows:,} rows, {size_mb:.1f} MB; "
                            "SHA-256 is new or differs from manifest"
                        )
                        continue

                    s3.upload_file(local, bucket, key)
                    uploaded += 1
                    manifest[key] = {
                        "etag": etag,
                        "sha256": sha256,
                        "rows": rows,
                        "synced_at": now,
                    }
                    manifest_dirty = True
                    print(f"uploaded {key}: {rows:,} rows, {size_mb:.1f} MB")
                except Exception as exc:  # noqa: BLE001 - keep going, report at the end
                    failures.append(f"{key}: {exc!r}")
                    print(f"FAILED  {key}: {exc!r}", file=sys.stderr, flush=True)
                finally:
                    if os.path.exists(local):
                        os.remove(local)

    finally:
        # Persist only metadata for files that were successfully uploaded or whose
        # content was verified identical. A failed download/validation is not recorded.
        if manifest_dirty and not args.dry_run:
            save_manifest(s3, bucket, manifest)

    if args.dry_run:
        summary = (
            f"done: {would_upload} file(s) would upload; "
            f"{identical_content} identical-content file(s) would skip upload; "
            f"{unchanged_etag} unchanged by ETag; {not_published} not published"
        )
    else:
        summary = (
            f"done: {uploaded} file(s) uploaded; "
            f"{identical_content} identical-content file(s) skipped; "
            f"{unchanged_etag} unchanged by ETag; {not_published} not published"
        )
    if failures:
        summary += f"; {len(failures)} FAILED"
    print(summary)
    step_summary(f"### Mirror tejhq to B2\n\n{summary}\n")

    if failures:
        print("\nfailures:", file=sys.stderr)
        for line in failures:
            print(f"  - {line}", file=sys.stderr)
        step_summary("\n".join(f"- `{line}`" for line in failures))
        sys.exit(1)


if __name__ == "__main__":
    main()
