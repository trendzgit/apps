"""Tiny S3-style server for testing the Pages Functions without a real B2 account.

It VERIFIES every request's SigV4 signature with botocore (independent of the JS signer),
serves objects from a directory, and counts requests so tests can assert cache behaviour.

    python tests/mock_b2_server.py --root DIR --bucket NAME [--fail KEY ...]
prints "READY <port>" once it is listening.
"""
import argparse
import datetime as dt
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import unquote

from botocore.auth import S3SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials

KEY_ID = "0041234567890abc0000000001"
SECRET = "K004ExampleSecretKeyValue+/abcDEF123"
AUTH_RE = re.compile(
    r"AWS4-HMAC-SHA256 Credential=([^/]+)/(\d{8})/([^/]+)/s3/aws4_request,\s*"
    r"SignedHeaders=([^,]+),\s*Signature=([0-9a-f]{64})$"
)

args = None
stats = {"count": 0, "keys": []}
lock = threading.Lock()


def signature_ok(handler: BaseHTTPRequestHandler) -> bool:
    match = AUTH_RE.match(handler.headers.get("Authorization", ""))
    if not match:
        return False
    key_id, _date, region, signed, signature = match.groups()
    if key_id != KEY_ID:
        return False
    amz_date = handler.headers.get("X-Amz-Date", "")
    headers = {n: handler.headers[n] for n in signed.split(";") if n != "host"}
    request = AWSRequest(method=handler.command, url=f"http://{handler.headers['Host']}{handler.path}", headers=headers)
    when = dt.datetime.strptime(amz_date, "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    with mock.patch("botocore.auth.get_current_datetime", return_value=when):
        S3SigV4Auth(Credentials(KEY_ID, SECRET), "s3", region).add_auth(request)
    return request.headers["Authorization"].endswith("Signature=" + signature)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):  # keep test output quiet
        pass

    def _send(self, status, body=b"", content_type="application/xml"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        if self.path == "/__stats":
            with lock:
                return self._send(200, json.dumps(stats).encode(), "application/json")
        if not signature_ok(self):
            return self._send(403, b"<Error><Code>SignatureDoesNotMatch</Code></Error>")
        path = unquote(self.path.split("?", 1)[0])
        prefix = f"/{args.bucket}/"
        if not path.startswith(prefix):
            return self._send(404, b"<Error><Code>NoSuchBucket</Code></Error>")
        key = path[len(prefix):]
        with lock:
            stats["count"] += 1
            stats["keys"].append(key)
        if key in args.fail:
            return self._send(503, b"<Error><Code>ServiceUnavailable</Code></Error>")
        file = Path(args.root) / key
        if not file.is_file():
            return self._send(404, b"<Error><Code>NoSuchKey</Code></Error>")
        return self._send(200, file.read_bytes(), "application/json")

    do_HEAD = do_GET


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--bucket", required=True)
    parser.add_argument("--fail", nargs="*", default=[])
    parser.add_argument("--port", type=int, default=0, help="0 = pick a free port")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"READY {server.server_address[1]}", flush=True)
    server.serve_forever()
