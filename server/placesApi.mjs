// ---------------------------------------------------------------------------
// GET /api/places?states=FL,GA  →  { states: ["FL","GA"], places: [...] }
//
// The Census gazetteer slice a client actually needs — its own state plus
// whatever neighboring states matter (see src/lib/geo/usStates.ts's
// STATE_NEIGHBORS), not the national ~45,000-row set. The browser (see the
// Local grid's gazetteer cache, once built) computes which states it needs
// and asks for exactly those; this route has no notion of "a client", only
// states, so it stays simple and reusable.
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
    const raw = (url.searchParams.get("states") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const states = [...new Set(raw.filter((s) => STATE_RE.test(s)).map((s) => s.toUpperCase()))];
    if (states.length === 0) {
      sendJson(res, 400, { ok: false, code: "states-required", message: "Pass ?states= as a comma-separated list of two-letter state codes, e.g. states=FL,GA." });
      return true;
    }
    const places = states.flatMap((s) => store.byState(s));
    sendJson(res, 200, { ok: true, states, places });
    return true;
  };
}
