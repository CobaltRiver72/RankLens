// ---------------------------------------------------------------------------
// Competitors' posts and photos (Local → Posts and photos): the client against the top 3 on Google Maps.
//   - posts a month over 12 months, from the posts RankLens has stored (each business's Google posts, kept once each, dated);
//   - photos added: the photo count of the profile read over time (the daily snapshots of GBP tracking, the monthly read of this feature, and the
//     Google Maps checks), so "added" is the change between two readings, never a guess. One reading says only how many photos there are.
// "They posted 12 times this month, you 0." is `lines`.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import { DAY_MS, RACE_MONTHS } from "./extras.ts";
import { raceMonths } from "./reviewRace.ts";

export interface PhotoPoint {
  /** When the count was read (ms). */
  at: number;
  photos: number;
}

export interface PostsInput {
  cid: string;
  name: string;
  isYou: boolean;
  /** Stored posts (their time, ms). */
  posts: readonly { at: number | null }[];
  /** The posts read for this business, ever: false = never read, so "0 posts" would be a guess. */
  postsRead: boolean;
  /** The day its posts were last read (yyyy-mm-dd). */
  postsReadOn?: string | null;
  photoSeries: readonly PhotoPoint[];
}

export interface PostsRow {
  cid: string;
  name: string;
  isYou: boolean;
  postsRead: boolean;
  postsReadOn: string | null;
  stored: number;
  months: { month: string; count: number; partial: boolean }[];
  thisMonth: number;
  lastMonth: number;
  last30: number;
  newestAt: number | null;
  photos: { now: number | null; readAt: number | null; added: number | null; days: number | null; from: number | null; partial: boolean; readings: number };
}

const monthKey = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** The photos a business added over the last `windowDays`: the newest reading against the one at or before the window's start (else the oldest, said to be partial). */
export function photosAdded(series: readonly PhotoPoint[], now: number, windowDays = 30): PostsRow["photos"] {
  const s = [...series].filter((p) => Number.isFinite(p.at) && Number.isFinite(p.photos)).sort((a, b) => a.at - b.at);
  if (!s.length) return { now: null, readAt: null, added: null, days: null, from: null, partial: false, readings: 0 };
  const last = s[s.length - 1];
  if (s.length < 2) return { now: last.photos, readAt: last.at, added: null, days: null, from: null, partial: false, readings: 1 };
  const start = now - windowDays * DAY_MS;
  const atStart = [...s].reverse().find((p) => p.at <= start);
  const base = atStart ?? s[0];
  if (base === last) return { now: last.photos, readAt: last.at, added: null, days: null, from: null, partial: false, readings: s.length };
  return { now: last.photos, readAt: last.at, added: Math.max(0, last.photos - base.photos), days: Math.round((last.at - base.at) / DAY_MS), from: base.at, partial: !atStart, readings: s.length };
}

export function postsRow(b: PostsInput, now: number): PostsRow {
  const months = raceMonths(now);
  const at = b.posts.map((p) => p.at).filter((v): v is number => v != null);
  const thisM = monthKey(now);
  const prev = months[months.length - 2];
  const cells = months.map((m) => ({ month: m, count: at.filter((t) => monthKey(t) === m).length, partial: m === thisM }));
  return {
    cid: b.cid,
    name: b.name,
    isYou: b.isYou,
    postsRead: b.postsRead,
    postsReadOn: b.postsReadOn ?? null,
    stored: b.posts.length,
    months: cells,
    thisMonth: cells[cells.length - 1].count,
    lastMonth: cells.find((c) => c.month === prev)?.count ?? 0,
    last30: at.filter((t) => now - t <= 30 * DAY_MS).length,
    newestAt: at.length ? Math.max(...at) : null,
    photos: photosAdded(b.photoSeries, now),
  };
}

export interface PostsView {
  you: PostsRow | null;
  rivals: PostsRow[];
  months: string[];
  lines: string[];
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const monthName = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

export function buildPosts(inputs: readonly PostsInput[], now: number): PostsView {
  const rows = inputs.map((b) => postsRow(b, now));
  const you = rows.find((r) => r.isYou) ?? null;
  const rivals = rows.filter((r) => !r.isYou);
  const lines: string[] = [];
  const month = monthName(raceMonths(now)[RACE_MONTHS - 1]);
  const readRivals = rivals.filter((r) => r.postsRead);
  if (you?.postsRead && readRivals.length) {
    const top = [...readRivals].sort((a, b) => b.thisMonth - a.thisMonth || b.last30 - a.last30)[0];
    if (top.thisMonth > 0 || top.last30 > 0) {
      lines.push(top.thisMonth > 0 ? `${top.name} posted ${times(top.thisMonth)} in ${month}, you ${you.thisMonth}.` : `${top.name} posted ${times(top.last30)} in the last 30 days, you ${you.last30}.`);
    } else lines.push(`None of the top ${readRivals.length} posted in ${month}${you.thisMonth ? `; you posted ${times(you.thisMonth)}` : ""}.`);
  } else if (!you?.postsRead && rivals.length) lines.push("Your own posts haven't been read yet, so there is nothing to compare.");
  const gained = rivals.filter((r) => r.photos.added != null && r.photos.added > 0).sort((a, b) => (b.photos.added as number) - (a.photos.added as number))[0];
  if (gained && you) {
    const mine = you.photos.added;
    lines.push(`${gained.name} added ${gained.photos.added} photo${gained.photos.added === 1 ? "" : "s"} in ${gained.photos.days} days${gained.photos.partial ? " (the longest span read so far)" : ""}${mine == null ? "" : `, you ${mine}`}.`);
  }
  return { you, rivals, months: raceMonths(now), lines };
}
