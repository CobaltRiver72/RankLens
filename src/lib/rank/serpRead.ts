// ---------------------------------------------------------------------------
// What one stored Google check says about the client, in four facts: its best organic position, the page that ranks, how deep the check
// read, and where it is in the local pack (the Businesses box). One copy for qualify_keywords' result table, positions_table and the
// tests, so a keyword reads the same in all of them.
//
// "Own" is the rule the SERP Tracker uses: the client's host or a subdomain of it. A pack listing is a Business Profile and may carry no
// website, so it also matches on the client's phone number or its exact Business Profile name (as serpCheck.ts' isDomainMatch does).
//
// Pure: the server and the MCP load it.
// ---------------------------------------------------------------------------

import { wrappedDomain } from "../serp/goto.ts";

export interface SerpItemLike {
  type?: string;
  rankGroup?: number;
  rankAbsolute?: number;
  url?: string;
  domain?: string;
  title?: string;
  phone?: string;
}

export interface OwnIdentity {
  /** The client's own domain (no scheme, no www). */
  domain?: string | null;
  phone?: string | null;
  name?: string | null;
}

export interface SerpRead {
  /** The best organic place of the client (1 = top), null when it was looked for and not found. */
  position: number | null;
  /** The URL that ranks (the best-placed one), null when none does. */
  page: string | null;
  /** How many organic results the check read: "not found" means not in these. */
  depth: number;
  /** The local pack: `shown` = Google showed one; `position` = the client's place in it (null = not in it). */
  mapPack: { shown: boolean; position: number | null };
}

const host = (raw: string | undefined): string =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");
const digits = (raw: string | undefined | null): string => {
  const d = String(raw ?? "").replace(/\D+/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const nameKey = (raw: string | undefined | null): string => String(raw ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function ownHost(it: SerpItemLike, domain: string): boolean {
  if (!domain) return false;
  // A result wrapped as google.com/goto?url=... is the site it points to (FIX 21).
  const h = wrappedDomain(it) ?? host(it.domain || it.url);
  return !!h && (h === domain || h.endsWith(`.${domain}`));
}

export function readSerp(items: readonly SerpItemLike[] | null | undefined, who: OwnIdentity): SerpRead {
  const list = items ?? [];
  const domain = host(who.domain ?? undefined);
  const organic = list.filter((it) => it.type === "organic" && it.rankGroup != null).sort((a, b) => (a.rankGroup as number) - (b.rankGroup as number));
  const hit = organic.find((it) => ownHost(it, domain));
  const depth = organic.reduce((m, it) => Math.max(m, it.rankGroup as number), 0);
  const pack = list.filter((it) => it.type === "local_pack");
  const phone = digits(who.phone);
  const name = nameKey(who.name);
  const packAt = pack.findIndex((it) => ownHost(it, domain) || (!!phone && digits(it.phone) === phone) || (!!name && nameKey(it.title) === name));
  const packHit = packAt >= 0 ? pack[packAt] : null;
  return {
    position: hit ? (hit.rankGroup as number) : null,
    page: hit?.url ?? null,
    depth,
    mapPack: { shown: pack.length > 0, position: packHit ? (packHit.rankGroup ?? packAt + 1) : null },
  };
}

/** The pack cell in words: "#2", "not in pack", or "no pack" (Google showed none for this search). */
export const mapPackWord = (r: SerpRead["mapPack"]): string => (r.position != null ? `#${r.position}` : r.shown ? "not in pack" : "no pack");
