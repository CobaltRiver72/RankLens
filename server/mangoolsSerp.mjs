// ---------------------------------------------------------------------------
// A second opinion on a Google ranking from Mangools SERPChecker (2026-11-03): DataForSEO's organic checks did not match
// Kalraj's own incognito searches (the client at #3 where DataForSEO said "not in the top 20", from the same city), so the
// same search is read from another source to see which one is off.
//
//   GET /serpchecker/serps?kw=&location_id=&platform_id=   (platform 1 = computer, 2 = phone; uses the plan's SERP lookups)
//   GET /mangools/locations?query=                         (free, public: Google's location ids, e.g. Fresno = 1013804)
//
// Read-only for RankLens: nothing is stored. The answer gives the organic list as Mangools read it and where the client is.
// ---------------------------------------------------------------------------

import { MANGOOLS_BASE, mangoolsGet } from "./mangoolsClient.mjs";

const bare = (h) => String(h ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");

/** Google's location id for a place ("Fresno, CA" → 1013804): the first city match, else the first match. Free. */
export async function mangoolsLocation(query, { fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(`${MANGOOLS_BASE}/mangools/locations?query=${encodeURIComponent(query)}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Mangools locations answered ${res.status}`);
  const list = await res.json();
  const rows = Array.isArray(list) ? list : [];
  return rows.find((r) => r.target_type === "City") ?? rows[0] ?? null;
}

/** One SERP from Mangools, with the client's organic position (1-based among organic results) when a domain is given. */
export async function mangoolsSerp({ keyword, location, device = "desktop", domain = "" }, opts = {}) {
  const loc = /^\d+$/.test(String(location)) ? { _id: Number(location), label: String(location) } : await mangoolsLocation(location, opts);
  if (!loc) throw new Error(`Mangools has no location for "${location}"`);
  const platform = device === "mobile" ? 2 : 1;
  const qs = new URLSearchParams({ kw: keyword, location_id: String(loc._id), platform_id: String(platform) });
  const json = await mangoolsGet(`/serpchecker/serps?${qs}`, opts);
  const items = Array.isArray(json?.items) ? json.items : [];
  const organic = items.filter((it) => String(it.type ?? "").toLowerCase() === "organic" || (!it.type && it.url));
  const want = bare(domain);
  const at = want ? organic.findIndex((it) => bare(it.domain || it.url) === want || bare(it.domain || it.url).endsWith(`.${want}`)) : -1;
  return {
    keyword,
    location: loc.label ?? loc.canonical_name ?? String(location),
    locationId: loc._id,
    device: platform === 2 ? "mobile" : "desktop",
    position: at >= 0 ? at + 1 : null,
    url: at >= 0 ? organic[at].url ?? null : null,
    organic: organic.slice(0, 20).map((it, i) => ({ position: i + 1, domain: bare(it.domain || it.url), url: it.url ?? null, title: it.title ?? null })),
    types: [...new Set(items.map((it) => it.type).filter(Boolean))],
    results: json?.results ?? null,
  };
}
