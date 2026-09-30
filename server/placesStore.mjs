// ---------------------------------------------------------------------------
// A real US places gazetteer (Census Bureau Places + selected County
// Subdivisions — see scripts/build-places-db.mjs), read-only at request time.
//
// Built once, checked in as server/data/places.sqlite (a few MB), regenerated
// only when Census publishes a new vintage — not part of the request path.
// This file only reads it.
//
// node:sqlite, dynamically imported so an older runtime reports "unavailable"
// the same way server/gscStore.mjs does, rather than stopping the server from
// booting over a feature that is allowed to simply be off.
// ---------------------------------------------------------------------------

export async function openPlacesStore(file) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch (e) {
    return { ok: false, reason: `node:sqlite unavailable on Node ${process.version} (needs 22.13+): ${e?.message || e}` };
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch (e) {
    return { ok: false, reason: `could not open ${file}: ${e?.message || e}` };
  }
  const byStateStmt = db.prepare("SELECT name, name_norm, state, lat, lon, population FROM place WHERE state = ? ORDER BY name_norm");
  const allStmt = db.prepare("SELECT name, name_norm, state, lat, lon, population FROM place ORDER BY state, name_norm");
  const searchStmt = db.prepare(
    "SELECT name, name_norm, state, lat, lon, population FROM place WHERE name_norm = ? AND state IN (SELECT value FROM json_each(?)) ORDER BY name_norm",
  );

  return {
    ok: true,
    file,
    /** Every place in one state, e.g. "FL". */
    byState(usps) {
      return byStateStmt.all(String(usps || "").toUpperCase());
    },
    /** Every place, every state — for a client whose own state isn't known yet (no address/service pages recorded), so an explicit "<city> <state>" in a query can still resolve. The whole store is only a few MB. */
    all() {
      return allStmt.all();
    },
    /** One normalized name, restricted to a set of states — a targeted lookup, not used on the hot matching path (that reuses byState's cached result instead). */
    search(nameNorm, states) {
      return searchStmt.all(nameNorm, JSON.stringify((states || []).map((s) => String(s).toUpperCase())));
    },
    close() {
      db.close();
    },
  };
}
