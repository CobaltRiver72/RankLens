// ---------------------------------------------------------------------------
// /api/market/* — the market store and the rank schedule, signed-in only
// (docs/COMPETITOR-PLAN.md, Phase 1). Read by the Rank Tracker and the MCP.
//
// GET  /api/market/status                         the schedule's last runs, the store's size
// GET  /api/market/latest?client=[&kind=maps]     latest check per keyword (+ the one before), with results; kind=maps: the map pack's businesses
// GET  /api/market/history?client=&keyword=[&days=&location=&device=&kind=maps]   every check of one keyword
// GET  /api/market/positions?client=&keyword=&domains=a,b[&days=&location=&device=]   each domain's position per check
// GET  /api/market/preview[?client=]              what is due now and what it would cost (spends nothing)
// POST /api/market/run?client=[&force=1]          run what is due for a client now (force: all its scheduled keywords). Spends.
//
// Competitors' backlinks (Phase 2), never mixed with the client's own:
// POST /api/market/backlinks/import?client=&competitor=&tool=&report=[&fileName=&asOf=]   start an import → { importId }
// POST /api/market/backlinks/rows?import=          body { rows: [...] } (chunks of up to ~5,000)
// POST /api/market/backlinks/commit?import=        make it count (the newest per competitor + tool + report is current)
// GET  /api/market/backlinks/summary?client=        per competitor: referring domains, links, dofollow share, imports
// GET  /api/market/backlinks/domains?client=[&competitor=&limit=]   referring domains, which competitors each links to
// GET  /api/market/backlinks/links?client=&competitor=[&limit=]     one competitor's links (anchors)
// GET  /api/market/backlinks/sources               which APIs this server has keys for
// POST /api/market/backlinks/pull?client=&competitor=&source=[&perDomain=1&limit=][&confirm=1]
//      pull from DataForSEO / Ahrefs / Semrush (Phase 3). Without confirm=1 only the estimate. SPENDS.
// POST /api/market/backlinks/fetch?target=&source=[&perDomain=1&limit=][&confirm=1]
//      the CLIENT's own links from an API, returned to the app, which imports them like an export
//      (Backlinks tables + reconcile). Nothing is stored here. Without confirm=1 only the estimate. SPENDS.
// ---------------------------------------------------------------------------

import { estimatePull, fetchBacklinks, pullCompetitorBacklinks, pullSources } from "./backlinkPull.mjs";

const DAY = 86_400_000;
const MAX_BODY = 12 * 1024 * 1024;

async function readBody(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error("body too large (send rows in smaller chunks)"), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("body is not JSON"), { status: 400 });
  }
}

export function createMarketApi({ store, scheduler, sendJson, spend = null, now = Date.now }) {
  const days = (url, dflt) => {
    const n = Number(url.searchParams.get("days"));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 3650) : dflt;
  };
  const opt = (url, k) => url.searchParams.get(k) || null;
  /** ?kind=maps reads the map pack checks (Google Maps' businesses); the default is the Google results page. */
  const kindOf = (url) => (url.searchParams.get("kind") === "maps" ? "maps" : "organic");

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
        return sendJson(res, 200, { ok: true, checks: store.latest(client, { items: Number(url.searchParams.get("items")) || 30, kind: kindOf(url) }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/history") {
        if (!needClient()) return true;
        const keyword = url.searchParams.get("keyword");
        if (!keyword) return sendJson(res, 400, { ok: false, code: "keyword-required" }), true;
        return sendJson(res, 200, { ok: true, checks: store.history(client, keyword, { from: now() - days(url, 90) * DAY, to: now(), location: opt(url, "location"), device: opt(url, "device"), kind: kindOf(url) }) }), true;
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
      if (p.startsWith("/api/market/backlinks/")) {
        const q = (k) => url.searchParams.get(k);
        if (req.method === "POST" && p === "/api/market/backlinks/import") {
          if (!needClient()) return true;
          const id = `bli_${now()}_${Math.random().toString(36).slice(2, 10)}`;
          const r = store.beginImport({ id, project: client, competitor: q("competitor"), tool: q("tool") || "file", report: q("report"), fileName: q("fileName"), asOf: q("asOf"), source: q("source") || "file", now: now() });
          return sendJson(res, 200, { ok: true, importId: r.id, competitor: r.competitor }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/rows") {
          const body = await readBody(req);
          if (!Array.isArray(body.rows)) return sendJson(res, 400, { ok: false, code: "rows-required" }), true;
          return sendJson(res, 200, { ok: true, stored: store.addLinkRows(q("import"), body.rows) }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/commit") {
          return sendJson(res, 200, { ok: true, ...store.commitImport(q("import")) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/sources") {
          return sendJson(res, 200, { ok: true, sources: pullSources() }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/pull") {
          if (!needClient()) return true;
          const o = { project: client, competitor: q("competitor"), source: q("source"), perDomain: q("perDomain") === "1", limit: Number(q("limit")) || 1000 };
          // Without confirm=1: the estimate only. Nothing is called and nothing is spent.
          if (q("confirm") !== "1") return sendJson(res, 200, { ok: true, dryRun: true, estimate: estimatePull(o), sources: pullSources() }), true;
          if (!spend) return sendJson(res, 503, { ok: false, code: "no-spend-guard" }), true;
          const r = await pullCompetitorBacklinks({ store, spend, now }, o);
          return sendJson(res, r.ok ? 200 : 429, { ...r, ok: r.ok }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/fetch") {
          const o = { target: q("target"), source: q("source"), perDomain: q("perDomain") === "1", limit: Number(q("limit")) || 1000 };
          if (q("confirm") !== "1") return sendJson(res, 200, { ok: true, dryRun: true, estimate: estimatePull(o), sources: pullSources() }), true;
          if (!spend) return sendJson(res, 503, { ok: false, code: "no-spend-guard" }), true;
          const got = await fetchBacklinks({ spend }, o);
          return sendJson(res, got.rows.length || !got.stopped ? 200 : 429, { ok: got.rows.length > 0 || !got.stopped, ...got }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/summary") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, competitors: store.competitorSummaries(client) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/domains") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, domains: store.competitorDomains(client, { competitor: q("competitor"), limit: Math.min(Number(q("limit")) || 5000, 20000) }) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/links") {
          if (!needClient()) return true;
          if (!q("competitor")) return sendJson(res, 400, { ok: false, code: "competitor-required" }), true;
          return sendJson(res, 200, { ok: true, links: store.competitorLinks(client, q("competitor"), { limit: Math.min(Number(q("limit")) || 50000, 100000) }) }), true;
        }
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      if (e?.status) return sendJson(res, e.status, { ok: false, code: "bad-request", message: e.message }), true;
      return sendJson(res, /no such import|already committed|needs an id|report must be/.test(String(e?.message)) ? 400 : 500, { ok: false, code: "market-error", message: String(e?.message || e) }), true;
    }
  };
}
