// ---------------------------------------------------------------------------
// GET /api/market/health?client=<id>[&fresh=1]       one client's tracking health: { ok: true, health: { client, name, ok, level, items, checkedAt } }
// GET /api/market/health/fleet[?fresh=1&full=1]      every client's, with the scheduler problems said once (`fleetItems`) and the counts;
//                                                    `full` keeps each item's keyword list (the Portfolio only needs the level and the count)
// Read-only: nothing here spends or writes (server/trackingHealth.mjs). Signed-in like the rest of /api/market/*, which mounts it.
// ---------------------------------------------------------------------------

import { createTrackingHealth } from "./trackingHealth.mjs";

/** Without the keyword lists: the fleet table needs the level and what the problems are, not every keyword. */
const brief = (c) => ({ ...c, items: c.items.map(({ keywords: _k, ...rest }) => rest) });

export function createTrackingHealthApi({ store, scheduler = null, readTables, sendJson, now = Date.now }) {
  const health = createTrackingHealth({ store, readTables, scheduler, now });
  // The daily pass: only on a real server (a scheduler is there); a test that builds the API without one starts no timer.
  if (scheduler) health.startDaily();

  /** Returns true when it answered. */
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (req.method !== "GET" || (p !== "/api/market/health" && p !== "/api/market/health/fleet")) return false;
    const fresh = url.searchParams.get("fresh") === "1";
    const client = url.searchParams.get("client");
    if (p === "/api/market/health/fleet" || client === "all") {
      const f = await health.fleet({ fresh });
      return sendJson(res, 200, { ok: true, ...f, clients: url.searchParams.get("full") === "1" ? f.clients : f.clients.map(brief) }), true;
    }
    if (!client) return sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required (or client=all)" }), true;
    const h = await health.forClient(client, { fresh });
    if (!h) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
    // Wrapped: the client's own `ok` (is it healthy) must not stand in for the route's `ok` (did it answer).
    return sendJson(res, 200, { ok: true, health: h }), true;
  };
}
