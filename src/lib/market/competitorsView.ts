// ---------------------------------------------------------------------------
// The Competitors view (handoff item C): who ranks in Google's organic results
// and who ranks in the map pack, separately, and who is in BOTH.
//
// Most local searches and clicks go to the map pack, so map competitors are
// major competitors. A business that ranks in both is the client's MAIN
// competitor: it is badged, listed first, and shown with its organic and map
// positions per keyword. One that is only in organic or only in maps is not.
//
// Built from the latest stored checks (organic top 10, map top 10). A map
// listing is matched to an organic domain by its website; with no website, by
// its name when that is a confident match of the domain's brand ("Ceramic Pro
// Naples" and ceramicpronaples.com); otherwise it stays maps-only, kept by its
// cid / place id (a business without a website still counts).
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { isDirectory, domainOf, type RankedItem } from "../rank/competitors.ts";
import { normalizeDomain } from "../projectDomain.ts";

export interface ViewCheck {
  keyword: string;
  device?: string;
  checkedAt: number;
  items: readonly RankedItem[];
}

export interface KeywordPos {
  keyword: string;
  /** Organic position in the top 10, or null. */
  organic: number | null;
  /** Map pack position in the top 10, or null. */
  maps: number | null;
}

export type Where = "both" | "organic" | "maps";

export interface CompetitorRow {
  key: string;
  name: string;
  domain: string | null;
  where: Where;
  /** Only the keywords it ranks on (in either), best first. */
  keywords: KeywordPos[];
  bestOrganic: number | null;
  bestMaps: number | null;
  organicKeywords: number;
  mapsKeywords: number;
  directory: boolean;
  /** How the business was matched to the domain, when a map listing had no website. */
  matchedBy?: "website" | "name";
  /** Its Google listing id, when it is in the map pack (what the business profile reads are keyed on). */
  cid?: string;
  rating?: number;
  votes?: number;
  category?: string;
  address?: string;
}

export interface CompetitorView {
  keywords: string[];
  /** The client's own organic and map positions on every keyword it was checked for. */
  own: KeywordPos[];
  /** In both: the main competitors. */
  both: CompetitorRow[];
  organicOnly: CompetitorRow[];
  mapsOnly: CompetitorRow[];
  /** Map checks exist at all (the map pack top 10 is switched on and has run). */
  hasMaps: boolean;
  hasOrganic: boolean;
}

const letters = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const GENERIC = new Set(["llc", "inc", "co", "corp", "the", "and", "of", "fl", "florida", "naples", "service", "services", "detailing", "detail", "auto", "autos", "car", "cars"]);

/** The brand part of a domain: its first label, letters only ("ceramic-pro-naples.com" → "ceramicpronaples"). */
export const brandOf = (domain: string) => letters((normalizeDomain(domain) ?? domain).split(".")[0] ?? "");

/**
 * Is this business name a confident match of the domain's brand? The name and the brand must agree once spaces and
 * punctuation are gone ("So Fresh So Clean Detailers" / sofreshsocleandetailers), or one must start with the other
 * with the shorter at least 8 letters and half the longer. A name that is mostly generic words ("Naples Auto Detailing")
 * never matches on its own.
 */
export function brandMatch(name: string, domain: string): boolean {
  const n = letters(name);
  const b = brandOf(domain);
  if (n.length < 6 || b.length < 6) return false;
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length && words.every((w) => GENERIC.has(w))) return false;
  if (n === b) return true;
  const [short, long] = n.length <= b.length ? [n, b] : [b, n];
  return short.length >= 8 && short.length >= long.length / 2 && long.startsWith(short);
}

/**
 * A site's position in a map check (Google Maps' businesses), or null when it isn't listed: matched by the listing's
 * website, or (no website) by a confident name match to the domain's brand or to one of `names`.
 */
export function mapsPositionOf(items: readonly RankedItem[], domain: string, names: readonly string[] = [], type: "maps" | "finder" = "maps", ownCid?: string | null): number | null {
  const want = normalizeDomain(domain);
  if (!want && !ownCid) return null;
  let best: number | null = null;
  for (const it of items) {
    if (it.type !== type || it.rankGroup == null) continue;
    const d = domainOf(it);
    const title = it.title ?? "";
    // The shop's own Google listing id first (as the profile comparison does): a listing with no website, or a different name, is still the shop.
    if (ownCid && it.cid && String(it.cid) === String(ownCid)) {
      if (best === null || it.rankGroup < best) best = it.rankGroup;
      continue;
    }
    if (!want) continue;
    const hit = d ? d === want || d.endsWith(`.${want}`) : !!title && (brandMatch(title, want) || names.some((n) => letters(n).length >= 6 && letters(n) === letters(title)));
    if (hit && (best === null || it.rankGroup < best)) best = it.rankGroup;
  }
  return best;
}

/** A site's position in a Local Finder check ("More places"): the same matching as the map list, on `finder` items. */
export const finderPositionOf = (items: readonly RankedItem[], domain: string, names: readonly string[] = [], ownCid?: string | null): number | null => mapsPositionOf(items, domain, names, "finder", ownCid);

interface Entity {
  key: string;
  name: string;
  domain: string | null;
  cid?: string;
  organic: Map<string, number>;
  maps: Map<string, number>;
  matchedBy?: "website" | "name";
  rating?: number;
  votes?: number;
  category?: string;
  address?: string;
}

const top = (items: readonly RankedItem[], type: string, n: number) =>
  items.filter((i) => i.type === type && i.rankGroup != null && i.rankGroup <= n).sort((a, b) => (a.rankGroup as number) - (b.rankGroup as number));

/** The check that stands for each keyword: the newest computer check, else the newest phone one (a keyword on both devices has two, and the phone's runs last). */
function newestPerKeyword(checks: readonly ViewCheck[]): ViewCheck[] {
  const by = new Map<string, ViewCheck>();
  const better = (c: ViewCheck, cur: ViewCheck) => {
    const cd = c.device === "mobile" ? 1 : 0;
    const ud = cur.device === "mobile" ? 1 : 0;
    return cd !== ud ? cd < ud : c.checkedAt > cur.checkedAt;
  };
  for (const c of checks) {
    const cur = by.get(c.keyword);
    if (!cur || better(c, cur)) by.set(c.keyword, c);
  }
  return [...by.values()];
}

export function buildCompetitorView(o: {
  organic: readonly ViewCheck[];
  maps: readonly ViewCheck[];
  ownDomain?: string | null;
  /** The client's business names (project name, Google Business name) for matching its map listing. */
  ownNames?: readonly string[];
  /** Chosen competitor domains, to mark. */
  top?: number;
}): CompetitorView {
  const N = o.top ?? 10;
  const own = normalizeDomain(o.ownDomain);
  const organic = newestPerKeyword(o.organic);
  const maps = newestPerKeyword(o.maps);
  const keywords = [...new Set([...organic, ...maps].map((c) => c.keyword))].sort();
  const isOwnDomain = (d: string | null | undefined) => !!own && !!d && (d === own || d.endsWith(`.${own}`));
  const isOwnName = (name: string) => !!own && (brandMatch(name, own) || (o.ownNames ?? []).some((n) => letters(n).length >= 6 && letters(n) === letters(name)));

  const entities = new Map<string, Entity>();
  const ownOrganic = new Map<string, number>();
  const ownMaps = new Map<string, number>();
  const ent = (key: string, init: () => Entity) => {
    let e = entities.get(key);
    if (!e) entities.set(key, (e = init()));
    return e;
  };

  // Organic: one entity per domain, its best position per keyword.
  for (const c of organic) {
    for (const it of top(c.items, "organic", N)) {
      const d = domainOf(it);
      if (!d || isDirectory(d)) continue;
      if (isOwnDomain(d)) {
        if (!ownOrganic.has(c.keyword)) ownOrganic.set(c.keyword, it.rankGroup as number);
        continue;
      }
      const e = ent(d, () => ({ key: d, name: d, domain: d, organic: new Map(), maps: new Map() }));
      if (!e.organic.has(c.keyword)) e.organic.set(c.keyword, it.rankGroup as number);
    }
  }
  const organicDomains = [...entities.values()].filter((e) => e.domain).map((e) => e.domain as string);

  // Maps: by website when it has one, else by a confident name match to an organic domain, else kept by its cid / name.
  for (const c of maps) {
    for (const it of top(c.items, "maps", N)) {
      const title = it.title ?? "";
      const rawDomain = domainOf(it);
      const d = rawDomain && !isDirectory(rawDomain) ? rawDomain : null;
      if (isOwnDomain(d) || (!d && title && isOwnName(title))) {
        if (!ownMaps.has(c.keyword)) ownMaps.set(c.keyword, it.rankGroup as number);
        continue;
      }
      let key: string;
      let matchedBy: Entity["matchedBy"];
      let domain: string | null = d;
      if (d) {
        key = d;
        matchedBy = "website";
      } else {
        const hit = title ? organicDomains.find((od) => brandMatch(title, od)) : undefined;
        if (hit) {
          key = hit;
          domain = hit;
          matchedBy = "name";
        } else {
          key = `cid:${(it as { cid?: string }).cid ?? letters(title) ?? it.rankGroup}`;
        }
      }
      // A listing owns the identity. Reuse its organic website row once, never a social host.
      if (it.cid) {
        const listingKey = `cid:${it.cid}`;
        const websiteRow = entities.get(key);
        if (!entities.has(listingKey) && websiteRow && !websiteRow.cid) {
          entities.delete(key);
          websiteRow.key = listingKey;
          entities.set(listingKey, websiteRow);
        }
        key = listingKey;
      }
      const e = ent(key, () => ({ key, name: title || d || key, domain, organic: new Map(), maps: new Map() }));
      if (title && (e.name === e.domain || !e.name)) e.name = title;
      e.cid ??= (it as { cid?: string }).cid;
      if (!e.maps.has(c.keyword)) e.maps.set(c.keyword, it.rankGroup as number);
      e.matchedBy ??= matchedBy;
      const x = it as { ratingValue?: number; ratingVotes?: number; category?: string; address?: string };
      if (x.ratingValue != null) e.rating = x.ratingValue;
      if (x.ratingVotes != null) e.votes = x.ratingVotes;
      if (x.category) e.category = x.category;
      if (x.address) e.address = x.address;
    }
  }

  const rows: CompetitorRow[] = [...entities.values()].map((e) => {
    const kws = [...new Set([...e.organic.keys(), ...e.maps.keys()])].map((k) => ({ keyword: k, organic: e.organic.get(k) ?? null, maps: e.maps.get(k) ?? null }));
    kws.sort((a, b) => Math.min(a.organic ?? 99, a.maps ?? 99) - Math.min(b.organic ?? 99, b.maps ?? 99) || a.keyword.localeCompare(b.keyword));
    const best = (m: Map<string, number>) => (m.size ? Math.min(...m.values()) : null);
    return {
      key: e.key,
      name: e.name,
      domain: e.domain,
      where: e.organic.size && e.maps.size ? "both" : e.organic.size ? "organic" : "maps",
      keywords: kws,
      bestOrganic: best(e.organic),
      bestMaps: best(e.maps),
      organicKeywords: e.organic.size,
      mapsKeywords: e.maps.size,
      directory: !!e.domain && isDirectory(e.domain),
      ...(e.matchedBy ? { matchedBy: e.matchedBy } : {}),
      ...(e.cid ? { cid: e.cid } : {}),
      ...(e.rating != null ? { rating: e.rating } : {}),
      ...(e.votes != null ? { votes: e.votes } : {}),
      ...(e.category ? { category: e.category } : {}),
      ...(e.address ? { address: e.address } : {}),
    };
  });
  const bestOf = (r: CompetitorRow) => Math.min(r.bestOrganic ?? 99, r.bestMaps ?? 99);
  // Real businesses before directories; then the most keywords; then the best position.
  const order = (a: CompetitorRow, b: CompetitorRow) =>
    Number(a.directory) - Number(b.directory) || b.keywords.length - a.keywords.length || bestOf(a) - bestOf(b) || a.name.localeCompare(b.name);
  const pick = (w: Where) => rows.filter((r) => r.where === w).sort(order);

  return {
    keywords,
    own: keywords.map((k) => ({ keyword: k, organic: ownOrganic.get(k) ?? null, maps: ownMaps.get(k) ?? null })),
    both: pick("both"),
    organicOnly: pick("organic"),
    mapsOnly: pick("maps"),
    hasMaps: maps.length > 0,
    hasOrganic: organic.length > 0,
  };
}
