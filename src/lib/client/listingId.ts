// ---------------------------------------------------------------------------
// The client's own Google listing id (cid): the one the confirmed shop pin carries, else the one in the listing link saved on the
// client record (business.hasMap, "https://maps.google.com/?cid=…").
//
// Why: with no id, the client's listing was found by its website, and a business with two listings on one website (Eclipse: Sturgis
// and Elkhart, 2026-11-02) had the wrong branch read as "you": its 13 reviews instead of 483, its rank, the wrong shop in a PR.
// Every place that needs the client's listing reads it here.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

/** The cid in a Google Maps link ("…/maps?cid=123", "maps.google.com/?cid=123"), or null (a short maps.app.goo.gl link carries none). */
export function cidFromMapsUrl(url: unknown): string | null {
  const m = /[?&]cid=(\d{5,})/.exec(String(url ?? ""));
  return m ? m[1] : null;
}

/** The client's own listing id: the confirmed pin's, else the saved listing link's, else null. */
export function clientCid(p: { homePoint?: { cid?: string | number | null } | null; business?: { hasMap?: string | null } | null } | null | undefined): string | null {
  const pin = p?.homePoint?.cid;
  if (pin != null && String(pin).trim()) return String(pin);
  return cidFromMapsUrl(p?.business?.hasMap);
}
