// GET /api/nse/symbols
//
// Order of preference:
//   1. serve/v1/symbols.json in B2, written by the daily pipeline when it could download
//      NSE's official Nifty 200 list (official: true)
//   2. the live NSE / niftyindices CSV (the original behaviour)
//   3. the pipeline's fallback list from B2 (the 200 most liquid NSE stocks, official: false)
//   4. the built-in starter list

import { b2Config, b2GetJson } from "../../_lib/b2.js";

const SOURCES = [
  "https://nsearchives.nseindia.com/content/indices/ind_nifty200list.csv",
  "https://www.niftyindices.com/IndexConstituent/ind_nifty200list.csv",
];

const QUICK_LIST = [
  "ADANIENT", "ADANIPORTS", "APOLLOHOSP", "ASIANPAINT", "AXISBANK",
  "BAJAJ-AUTO", "BAJFINANCE", "BAJAJFINSV", "BEL", "BHARTIARTL",
  "BPCL", "BRITANNIA", "CIPLA", "COALINDIA", "DRREDDY", "EICHERMOT",
  "ETERNAL", "GRASIM", "HCLTECH", "HDFCBANK", "HDFCLIFE", "HEROMOTOCO",
  "HINDALCO", "HINDUNILVR", "ICICIBANK", "INDUSINDBK", "INFY", "ITC",
  "JIOFIN", "JSWSTEEL", "KOTAKBANK", "LT", "M&M", "MARUTI", "NESTLEIND",
  "NTPC", "ONGC", "POWERGRID", "RELIANCE", "SBIN", "SHRIRAMFIN",
  "SUNPHARMA", "TATACONSUM", "TATAMOTORS", "TATASTEEL", "TCS", "TECHM",
  "TITAN", "TRENT", "ULTRACEMCO", "WIPRO"
];

const SYMBOL_RE = /^[A-Z0-9&._-]{1,30}$/;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=3600",
      ...extraHeaders,
    },
  });
}

function parseSymbols(csv) {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split(",").map((v) => v.trim().replace(/^"|"$/g, "").toLowerCase());
  const index = header.indexOf("symbol");
  if (index < 0) return [];
  return [...new Set(lines.slice(1).map((line) => {
    const cols = line.split(",");
    return (cols[index] || "").trim().replace(/^"|"$/g, "").toUpperCase();
  }).filter((s) => SYMBOL_RE.test(s)))]
    .sort((a, b) => a.localeCompare(b));
}

async function listFromB2(env) {
  const cfg = b2Config(env);
  if (!cfg) return null;
  const data = await b2GetJson(env, `${cfg.prefix}/symbols.json`);
  if (!data || !Array.isArray(data.symbols)) return null;
  const symbols = data.symbols.map((s) => String(s).toUpperCase()).filter((s) => SYMBOL_RE.test(s));
  if (symbols.length < 20) return null;
  return {
    symbols,
    official: data.official === true,
    source: data.source || "Backblaze B2 dataset",
    warning: data.warning || null,
  };
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

  let b2List = null;
  try {
    b2List = await listFromB2(env);
  } catch (error) {
    console.warn(`[symbols] B2 list unavailable: ${error.message}`);
  }
  if (b2List?.official) {
    return json({
      symbols: b2List.symbols,
      source: b2List.source,
      official: true,
      ...(b2List.warning ? { warning: b2List.warning } : {}),
    });
  }

  const failures = [];
  for (const source of SOURCES) {
    try {
      const response = await fetch(source, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; NSE-RSI-ADX-Web/1.0)",
          "accept": "text/csv,text/plain,*/*",
          "accept-language": "en-US,en;q=0.9",
          "referer": "https://www.niftyindices.com/",
        },
        cf: { cacheTtl: 3600, cacheEverything: true },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const symbols = parseSymbols(await response.text());
      if (symbols.length < 150) throw new Error(`Only ${symbols.length} symbols parsed`);
      return json({ symbols, source, official: true });
    } catch (error) {
      failures.push(`${source}: ${error.message}`);
    }
  }

  if (b2List) {
    return json({
      symbols: b2List.symbols,
      source: b2List.source,
      official: false,
      warning: b2List.warning ||
        `NSE's official Nifty 200 list could not be downloaded, so this is the most liquid NSE stocks from the B2 dataset instead. ${failures.join(" | ")}`,
    });
  }

  return json({
    symbols: QUICK_LIST,
    source: "built-in starter list",
    official: false,
    warning: `NSE constituent download did not work. Showing a starter list instead. You can add symbols manually or import the official CSV. ${failures.join(" | ")}`,
  });
}
