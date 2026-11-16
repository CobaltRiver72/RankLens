// FIX 17, stage 2: ONE rank per service per city per report.
//
// Before, "Your core services" took the best reading over every search that belongs to a service, "Results by service and city" took the market's best check, the
// wins took the first, and "Where you show up on Google" listed single searches: the same service in the same city read #1 in one place and #6 in the next
// (13 of 38 October drafts). Now there is one resolver. For a service in a city it picks ONE search (named), takes its Google rank and its map rank from that search's
// own check (the one the Google results table shows for it), and says the day of that check. The core services table, the results by service table and the wins all
// read it; the gate (consistency.ts) compares what they print.
//
// Which search: the market's own (the search whose check the market's Google or map cell came from). When the report's rankings hold that search, its row decides the
// numbers (so the Google results table says the same), otherwise the market's cell does. A search that has a Google reading and a map reading wins over one that has
// one. Core services shows the home city's market (the client's first listed city; else the first market of that service); if the service has no market, the best single
// search of the service. Pure.
import type { ClientReport } from "./monthly.ts";
import type { KeywordRank } from "./rankings.ts";
import type { MarketShareBlock, MarketShareRow } from "./marketShare.ts";
import { canonicalService, intentOf } from "../market/markets.ts";
import { listedOf } from "./reportSearches.ts";
import { marketReading } from "./resultWords.ts";
import { positionText } from "./numericResults.ts";
import { formatNumber } from "./formatNumber.ts";
import type { Measurement } from "./measurement.ts";

const key = (s: string) => s.toLocaleLowerCase().trim().replace(/\s+/g, " ");
const canon = (s: string) => canonicalService(s.split(/ in /i)[0]).toLowerCase();
const cap = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** One place's reading: the rank when there is one, the words the page prints, and whether a check was read at all. */
export interface PlaceRank { rank: number | null; text: string; checked: boolean }
export interface ServiceRank {
  /** The one search both numbers come from (null: the market names none). */
  keyword: string | null;
  city: string | null;
  /** yyyy-mm-dd of that search's check. */
  date: string | null;
  google: PlaceRank;
  map: PlaceRank;
  source: "rankings" | "market";
}

const NOT_CHECKED: PlaceRank = { rank: null, text: "Not checked", checked: false };

const rowPlace = (rank: number | null, m: Measurement | undefined, read: boolean): PlaceRank => {
  const text = positionText(rank, m, read);
  const checked = text !== "Not checked";
  const value = m ? m.value : rank;
  return { rank: checked && value != null && Number.isFinite(value) && value > 0 ? value : null, text, checked };
};
/** The numbers of one tracked search, as the Google results table prints them. */
export function rowRank(k: KeywordRank, device?: "mobile" | "desktop"): ServiceRank {
  const c = k.checkedOn;
  const date = (device === "mobile" ? c?.phone ?? c?.computer : c?.computer ?? c?.phone) ?? k.dates?.after ?? null;
  return {
    keyword: k.keyword,
    city: null,
    date: date ? String(date).slice(0, 10) : null,
    google: rowPlace(k.google.end, k.measurements?.google, k.computerRead !== false),
    map: rowPlace(k.map.end, k.measurements?.map, k.mapRead !== false),
    source: "rankings",
  };
}

const cellPlace = (cell: MarketShareRow | undefined): PlaceRank => {
  if (!cell) return NOT_CHECKED;
  const { rank, checked } = marketReading(cell);
  if (rank !== null) return { rank, text: `#${formatNumber(rank, 1)}`, checked: true };
  const outside = /^not in the top (\d+)\b/i.exec(cell.now);
  return checked && outside ? { rank: null, text: `Not in top ${outside[1]}`, checked: true } : NOT_CHECKED;
};
const checkedCount = (x: { google: PlaceRank; map: PlaceRank }) => Number(x.google.checked) + Number(x.map.checked);

/** The one reading of a market (a service in a city). */
export function marketRank(r: ClientReport, block: MarketShareBlock): ServiceRank {
  const org = block.rows.find((c) => c.place === "organic"), map = block.rows.find((c) => c.place === "mapPack");
  const area = block.id.split("|")[1];
  const city = area && area !== "near me" ? cap(area) : null;
  const rows = new Map((r.rankings?.keywords ?? []).map((k) => [key(k.keyword), k]));
  const device = r.rankings?.primaryDevice;
  // FIX 19 item 5: when the plain "service city" search is tracked ("auto detailing hilo"), THAT search is the market's reading, whatever other search read better; another search is used
  // only when the exact one is not tracked or has no reading (and the Based on column names the search that was used).
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactRe = city ? new RegExp(`^${esc(canon(block.title))}(?: in)? ${esc(key(area))}(?: [a-z]{2})?$`) : null;
  // FIX 24: with report searches set, only a listed search can be the market's reading (the market's own supporting search when it is listed, else a listed search of this service in this city).
  const L = listedOf(r);
  const sameMarket = (k: KeywordRank) => { const i = intentOf({ query: k.keyword, location: k.location ?? undefined } as never, r.client.cities ?? []); return i.service.toLowerCase() === block.id.split("|")[0] && key(i.area) === key(area ?? ""); };
  const listedHere = L ? [...rows.entries()].filter(([k, row]) => L.has(k) && sameMarket(row)).map(([k]) => k) : [];
  const exactTracked = (exactRe ? [...rows.keys()].filter((k) => exactRe.test(k)) : []).filter((k) => !L || L.has(k));
  const cands = [...new Set([...exactTracked, org?.supportingQuery, map?.supportingQuery, ...listedHere].filter((q): q is string => !!q).map(key))].filter((k) => !L || L.has(k));
  const made: ServiceRank[] = cands.map((kw) => {
    const row = rows.get(kw);
    const fromRow = row ? rowRank(row, device) : null;
    const sameOrg = key(org?.supportingQuery ?? "") === kw, sameMap = key(map?.supportingQuery ?? "") === kw;
    // A place the search's own row did not read falls back to the market's cell ONLY when that cell came from this same search.
    const google = fromRow?.google.checked ? fromRow.google : sameOrg ? cellPlace(org) : NOT_CHECKED;
    const mapP = fromRow?.map.checked ? fromRow.map : sameMap ? cellPlace(map) : NOT_CHECKED;
    const cellDate = (sameOrg ? org?.checkedAt : sameMap ? map?.checkedAt : null) ?? null;
    return { keyword: row?.keyword ?? org?.supportingQuery ?? map?.supportingQuery ?? kw, city, date: fromRow?.date ?? (cellDate ? String(cellDate).slice(0, 10) : null), google, map: mapP, source: fromRow ? "rankings" : "market" } as ServiceRank;
  });
  const exact = made.find((m) => exactTracked.includes(key(m.keyword ?? "")) && checkedCount(m) > 0);
  if (exact) return exact;
  if (!made.length) return L ? { keyword: null, city, date: null, google: NOT_CHECKED, map: NOT_CHECKED, source: "market" } : { keyword: null, city, date: null, google: cellPlace(org), map: cellPlace(map), source: "market" };
  // most readings first; on a tie the search the Google cell came from
  return made.sort((a, b) => checkedCount(b) - checkedCount(a) || Number(key(b.keyword ?? "") === key(org?.supportingQuery ?? "")) - Number(key(a.keyword ?? "") === key(org?.supportingQuery ?? "")))[0];
}

/** The home city's block of a service among the service's blocks: the first listed client city that has one, else the first block. */
const homeOf = (r: ClientReport, blocks: readonly MarketShareBlock[]): MarketShareBlock | undefined => {
  const cities = (r.client.cities ?? []).map((c) => c.trim().toLowerCase());
  return cities.map((c) => blocks.find((m) => m.id.split("|")[1] === c)).find(Boolean) ?? blocks[0];
};
/** The blocks in the order given, except that each service's home city takes the first of that service's places (so the first row of a service is the one Your core services shows). */
export function homeFirst(r: ClientReport, blocks: readonly MarketShareBlock[]): MarketShareBlock[] {
  const out = [...blocks];
  const by = new Map<string, number[]>();
  out.forEach((m, i) => by.set(canon(m.title), [...(by.get(canon(m.title)) ?? []), i]));
  for (const idxs of by.values()) {
    if (idxs.length < 2) continue;
    const mine = idxs.map((i) => out[i]), home = homeOf(r, mine)!;
    [home, ...mine.filter((m) => m !== home)].forEach((m, n) => { out[idxs[n]] = m; });
  }
  return out;
}

type Service = NonNullable<ClientReport["setup"]>["services"][number];
/** The one reading of a core service: its home city's market; with no market, its best single search. */
export function coreRank(r: ClientReport, service: Service): ServiceRank {
  const markets = (r.marketShare?.markets ?? []).filter((m) => canon(m.title) === canon(service.name));
  const cities = (r.client.cities ?? []).map((c) => c.trim().toLowerCase());
  const home = homeOf(r, markets);
  const L = listedOf(r);
  if (home) {
    const one = marketRank(r, home);
    if (checkedCount(one)) return one;
  }
  // FIX 24: the home city has no listed search; another city of the service that has one is the service's reading (else its best listed search below).
  if (L) for (const m of markets) { if (m === home) continue; const one = marketRank(r, m); if (checkedCount(one)) return one; }
  const accepted = new Set([service.query, ...(service.queries ?? [])].filter((q): q is string => !!q).map(key));
  const device = r.rankings?.primaryDevice;
  const mine = (r.rankings?.keywords ?? []).filter((k) => accepted.has(key(k.keyword)) && (!L || L.has(key(k.keyword)))).map((k) => rowRank(k, device));
  // a search that names the home city (the first listed) comes before one that names a later city, and before the plain search with no city
  const cityAt = (kw: string | null) => { const i = cities.findIndex((c) => c && key(kw ?? "").includes(c)); return i < 0 ? 99 : i; };
  const best = mine.sort((a, b) => checkedCount(b) - checkedCount(a) || cityAt(a.keyword) - cityAt(b.keyword) || (a.google.rank ?? 999) - (b.google.rank ?? 999) || (a.map.rank ?? 999) - (b.map.rank ?? 999))[0];
  return best ?? { keyword: null, city: null, date: null, google: NOT_CHECKED, map: NOT_CHECKED, source: "rankings" };
}

/** "Search “window tint naples” in Naples, checked 28 Oct": what a number is based on. */
export const basedOn = (x: Pick<ServiceRank, "keyword" | "city" | "date">): string => {
  if (!x.keyword) return "";
  const d = x.date ? new Date(`${x.date}T00:00:00Z`) : null;
  const day = d && !Number.isNaN(d.getTime()) ? `${d.getUTCDate()} ${d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}` : "";
  return `“${x.keyword}”${x.city && !key(x.keyword).includes(key(x.city)) ? ` in ${x.city}` : ""}${day ? `, checked ${day}` : ""}`;
};
