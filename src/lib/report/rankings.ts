// The Rankings section of the monthly client report: where the client's tracked keywords stood on Google and in the map pack at the START of the
// month against the END of it, side by side, and which keywords reached the top 3 or page 1. Built from the stored checks (the market store),
// never from anything RankLens guessed. A keyword with only one check in the month is shown at its end position with no "before".
//
// Pure: the server reads the stored checks (server/reportData.mjs) and passes them in; the report builder turns the result into words.

import { comparisonProblem, type Measurement } from "./measurement.ts";
import type { ProfileRank } from "./profiles.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { wrappedDomain } from "../serp/goto.ts";
import { normKey, type SectionSelection } from "./selection.ts";
import { dayIn, monthWindow } from "./clientZone.ts";
import { THIN_ANSWER_MIN } from "../grid/metrics.ts";
import { CLEAN_READING } from "./measurement.ts";

export interface RankCheck {
  keyword: string;
  location?: string | null;
  device?: string | null;
  checkedFrom?: string | { label?: string } | null;
  /** ms */
  checkedAt: number;
  source?: string;
  status?: string;
  depth?: number;
  /** FIX 21 item 4: when the check was set aside as broken (Google reported no results, most results out of state). null/absent = in use. Set by the stored check's own flag (set_serp_check_aside); a report never reads a set-aside check. */
  asideAt?: number | null;
  /** Where the check was made from, as it was stored ("Kissimmee, FL", "Shop pin", "ZIP 34741"); absent on checks stored before it was kept. */
  items: readonly { type: string; rankGroup?: number | null; domain?: string; url?: string; title?: string; cid?: string; ratingValue?: number; ratingVotes?: number }[];
}
export interface RankIdentity {
  domain?: string | null;
  /** The client's own Google listing ids and name(s), to find it in a map pack when its listing has no website. */
  cids?: readonly string[];
  names?: readonly string[];
  /**
   * The client's OWN listing id (the confirmed pin's, else the saved listing link's: lib/client/listingId.ts). When it is known, a map result
   * with a different listing id is another listing, even on the same website: a client with two branches (Eclipse: Sturgis and Elkhart) was
   * reported at the better of the two. Without it, the website / listing ids in `cids` / name decide as before.
   */
  cid?: string | null;
}

export interface KeywordRank {
  keyword: string;
  location: string | null;
  /** Where the Google (computer) check this row ends on was made from: "Kissimmee, FL", "Shop pin", "ZIP 34741". Absent when the check did not say (stored before 2026-10-06). */
  from?: string;
  /** Position on Google's results (null: not in the results read). */
  google: { start: number | null; end: number | null };
  /** Position among the map listings (null: not listed). */
  map: { start: number | null; end: number | null };
  /** False when no map check of this keyword is stored for the month: its map positions are then "not checked", not "not listed". Absent in a part stored before this was kept (read as true). */
  mapRead?: boolean;
  googleComparable?: boolean;
  mapComparable?: boolean;
  measurements?: { google: Measurement; map: Measurement };
  comparisonNotes?: string[];
  /** Position on Google on a PHONE (the same keyword checked on a phone): absent when no phone check of it is stored. */
  phone?: { start: number | null; end: number | null };
  /** Readability of the phone result, when it is the secondary device. */
  phoneMeasurement?: Measurement;
  /** False when no computer check of this keyword is stored for the period (only a phone's): its computer position is then "not checked", never "not showing". Absent in a part stored before this was kept (read as true). */
  computerRead?: boolean;
  /** The day (yyyy-mm-dd) of the check each device's "now" comes from: a computer and a phone are checked on different days and rank differently, so each says when. null: no check on that device. */
  checkedOn?: { computer: string | null; phone: string | null };
  checkedFrom?: string;
  /** Where it stood when the SEO work began (the check nearest the start date, 14 days either way), on a computer, a phone and the map. Absent: no start date. `checked` false: no check that early. */
  since?: { checked: boolean; google: number | null; phone: number | null; map: number | null; googleChecked?: boolean; mapChecked?: boolean };
  /** 1: a money keyword (the owner's main searches), 2: the rest. Set by `withTiers`, from the client's tracked keywords. */
  tier?: 1 | 2;
  /** The days of the two checks this row compares (the before and the after), when a report's choices set them (or always, from a report built after dates were kept). */
  dates?: { before: string | null; after: string | null };
  /** False when the keyword has only one check in the month: there is no "start" to compare. */
  comparable: boolean;
  startAt: number | null;
  endAt: number;
}

export interface RankingsPart {
  /** True when the report's choices set the comparison (a section default or a row's own days): every row then prints its own dates. */
  datesShown?: boolean;
  profiles?: ProfileRank[];
  primaryDevice?: "mobile" | "desktop";
  period: { start: string; end: string };
  /** The client's own time zone the month was cut in (FIX 21 item 1); absent on a report built before: UTC. */
  zone?: string;
  keywords: KeywordRank[];
  /** Unfiltered cohort, retained for headline counts and device conversion. */
  cohortKeywords?: KeywordRank[];
  summary: {
    tracked: number;
    /** Active tracked searches with a usable Google reading in this period. */
    googleChecked?: number;
    googleMissing?: number;
    comparable: number;
    googleTop3Now: number;
    googlePage1Now: number;
    googlePage1Start: number;
    reachedTop3: string[];
    reachedPage1: string[];
    leftPage1: string[];
    mapTop3Now: number;
    googlePage1ComparableNow?: number;
    googleTop3ComparableNow?: number;
    mapTop3ComparableNow?: number;
    mapComparable?: number;
    mapReachedTop3: string[];
    /** Counts a month ago (comparable keywords only) and at the start of the work, to put a change next to each count. */
    googleTop3Start?: number;
    mapTop3Start?: number;
    phone?: { tracked: number; page1Now: number; top3Now: number };
    /** Of the keywords checked at the start of the work: how many were on page 1, in Google's top 3 and in the map's top 3 then, and how many now. */
    sinceStart?: { checked: number; mapChecked?: number; googleChecked?: number; page1: { start: number; now: number }; top3: { start: number; now: number }; mapTop3: { start: number; now: number } };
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
// A result wrapped as google.com/goto?url=... belongs to the site it points to (FIX 21).
const domainOf = (it: { domain?: string; url?: string }) => wrappedDomain(it) ?? normalizeDomain(it.domain) ?? normalizeDomain(it.url);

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
    // Both listing ids known and different: another listing (a sister branch on the same website is never "you").
    if (id.cid && it.cid) {
      if (String(it.cid) !== String(id.cid)) continue;
    } else if (!((d && want && (d === want || d.endsWith(`.${want}`))) || (it.cid && cids.has(it.cid)) || (it.title && names.includes(plain(it.title))))) continue;
    if (best === null || it.rankGroup < (best.rankGroup as number)) best = it;
  }
  return best;
}

export function mapPosition(items: RankCheck["items"], id: RankIdentity): number | null {
  return ownMapItem(items, id)?.rankGroup ?? null;
}

const DAY = 86_400_000;
/** The month as the client lives it (FIX 21 item 1): `zone` is the client's own time zone; without one, UTC as before. */
const monthBounds = (month: string, zone?: string | null) => {
  const [y, m] = month.split("-").map(Number);
  const { start, end } = monthWindow(month, zone);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end, startDay: `${month}-01`, endDay: last };
};

/** The first and last good check of each keyword for the month, by position. `organic` and `maps` are the stored checks (a few weeks either side of the month is enough). */
export function buildRankings(organic: readonly RankCheck[], maps: readonly RankCheck[], id: RankIdentity, month: string, opts: { max?: number; /** The client's own time zone: the month is cut and every day named in it (FIX 21 item 1). */ zone?: string | null; startedOn?: string | null; selection?: SectionSelection | null; cohortPass?: boolean; trackedRoster?: readonly {query:string}[] } = {}): RankingsPart | null {
  const b = monthBounds(month, opts.zone);
  const sel = { ...opts.selection, devices: opts.selection?.devices ?? ["mobile"] };
  const onlyPhone = !!sel?.devices && sel.devices.length === 1 && sel.devices[0] === "mobile";
  const noPhone = !!sel?.devices && !sel.devices.includes("mobile");
  // FIX 21 item 4: a check set aside as broken is never read. A phone check that was set aside (or failed) hands its day to the computer check made the same day, so a search is not
  // "Not in top 20" because the phone check broke (Buffalo "ppf near me": the phone check came back with no results, the computer check minutes apart had the shop at #1).
  const keyOf = (c: RankCheck) => `${String(c.keyword).toLowerCase()}|${String(c.location ?? "").toLowerCase()}`;
  const isPhone = (c: RankCheck) => (c.device ?? "desktop") === "mobile";
  const dayKey = (c: RankCheck) => `${keyOf(c)}|${dayIn(c.checkedAt, opts.zone)}`;
  const goodStatus = (c: RankCheck) => !c.status || ["done", "ok", "success", "completed"].includes(c.status);
  const desk = (all: readonly RankCheck[]) => {
    const cs = all.filter((c) => c.asideAt == null);
    // The main column is the computer, or the phone when the report's choices ask for the phone only. Phone-only (every client report since
    // 2026-11-13): a search with no phone check at all falls back to its computer checks, still shown simply as "Google", so it never vanishes.
    if (!onlyPhone) return cs.filter((c) => !isPhone(c));
    // (built per kind, from the checks of THIS kind: a good phone MAP check that day must not stop a set-aside phone Google check handing its day to the computer check)
    const phones = all.filter(isPhone);
    const phoneKeys = new Set(phones.filter((c) => c.asideAt == null && goodStatus(c)).map(keyOf));
    const brokenDays = new Set(phones.filter((c) => c.asideAt != null || !goodStatus(c)).map(dayKey));
    const usableDays = new Set(phones.filter((c) => c.asideAt == null && goodStatus(c)).map(dayKey));
    return cs.filter((c) => {
      if (isPhone(c)) return true;
      if (!phoneKeys.has(keyOf(c))) return true;
      return brokenDays.has(dayKey(c)) && !usableDays.has(dayKey(c));
    });
  };
  const group = (cs: readonly RankCheck[]) => {
    const m = new Map<string, RankCheck[]>();
    for (const c of desk(cs)) m.set(keyOf(c), [...(m.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
    return m;
  };
  const og = group(organic);
  const mg = group(maps);
  // The same keyword checked on a phone: only checks made on a phone, never a computer's standing in for it.
  const phoneChecks = organic.filter((c) => c.device === "mobile" && c.asideAt == null && !onlyPhone && !noPhone);
  const pgr = new Map<string, RankCheck[]>();
  for (const c of phoneChecks) pgr.set(keyOf(c), [...(pgr.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
  const startMs = opts.startedOn && /^\d{4}-\d{2}-\d{2}$/.test(opts.startedOn) ? Date.parse(`${opts.startedOn}T00:00:00Z`) : null;
  /** The check that stands for the start of the work: the first one on or after the start day (up to 14 days on), else the last one up to 14 days before. */
  const atStart = (cs: RankCheck[] | undefined, end?: RankCheck | null) => {
    if (!cs?.length || startMs == null || !end) return null;
    cs = cs.filter(c => c.checkedAt <= Math.min(b.end, end.checkedAt) && !comparisonProblem({...c, checkedAt:c.checkedAt-1}, end, b.end));
    return cs.find((c) => c.checkedAt >= startMs && c.checkedAt <= startMs + 14 * DAY) ?? [...cs].reverse().find((c) => c.checkedAt < startMs && c.checkedAt >= startMs - 14 * DAY) ?? null;
  };
  const allOrganic = new Map<string, RankCheck[]>();
  for (const c of desk(organic)) allOrganic.set(keyOf(c), [...(allOrganic.get(keyOf(c)) ?? []), c].sort((x, y) => x.checkedAt - y.checkedAt));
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
  const readable=(c:RankCheck)=>!c.status || ["done","ok","success","completed"].includes(c.status);
  const gPos=(c:RankCheck)=>readable(c)?googlePosition(c.items,id.domain):null;
  const mPos=(c:RankCheck)=>readable(c)?mapPosition(c.items,id):null;
  const rows: KeywordRank[] = [];
  // FIX 21 (Kalraj's decision): a search whose checks of a kind (Google, map) in the month are ALL set aside as broken, on every device, reads "No clean reading": never "Not in top 20" (there was a
  // result, it was broken) and never "Not checked". Such a reading stays out of the page-1 %, the map top-3 % and the visibility, which count only rows with a measured or not-found reading.
  const allAside = (cs: readonly RankCheck[]) => {
    const m = new Map<string, RankCheck[]>();
    for (const c of cs) if (c.checkedAt >= b.start && c.checkedAt <= b.end) m.set(keyOf(c), [...(m.get(keyOf(c)) ?? []), c]);
    return new Map([...m].filter(([, v]) => v.every((c) => c.asideAt != null)));
  };
  const asideOrganic = allAside(organic), asideMaps = allAside(maps);
  const cleanReading = (c: RankCheck): Measurement => ({ state: "insufficient-sample", value: null, at: c.checkedAt, depth: c.depth, reason: CLEAN_READING });
  const dayOf = (ms: number) => dayIn(ms, opts.zone);
  /** The last check made on a day. */
  const onDay = (cs: RankCheck[] | undefined, d: string) => [...(cs ?? [])].reverse().find((c) => dayOf(c.checkedAt) === d) ?? null;
  const cmp = sel?.compare;
  const custom = !!cmp || !!sel?.items;
  const include = sel?.include?.length ? new Set(sel.include.map(normKey)) : null;
  const exclude = new Set((sel?.exclude ?? []).map(normKey));
  for (const key of new Set([...og.keys(), ...mg.keys(), ...pgr.keys()])) {
    const kw = normKey(key.split("|")[0]);
    if ((include && !include.has(kw)) || exclude.has(kw)) continue;
    const item = sel?.items?.[kw];
    const beforeDay = item?.before ?? (cmp && "before" in cmp ? cmp.before : undefined);
    const afterDay = item?.after ?? (cmp && "after" in cmp ? cmp.after : undefined);
    const vs = cmp && "vs" in cmp ? cmp.vs : undefined;
    /** The default pair for the month, then the section's or the row's own choices laid over it. */
    const resolve = (cs: RankCheck[] | undefined) => {
      const base = ends(cs);
      let start = base?.start ?? null;
      let end = base?.end ?? null;
      if (vs === "start") start = atStart(cs, end);
      if (vs === "year-ago" && end) start = (cs ?? []).filter((c) => Math.abs(c.checkedAt - (end as RankCheck).checkedAt + 365 * DAY) <= 14 * DAY).sort((x, y) => Math.abs(x.checkedAt - (end as RankCheck).checkedAt + 365 * DAY) - Math.abs(y.checkedAt - (end as RankCheck).checkedAt + 365 * DAY))[0] ?? null;
      const bc = beforeDay ? onDay(cs, beforeDay) : null;
      const ac = afterDay ? onDay(cs, afterDay) : null;
      if (bc) start = bc;
      if (ac) end = ac;
      if (!end || end.checkedAt > b.end) return null;
      if (comparisonProblem(start, end, b.end)) start = null;
      return { start, end };
    };
    const o = resolve(og.get(key));
    const m = resolve(mg.get(key));
    const ph = resolve(pgr.get(key));
    if (!o && !m && !ph) continue;
    const s0 = atStart(allOrganic.get(key) ?? og.get(key), o?.end);
    const sp = atStart(pgr.get(key), ph?.end);
    const sm = atStart(mg.get(key), m?.end);
    const any = (o?.end ?? m?.end ?? ph?.end) as RankCheck;
    const comparable = !!o?.start;
    // FIX 21 item 5: a map check where Google listed fewer than THIN_ANSWER_MIN businesses (Fresno "ppf fresno": one business) and not the shop is not "Not in top 100": there was no map to rank in.
    const thinMap = (c: RankCheck | undefined, value: number | null) => !!c && value == null && readable(c) && c.items.filter((i) => i.type === "maps").length < THIN_ANSWER_MIN;
    const mapReading = (c: RankCheck | undefined, value: number | null): Measurement => thinMap(c, value) ? { state: "insufficient-sample", value: null, at: c!.checkedAt, depth: c!.depth, reason: `Google listed only ${c!.items.filter((i) => i.type === "maps").length} business${c!.items.filter((i) => i.type === "maps").length === 1 ? "" : "es"} on the map for this search` } : reading(c, value);
    const reading = (c: RankCheck | undefined, value: number | null): Measurement => ({state: !c ? "not-checked-in-period" : c.status && !readable(c) ? (["unread","stale","disconnected"].includes(c.status)?c.status:"failed") as Measurement["state"] : value == null ? "checked-not-found" : "measured", value, ...(c ? {at:c.checkedAt,depth:c.depth} : {})});
    rows.push({
      keyword: any.keyword,
      checkedFrom: typeof any.checkedFrom === "string" ? any.checkedFrom : any.checkedFrom?.label ?? any.location ?? "Location not recorded",
      location: any.location ?? null,
      ...(o?.end.checkedFrom ? { from: typeof o.end.checkedFrom === "string" ? o.end.checkedFrom : o.end.checkedFrom.label } : {}),
      google: { start: o?.start ? gPos(o.start) : null, end: o ? gPos(o.end) : null },
      map: { start: m?.start ? mPos(m.start) : null, end: m ? mPos(m.end) : null },
      ...(ph ? { phone: { start: ph.start ? gPos(ph.start) : null, end: gPos(ph.end) }, phoneMeasurement:reading(ph.end,gPos(ph.end)) } : {}),
      ...(startMs != null ? { since: { checked: !!(s0 || sp || sm), google: s0 ? gPos(s0) : null, phone: sp ? gPos(sp) : null, map: sm ? mPos(sm) : null, googleChecked:!!s0, mapChecked:!!sm } } : {}),
      googleComparable: !!o?.start, mapComparable: !!m?.start,
      measurements: {google:!o&&asideOrganic.has(key)?cleanReading(asideOrganic.get(key)![0]):reading(o?.end, o ? gPos(o.end) : null), map:!m&&asideMaps.has(key)?cleanReading(asideMaps.get(key)![0]):mapReading(m?.end,m ? mPos(m.end) : null)},
      mapRead: !!m && readable(m.end) && !thinMap(m.end, mPos(m.end)),
      computerRead: !!o && readable(o.end),
      checkedOn: { computer: o ? dayOf(o.end.checkedAt) : null, phone: ph ? dayOf(ph.end.checkedAt) : null },
      dates: { before: o?.start ? dayOf(o.start.checkedAt) : m?.start ? dayOf(m.start.checkedAt) : null, after: dayOf((o?.end ?? m?.end ?? ph?.end)!.checkedAt) },
      comparable,
      startAt: o?.start?.checkedAt ?? m?.start?.checkedAt ?? null,
      endAt: Math.max(o?.end.checkedAt ?? 0, m?.end.checkedAt ?? 0, ph?.end.checkedAt ?? 0),
    });
  }
  {
    const have = new Set(rows.map((r) => `${String(r.keyword).toLowerCase()}|${String(r.location ?? "").toLowerCase()}`));
    for (const [key, cs] of [...asideOrganic, ...asideMaps]) {
      const kw = normKey(key.split("|")[0]);
      if (have.has(key) || (include && !include.has(kw)) || exclude.has(kw)) continue;
      have.add(key);
      const last = [...cs].sort((x, y) => y.checkedAt - x.checkedAt)[0];
      rows.push({
        keyword: last.keyword, checkedFrom: typeof last.checkedFrom === "string" ? last.checkedFrom : last.checkedFrom?.label ?? last.location ?? "Location not recorded", location: last.location ?? null,
        google: { start: null, end: null }, map: { start: null, end: null }, googleComparable: false, mapComparable: false,
        measurements: { google: cleanReading(last), map: { state: "not-checked-in-period", value: null } }, mapRead: false, computerRead: false,
        checkedOn: { computer: null, phone: null }, dates: { before: null, after: dayOf(last.checkedAt) }, comparable: false, startAt: null, endAt: last.checkedAt,
      } as KeywordRank);
    }
  }
  const narrowed = !opts.cohortPass && !!(sel.include?.length || sel.exclude?.length || sel.limit || sel.compare || sel.items);
  // Section choices affect rows and comparison dates, never the standard monthly cohort.
  const cohort = narrowed ? buildRankings(organic,maps,id,month,{zone:opts.zone,startedOn:opts.startedOn,selection:{devices:sel.devices},cohortPass:true,trackedRoster:opts.trackedRoster}) : null;
  if (!rows.length) return cohort ? {...cohort,keywords:[],cohortKeywords:cohort.cohortKeywords ?? cohort.keywords} : null;
  const was = (r: KeywordRank, f: (n: number | null) => boolean) => r.comparable && f(r.google.start);
  const top3 = (n: number | null) => n != null && n <= 3;
  const p1 = (n: number | null) => n != null && n <= 10;
  const label = (r: KeywordRank) => r.keyword;
  // Order: keywords that reached the top 3, then page 1, then by places gained, then by position now: the good news first.
  const tier = (r: KeywordRank) => (top3(r.google.end) && was(r, (st) => !top3(st)) ? 3 : p1(r.google.end) && was(r, (st) => !p1(st)) ? 2 : 0);
  const gain = (r: KeywordRank) => (r.google.start != null && r.google.end != null ? r.google.start - r.google.end : r.google.start == null && r.google.end != null && r.comparable ? 30 - r.google.end : 0);
  rows.sort((a, b) => tier(b) - tier(a) || gain(b) - gain(a) || (a.google.end ?? 999) - (b.google.end ?? 999) || a.keyword.localeCompare(b.keyword));
  // Pinned searches first, in the order given.
  const pinned = (sel?.pin ?? []).map(normKey);
  if (pinned.length) rows.sort((a, b) => (pinned.indexOf(normKey(a.keyword)) < 0 ? 999 : pinned.indexOf(normKey(a.keyword))) - (pinned.indexOf(normKey(b.keyword)) < 0 ? 999 : pinned.indexOf(normKey(b.keyword))));
  const cmpRows = rows.filter((r) => r.comparable);
  const rank = (n: number | null) => (n == null ? 101 : n);
  const places = (r: KeywordRank) => rank(r.google.start) - rank(r.google.end);
  const moves = (xs: KeywordRank[]): Move[] => xs.slice(0, 3).map((r) => ({ keyword: r.keyword, from: r.google.start, to: r.google.end }));
  const movable = cmpRows.filter((r) => r.google.start != null || r.google.end != null);
  const checkedSince = rows.filter((r) => r.since?.checked);
  const googleSince = rows.filter(r=>r.since?.googleChecked);
  const mapSince = rows.filter(r=>r.since?.mapChecked);
  const mapCmp = rows.filter(r=>r.mapComparable);
  const phoneRows = rows.filter((r) => r.phone);
  const part: RankingsPart = {
    primaryDevice: onlyPhone ? "mobile" : "desktop",
    ...(custom ? { datesShown: true } : {}),
    period: { start: b.startDay, end: b.endDay },
    ...(opts.zone ? { zone: opts.zone } : {}),
    keywords: rows.slice(0, sel?.limit ?? opts.max ?? rows.length),
    cohortKeywords: cohort?.cohortKeywords ?? rows,
    summary: cohort?.summary ?? {
      tracked: rows.length,
      comparable: cmpRows.length,
      googleTop3Now: rows.filter((r) => top3(r.google.end)).length,
      googlePage1Now: rows.filter((r) => p1(r.google.end)).length,
      googlePage1ComparableNow: cmpRows.filter(r=>p1(r.google.end)).length,
      googleTop3ComparableNow: cmpRows.filter(r=>top3(r.google.end)).length,
      mapTop3ComparableNow: mapCmp.filter(r=>top3(r.map.end)).length, mapComparable:mapCmp.length,
      googlePage1Start: cmpRows.filter((r) => p1(r.google.start)).length,
      reachedTop3: rows.filter((r) => top3(r.google.end) && was(r, (s) => !top3(s))).map(label),
      reachedPage1: rows.filter((r) => p1(r.google.end) && was(r, (s) => !p1(s))).map(label),
      leftPage1: rows.filter((r) => !p1(r.google.end) && was(r, p1)).map(label),
      mapTop3Now: rows.filter((r) => top3(r.map.end)).length,
      mapReachedTop3: rows.filter((r) => top3(r.map.end) && r.mapComparable && !top3(r.map.start)).map(label),
      googleTop3Start: cmpRows.filter((r) => top3(r.google.start)).length,
      mapTop3Start: mapCmp.filter((r) => top3(r.map.start)).length,
      ...(phoneRows.length ? { phone: { tracked: phoneRows.length, page1Now: phoneRows.filter((r) => p1(r.phone!.end)).length, top3Now: phoneRows.filter((r) => top3(r.phone!.end)).length } } : {}),
      ...(checkedSince.length ? { sinceStart: { checked: checkedSince.length, googleChecked:googleSince.length, mapChecked:mapSince.length, page1: { start: googleSince.filter((r) => p1(r.since!.google)).length, now: googleSince.filter((r) => p1(r.google.end)).length }, top3: { start: googleSince.filter((r) => top3(r.since!.google)).length, now: googleSince.filter((r) => top3(r.google.end)).length }, mapTop3: { start: mapSince.filter((r) => top3(r.since!.map)).length, now: mapSince.filter((r) => top3(r.map.end)).length } } } : {}),
      moves: { up: moves(movable.filter((r) => places(r) > 0).sort((a, b) => places(b) - places(a) || a.keyword.localeCompare(b.keyword))), down: moves(movable.filter((r) => places(r) < 0).sort((a, b) => places(a) - places(b) || a.keyword.localeCompare(b.keyword))) },
    },
  };
  if (opts.trackedRoster) {
    const roster = new Set(opts.trackedRoster.map(k=>normKey(k.query)).filter(Boolean));
    const byQuery = new Map<string,KeywordRank>();
    for(const row of part.cohortKeywords ?? part.keywords) {
      const q=normKey(row.keyword); if(!roster.has(q))continue;
      const measurement=row.measurements?.google;
      if(measurement ? !['measured','checked-not-found'].includes(measurement.state) : row.computerRead===false) continue;
      const previous=byQuery.get(q);
      if(!previous || (row.measurements?.google.at ?? row.endAt) > (previous.measurements?.google.at ?? previous.endAt))byQuery.set(q,row);
    }
    const checked=[...byQuery.values()];
    part.summary={...part.summary,tracked:roster.size,googleChecked:checked.length,googleMissing:Math.max(0,roster.size-checked.length),googlePage1Now:checked.filter(r=>p1(r.google.end)).length,googleTop3Now:checked.filter(r=>top3(r.google.end)).length};
  }
  return part;
}

/** The tracked keywords' tiers onto a rankings part: a money keyword (the owner's main searches) is tier 1, the rest tier 2. A part stored before tiers existed is returned as it was. */
export function withTiers(part: RankingsPart, tracked: readonly { query: string; tier?: string; status?: string }[]): RankingsPart {
  const money = new Set(tracked.filter((k) => k.tier === "money" && k.status !== "retired").map((k) => String(k.query).trim().toLowerCase().replace(/\s+/g, " ")));
  const tier = (k:KeywordRank) => ({ ...k, tier: money.has(k.keyword.trim().toLowerCase().replace(/\s+/g, " ")) ? (1 as const) : (2 as const) });
  return { ...part, keywords: part.keywords.map(tier), ...(part.cohortKeywords ? {cohortKeywords:part.cohortKeywords.map(tier)} : {}) };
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
