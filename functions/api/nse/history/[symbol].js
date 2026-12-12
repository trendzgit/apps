// GET /api/nse/history/:symbol[?refresh=1][&src=b2|yahoo|auto]
//
// Source order is controlled by the DATA_SOURCE variable (or ?src= for a one-off test):
//   auto  (default)  B2 dataset first, Yahoo Finance only if B2 has no answer
//   b2               B2 only. Missing symbol -> 404, B2 failure -> 502
//   yahoo            the original behaviour (instant rollback, no redeploy needed)
//
// The response contract is unchanged, so the UI needs no changes:
//   { symbol, exchange, currency, adjusted, source, data: [{date, open, high, low, close, volume}] }

import { b2Config, b2Get } from "../../../_lib/b2.js";

const SYMBOL_RE = /^[A-Z0-9&._-]{1,30}$/;
const B2_EDGE_TTL = 900; // seconds. The dataset only changes once per trading day.
const YAHOO_EDGE_TTL = 21600;

function json(data, status = 200, cacheSeconds = 0, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheSeconds > 0
        ? `public, max-age=0, s-maxage=${cacheSeconds}`
        : "no-store",
      ...extraHeaders,
    },
  });
}

function pickMode(queryValue, envValue) {
  const mode = String(queryValue || envValue || "auto").toLowerCase();
  return ["auto", "b2", "yahoo"].includes(mode) ? mode : "auto";
}

function edgeCache() {
  try {
    return typeof caches !== "undefined" ? caches.default : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- B2 ----------

// Resolves a Response when B2 has the symbol, null when it does not, throws on any B2 failure.
async function historyFromB2(context, symbol, refresh) {
  const { env, request } = context;
  const cfg = b2Config(env);
  if (!cfg) throw new Error("B2 is not configured");

  // Cache API: serve repeat requests from the edge. It is a best-effort layer: where the
  // runtime does not support it (for example some *.workers.dev setups) we just go to B2.
  // refresh=1 skips the lookup but still stores the fresh copy for the next visitor.
  const cache = edgeCache();
  const cacheKey = new Request(new URL(`/__edge/nse/history/${encodeURIComponent(symbol)}`, request.url).href);
  if (cache && !refresh) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return new Response(hit.body, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": `public, max-age=0, s-maxage=${B2_EDGE_TTL}`,
            "x-data-source": "b2",
            "x-cache": "HIT",
          },
        });
      }
    } catch { /* fall through to B2 */ }
  }

  const upstream = await b2Get(env, `${cfg.prefix}/ohlc/${symbol}.json`);
  if (upstream.status === 404) {
    await upstream.body?.cancel();
    return null;
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    throw new Error(`B2 returned HTTP ${upstream.status}`);
  }

  // The object in B2 already is the final JSON payload, so we stream it through untouched:
  // no JSON.parse/stringify, which keeps CPU time near zero.
  // Only tee() when there is a cache to feed. (Cancelling one tee branch never resolves until the
  // other branch is read, so a "tee then cancel" shortcut would deadlock the response.)
  let toClient = upstream.body;
  if (cache) {
    let toCache;
    [toClient, toCache] = upstream.body.tee();
    const stored = new Response(toCache, {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${B2_EDGE_TTL}` },
    });
    const write = cache.put(cacheKey, stored).catch(() => {});
    if (typeof context.waitUntil === "function") context.waitUntil(write);
  }
  return new Response(toClient, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": refresh ? "no-store" : `public, max-age=0, s-maxage=${B2_EDGE_TTL}`,
      "x-data-source": "b2",
      "x-cache": "MISS",
    },
  });
}

// -------------------------------------------------------------- Yahoo ---------
// Unchanged logic from the original build, wrapped as a function.

async function historyFromYahoo(symbol, refresh) {
  const period1 = 946684800; // 2000-01-01 UTC
  const period2 = Math.floor(Date.now() / 1000) + 86400;
  const encoded = encodeURIComponent(`${symbol}.NS`);
  const base = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}`;
  const query = `?period1=${period1}&period2=${period2}&interval=1d&events=div%2Csplits&includeAdjustedClose=true`;
  const urls = [base + query, `https://query2.finance.yahoo.com/v8/finance/chart/${encoded}${query}`];
  const errors = [];

  for (const url of urls) {
    try {
      const upstream = await fetch(url, {
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
          "accept": "application/json,text/plain,*/*",
          "accept-language": "en-US,en;q=0.9",
          "referer": `https://finance.yahoo.com/quote/${encoded}/history/`,
        },
        cf: refresh ? { cacheTtl: 0, cacheEverything: true } : { cacheTtl: YAHOO_EDGE_TTL, cacheEverything: true },
      });
      if (!upstream.ok) throw new Error(`Yahoo returned HTTP ${upstream.status}`);
      const payload = await upstream.json();
      const result = payload?.chart?.result?.[0];
      if (!result) {
        const message = payload?.chart?.error?.description || "Yahoo returned no chart data";
        throw new Error(message);
      }

      const timestamps = result.timestamp || [];
      const quote = result.indicators?.quote?.[0] || {};
      const adjusted = result.indicators?.adjclose?.[0]?.adjclose || [];
      const data = [];

      for (let i = 0; i < timestamps.length; i++) {
        const rawClose = quote.close?.[i];
        const factor = Number.isFinite(rawClose) && rawClose !== 0 && Number.isFinite(adjusted[i])
          ? adjusted[i] / rawClose
          : 1;
        const high = quote.high?.[i];
        const low = quote.low?.[i];
        const close = rawClose;
        if (![high, low, close].every(Number.isFinite)) continue;

        const exchangeOffset = Number(result.meta?.gmtoffset) || 0;
        const date = new Date((timestamps[i] + exchangeOffset) * 1000).toISOString().slice(0, 10);
        data.push({
          date,
          open: Number.isFinite(quote.open?.[i]) ? quote.open[i] * factor : null,
          high: high * factor,
          low: low * factor,
          close: close * factor,
          volume: Number.isFinite(quote.volume?.[i]) ? quote.volume[i] : null,
        });
      }

      if (data.length < 20) throw new Error(`Only ${data.length} usable daily bars returned`);
      return {
        symbol,
        exchange: result.meta?.fullExchangeName || "NSE",
        currency: result.meta?.currency || "INR",
        data,
        adjusted: adjusted.length > 0,
        fetchedAt: new Date().toISOString(),
        source: "Yahoo Finance chart API",
      };
    } catch (error) {
      errors.push(error.message);
    }
  }
  const failure = new Error(errors.join(" | "));
  failure.details = errors;
  throw failure;
}

// ------------------------------------------------------------ handler ---------

export async function onRequest(context) {
  const { request, params, env } = context;
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

  // Pages passes route params still percent-encoded, and the UI sends encodeURIComponent(symbol),
  // so "M&M" arrives as "M%26M". Decode first, otherwise every symbol containing "&" is rejected.
  let raw = String(params.symbol || "");
  try {
    raw = decodeURIComponent(raw);
  } catch { /* malformed escape: leave it, validation below rejects it */ }
  const symbol = raw.toUpperCase().trim();
  if (!SYMBOL_RE.test(symbol)) return json({ error: "Invalid NSE symbol" }, 400);

  const requestUrl = new URL(request.url);
  const refresh = requestUrl.searchParams.get("refresh") === "1";
  const mode = pickMode(requestUrl.searchParams.get("src"), env?.DATA_SOURCE);
  const details = [];

  if (mode !== "yahoo") {
    try {
      const response = await historyFromB2(context, symbol, refresh);
      if (response) return response;
      details.push(`${symbol} is not in the B2 dataset`);
      if (mode === "b2") return json({ error: `${symbol} is not in the B2 dataset.`, details }, 404);
    } catch (error) {
      console.warn(`[history] B2 failed for ${symbol}: ${error.message}`);
      details.push(`B2: ${error.message}`);
      if (mode === "b2") return json({ error: `Could not load ${symbol} from B2.`, details }, 502);
    }
  }

  try {
    const payload = await historyFromYahoo(symbol, refresh);
    if (details.length) payload.fallbackReason = details.join(" | ");
    return json(payload, 200, refresh ? 0 : YAHOO_EDGE_TTL, { "x-data-source": "yahoo" });
  } catch (error) {
    return json({
      error: `Could not load ${symbol} history from the B2 dataset or from Yahoo Finance. Try again later or import a daily OHLC CSV.`,
      details: [...details, ...(error.details || [error.message])],
    }, 502);
  }
}
