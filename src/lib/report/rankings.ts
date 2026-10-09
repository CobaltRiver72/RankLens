// The Rankings section of the monthly client report: where the client's tracked keywords stood on Google and in the map pack at the START of the
// month against the END of it, side by side, and which keywords reached the top 3 or page 1. Built from the stored checks (the market store),
// never from anything RankLens guessed. A keyword with only one check in the month is shown at its end position with no "before".
//
// Pure: the server reads the stored checks (server/reportData.mjs) and passes them in; the report builder turns the result into words.

import { normalizeDomain } from "../projectDomain.ts";

export interface RankCheck {
  keyword: string;
  location?: string | null;
  device?: string | null;
  /** ms */
  checkedAt: number;
  items: readonly { type: string; rankGroup?: number | null; domain?: string; url?: string; title?: string; cid?: string; ratingValue?: number; ratingVotes?: number }[];
}
export interface RankIdentity {
  domain?: string | null;
  /** The client's own Google listing ids and name(s), to find it in a map pack when its listing has no website. */
  cids?: readonly string[];
  names?: readonly string[];
}

export interface KeywordRank {
  keyword: string;
  location: string | null;
  /** Position on Google's results (null: not in the results read). */
  google: { start: number | null; end: number | null };
  /** Position among the map listings (null: not listed). */
  map: { start: number | null; end: number | null };
  /** False when the keyword has only one check in the month: there is no "start" to compare. */
  comparable: boolean;
  startAt: number | null;
  endAt: number;
}

export interface RankingsPart {
  period: { start: string; end: string };
  keywords: KeywordRank[];
  summary: {
    tracked: number;
    comparable: number;
    googleTop3Now: number;
    googlePage1Now: number;
    googlePage1Start: number;
    reachedTop3: string[];
    reachedPage1: string[];
    leftPage1: string[];
    mapTop3Now: number;
    mapReachedTop3: string[];
  };
}

const plain = (t: unknown) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const domainOf = (it: { domain?: string; url?: string }) => normalizeDomain(it.domain) ?? normalizeDomain(it.url);

export function googlePosition(items: RankCheck["items"], domain: string | null | undefined): number | null {
  const want = normalizeDomain(domain ?? undefined);
  if (!want) return null;
  let best: number | null = null;
  for (const it of items) {
    if (it.type !== "organic" || it.rankGroup == null) continue;
    const d = domainOf(it);
    if (d && (d === want || d.endsWith(`.${want}`))) best = best === null ? it.rankGroup : Math.min(best, it.rankGroup);
  }
  return best;
}

/** The client's own listing among the map results (by website, Google listing id or name), the best-placed one. */
export function ownMapItem(items: RankCheck["items"], id: RankIdentity): RankCheck["items"][number] | null {
  const want = normalizeDomain(id.domain ?? undefined);
  const names = (id.names ?? []).map(plain).filter((n) => n.length >= 6);
  const cids = new Set(id.cids ?? []);
  let best: RankCheck["items"][number] | null = null;
  for (const it of items) {
    if (it.type !== "maps" || it.rankGroup == null) continue;
    const d = domainOf(it);
    const mine = (d && want && (d === want || d.endsWith(`.${want}`))) || (it.cid && cids.has(it.cid)) || (it.title && names.includes(plain(it.title)));
    if (mine && (best === null || it.rankGroup < (best.rankGroup as number))) best = it;
  }
  return best;
}

export function mapPosition(items: RankCheck["items"], id: RankIdentity): number | null {
  return ownMapItem(items, id)?.rankGroup ?? null;
}

const DAY = 86_400_000;
const monthBounds = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const start = Date.UTC(y, m - 1, 1);
  const end = Date.UTC(y, m, 1) - 1;
  const last = new Date(end).toISOString().slice(0, 10);
  return { start, end, startDay: `${month}-01`, endDay: last };
};

/** The first and last good check of each keyword for the month, by position. `organic` and `maps` are the stored checks (a few weeks either side of the month is enough). */
export function buildRankings(organic: readonly RankCheck[], maps: readonly RankCheck[], id: RankIdentity, month: string, opts: { max?: number } = {}): RankingsPart | null {
  const b = monthBounds(month);
  const desk = (cs: readonly RankCheck[]) => {
    const d = cs.filter((c) => (c.device ?? "desktop") !== "mobile");
    return d.length ? d : [...cs];
  };
  const keyOf = (c: RankCheck) => `${String(c.keyword).toLowerCase()}|${String(c.location ?? "").toLowerCase()}`;
  const group = (cs: readonly RankCheck[]) => {
    const m = new Map<string, RankCheck[]>();
    for (const c of desk(cs)) m.set(keyOf(c), [...(m.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
    return m;
  };
  const og = group(organic);
  const mg = group(maps);
  /** The check that stands for the start (the last one up to two days into the month, if within ten days before it; else the first in the month) and the end (the last in the month). */
  const ends = (cs: RankCheck[] | undefined) => {
    if (!cs?.length) return null;
    const inMonth = cs.filter((c) => c.checkedAt >= b.start && c.checkedAt <= b.end);
    if (!inMonth.length) return null;
    const end = inMonth[inMonth.length - 1];
    const before = cs.filter((c) => c.checkedAt < b.start + 2 * DAY && c.checkedAt >= b.start - 10 * DAY && c !== end);
    const start = before.length ? before[before.length - 1] : inMonth[0] !== end ? inMonth[0] : null;
    return { start, end };
  };
  const rows: KeywordRank[] = [];
  for (const key of new Set([...og.keys(), ...mg.keys()])) {
    const o = ends(og.get(key));
    const m = ends(mg.get(key));
    if (!o && !m) continue;
    const any = (o?.end ?? m?.end) as RankCheck;
    const comparable = !!(o?.start || m?.start);
    rows.push({
      keyword: any.keyword,
      location: any.location ?? null,
      google: { start: o?.start ? googlePosition(o.start.items, id.domain) : null, end: o ? googlePosition(o.end.items, id.domain) : null },
      map: { start: m?.start ? mapPosition(m.start.items, id) : null, end: m ? mapPosition(m.end.items, id) : null },
      comparable,
      startAt: o?.start?.checkedAt ?? m?.start?.checkedAt ?? null,
      endAt: Math.max(o?.end.checkedAt ?? 0, m?.end.checkedAt ?? 0),
    });
  }
  if (!rows.length) return null;
  const was = (r: KeywordRank, f: (n: number | null) => boolean) => r.comparable && f(r.google.start);
  const top3 = (n: number | null) => n != null && n <= 3;
  const p1 = (n: number | null) => n != null && n <= 10;
  const label = (r: KeywordRank) => r.keyword;
  // Order: keywords that reached the top 3, then page 1, then by places gained, then by position now: the good news first.
  const tier = (r: KeywordRank) => (top3(r.google.end) && was(r, (st) => !top3(st)) ? 3 : p1(r.google.end) && was(r, (st) => !p1(st)) ? 2 : 0);
  const gain = (r: KeywordRank) => (r.google.start != null && r.google.end != null ? r.google.start - r.google.end : r.google.start == null && r.google.end != null && r.comparable ? 30 - r.google.end : 0);
  rows.sort((a, b) => tier(b) - tier(a) || gain(b) - gain(a) || (a.google.end ?? 999) - (b.google.end ?? 999) || a.keyword.localeCompare(b.keyword));
  const cmp = rows.filter((r) => r.comparable);
  return {
    period: { start: b.startDay, end: b.endDay },
    keywords: rows.slice(0, opts.max ?? 25),
    summary: {
      tracked: rows.length,
      comparable: cmp.length,
      googleTop3Now: rows.filter((r) => top3(r.google.end)).length,
      googlePage1Now: rows.filter((r) => p1(r.google.end)).length,
      googlePage1Start: cmp.filter((r) => p1(r.google.start)).length,
      reachedTop3: rows.filter((r) => top3(r.google.end) && was(r, (s) => !top3(s))).map(label),
      reachedPage1: rows.filter((r) => p1(r.google.end) && was(r, (s) => !p1(s))).map(label),
      leftPage1: rows.filter((r) => !p1(r.google.end) && was(r, p1)).map(label),
      mapTop3Now: rows.filter((r) => top3(r.map.end)).length,
      mapReachedTop3: rows.filter((r) => top3(r.map.end) && r.comparable && !top3(r.map.start)).map(label),
    },
  };
}
