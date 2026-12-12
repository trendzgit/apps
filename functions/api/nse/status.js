// GET /api/nse/status
//
// Feeds the UI's built-in "Dataset current / Dataset ends YYYY-MM-DD" indicator.
// Reads serve/v1/meta.json (written by the daily pipeline) and compares the last bar with the
// latest NSE session that should be available. If B2 is not configured or unreachable it answers
// with the old "unmanaged" stub, so the UI behaves exactly as it did before.

import { b2Config, b2GetJson } from "../../_lib/b2.js";
import { assessFreshness, parseHolidays } from "../../_lib/freshness.js";

const STUB = { is_current: true, unmanaged: true, job: { state: "idle" } };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? "public, max-age=0, s-maxage=60" : "no-store",
    },
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

  let cfg = null;
  try {
    cfg = String(env?.DATA_SOURCE || "").toLowerCase() === "yahoo" ? null : b2Config(env);
  } catch (error) {
    return json({ ...STUB, note: error.message });
  }
  if (!cfg) return json(STUB);

  try {
    const meta = await b2GetJson(env, `${cfg.prefix}/meta.json`);
    if (!meta) return json({ ...STUB, note: "B2 has no meta.json yet. Has the daily sync run?" });

    const assessment = assessFreshness(meta, new Date(), {
      holidays: parseHolidays(env.NSE_HOLIDAYS),
      maxLagSessions: Number(env.MAX_LAG_SESSIONS) || 0,
    });
    return json({
      ...assessment,
      job: { state: "idle" },
      updated_at: meta.built_at ?? null,
      checked_at: meta.checked_at ?? null,
      symbols: meta.symbol_count ?? null,
      source: meta.source ?? "Backblaze B2 dataset",
    });
  } catch (error) {
    console.warn(`[status] ${error.message}`);
    return json({ ...STUB, note: `B2 status unavailable: ${error.message}` });
  }
}
