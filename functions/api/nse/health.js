// GET /api/nse/health           -> cheap liveness check (same response as before)
// GET /api/nse/health?deep=1    -> also reports whether B2 is reachable and how fresh it is

import { b2Config, b2GetJson } from "../../_lib/b2.js";

export async function onRequest({ request, env }) {
  const base = { ok: true, service: "nse-api" };
  if (new URL(request.url).searchParams.get("deep") !== "1") return Response.json(base);

  const b2 = { configured: false, ok: false };
  try {
    const cfg = b2Config(env);
    b2.configured = Boolean(cfg);
    if (cfg) {
      const meta = await b2GetJson(env, `${cfg.prefix}/meta.json`);
      b2.ok = Boolean(meta);
      b2.last_bar_date = meta?.last_bar_date ?? null;
      b2.built_at = meta?.built_at ?? null;
      b2.checked_at = meta?.checked_at ?? null;
      b2.symbols = meta?.symbol_count ?? null;
      if (!meta) b2.error = "meta.json not found: has the daily sync run yet?";
    }
  } catch (error) {
    b2.error = error.message;
  }
  return Response.json({ ...base, b2, data_source: env?.DATA_SOURCE || "auto" }, { headers: { "cache-control": "no-store" } });
}
