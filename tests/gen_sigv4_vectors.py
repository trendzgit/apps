"""Generate SigV4 reference signatures with botocore (the AWS reference implementation).

tests/sigv4.test.mjs replays these through functions/_lib/b2.js and requires an
identical Authorization header. Re-run only if you change the signer.
    pip install boto3 && python tests/gen_sigv4_vectors.py
"""
import datetime as dt
import json
from unittest import mock
from urllib.parse import quote

from botocore.auth import S3SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials

KEY_ID = "0041234567890abc0000000001"
SECRET = "K004ExampleSecretKeyValue+/abcDEF123"
FIXED = dt.datetime(2026, 12, 10, 16, 45, 7, tzinfo=dt.timezone.utc)

CASES = [
    # (endpoint host, region, bucket, object key)
    ("s3.us-west-004.backblazeb2.com", "us-west-004", "my-nse-data", "serve/v1/ohlc/TCS.json"),
    ("s3.us-west-004.backblazeb2.com", "us-west-004", "my-nse-data", "serve/v1/ohlc/M&M.json"),
    ("s3.us-west-004.backblazeb2.com", "us-west-004", "my-nse-data", "serve/v1/ohlc/BAJAJ-AUTO.json"),
    ("s3.us-west-004.backblazeb2.com", "us-west-004", "my-nse-data", "serve/v1/ohlc/M&MFIN.json"),
    ("s3.eu-central-003.backblazeb2.com", "eu-central-003", "nse-bucket-2", "serve/v1/meta.json"),
    ("s3.us-east-005.backblazeb2.com", "us-east-005", "b", "serve/v1/ohlc/GMRP&UI.json"),
    ("127.0.0.1:9000", "us-west-004", "my-nse-data", "serve/v1/ohlc/S&SPOWER.json"),
]


def encode(segment: str) -> str:
    # RFC 3986 unreserved characters only, same rule as the JS awsEncode()
    return quote(segment, safe="-_.~")


vectors = []
for host, region, bucket, key in CASES:
    path = "/" + "/".join(encode(p) for p in [bucket, *key.split("/")])
    scheme = "http" if host.startswith("127.") else "https"
    request = AWSRequest(method="GET", url=f"{scheme}://{host}{path}", headers={})
    auth = S3SigV4Auth(Credentials(KEY_ID, SECRET), "s3", region)
    with mock.patch("botocore.auth.get_current_datetime", return_value=FIXED):
        auth.add_auth(request)
    vectors.append({
        "host": host, "region": region, "bucket": bucket, "key": key, "path": path,
        "authorization": request.headers["Authorization"],
        "x-amz-date": request.headers["X-Amz-Date"],
        "x-amz-content-sha256": request.headers["X-Amz-Content-SHA256"],
    })

with open("sigv4_vectors.json", "w") as fh:
    json.dump({"key_id": KEY_ID, "secret": SECRET, "now": FIXED.isoformat(), "vectors": vectors}, fh, indent=2)
print(f"wrote {len(vectors)} vectors")
for v in vectors:
    print(" ", v["path"])
