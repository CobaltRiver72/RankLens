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
  /** False when no map check of this keyword is stored for the month: its map positions are then "not checked", not "not listed". Absent in a part stored before this was kept (read as true). */
  mapRead?: boolean;
  /** Position on Google on a PHONE (the same keyword checked on a phone): absent when no phone check of it is stored. */
  phone?: { start: number | null; end: number | null };
  /** Where it stood when the SEO work began (the check nearest the start date, 14 days either way), on a computer, a phone and the map. Absent: no start date. `checked` false: no check that early. */
  since?: { checked: boolean; google: number | null; phone: number | null; map: number | null };
  /** 1: a money keyword (the owner's main searches), 2: the rest. Set by `withTiers`, from the client's tracked keywords. */
  tier?: 1 | 2;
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
    /** Counts a month ago (comparable keywords only) and at the start of the work, to put a change next to each count. */
    googleTop3Start?: number;
    mapTop3Start?: number;
    phone?: { tracked: number; page1Now: number; top3Now: number };
    /** Of the keywords checked at the start of the work: how many were on page 1, in Google's top 3 and in the map's top 3 then, and how many now. */
    sinceStart?: { checked: number; page1: { start: number; now: number }; top3: { start: number; now: number }; mapTop3: { start: number; now: number } };
    /** The biggest moves on Google (a computer) over the month, up and down, up to three each. `from`/`to` null: not in the results read. */
    moves?: { up: Move[]; down: Move[] };
  };
}
export interface Move {
  keyword: string;
  from: number | null;
  to: number | null;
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
export function buildRankings(organic: readonly RankCheck[], maps: readonly RankCheck[], id: RankIdentity, month: string, opts: { max?: number; startedOn?: string | null } = {}): RankingsPart | null {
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
  // The same keyword checked on a phone: only checks made on a phone, never a computer's standing in for it.
  const phoneChecks = organic.filter((c) => c.device === "mobile");
  const pgr = new Map<string, RankCheck[]>();
  for (const c of phoneChecks) pgr.set(keyOf(c), [...(pgr.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
  const startMs = opts.startedOn && /^\d{4}-\d{2}-\d{2}$/.test(opts.startedOn) ? Date.parse(`${opts.startedOn}T00:00:00Z`) : null;
  /** The check that stands for the start of the work: the first one on or after the start day (up to 14 days on), else the last one up to 14 days before. */
  const atStart = (cs: RankCheck[] | undefined) => {
    if (!cs?.length || startMs == null) return null;
    return cs.find((c) => c.checkedAt >= startMs && c.checkedAt <= startMs + 14 * DAY) ?? [...cs].reverse().find((c) => c.checkedAt < startMs && c.checkedAt >= startMs - 14 * DAY) ?? null;
  };
  const allOrganic = new Map<string, RankCheck[]>();
  for (const c of organic) if ((c.device ?? "desktop") !== "mobile") allOrganic.set(keyOf(c), [...(allOrganic.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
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
  for (const key of new Set([...og.keys(), ...mg.keys(), ...pgr.keys()])) {
    const o = ends(og.get(key));
    const m = ends(mg.get(key));
    const ph = ends(pgr.get(key));
    if (!o && !m && !ph) continue;
    const s0 = atStart(allOrganic.get(key) ?? og.get(key));
    const sp = atStart(pgr.get(key));
    const sm = atStart(mg.get(key));
    const any = (o?.end ?? m?.end ?? ph?.end) as RankCheck;
    const comparable = !!(o?.start || m?.start);
    rows.push({
      keyword: any.keyword,
      location: any.location ?? null,
      google: { start: o?.start ? googlePosition(o.start.items, id.domain) : null, end: o ? googlePosition(o.end.items, id.domain) : null },
      map: { start: m?.start ? mapPosition(m.start.items, id) : null, end: m ? mapPosition(m.end.items, id) : null },
      ...(ph ? { phone: { start: ph.start ? googlePosition(ph.start.items, id.domain) : null, end: googlePosition(ph.end.items, id.domain) } } : {}),
      ...(startMs != null ? { since: { checked: !!(s0 || sp || sm), google: s0 ? googlePosition(s0.items, id.domain) : null, phone: sp ? googlePosition(sp.items, id.domain) : null, map: sm ? mapPosition(sm.items, id) : null } } : {}),
      mapRead: !!m,
      comparable,
      startAt: o?.start?.checkedAt ?? m?.start?.checkedAt ?? null,
      endAt: Math.max(o?.end.checkedAt ?? 0, m?.end.checkedAt ?? 0, ph?.end.checkedAt ?? 0),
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
  const rank = (n: number | null) => (n == null ? 101 : n);
  const places = (r: KeywordRank) => rank(r.google.start) - rank(r.google.end);
  const moves = (xs: KeywordRank[]): Move[] => xs.slice(0, 3).map((r) => ({ keyword: r.keyword, from: r.google.start, to: r.google.end }));
  const movable = cmp.filter((r) => r.google.start != null || r.google.end != null);
  const checkedSince = rows.filter((r) => r.since?.checked);
  const phoneRows = rows.filter((r) => r.phone);
  return {
    period: { start: b.startDay, end: b.endDay },
    keywords: rows.slice(0, opts.max ?? 60),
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
      googleTop3Start: cmp.filter((r) => top3(r.google.start)).length,
      mapTop3Start: cmp.filter((r) => top3(r.map.start)).length,
      ...(phoneRows.length ? { phone: { tracked: phoneRows.length, page1Now: phoneRows.filter((r) => p1(r.phone!.end)).length, top3Now: phoneRows.filter((r) => top3(r.phone!.end)).length } } : {}),
      ...(checkedSince.length ? { sinceStart: { checked: checkedSince.length, page1: { start: checkedSince.filter((r) => p1(r.since!.google)).length, now: checkedSince.filter((r) => p1(r.google.end)).length }, top3: { start: checkedSince.filter((r) => top3(r.since!.google)).length, now: checkedSince.filter((r) => top3(r.google.end)).length }, mapTop3: { start: checkedSince.filter((r) => top3(r.since!.map)).length, now: checkedSince.filter((r) => top3(r.map.end)).length } } } : {}),
      moves: { up: moves(movable.filter((r) => places(r) > 0).sort((a, b) => places(b) - places(a) || a.keyword.localeCompare(b.keyword))), down: moves(movable.filter((r) => places(r) < 0).sort((a, b) => places(a) - places(b) || a.keyword.localeCompare(b.keyword))) },
    },
  };
}

/** The tracked keywords' tiers onto a rankings part: a money keyword (the owner's main searches) is tier 1, the rest tier 2. A part stored before tiers existed is returned as it was. */
export function withTiers(part: RankingsPart, tracked: readonly { query: string; tier?: string; status?: string }[]): RankingsPart {
  const money = new Set(tracked.filter((k) => k.tier === "money" && k.status !== "retired").map((k) => String(k.query).trim().toLowerCase().replace(/\s+/g, " ")));
  return { ...part, keywords: part.keywords.map((k) => ({ ...k, tier: money.has(k.keyword.trim().toLowerCase().replace(/\s+/g, " ")) ? (1 as const) : (2 as const) })) };
}

/** The keywords a report table shows: main (money) ones first, then the rest in the order they came; at most `max`. What is left out is counted, with how many of those are on page 1. */
export function tableKeywords(part: RankingsPart, max = 15): { shown: KeywordRank[]; rest: { count: number; page1: number } } {
  const sorted = part.keywords.map((k, i) => ({ k, i })).sort((a, b) => (a.k.tier ?? 2) - (b.k.tier ?? 2) || a.i - b.i).map((x) => x.k);
  const shown = sorted.slice(0, max);
  const rest = sorted.slice(max);
  // `tracked` counts every keyword; the stored list can be shorter than it (an old report cut it at 25), so what is left out is whatever the count says.
  const unseen = Math.max(0, part.summary.tracked - part.keywords.length);
  return { shown, rest: { count: rest.length + unseen, page1: rest.filter((k) => k.google.end != null && k.google.end <= 10).length } };
}

/**
 * The report table's searches: the ones with a position somewhere (computer, phone or the map, now) or that moved (they had one a month ago), main searches first and at most `max`;
 * the listed ones past `max` are counted (with how many are on page 1), and the searches that show nowhere are counted apart, to be said once in a line.
 */
export function splitKeywords(part: RankingsPart, max = 15): { shown: KeywordRank[]; moreListed: { count: number; page1: number }; nowhere: number } {
  const sorted = part.keywords.map((k, i) => ({ k, i })).sort((a, b) => (a.k.tier ?? 2) - (b.k.tier ?? 2) || a.i - b.i).map((x) => x.k);
  const has = (n: number | null | undefined) => n != null;
  const listed = sorted.filter((k) => has(k.google.end) || has(k.phone?.end) || has(k.map.end) || (k.comparable && (has(k.google.start) || has(k.phone?.start) || has(k.map.start))));
  const shown = listed.slice(0, max);
  const more = listed.slice(max);
  // `tracked` counts every keyword; a part stored before this kept a shorter list than it, so whatever the count says is left over is searches that show nowhere in what we read.
  const unseen = Math.max(0, part.summary.tracked - part.keywords.length);
  return { shown, moreListed: { count: more.length, page1: more.filter((k) => k.google.end != null && k.google.end <= 10).length }, nowhere: sorted.length - listed.length + unseen };
}
