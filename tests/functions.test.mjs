// Run: npm test   (needs node >= 18 and python3 with boto3 installed for the mock B2 server)
//
// The Pages Functions are exercised against tests/mock_b2_server.py, which verifies every SigV4
// signature with botocore. Yahoo Finance and NSE are stubbed, so no network access is needed.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { onRequest as history } from "../functions/api/nse/history/[symbol].js";
import { onRequest as symbols } from "../functions/api/nse/symbols.js";
import { onRequest as status } from "../functions/api/nse/status.js";
import { onRequest as health } from "../functions/api/nse/health.js";
import { expectedSession, sessionsBehind, assessFreshness, parseHolidays } from "../functions/_lib/freshness.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const KEY_ID = "0041234567890abc0000000001";
const SECRET = "K004ExampleSecretKeyValue+/abcDEF123";
const BUCKET = "test-bucket";

const bars = (n, start = 100) => Array.from({ length: n }, (_, i) => ({
  date: `2026-11-${String(i + 1).padStart(2, "0")}`, open: start + i, high: start + i + 2, low: start + i - 2, close: start + i + 1, volume: 1000 + i,
}));
const servingPayload = (symbol) => ({
  symbol, exchange: "NSE", currency: "INR", adjusted: true, source: "TejHQ via Backblaze B2 (test)", asOf: "2026-11-25", bars: 25, data: bars(25),
});
const yahooPayload = () => ({
  chart: { result: [{
    meta: { gmtoffset: 19800, currency: "INR", fullExchangeName: "NSE" },
    timestamp: Array.from({ length: 25 }, (_, i) => 1_700_000_000 + i * 86400),
    indicators: {
      quote: [{ open: bars(25).map((b) => b.open), high: bars(25).map((b) => b.high), low: bars(25).map((b) => b.low), close: bars(25).map((b) => b.close), volume: bars(25).map((b) => b.volume) }],
      adjclose: [{ adjclose: bars(25).map((b) => b.close) }],
    },
  }] },
});

let server, port, root;
const realFetch = globalThis.fetch;
const calls = { yahoo: 0, nse: 0 };
let nseOk = false;
let yahooOk = true;

const writeObject = (key, value) => {
  const file = path.join(root, key);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
const stats = async () => (await realFetch(`http://127.0.0.1:${port}/__stats`)).json();
const b2Env = (extra = {}) => ({
  B2_ENDPOINT: `http://127.0.0.1:${port}`, B2_BUCKET: BUCKET, B2_KEY_ID: KEY_ID, B2_APP_KEY: SECRET, B2_REGION: "us-west-004", ...extra,
});
const context = (url, { symbol, method = "GET", env = b2Env() } = {}) => {
  const pending = [];
  return { request: new Request(url, { method }), params: { symbol }, env, waitUntil: (p) => pending.push(p), flush: () => Promise.all(pending) };
};

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "b2-"));
  writeObject("serve/v1/ohlc/TCS.json", servingPayload("TCS"));
  writeObject("serve/v1/ohlc/M&M.json", servingPayload("M&M"));
  writeObject("serve/v1/ohlc/FAILING.json", servingPayload("FAILING"));
  server = spawn("python3", [path.join(here, "mock_b2_server.py"), "--root", root, "--bucket", BUCKET, "--fail", "serve/v1/ohlc/FAILING.json"]);
  server.stderr.on("data", (d) => process.stderr.write(d));
  port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("mock B2 server did not start")), 20000);
    server.stdout.on("data", (chunk) => {
      const m = /READY (\d+)/.exec(String(chunk));
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    server.on("error", reject);
  });
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes("finance.yahoo.com/v8/finance/chart")) {
      calls.yahoo++;
      return yahooOk ? Response.json(yahooPayload()) : new Response("Too Many Requests", { status: 429 });
    }
    if (url.includes("nseindia.com") || url.includes("niftyindices.com")) {
      calls.nse++;
      if (!nseOk) return new Response("Forbidden", { status: 403 });
      const rows = Array.from({ length: 200 }, (_, i) => `Company ${i},Industry,SYM${i},EQ,INE000A0${i}`);
      return new Response(["Company Name,Industry,Symbol,Series,ISIN Code", ...rows].join("\n"));
    }
    return realFetch(input, init);
  };
});

after(() => {
  globalThis.fetch = realFetch;
  server?.kill();
});

beforeEach(() => {
  calls.yahoo = 0; calls.nse = 0; nseOk = false; yahooOk = true;
  delete globalThis.caches;
});

// ------------------------------------------------------------- history ----------

test("history: serves the B2 object untouched, signed requests accepted by the verifier", async () => {
  const res = await history(context("https://app.test/api/nse/history/TCS", { symbol: "TCS" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-data-source"), "b2");
  assert.match(res.headers.get("content-type"), /application\/json/);
  const body = await res.json();
  assert.equal(body.symbol, "TCS");
  assert.equal(body.adjusted, true);
  assert.equal(body.data.length, 25);
  assert.deepEqual(Object.keys(body.data[0]), ["date", "open", "high", "low", "close", "volume"]);
  assert.equal(calls.yahoo, 0);
});

test("history: symbols containing & (M&M) are signed and encoded correctly", async () => {
  const res = await history(context("https://app.test/api/nse/history/M&M", { symbol: "m&m" }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).symbol, "M&M");
});

test("history: the UI sends encodeURIComponent(symbol), and Pages leaves route params encoded (M%26M)", async () => {
  const res = await history(context("https://app.test/api/nse/history/M%26M", { symbol: "M%26M" }));
  assert.equal(res.status, 200, "M&M used to be rejected with HTTP 400");
  assert.equal((await res.json()).symbol, "M&M");
  assert.equal((await history(context("https://app.test/x", { symbol: "%E0%A4%A" }))).status, 400, "malformed escapes are rejected, not thrown");
  assert.equal((await history(context("https://app.test/x", { symbol: "M%2526M" }))).status, 400, "double encoding is not accepted");
});

test("history: unknown symbol falls back to Yahoo and says why", async () => {
  const res = await history(context("https://app.test/api/nse/history/NEWLIST", { symbol: "NEWLIST" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-data-source"), "yahoo");
  const body = await res.json();
  assert.equal(body.source, "Yahoo Finance chart API");
  assert.match(body.fallbackReason, /not in the B2 dataset/);
  assert.equal(body.data.length, 25);
  assert.equal(calls.yahoo, 1);
});

test("history: ?src=b2 never touches Yahoo (404 for unknown symbol)", async () => {
  const res = await history(context("https://app.test/api/nse/history/NEWLIST?src=b2", { symbol: "NEWLIST" }));
  assert.equal(res.status, 404);
  assert.match((await res.json()).error, /not in the B2 dataset/);
  assert.equal(calls.yahoo, 0);
});

test("history: B2 outage (HTTP 503) falls back to Yahoo; strict mode returns 502", async () => {
  const auto = await history(context("https://app.test/api/nse/history/FAILING", { symbol: "FAILING" }));
  assert.equal(auto.status, 200);
  assert.equal(auto.headers.get("x-data-source"), "yahoo");
  assert.match((await auto.json()).fallbackReason, /HTTP 503/);

  const strict = await history(context("https://app.test/api/nse/history/FAILING", { symbol: "FAILING", env: b2Env({ DATA_SOURCE: "b2" }) }));
  assert.equal(strict.status, 502);
  assert.match((await strict.json()).details.join(" "), /HTTP 503/);
});

test("history: wrong credentials are rejected by the verifier and surface as a fallback, not a crash", async () => {
  const res = await history(context("https://app.test/api/nse/history/TCS", { symbol: "TCS", env: b2Env({ B2_APP_KEY: "wrong-secret" }) }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-data-source"), "yahoo");
  assert.match((await res.json()).fallbackReason, /HTTP 403/);
});

test("history: B2 not configured behaves like the original Yahoo-only build", async () => {
  const res = await history(context("https://app.test/api/nse/history/TCS", { symbol: "TCS", env: {} }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-data-source"), "yahoo");
});

test("history: DATA_SOURCE=yahoo is an instant rollback and never calls B2", async () => {
  const before = (await stats()).count;
  const res = await history(context("https://app.test/api/nse/history/TCS", { symbol: "TCS", env: b2Env({ DATA_SOURCE: "yahoo" }) }));
  assert.equal(res.headers.get("x-data-source"), "yahoo");
  assert.equal((await stats()).count, before);
});

test("history: both sources failing returns 502 with details the UI can show", async () => {
  yahooOk = false;
  const res = await history(context("https://app.test/api/nse/history/NEWLIST", { symbol: "NEWLIST" }));
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.ok(body.error && Array.isArray(body.details) && body.details.length >= 2);
});

test("history: validation and method handling are unchanged", async () => {
  assert.equal((await history(context("https://app.test/x", { symbol: "bad symbol!" }))).status, 400);
  assert.equal((await history(context("https://app.test/x", { symbol: "TCS", method: "POST" }))).status, 405);
});

test("history: edge cache (Cache API) serves repeat requests without calling B2; refresh=1 bypasses and re-stores", async () => {
  const store = new Map();
  globalThis.caches = { default: {
    async match(req) { const e = store.get(req.url); return e ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(req, res) { store.set(req.url, { body: await res.arrayBuffer(), headers: [...res.headers] }); },
  } };
  const url = "https://app.test/api/nse/history/TCS";

  let ctx = context(url, { symbol: "TCS" });
  let res = await history(ctx);
  assert.equal(res.headers.get("x-cache"), "MISS");
  await res.text(); await ctx.flush();
  const afterFirst = (await stats()).count;

  ctx = context(url, { symbol: "TCS" });
  res = await history(ctx);
  assert.equal(res.headers.get("x-cache"), "HIT");
  assert.equal((await res.json()).symbol, "TCS");
  assert.equal((await stats()).count, afterFirst, "a cache hit must not reach B2");

  ctx = context(url + "?refresh=1", { symbol: "TCS" });
  res = await history(ctx);
  assert.equal(res.headers.get("x-cache"), "MISS");
  assert.equal(res.headers.get("cache-control"), "no-store");
  await res.text(); await ctx.flush();
  assert.equal((await stats()).count, afterFirst + 1);
});

// ------------------------------------------------------------- symbols ----------

test("symbols: official list from B2 wins", async () => {
  writeObject("serve/v1/symbols.json", { symbols: Array.from({ length: 200 }, (_, i) => `B2SYM${i}`), source: "NSE Nifty 200 (via sync)", official: true });
  const res = await symbols(context("https://app.test/api/nse/symbols", {}));
  const body = await res.json();
  assert.equal(body.official, true);
  assert.equal(body.symbols.length, 200);
  assert.equal(calls.nse, 0, "no need to call NSE when B2 has the official list");
});

test("symbols: non-official B2 list is preferred over the 51-symbol starter list when NSE is blocked", async () => {
  writeObject("serve/v1/symbols.json", { symbols: Array.from({ length: 200 }, (_, i) => `LIQ${i}`), source: "Most liquid 200", official: false, warning: "fallback list" });
  const res = await symbols(context("https://app.test/api/nse/symbols", {}));
  const body = await res.json();
  assert.equal(body.official, false);
  assert.equal(body.symbols.length, 200);
  assert.equal(body.warning, "fallback list");
  assert.equal(calls.nse, 2);
});

test("symbols: live NSE list is used when B2 only has a non-official list and NSE answers", async () => {
  nseOk = true;
  const res = await symbols(context("https://app.test/api/nse/symbols", {}));
  const body = await res.json();
  assert.equal(body.official, true);
  assert.equal(body.symbols.length, 200);
  assert.match(body.symbols[0], /^SYM/);
});

test("symbols: no B2 and NSE blocked -> starter list, exactly like before", async () => {
  const res = await symbols(context("https://app.test/api/nse/symbols", { env: {} }));
  const body = await res.json();
  assert.equal(body.official, false);
  assert.equal(body.source, "built-in starter list");
  assert.ok(body.symbols.includes("RELIANCE"));
});

// -------------------------------------------------------------- status ----------

test("status: current when the last bar is the expected session", async () => {
  writeObject("serve/v1/meta.json", { last_bar_date: expectedSession(new Date()), built_at: "2026-12-09T17:05:00Z", checked_at: "2026-12-10T02:30:00Z", symbol_count: 2291, source: "TejHQ via B2" });
  const body = await (await status(context("https://app.test/api/nse/status", {}))).json();
  assert.equal(body.is_current, true);
  assert.equal(body.lag_sessions, 0);
  assert.equal(body.symbols, 2291);
  assert.equal(body.unmanaged, undefined);
  assert.deepEqual(body.job, { state: "idle" });
});

test("status: stale data is reported with its last_bar_date (the UI turns this into a notice)", async () => {
  writeObject("serve/v1/meta.json", { last_bar_date: "2020-01-02", built_at: "2020-01-02T17:00:00Z" });
  const body = await (await status(context("https://app.test/api/nse/status", {}))).json();
  assert.equal(body.is_current, false);
  assert.equal(body.last_bar_date, "2020-01-02");
  assert.ok(body.lag_sessions > 100);
});

test("status: falls back to the old 'unmanaged' stub when B2 is missing or unreachable", async () => {
  const noB2 = await (await status(context("https://app.test/api/nse/status", { env: {} }))).json();
  assert.equal(noB2.unmanaged, true);
  assert.equal(noB2.is_current, true);
  const badKey = await (await status(context("https://app.test/api/nse/status", { env: b2Env({ B2_APP_KEY: "nope" }) }))).json();
  assert.equal(badKey.unmanaged, true);
  assert.match(badKey.note, /HTTP 403/);
});

// -------------------------------------------------------------- health ----------

test("health: the cheap check is unchanged; deep=1 reports B2", async () => {
  assert.deepEqual(await (await health(context("https://app.test/api/nse/health", {}))).json(), { ok: true, service: "nse-api" });
  writeObject("serve/v1/meta.json", { last_bar_date: "2026-12-09", built_at: "2026-12-09T17:00:00Z", symbol_count: 10 });
  const deep = await (await health(context("https://app.test/api/nse/health?deep=1", {}))).json();
  assert.equal(deep.ok, true);
  assert.equal(deep.b2.ok, true);
  assert.equal(deep.b2.last_bar_date, "2026-12-09");
});

// ----------------------------------------------------------- freshness ----------

test("freshness: expected session around the 22:30 IST cut-off and weekends", () => {
  assert.equal(expectedSession(new Date("2026-12-10T16:59:00Z")), "2026-12-09"); // Thu 22:29 IST -> Wed
  assert.equal(expectedSession(new Date("2026-12-10T17:00:00Z")), "2026-12-10"); // Thu 22:30 IST -> Thu
  assert.equal(expectedSession(new Date("2026-12-12T10:00:00Z")), "2026-12-11"); // Saturday -> Friday
  assert.equal(expectedSession(new Date("2026-12-14T02:00:00Z")), "2026-12-11"); // Mon 07:30 IST -> Friday
  assert.equal(expectedSession(new Date("2026-12-10T17:30:00Z"), parseHolidays("2026-12-10")), "2026-12-09");
});

test("freshness: sessions behind counts weekdays only", () => {
  assert.equal(sessionsBehind("2026-12-11", "2026-12-14"), 1); // Fri -> Mon
  assert.equal(sessionsBehind("2026-12-09", "2026-12-11"), 2);
  assert.equal(sessionsBehind("2026-12-11", "2026-12-11"), 0);
  assert.equal(sessionsBehind("2026-12-12", "2026-12-11"), 0); // data newer than expected is fine
});

test("freshness: a holiday gap counts as current when we match tejhq's own latest date", () => {
  const now = new Date("2026-12-10T17:30:00Z"); // Thursday evening, expected session = Thursday
  const meta = { last_bar_date: "2026-12-09", upstream_trading_date: "2026-12-09" };
  assert.equal(assessFreshness(meta, now).is_current, true);
  assert.equal(assessFreshness({ last_bar_date: "2026-12-09" }, now).is_current, false);
  assert.equal(assessFreshness({ last_bar_date: "2026-12-04", upstream_trading_date: "2026-12-04" }, now).is_current, false, "a 4-session gap is never excused");
});
