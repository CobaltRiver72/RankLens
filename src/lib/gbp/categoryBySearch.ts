// ---------------------------------------------------------------------------
// Which Google category the client shows as, search by search (free: the stored Google Maps checks already carry it).
//
// Google Maps shows a business under the category that fits the search, chosen from its primary and additional categories
// (NVS Customs, 2026-10-15: "Window tinting service" on 8 tint searches, "Car detailing service" on its 2 PPF searches).
// For each tracked keyword, from its newest good Google Maps check, this gives:
//   - the category Google showed for the client (and where it ranked);
//   - the categories the top 3 and top 10 businesses showed;
//   - whether that category fits the keyword's service ("Window tinting service" fits a tint search, "Car detailing service" does not fit PPF);
//   - the gap: a category most of the top 5 rivals show on that search that the client does not list at all, with the count
//     ("4 of the top 5"). "List" = any category on the client's listing in any of these checks, or saved on its Business Profile.
//
// EVIDENCE, never a decision: the owner changes the profile, RankLens never does. Pure: the app, the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { mapsPositionOf } from "../market/competitorsView.ts";
import { canonicalService } from "../market/markets.ts";
import { keywordServiceOf, serviceOrder, type ServiceLite } from "../rank/keywordService.ts";
import type { ListingItem } from "../client/ownListing.ts";

/** How many of the businesses ranked below/above the client count as "the top rivals" for the gap. */
export const RIVAL_WINDOW = 5;

export interface CategoryCheck {
  keyword: string;
  location?: string;
  checkedAt: number;
  items: readonly ListingItem[];
}

export interface TrackedKw {
  query: string;
  location?: string;
  tags?: string[];
  status?: "active" | "retired";
}

export interface CatCount {
  category: string;
  count: number;
  /** Businesses in that window (top 3, top 10) that showed any category. */
  of: number;
}

export interface CategoryGap {
  category: string;
  /** Top rivals showing it, of the top RIVAL_WINDOW rivals read. */
  count: number;
  of: number;
  /** The rivals that show it, best ranked first. */
  rivals: string[];
  /** The category belongs to this keyword's service (a rival category about something else is a weaker finding). */
  fitsService: boolean | null;
}

export interface KeywordCategoryRow {
  keyword: string;
  location: string | null;
  /** The client's service for this keyword (its own name for it: "Car Window Tinting"). */
  service: string;
  /** Market's label for it ("Window tinting", "PPF"), or null when RankLens has no rule for it. */
  serviceKind: string | null;
  /** `no-check`: no Google Maps check of this keyword; `not-in-check`: the client is not in the newest one. */
  state: "ok" | "no-check" | "not-in-check";
  checkedAt: number | null;
  /** The client's rank in that check. */
  rank: number | null;
  /** The category Google showed for the client on this search. */
  shown: string | null;
  /** Its other categories this check showed. */
  shownAlso: string[];
  /** The service the shown category is about, by the same rules ("Window tinting"). */
  shownKind: string | null;
  /** The shown category fits this keyword's service; null when either side is unknown. */
  matches: boolean | null;
  top3: CatCount[];
  top10: CatCount[];
  /** The categories most of the top rivals show that the client does not list, biggest first. */
  gaps: CategoryGap[];
}

export interface ServiceCategoryRow {
  service: string;
  serviceKind: string | null;
  keywords: number;
  /** Keywords with a check the client is in. */
  read: number;
  /** The categories shown for the client across them, most often first. */
  shown: { category: string; times: number }[];
  /** How many of the read keywords show a category that fits this service. */
  matching: number;
  /** The categories the top 10 show across these searches, most businesses first ("Car detailing service": 16 of 20 places). */
  top10: { category: string; count: number; of: number }[];
  /** Gap categories recurring across the service's searches. */
  gaps: { category: string; searches: number; of: number; fitsService: boolean | null; best: { count: number; of: number } }[];
}

export interface CategoryBySearch {
  keywords: KeywordCategoryRow[];
  services: ServiceCategoryRow[];
  /** Plain-words findings, each with its evidence; never a decision. */
  findings: string[];
  /** Every category on the client's listing that the gap compares against (shown, additional and saved). */
  clientLists: string[];
  /** The client's own additional categories are known (from a check or its saved profile); false = the gap can only compare the shown ones. */
  listKnown: boolean;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const same = (a: string, b: string) => norm(a) === norm(b);
const nameOf = (it: ListingItem) => it.title || it.domain || "A business";

/** The service a Google category is about ("Window tinting service" → "Window tinting"; "Auto body shop" → null: no rule). */
export function categoryKind(category: string | null | undefined): string | null {
  if (!category) return null;
  const label = canonicalService(category, undefined, { contain: true });
  // canonicalService hands back the cleaned words for a category it has no rule for: only a known label counts.
  return KNOWN_KINDS.has(label) ? label : null;
}
const KNOWN_KINDS = new Set(["PPF", "Window tinting", "Ceramic coating", "Auto detailing", "Boat detailing"]);

/** The service kind of a client's service name or keyword: null when Market has no rule for it. */
const kindOfService = (name: string): string | null => {
  const label = canonicalService(name, undefined, { contain: true });
  return KNOWN_KINDS.has(label) ? label : null;
};

function countCategories(items: readonly ListingItem[]): CatCount[] {
  const withCat = items.filter((i) => i.category);
  const by = new Map<string, { category: string; count: number }>();
  for (const i of withCat) {
    const k = norm(i.category!);
    const e = by.get(k) ?? { category: i.category!, count: 0 };
    e.count++;
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)).map((e) => ({ category: e.category, count: e.count, of: withCat.length }));
}

/**
 * The client's categories by search. `checks`: the newest good Google Maps check of each keyword (the market store's `latest?kind=maps`),
 * `keywords`: the client's tracked keywords (retired ones are left out), `identity`: how the client's own row is found (rank/mapsPosition.ts
 * mapsIdentity), `saved`: the categories saved on its Business Profile (Client → Business Profile), `services`: its services for grouping.
 * `service`: only this service (its name or Market's label, any case).
 */
export function categoryBySearch(input: {
  checks: readonly CategoryCheck[];
  keywords: readonly TrackedKw[];
  identity: { domain: string; names: readonly string[]; cid: string | null };
  saved?: { primary?: string | null; additional?: readonly string[] | null };
  services?: readonly ServiceLite[];
  service?: string;
}): CategoryBySearch {
  const services = input.services ?? [];
  const ownRank = (c: CategoryCheck) => mapsPositionOf(c.items as never, input.identity.domain, input.identity.names, "maps", input.identity.cid);

  // The newest check of each keyword.
  const newest = new Map<string, CategoryCheck>();
  for (const c of input.checks) {
    const k = norm(c.keyword);
    const cur = newest.get(k);
    if (!cur || c.checkedAt > cur.checkedAt) newest.set(k, c);
  }

  // Every category on the client's listing: any it was shown as, its additional ones, and the saved ones.
  const lists: string[] = [];
  const addList = (x: unknown) => {
    if (typeof x === "string" && x.trim() && !lists.some((y) => same(y, x))) lists.push(x.trim());
  };
  let listKnown = false;
  addList(input.saved?.primary);
  for (const x of input.saved?.additional ?? []) addList(x);
  if (input.saved?.primary || (input.saved?.additional ?? []).length) listKnown = true;
  const ownItem = new Map<string, ListingItem | null>();
  for (const [k, c] of newest) {
    const pos = ownRank(c);
    const it = pos == null ? null : c.items.find((x) => x.type === "maps" && x.rankGroup === pos) ?? null;
    ownItem.set(k, it);
  }
  for (const c of input.checks) {
    const pos = ownRank(c);
    const it = pos == null ? null : c.items.find((x) => x.type === "maps" && x.rankGroup === pos);
    if (!it) continue;
    addList(it.category);
    if (Array.isArray(it.additionalCategories)) {
      listKnown = true;
      for (const x of it.additionalCategories) addList(x);
    }
  }

  const rows: KeywordCategoryRow[] = [];
  const seen = new Set<string>();
  for (const kw of input.keywords) {
    if (kw.status === "retired") continue;
    const key = norm(kw.query);
    if (seen.has(key)) continue;
    seen.add(key);
    const svc = keywordServiceOf(kw, services);
    const serviceKind = kindOfService(svc.service) ?? kindOfService(kw.query);
    const base = { keyword: kw.query, location: kw.location ?? null, service: svc.service, serviceKind };
    const c = newest.get(key);
    if (!c) {
      rows.push({ ...base, state: "no-check", checkedAt: null, rank: null, shown: null, shownAlso: [], shownKind: null, matches: null, top3: [], top10: [], gaps: [] });
      continue;
    }
    const maps = c.items.filter((i) => i.type === "maps" && i.rankGroup != null).sort((a, b) => a.rankGroup! - b.rankGroup!);
    const own = ownItem.get(key) ?? null;
    const rank = own?.rankGroup ?? null;
    const top3 = countCategories(maps.slice(0, 3));
    const top10 = countCategories(maps.slice(0, 10));
    const shown = own?.category ?? null;
    const shownKind = categoryKind(shown);
    const matches = shown && serviceKind && shownKind ? shownKind === serviceKind : null;
    // The gap: the top rivals (not the client) and the categories most of them show that the client does not list at all.
    const rivals = maps.filter((i) => i !== own).slice(0, RIVAL_WINDOW);
    const gaps: CategoryGap[] = [];
    if (own && rivals.length >= 3) {
      const by = new Map<string, { category: string; who: string[] }>();
      for (const r of rivals) {
        if (!r.category) continue;
        const e = by.get(norm(r.category)) ?? { category: r.category, who: [] };
        e.who.push(nameOf(r));
        by.set(norm(r.category), e);
      }
      for (const e of by.values()) {
        if (e.who.length * 2 <= rivals.length) continue; // most of them
        if (lists.some((y) => same(y, e.category))) continue; // the client lists it
        const kind = categoryKind(e.category);
        gaps.push({ category: e.category, count: e.who.length, of: rivals.length, rivals: e.who, fitsService: serviceKind && kind ? kind === serviceKind : null });
      }
      gaps.sort((a, b) => Number(b.fitsService === true) - Number(a.fitsService === true) || b.count - a.count || a.category.localeCompare(b.category));
    }
    rows.push({
      ...base,
      state: own ? "ok" : "not-in-check",
      checkedAt: c.checkedAt,
      rank,
      shown,
      shownAlso: (own?.additionalCategories ?? []).filter((x) => typeof x === "string" && x && (!shown || !same(x, shown))),
      shownKind,
      matches,
      top3,
      top10,
      gaps,
    });
  }

  const want = input.service ? norm(input.service) : null;
  const wanted = want ? rows.filter((r) => norm(r.service) === want || (r.serviceKind && norm(r.serviceKind) === want)) : rows;

  // By service: what Google shows the client as across that service's searches.
  const order = serviceOrder(services);
  const byService = new Map<string, KeywordCategoryRow[]>();
  for (const r of wanted) byService.set(r.service, [...(byService.get(r.service) ?? []), r]);
  const serviceRows: ServiceCategoryRow[] = [...byService.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([service, rs]) => {
      const read = rs.filter((r) => r.state === "ok");
      const shownBy = new Map<string, { category: string; times: number }>();
      for (const r of read)
        if (r.shown) {
          const e = shownBy.get(norm(r.shown)) ?? { category: r.shown, times: 0 };
          e.times++;
          shownBy.set(norm(r.shown), e);
        }
      const gapBy = new Map<string, ServiceCategoryRow["gaps"][number]>();
      for (const r of read)
        for (const g of r.gaps) {
          const e = gapBy.get(norm(g.category)) ?? { category: g.category, searches: 0, of: read.length, fitsService: g.fitsService, best: { count: g.count, of: g.of } };
          e.searches++;
          if (g.count / g.of > e.best.count / e.best.of) e.best = { count: g.count, of: g.of };
          gapBy.set(norm(g.category), e);
        }
      const topBy = new Map<string, { category: string; count: number }>();
      let places = 0;
      for (const r of read) {
        for (const c of r.top10) {
          const e = topBy.get(norm(c.category)) ?? { category: c.category, count: 0 };
          e.count += c.count;
          topBy.set(norm(c.category), e);
        }
        places += r.top10[0]?.of ?? 0;
      }
      return {
        service,
        serviceKind: rs[0].serviceKind,
        keywords: rs.length,
        read: read.length,
        shown: [...shownBy.values()].sort((a, b) => b.times - a.times || a.category.localeCompare(b.category)),
        matching: read.filter((r) => r.matches === true).length,
        top10: [...topBy.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)).map((e) => ({ ...e, of: places })),
        gaps: [...gapBy.values()].sort((a, b) => Number(b.fitsService === true) - Number(a.fitsService === true) || b.searches - a.searches || a.category.localeCompare(b.category)),
      };
    });

  return { keywords: wanted, services: serviceRows, findings: findingsOf(serviceRows, wanted, listKnown), clientLists: lists, listKnown };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The findings in plain words, each with its evidence. Never advice to change something: the owner decides. */
function findingsOf(services: readonly ServiceCategoryRow[], rows: readonly KeywordCategoryRow[], listKnown: boolean): string[] {
  const out: string[] = [];
  for (const s of services) {
    if (!s.read) continue;
    const label = s.service;
    const shown = s.shown.map((x) => (s.read > 1 ? `${x.category} (${x.times} of ${s.read})` : x.category)).join(", ");
    if (s.shown.length) {
      const fit = s.serviceKind ? (s.matching === s.read ? ` That fits ${label}.` : s.matching === 0 ? ` That does not fit ${label}.` : ` ${s.matching} of ${s.read} fit ${label}.`) : "";
      out.push(`On ${label} searches (${plural(s.read, "search", "searches")} read) Google shows you as ${shown}.${fit}`);
    }
    const top = s.top10[0];
    if (top && top.of) {
      const yours = s.shown.some((x) => x.category.toLowerCase() === top.category.toLowerCase());
      out.push(`The top 10 on ${label} searches mostly show ${top.category} (${top.count} of ${top.of} places)${yours ? ", the same as you" : ", not what Google shows for you"}.`);
    }
    for (const g of s.gaps) {
      const best = `${g.best.count} of the top ${g.best.of}`;
      out.push(
        `On ${label} searches the rivals show ${g.category} (${best} at best${s.read > 1 ? `, a gap on ${g.searches} of ${s.read} searches` : ""}) and ${listKnown ? "you don't list it" : "it is not among the categories we can see on your listing"}.`,
      );
    }
  }
  const missing = rows.filter((r) => r.state === "no-check").length;
  const outside = rows.filter((r) => r.state === "not-in-check").length;
  if (missing) out.push(`${plural(missing, "tracked keyword")} ${missing === 1 ? "has" : "have"} no Google Maps check yet, so ${missing === 1 ? "it is" : "they are"} left out.`);
  if (outside) out.push(`You are not in the newest Google Maps check of ${plural(outside, "search", "searches")}, so Google showed no category for you there.`);
  return out;
}
