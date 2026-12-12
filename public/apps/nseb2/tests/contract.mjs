// Contract check, invoked by tests/test_pipeline.py:  node tests/contract.mjs <mock-b2-port>
// The objects the PIPELINE wrote are served by the signature-verifying mock B2 and read by the REAL
// Pages Functions; the payload is then run through the same rules index.html applies in loadStock().
import assert from "node:assert/strict";
import { onRequest as history } from "../functions/api/nse/history/[symbol].js";
import { onRequest as symbols } from "../functions/api/nse/symbols.js";
import { onRequest as status } from "../functions/api/nse/status.js";
import { onRequest as health } from "../functions/api/nse/health.js";

const port = process.argv[2];
const env = {
  B2_ENDPOINT: `http://127.0.0.1:${port}`, B2_BUCKET: "nse-test", B2_REGION: "us-west-004", DATA_SOURCE: "b2",
  B2_KEY_ID: "0041234567890abc0000000001", B2_APP_KEY: "K004ExampleSecretKeyValue+/abcDEF123",
};
const call = (handler, path, params = {}) =>
  handler({ request: new Request(`https://app.test${path}`), params, env, waitUntil() {} });

// the exact transformation index.html applies to payload.data
const uiBars = (payload) => (payload.data || [])
  .map((r) => ({ ...r, high: Number(r.high), low: Number(r.low), close: Number(r.close), open: Number(r.open) }))
  .filter((r) => r.date && Number.isFinite(r.high) && Number.isFinite(r.low) && Number.isFinite(r.close))
  .sort((a, b) => a.date.localeCompare(b.date));

for (const symbol of ["AAA", "CCC", "M&M", "EEE", "GGG"]) {
  const res = await call(history, `/api/nse/history/${encodeURIComponent(symbol)}`, { symbol });
  assert.equal(res.status, 200, `${symbol}: HTTP ${res.status}`);
  assert.equal(res.headers.get("x-data-source"), "b2");
  const payload = await res.json();
  const bars = uiBars(payload);
  assert.ok(bars.length >= 30, `${symbol}: UI needs >= 30 bars`);
  assert.equal(payload.adjusted, true, "UI warns when a series is not back-adjusted");
  assert.equal(typeof payload.source, "string");
  assert.equal(payload.symbol, symbol);
  assert.ok(bars.every((b) => b.high >= b.low && b.close > 0), `${symbol}: sane OHLC`);
}

const unknown = await call(history, "/api/nse/history/NOPE", { symbol: "NOPE" });
assert.equal(unknown.status, 404, "strict b2 mode: unknown symbol is a clean 404 the UI can show");

const list = await (await call(symbols, "/api/nse/symbols")).json();
assert.equal(list.official, true);
assert.ok(list.symbols.includes("M&M") && list.symbols.length >= 150);

const st = await (await call(status, "/api/nse/status")).json();
assert.equal(st.last_bar_date, "2026-12-11");
assert.equal(st.unmanaged, undefined);
assert.deepEqual(st.job, { state: "idle" });
assert.equal(typeof st.is_current, "boolean");

const deep = await (await call(health, "/api/nse/health?deep=1")).json();
assert.equal(deep.ok, true);
assert.equal(deep.b2.ok, true);
assert.equal(deep.b2.last_bar_date, "2026-12-11");

console.log("ok 12 contract: pipeline output -> signed B2 reads -> Pages Functions -> UI parsing rules (5 symbols incl. M&M, list, status, health)");
