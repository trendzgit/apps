// Worker entry point for a "Workers with static assets" deployment (what `npx wrangler deploy` creates).
//
// Cloudflare only reads the functions/ folder in a *Pages* project. A Workers project ignores it, which
// is why /api/nse/* answered 404. This file mounts the very same handlers, so one copy of the code serves
// both kinds of project and nothing under functions/ had to change.

import { onRequest as health } from "./functions/api/nse/health.js";
import { onRequest as status } from "./functions/api/nse/status.js";
import { onRequest as symbols } from "./functions/api/nse/symbols.js";
import { onRequest as history } from "./functions/api/nse/history/[symbol].js";
import { onRequest as outbackApi } from "./functions/api/[[route]].js";

const HISTORY_ROUTE = /^\/api\/nse\/history\/([^/]+)$/;

async function route(request, env, ctx) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  // Same shape as a Pages Functions context, which is what the handlers expect.
  const context = { request, env, params: {}, waitUntil: (promise) => ctx.waitUntil(promise) };

  if (path === "/api/nse/health") return health(context);
  if (path === "/api/nse/status") return status(context);
  if (path === "/api/nse/symbols") return symbols(context);

  // The segment stays percent-encoded (M%26M); the handler decodes it.
  const match = HISTORY_ROUTE.exec(path);
  if (match) return history({ ...context, params: { symbol: match[1] } });

  // Anything else: let the static assets (or their 404 page) answer.
  return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      // The handlers catch their own errors; this is the last line of defence, so the UI gets JSON
      // (and treats it as an outage) instead of Cloudflare's HTML error page.
      console.error("[worker] unexpected error:", error);
      return new Response(JSON.stringify({ error: "Internal error" }), {
        status: 500,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
  },
};
