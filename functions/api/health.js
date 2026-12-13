export async function onRequest({ env }) {
  if (!env.DB) {
    return new Response("DB binding missing", {
      status: 503
    });
  }

  const result = await env.DB
    .prepare("SELECT 1 AS ok")
    .first();

  return Response.json({
    api: "working",
    database: result.ok === 1 ? "connected" : "error"
  });
}