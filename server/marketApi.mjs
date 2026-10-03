// ---------------------------------------------------------------------------
// /api/market/* — the market store and the rank schedule, signed-in only
// (docs/COMPETITOR-PLAN.md, Phase 1). Read by the Rank Tracker and the MCP.
//
// GET  /api/market/status                         the schedule's last runs, the store's size
// GET  /api/market/latest?client=                 latest check per keyword (+ the one before), with results
// GET  /api/market/history?client=&keyword=[&days=&location=&device=]   every check of one keyword
// GET  /api/market/positions?client=&keyword=&domains=a,b[&days=&location=&device=]   each domain's position per check
// GET  /api/market/preview[?client=]              what is due now and what it would cost (spends nothing)
// POST /api/market/run?client=[&force=1]          run what is due for a client now (force: all its scheduled keywords). Spends.
// ---------------------------------------------------------------------------

const DAY = 86_400_000;

export function createMarketApi({ store, scheduler, sendJson, now = Date.now }) {
  const days = (url, dflt) => {
    const n = Number(url.searchParams.get("days"));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 3650) : dflt;
  };
  const opt = (url, k) => url.searchParams.get(k) || null;

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/market/")) return false;
    if (!store) return sendJson(res, 503, { ok: false, code: "market-store-unavailable", message: "The market store isn't available on this server." }), true;
    const client = url.searchParams.get("client");
    const needClient = () => {
      if (!client) {
        sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" });
        return false;
      }
      return true;
    };
    try {
      if (req.method === "GET" && p === "/api/market/status") {
        return sendJson(res, 200, { ok: true, ...(scheduler ? await scheduler.status() : { on: false, store: store.stats() }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/latest") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, checks: store.latest(client, { items: Number(url.searchParams.get("items")) || 30 }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/history") {
        if (!needClient()) return true;
        const keyword = url.searchParams.get("keyword");
        if (!keyword) return sendJson(res, 400, { ok: false, code: "keyword-required" }), true;
        return sendJson(res, 200, { ok: true, checks: store.history(client, keyword, { from: now() - days(url, 90) * DAY, to: now(), location: opt(url, "location"), device: opt(url, "device") }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/positions") {
        if (!needClient()) return true;
        const keyword = url.searchParams.get("keyword");
        const domains = (url.searchParams.get("domains") || "").split(",").map((d) => d.trim()).filter(Boolean).slice(0, 20);
        if (!keyword || !domains.length) return sendJson(res, 400, { ok: false, code: "keyword-and-domains-required" }), true;
        return sendJson(res, 200, { ok: true, points: store.positions(client, keyword, domains, { from: now() - days(url, 90) * DAY, to: now(), location: opt(url, "location"), device: opt(url, "device") }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/preview") {
        if (!scheduler) return sendJson(res, 503, { ok: false, code: "scheduler-off" }), true;
        return sendJson(res, 200, { ok: true, ...(await scheduler.preview({ projectId: client })) }), true;
      }
      if (req.method === "POST" && p === "/api/market/run") {
        if (!needClient()) return true;
        if (!scheduler) return sendJson(res, 503, { ok: false, code: "scheduler-off", message: "The rank schedule is off on this server (RANKLENS_RANK_SCHEDULER)." }), true;
        const run = await scheduler.run({ projectId: client, force: url.searchParams.get("force") === "1" });
        return sendJson(res, 200, { ok: true, run }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      return sendJson(res, 500, { ok: false, code: "market-error", message: String(e?.message || e) }), true;
    }
  };
}
