// ---------------------------------------------------------------------------
// Re-score a stored map grid scan for the right "you" (FIX 21). A scan stores, at every point, the businesses at their Google ranks (`top`, one key per
// rank: the listing's cid, else its place id, else its name) and the client's own rank. When the client's Google listing links to a DIFFERENT website
// (DecoTinting's listing links tintamerica.com), the scanner matched on the website, found no "you", and stored the client's own pin as a competitor: every
// point read "not found", the scan scored 0% where the real figure was 96%.
//
// The match, in this order, as the scanner's own `isYou` has it:
//   1. the client's listing id: a business key equal to the client's cid (or place id): that listing, alone. A sister branch on the same website is NOT "you".
//   2. the client's website: the businesses of the scan whose domain is the client's (or a sub-domain), when no business matched by id, and never a business
//      keyed by ANOTHER listing id when the client's own is known (a sister branch on the same website is another listing).
// Nothing else (no names): a name is the least sure of the three.
//
// Pure: the server and the tests load it. The points' ranks are recomputed from `top`; a point left out of the numbers (`suspect`) keeps what it had.
// ---------------------------------------------------------------------------

import { clientMetrics, type GridMetrics, type ScanPoint } from "./metrics.ts";

export interface RescoreIdentity {
  /** The client's Google cid (the number in its Maps link, "0x…:0x…" decimal form as the scan keys it). */
  cid?: string | null;
  /** The client's Google place id (ChIJ…), when a scan keyed businesses by it. */
  placeId?: string | null;
  /** The client's own website. */
  domain?: string | null;
}

export interface BusinessInfo {
  title?: string | null;
  domain?: string | null;
}

export type MatchedBy = "cid" | "placeId" | "domain";

const host = (raw: string | null | undefined): string => String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "");

/** The business keys of a scan that are the client, and how they were matched; none when nothing matches. */
export function ownKeysOf(points: readonly ScanPoint[], businesses: Readonly<Record<string, BusinessInfo>>, who: RescoreIdentity): { keys: string[]; matchedBy: MatchedBy | null } {
  const present = new Set<string>();
  for (const p of points) for (const k of p.top) if (k) present.add(k);
  const cid = who.cid ? String(who.cid) : "";
  if (cid && present.has(cid)) return { keys: [cid], matchedBy: "cid" };
  const place = who.placeId ? String(who.placeId) : "";
  if (place && present.has(place)) return { keys: [place], matchedBy: "placeId" };
  const own = host(who.domain);
  if (own) {
    // With the client's listing id known, a business keyed by ANOTHER listing id is another listing even on the client's website (a sister branch is not "you"),
    // the same rule as the scanner's isYou.
    const otherListing = (k: string) => (!!cid && /^\d+$/.test(k) && k !== cid) || (!!place && /^ChIJ/.test(k) && k !== place);
    const keys = [...present].filter((k) => {
      if (otherListing(k)) return false;
      const d = host(businesses[k]?.domain);
      return !!d && (d === own || d.endsWith(`.${own}`));
    });
    if (keys.length) return { keys, matchedBy: "domain" };
  }
  return { keys: [], matchedBy: null };
}

export interface RescoreResult {
  matchedBy: MatchedBy | null;
  /** The business key(s) taken as the client. */
  ownKeys: string[];
  /** The website the matched business has in the scan (null: none stored). When it is not the client's, the listing links to another site. */
  listingWebsite: string | null;
  before: GridMetrics;
  after: GridMetrics;
  /** Points whose rank changes: { row, col, before, after }. */
  changes: { row: number; col: number; before: number | null; after: number | null }[];
  /** Points, new ranks: every point of the scan with its re-read rank (what to write). */
  points: ScanPoint[];
}

/** The scan's points with the client's rank re-read from `top` for `who`, and the numbers before and after. Pure. */
export function rescorePoints(points: readonly ScanPoint[], businesses: Readonly<Record<string, BusinessInfo>>, who: RescoreIdentity): RescoreResult {
  const { keys, matchedBy } = ownKeysOf(points, businesses, who);
  const set = new Set(keys);
  const out: ScanPoint[] = [];
  const changes: RescoreResult["changes"] = [];
  for (const p of points) {
    if (p.suspect || !p.top.length || !keys.length) {
      out.push(p);
      continue;
    }
    let rank: number | null = null;
    for (let i = 0; i < p.top.length; i++) {
      if (set.has(p.top[i])) {
        rank = i + 1;
        break;
      }
    }
    if (rank !== p.rank) changes.push({ row: p.row, col: p.col, before: p.rank, after: rank });
    out.push({ ...p, rank });
  }
  return {
    matchedBy,
    ownKeys: keys,
    listingWebsite: keys.length ? host(businesses[keys[0]]?.domain) || null : null,
    before: clientMetrics(points),
    after: clientMetrics(out),
    changes,
    points: out,
  };
}
