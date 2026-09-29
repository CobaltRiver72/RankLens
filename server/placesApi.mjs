// ---------------------------------------------------------------------------
// GET /api/places?states=FL,GA  →  { states: ["FL","GA"], places: [...] }
// GET /api/places?states=ALL    →  { states: "ALL", places: [...] }  (every state)
//
// The Census gazetteer slice a client actually needs — normally its own state
// plus whatever neighboring states matter (see src/lib/geo/usStates.ts's
// STATE_NEIGHBORS). But most real clients have never had an address or
// service pages recorded (round-5 testing found this is the common case, not
// the exception — 38 real clients, most with nothing stored), so there is
// often no state to build that slice from at all. states=ALL is the fallback
// for exactly that: the whole store is only a few MB, small enough to fetch
// in full rather than leave place-matching unable to run — an explicit
// "<city> <state>" in a query still needs to find that city in the
// gazetteer, whether or not the client's OWN state is known yet.
// ---------------------------------------------------------------------------

const STATE_RE = /^[A-Za-z]{2}$/;

export function createPlacesApi({ store, sendJson }) {
  return async function handle(req, res, url) {
    if (url.pathname !== "/api/places") return false;
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method-not-allowed" });
      return true;
    }
    if (!store) {
      sendJson(res, 503, { ok: false, code: "places-store-unavailable" });
      return true;
    }
    const requested = (url.searchParams.get("states") || "").trim();
    if (requested.toUpperCase() === "ALL") {
      sendJson(res, 200, { ok: true, states: "ALL", places: store.all() });
      return true;
    }
    const raw = requested.split(",").map((s) => s.trim()).filter(Boolean);
    const states = [...new Set(raw.filter((s) => STATE_RE.test(s)).map((s) => s.toUpperCase()))];
    if (states.length === 0) {
      sendJson(res, 400, { ok: false, code: "states-required", message: "Pass ?states= as a comma-separated list of two-letter state codes (e.g. states=FL,GA), or states=ALL for the whole gazetteer." });
      return true;
    }
    const places = states.flatMap((s) => store.byState(s));
    sendJson(res, 200, { ok: true, states, places });
    return true;
  };
}
