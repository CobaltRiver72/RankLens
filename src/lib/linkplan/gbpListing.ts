// ---------------------------------------------------------------------------
// Google listing links (FIX 16): a planned link can point to the client's Google listing instead of (or as well as) a website page.
//
// What this file knows, with no network of its own:
//   - every form of a Google listing address we use and what id each carries
//       maps?cid=…              the listing's cid
//       /maps/place/…/data=!1s0x…:0x…   an ftid (its second half IS the cid, in hex)
//       maps?ftid=0x…:0x…        an ftid
//       search?kgmid=/g/…        a knowledge-graph id
//       maps/search/?api=1&query=…&query_place_id=ChIJ…   a place id
//       maps.app.goo.gl/…, goo.gl/maps/…, g.page/…, g.co/kgs/…   SHORT links: they carry no id until followed (needsResolve)
//   - which listing is the CLIENT's own (its confirmed pin's cid and place id, and whatever its saved Maps link carries)
//   - whether a link found on a page is the client's own listing, another business's listing, or not a listing at all
// Resolving a short link needs a fetch: checkPlacement.ts does that with its guarded fetch and hands the final address back here.
//
// Pure, erasable TypeScript only: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

export interface ListingIds {
  /** The listing's cid, as a decimal string. */
  cid?: string;
  /** Google place id ("ChIJ…"). */
  placeId?: string;
  /** "0x…:0x…" (feature id). */
  ftid?: string;
  /** Knowledge-graph id ("/g/11abc", "/m/0abc"). */
  kgmid?: string;
}

export type ListingIdKind = keyof ListingIds;
export const LISTING_ID_KINDS: ListingIdKind[] = ["cid", "placeId", "ftid", "kgmid"];

/** What an address is, as far as Google listings go. */
export interface ParsedListing {
  /** The address is a Google listing address (an id may or may not be readable from it). */
  isListing: boolean;
  /** A short link (maps.app.goo.gl, goo.gl/maps, g.page, g.co/kgs): follow it, then parse the address it ends on. */
  needsResolve: boolean;
  ids: ListingIds;
  /** The business name a /maps/place/<name>/ or query= address carries (shown, never matched on). */
  name?: string;
}

/** An ftid's cid: the second half of "0x…:0x…" read as hex, as a decimal string. */
export function cidFromFtid(ftid: string): string | null {
  const m = /^0x[0-9a-f]+:0x([0-9a-f]+)$/i.exec(String(ftid).trim());
  if (!m) return null;
  try {
    return BigInt("0x" + m[1]).toString();
  } catch {
    return null;
  }
}

const GOOGLE_HOST = /^(?:www\.|maps\.|m\.|consent\.)?google\.[a-z.]{2,6}$/i;

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** Read what an address says about a Google listing. Never throws; a non-address gives { isListing: false }. */
export function parseListingUrl(raw: unknown): ParsedListing {
  const none: ParsedListing = { isListing: false, needsResolve: false, ids: {} };
  const text = String(raw ?? "").trim();
  if (!text) return none;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text);
  } catch {
    return none;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return none;
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  // Short links: no id until followed.
  if (host === "maps.app.goo.gl" || host === "g.page" || (host === "goo.gl" && /^\/maps\b/i.test(path)) || (host === "g.co" && /^\/kgs\b/i.test(path)) || (host === "share.google" && path.length > 1)) {
    return { isListing: true, needsResolve: true, ids: {} };
  }
  if (!GOOGLE_HOST.test(host)) return none;

  const p = u.searchParams;
  // Google's cookie-consent page wraps the address it was going to: read that one.
  if (host.startsWith("consent.") && p.get("continue")) return parseListingUrl(p.get("continue"));
  const isMaps = /^\/maps(\/|$)/i.test(path) || host.startsWith("maps.");
  const isSearch = /^\/search\b/i.test(path) || /^\/?$/.test(path);
  const ids: ListingIds = {};
  let name: string | undefined;

  const cid = p.get("cid");
  if (cid && /^\d{5,}$/.test(cid)) ids.cid = cid;
  const ftid = p.get("ftid");
  if (ftid && /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(ftid)) ids.ftid = ftid.toLowerCase();
  const kg = p.get("kgmid");
  if (kg && /^\/[gm]\/[\w-]+$/i.test(kg)) ids.kgmid = kg;
  for (const k of ["query_place_id", "destination_place_id", "origin_place_id", "place_id"]) {
    const v = p.get(k);
    if (v && /^[\w-]{20,}$/.test(v)) ids.placeId ??= v;
  }
  for (const k of ["query", "q", "destination"]) {
    const v = p.get(k);
    const m = v && /^place_id:([\w-]{20,})$/i.exec(v.trim());
    if (m) ids.placeId ??= m[1];
    else if (v && !name && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(v.trim())) name = v.trim().slice(0, 120);
  }

  if (isMaps) {
    // /maps/place/<Name>/@lat,lng,17z/data=!…!1s0x…:0x…!…
    const place = /\/maps\/place\/([^/@]+)/i.exec(path);
    if (place && !name) name = decode(place[1]).slice(0, 120);
    const data = /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(u.pathname + u.search) ?? /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(text);
    if (data) ids.ftid ??= data[1].toLowerCase();
  }
  if (!isMaps && !isSearch && !Object.keys(ids).length) return none;
  if (ids.ftid && !ids.cid) {
    const c = cidFromFtid(ids.ftid);
    if (c) ids.cid = c;
  }
  const listing = Object.keys(ids).length > 0 || (isMaps && /^\/maps\/place\//i.test(path)) || (isMaps && p.has("api") && !!name);
  if (!listing) return none;
  return { isListing: true, needsResolve: false, ids, ...(name ? { name } : {}) };
}

export function isShortListingLink(raw: unknown): boolean {
  return parseListingUrl(raw).needsResolve;
}

/** The client's own listing: its ids, the saved link they came from, and whether that link still needs following to read an id. */
export interface OwnListing {
  ids: ListingIds;
  /** The Maps link saved on the client (Client → Location), as saved. */
  saved?: string;
  /** The saved link is a short one carrying no id: check.ts follows it once to learn the id. */
  savedNeedsResolve?: boolean;
}

type ProjectWithListing = {
  homePoint?: { cid?: string | number | null; placeId?: string | null; confirmedAt?: number | null } | null;
  business?: { hasMap?: string | null } | null;
};

/**
 * The client's own saved listing: the confirmed shop pin's cid and place id, and whatever the saved Maps link (Client → Location)
 * carries. Empty ids and no saved link = the client has no listing saved: a Google listing link cannot be planned or checked.
 */
export function ownListingOf(p: ProjectWithListing | null | undefined): OwnListing {
  const ids: ListingIds = {};
  const hp = p?.homePoint;
  if (hp?.cid != null && String(hp.cid).trim()) ids.cid = String(hp.cid).trim();
  if (hp?.placeId && String(hp.placeId).trim()) ids.placeId = String(hp.placeId).trim();
  const saved = p?.business?.hasMap?.trim() || undefined;
  let savedNeedsResolve = false;
  if (saved) {
    const parsed = parseListingUrl(saved);
    for (const k of LISTING_ID_KINDS) if (parsed.ids[k] && !ids[k]) ids[k] = parsed.ids[k];
    savedNeedsResolve = parsed.needsResolve && !Object.keys(ids).length;
  }
  return { ids, ...(saved ? { saved } : {}), ...(savedNeedsResolve ? { savedNeedsResolve } : {}) };
}

/** True when the client has a listing saved well enough to compare against (an id, or a short link that can be followed to one). */
export const hasOwnListing = (o: OwnListing | null | undefined): boolean => !!o && (Object.keys(o.ids).length > 0 || !!o.savedNeedsResolve);

/** An address to put in the plan's target for the client's own listing: the saved link, else one built from its cid. */
export function listingTargetUrl(o: OwnListing | null | undefined): string | null {
  if (!o) return null;
  if (o.saved) return o.saved;
  if (o.ids.cid) return `https://www.google.com/maps?cid=${o.ids.cid}`;
  if (o.ids.placeId) return `https://www.google.com/maps/search/?api=1&query=Google&query_place_id=${o.ids.placeId}`;
  return null;
}

/** Does a link's listing ids name the client's own listing? Which id matched, or null. A cid read from an ftid counts as a cid. */
export function matchOwnListing(linkIds: ListingIds, own: ListingIds): ListingIdKind | null {
  const withCid = (x: ListingIds): ListingIds => (x.ftid && !x.cid ? { ...x, cid: cidFromFtid(x.ftid) ?? undefined } : x);
  const a = withCid(linkIds);
  const b = withCid(own);
  if (a.cid && b.cid && a.cid === b.cid) return "cid";
  if (a.placeId && b.placeId && a.placeId === b.placeId) return "placeId";
  if (a.ftid && b.ftid && a.ftid.toLowerCase() === b.ftid.toLowerCase()) return "ftid";
  if (a.kgmid && b.kgmid && a.kgmid === b.kgmid) return "kgmid";
  return null;
}

/** One link on a page that points at a Google listing, and what it is to the client. */
export interface ListingLink {
  /** The href on the page. */
  href: string;
  /** Where it ends up after short links are followed. */
  resolved: string;
  ids: ListingIds;
  /** "own": the client's listing (matchedBy says which id); "other": a listing, but not the client's; "unknown": a listing address with no id we can read. */
  kind: "own" | "other" | "unknown";
  matchedBy?: ListingIdKind;
  name?: string;
  rel?: "dofollow" | "nofollow" | "ugc" | "sponsored";
  anchor?: string;
}

/** Classify an address (already resolved) against the client's own listing. Null when it is not a Google listing address. */
export function classifyListing(href: string, resolved: string, own: ListingIds): Pick<ListingLink, "kind" | "ids" | "matchedBy" | "name"> | null {
  const a = parseListingUrl(resolved);
  const first = resolved === href ? a : parseListingUrl(href);
  if (!a.isListing && !first.isListing) return null;
  const ids: ListingIds = { ...first.ids, ...a.ids };
  const matchedBy = matchOwnListing(ids, own);
  const name = a.name ?? first.name;
  if (matchedBy) return { kind: "own", ids, matchedBy, ...(name ? { name } : {}) };
  return { kind: Object.keys(ids).length ? "other" : "unknown", ids, ...(name ? { name } : {}) };
}

/** The listing side of a check, as kept on the plan item's last check. */
export interface ListingSide {
  /** A link to the client's own listing was found on the page. */
  found: boolean;
  ok: boolean;
  linkUrl?: string;
  resolvedUrl?: string;
  matchedBy?: ListingIdKind;
  rel?: "dofollow" | "nofollow" | "ugc" | "sponsored";
  anchor?: string;
  /** Links on the page to the client's own listing. */
  matches: number;
  /** Listing links to ANOTHER business (flagged: a link meant for the client's listing that lands on someone else's). */
  otherBusiness?: { url: string; resolvedUrl?: string; name?: string }[];
  /** Listing-looking links we could not read an id from. */
  unreadable?: number;
  /** Why the listing side could not be judged (the client has no listing saved). */
  note?: string;
}

export const POINTS_TO = ["website", "listing", "both"] as const;
export type PointsTo = (typeof POINTS_TO)[number];
export const POINTS_TO_LABEL: Record<PointsTo, string> = { website: "Website page", listing: "Google listing", both: "Both" };
export const POINTS_TO_SHORT: Record<PointsTo, string> = { website: "Website", listing: "Google listing", both: "Both" };

/** What a planned link points to: items made before FIX 16 have no field and are website links. */
export const pointsToOf = (i: { pointsTo?: PointsTo | string | null } | null | undefined): PointsTo => (i?.pointsTo === "listing" || i?.pointsTo === "both" ? i.pointsTo : "website");

/** Counts by what the links point to (cancelled links are left out unless asked for). */
export function pointsToCounts(items: readonly { pointsTo?: PointsTo | string | null; status?: string }[], opts: { includeCancelled?: boolean } = {}): Record<PointsTo, number> {
  const out: Record<PointsTo, number> = { listing: 0, website: 0, both: 0 };
  for (const i of items) {
    if (!opts.includeCancelled && i.status === "cancelled") continue;
    out[pointsToOf(i)]++;
  }
  return out;
}
