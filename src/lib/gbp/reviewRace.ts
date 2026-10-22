// ---------------------------------------------------------------------------
// The review race (Local → Reviews vs the top 3): the client against the businesses that hold the top of Google Maps on its main keywords.
// Built from the reviews RankLens has stored (GBP tracking and the review race read them, each once, with the owner's replies):
//   - new reviews a month over 12 months, and the rating trend (the average of the reviews written in a month);
//   - the services and the cities customers name in their reviews, matched against the client's services and target cities;
//   - the reply rate and the median time to reply.
// A number the data can't give is null and shows as "—". The stored reviews only reach back as far as they were read: `coverage` says how far, and
// a month before it is marked, never counted as zero.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import type { GbpReview } from "./types.ts";
import { RACE_MONTHS } from "./extras.ts";

export interface RaceInput {
  cid: string;
  name: string;
  isYou: boolean;
  reviews: readonly GbpReview[];
  /** Reviews it has on Google (the profile or the Maps check), when known. */
  total?: number | null;
  /** Its rating on Google now. */
  rating?: number | null;
  /** The day its reviews were last read (yyyy-mm-dd). */
  readOn?: string | null;
}

export interface MonthCell {
  month: string;
  count: number;
  /** Average of the ratings of the reviews written that month, null when none. */
  avgRating: number | null;
  /** This month is not over, or it is before the oldest stored review: the count may be low. */
  partial: boolean;
}

export interface NamedCount {
  name: string;
  /** Reviews that name it. */
  reviews: number;
}

export interface RaceRow {
  cid: string;
  name: string;
  isYou: boolean;
  stored: number;
  total: number | null;
  rating: number | null;
  readOn: string | null;
  /** How far back the stored reviews go, and whether they reach the start of the 12 months. */
  coverage: { from: number | null; to: number | null; reachesStart: boolean };
  months: MonthCell[];
  /** Reviews written in the 12 months, and a month's average over the full months in coverage. */
  last12: number;
  perMonth: number | null;
  trend: { recent: number | null; before: number | null; delta: number | null };
  reply: { rate: number | null; medianHours: number | null; answered: number; unanswered: number };
  services: NamedCount[];
  cities: NamedCount[];
}

const monthKey = (ms: number) => new Date(ms).toISOString().slice(0, 7);
const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The 12 months ending with `now`'s, oldest first ("2025-11" … "2026-10"). */
export const raceMonths = (now: number): string[] => {
  const end = monthKey(now);
  return Array.from({ length: RACE_MONTHS }, (_, i) => addMonths(end, i - (RACE_MONTHS - 1)));
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (phrase: string) => new RegExp(`(^|[^a-z0-9])${esc(phrase.toLowerCase().trim()).replace(/\s+/g, "\\s+")}s?($|[^a-z0-9])`, "i");

/** A service or city a client lists, with the phrases that mean it (a service's aliases: "ppf", "clear bra"). */
export interface NamedThing {
  name: string;
  phrases: readonly string[];
}

/** One thing's phrases from a name and its aliases. */
export const thingOf = (name: string, aliases: readonly string[] = []): NamedThing => ({ name, phrases: [...new Set([name, ...aliases].map((p) => p.toLowerCase().trim()).filter((p) => p.length >= 3))] });

function countNamed(texts: readonly string[], things: readonly NamedThing[]): NamedCount[] {
  const res = things.map((t) => ({ t, re: t.phrases.map(wordRe) }));
  const out: NamedCount[] = [];
  for (const { t, re } of res) {
    const n = texts.filter((x) => re.some((r) => r.test(x))).length;
    out.push({ name: t.name, reviews: n });
  }
  return out;
}

/** One business's row. */
export function raceRow(b: RaceInput, o: { now: number; services?: readonly NamedThing[]; cities?: readonly NamedThing[] }): RaceRow {
  const { now } = o;
  const months = raceMonths(now);
  const start = new Date(`${months[0]}-01T00:00:00Z`).getTime();
  const dated = b.reviews.filter((r) => r.at != null) as (GbpReview & { at: number })[];
  const oldest = dated.length ? Math.min(...dated.map((r) => r.at)) : null;
  const newest = dated.length ? Math.max(...dated.map((r) => r.at)) : null;
  // Every review is stored, or the oldest one stored is older than the window: the 12 months are complete.
  const everyone = b.total != null && b.reviews.length >= b.total && b.reviews.length > 0;
  const reachesStart = everyone || (oldest != null && oldest <= start);
  const thisMonth = monthKey(now);
  const cells = months.map((m): MonthCell => {
    const inM = dated.filter((r) => monthKey(r.at) === m);
    const ratings = inM.map((r) => r.rating).filter((v): v is number => v != null);
    const before = !reachesStart && oldest != null && new Date(`${addMonths(m, 1)}-01T00:00:00Z`).getTime() <= oldest;
    const a = avg(ratings);
    return { month: m, count: inM.length, avgRating: a == null ? null : round2(a), partial: m === thisMonth || before || (!reachesStart && oldest == null) };
  });
  const last12 = cells.reduce((n, c) => n + c.count, 0);
  const full = cells.filter((c) => !c.partial);
  // Rating trend: the average of the last 3 full months against the 3 before them (each needs 3 reviews to say anything).
  const full3 = cells.filter((c) => c.month !== thisMonth);
  const recentCells = full3.slice(-3);
  const beforeCells = full3.slice(-6, -3);
  const rate = (cs: MonthCell[]) => {
    const rs = dated.filter((r) => r.rating != null && cs.some((c) => c.month === monthKey(r.at))).map((r) => r.rating as number);
    return rs.length >= 3 ? round2(avg(rs) as number) : null;
  };
  const recent = rate(recentCells);
  const prior = rate(beforeCells);
  const hours = b.reviews.filter((r) => r.ownerAnswer && r.at != null && r.ownerAt != null && r.ownerAt >= r.at).map((r) => ((r.ownerAt as number) - (r.at as number)) / 3_600_000);
  const answered = b.reviews.filter((r) => !!r.ownerAnswer).length;
  const med = median(hours);
  const texts = b.reviews.map((r) => `${r.text ?? ""} ${(r.highlights ?? []).join(" ")}`);
  return {
    cid: b.cid,
    name: b.name,
    isYou: b.isYou,
    stored: b.reviews.length,
    total: b.total ?? null,
    rating: b.rating ?? null,
    readOn: b.readOn ?? null,
    coverage: { from: oldest, to: newest, reachesStart },
    months: cells,
    last12,
    perMonth: full.length ? round1(full.reduce((n, c) => n + c.count, 0) / full.length) : null,
    trend: { recent, before: prior, delta: recent != null && prior != null ? round2(recent - prior) : null },
    reply: { rate: b.reviews.length ? answered / b.reviews.length : null, medianHours: med == null ? null : round1(med), answered, unanswered: b.reviews.length - answered },
    services: countNamed(texts, o.services ?? []),
    cities: countNamed(texts, o.cities ?? []),
  };
}

export interface RaceView {
  you: RaceRow | null;
  rivals: RaceRow[];
  months: string[];
  /** Plain sentences comparing the client with the rivals: the lines the page and Claude lead with. */
  lines: string[];
  /** Services and cities named in rivals' reviews that the client's own reviews never name. */
  gaps: { kind: "service" | "city"; name: string; yours: number; rivals: { name: string; reviews: number }[] }[];
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const hoursText = (h: number) => (h < 1 ? "under an hour" : h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`);

/** The race: the client's row, the rivals', and what stands out. */
export function buildRace(inputs: readonly RaceInput[], o: { now: number; services?: readonly NamedThing[]; cities?: readonly NamedThing[] }): RaceView {
  const rows = inputs.map((b) => raceRow(b, o));
  const you = rows.find((r) => r.isYou) ?? null;
  const rivals = rows.filter((r) => !r.isYou);
  const lines: string[] = [];
  if (you && rivals.length) {
    const top = [...rivals].sort((a, b) => b.last12 - a.last12)[0];
    if (top && top.stored > 0) lines.push(`${top.name} got ${plural(top.last12, "review")} in the last 12 months${top.coverage.reachesStart ? "" : " (as far back as RankLens has read)"}, you ${you.last12}.`);
    const rr = rivals.filter((r) => r.reply.rate != null);
    if (you.reply.rate != null && rr.length) {
      const med = median(rr.map((r) => r.reply.rate as number)) as number;
      lines.push(`You reply to ${Math.round(you.reply.rate * 100)}% of your reviews; the top ${rivals.length} reply to ${Math.round(med * 100)}% (middle one).`);
    }
    const mh = rivals.map((r) => r.reply.medianHours).filter((v): v is number => v != null);
    if (you.reply.medianHours != null && mh.length) lines.push(`You take ${hoursText(you.reply.medianHours)} to reply (middle); they take ${hoursText(median(mh) as number)}.`);
    if (you.trend.delta != null && Math.abs(you.trend.delta) >= 0.1) lines.push(`Your recent reviews average ${you.trend.recent?.toFixed(1)} stars, ${you.trend.delta > 0 ? "up" : "down"} ${Math.abs(you.trend.delta).toFixed(1)} on the three months before.`);
  }
  const gaps: RaceView["gaps"] = [];
  const kinds: ["service" | "city", (r: RaceRow) => NamedCount[]][] = [["service", (r) => r.services], ["city", (r) => r.cities]];
  for (const [kind, pick] of kinds) {
    const names = new Set(rows.flatMap((r) => pick(r).map((x) => x.name)));
    for (const name of names) {
      const yours = you ? (pick(you).find((x) => x.name === name)?.reviews ?? 0) : 0;
      const theirs = rivals.map((r) => ({ name: r.name, reviews: pick(r).find((x) => x.name === name)?.reviews ?? 0 })).filter((x) => x.reviews > 0);
      if (you && theirs.length && yours === 0) gaps.push({ kind, name, yours, rivals: theirs.sort((a, b) => b.reviews - a.reviews) });
    }
  }
  gaps.sort((a, b) => b.rivals.reduce((n, r) => n + r.reviews, 0) - a.rivals.reduce((n, r) => n + r.reviews, 0));
  for (const g of gaps.slice(0, 3)) lines.push(`${g.rivals[0].name}'s customers name ${g.name} in ${plural(g.rivals[0].reviews, "review")}; yours never do.`);
  return { you, rivals, months: raceMonths(o.now), lines, gaps };
}

/** Reviews of the client with no owner reply, newest first (the ones "Draft a reply" is for). */
export const unansweredOf = (reviews: readonly GbpReview[], limit = 10): GbpReview[] => reviews.filter((r) => !r.ownerAnswer).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, limit);

