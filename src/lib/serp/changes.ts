// ---------------------------------------------------------------------------
// What changed on the SERP, and when (handoff item D: the SERP change log).
//
// When Google changes, the SERP changes: who ranks and where, and (most
// important) what KIND of page ranks. Each new good check is read against the
// good check before it, per keyword, and every difference becomes a dated
// change a person can review:
//
//   - who entered or left the organic top 10 and the map top 10;
//   - moves of 3 places or more inside the top 10;
//   - the client's own moves, organic and map;
//   - SERP features appearing or going: AI overview, local pack, people also
//     ask, videos, featured snippet ...;
//   - the page-type mix ("the consensus"): the dominant type of the top 10
//     (directories, forums, articles, local business pages, national brands,
//     marketplaces) changing, and the dominant type no longer matching the type
//     of the client's target page. That is the note that says "change the page
//     layout".
//
// A change has a stable id (the check, the kind, who), so reading the same pair
// twice makes the same changes: nothing is stored twice. One day's changes
// across many keywords are grouped into one "probable Google update" event.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { domainOf, positionOf, type RankedItem } from "../rank/competitors.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { brandMatch } from "../market/competitorsView.ts";
import { PAGE_TYPE_BUILT_AS, PAGE_TYPE_LABEL, describeMix, typeMix, type Dominant, type PageType } from "./pageType.ts";

export type ChangeKind =
  | "baseline"
  | "origin-change"
  | "organic-enter"
  | "organic-leave"
  | "organic-move"
  | "own-move"
  | "maps-enter"
  | "maps-leave"
  | "maps-move"
  | "own-maps-move"
  | "feature-appear"
  | "feature-gone"
  | "page-type-change"
  | "page-type-mismatch"
  // Business profile changes (lib/gbp/tracking.ts): read by the paid GBP tracking, shown beside the rank moves.
  | "gbp_category"
  | "gbp_hours"
  | "gbp_name"
  | "gbp_photos"
  | "gbp_rating"
  | "gbp_claimed"
  | "gbp_reviews"
  | "gbp_post"
  | "gbp_description"
  // A new shop listed near the client (phase L3, lib/area/area.ts).
  | "area_new";

export type Severity = "high" | "normal" | "info";

export interface ChangeEvent {
  id: string;
  project: string;
  keyword: string;
  kind: ChangeKind;
  severity: Severity;
  /** When the new check ran (ms) and its UTC day (yyyy-mm-dd). */
  at: number;
  day: string;
  checkId: string;
  location?: string;
  device?: string;
  summary: string;
  /** The domain or business the change is about, when it is about one. */
  who?: string;
  detail?: Record<string, unknown>;
}

export interface DiffCheck {
  id: string;
  checkedAt: number;
  items: readonly RankedItem[];
  itemTypes?: readonly string[];
  depth?: number;
}

export interface DiffContext {
  project: string;
  keyword: string;
  location?: string;
  device?: string;
  ownDomain?: string | null;
  ownNames?: readonly string[];
  /** The type of the client's target page for this keyword (from the sitemap's page kind), if known. */
  targetType?: PageType | null;
  targetUrl?: string | null;
}

/**
 * Where a check was run from, as one comparable key: a placed point or the shop by its coordinates, otherwise the city
 * (which is also what every check before 2026-10-06 was, so a check with no record counts as "city").
 */
export function originKey(from: { kind?: string; lat?: number; lng?: number; zip?: string } | null | undefined): string {
  // A ZIP is its own origin (a different request from the city name); "city-center" (checks before 2026-11-03) and "city-name" are both the city.
  if (from?.kind === "zip" && from.zip) return `zip:${from.zip}`;
  if (!from || from.kind === "city-center" || from.kind === "city-name" || from.lat == null || from.lng == null) return "city";
  return `${Math.round(from.lat * 1e5) / 1e5},${Math.round(from.lng * 1e5) / 1e5}`;
}

const fromLabel = (f: { label?: string } | null | undefined) => f?.label || "the city's center";

/**
 * A keyword moved to a new place to check from. Positions before and after are not comparable (the same Google, a
 * different spot), so the change log notes the switch and reads no moves across it.
 */
export function diffOrigin(
  prevFrom: { kind?: string; lat?: number; lng?: number; zip?: string; label?: string } | null,
  curFrom: { kind?: string; lat?: number; lng?: number; zip?: string; label?: string } | null,
  cur: DiffCheck,
  ctx: DiffContext,
): ChangeEvent[] {
  if (originKey(prevFrom) === originKey(curFrom)) return [];
  const summary = `Now checked from ${fromLabel(curFrom)} (was ${fromLabel(prevFrom)}). Positions before and after are not comparable.`;
  return [{ id: `${cur.id}|origin-change`, kind: "origin-change", severity: "info", ...base(ctx, cur), summary, detail: { from: prevFrom, to: curFrom } }];
}

/** Moves smaller than this inside the top 10 are noise. */
export const MOVE_MIN = 3;
const FEATURES: Record<string, string> = {
  ai_overview: "AI overview",
  local_pack: "the local pack",
  people_also_ask: "People also ask",
  video: "videos",
  featured_snippet: "a featured snippet",
  knowledge_graph: "a knowledge panel",
  top_stories: "top stories",
  images: "images",
  shopping: "shopping results",
  popular_products: "popular products",
  twitter: "tweets",
  discussions_and_forums: "discussions and forums",
  perspectives: "perspectives",
};

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const orgTop10 = (items: readonly RankedItem[]) => {
  const out = new Map<string, number>();
  for (const it of items) {
    if (it.type !== "organic" || it.rankGroup == null || it.rankGroup > 10) continue;
    const d = domainOf(it);
    if (d && !out.has(d)) out.set(d, it.rankGroup);
  }
  return out;
};
const lowerKey = (it: { domain?: string; url?: string; title?: string; cid?: string }) => domainOf(it) ?? (it.cid ? `cid:${it.cid}` : `name:${String(it.title ?? "").toLowerCase()}`);
const mapsTop10 = (items: readonly RankedItem[]) => {
  const out = new Map<string, { pos: number; name: string }>();
  for (const it of items) {
    if (it.type !== "maps" || it.rankGroup == null || it.rankGroup > 10) continue;
    const k = lowerKey(it as never);
    if (!out.has(k)) out.set(k, { pos: it.rankGroup, name: it.title ?? domainOf(it) ?? k });
  }
  return out;
};
const ordinal = (n: number | null | undefined, depth?: number) => (n == null ? (depth ? `outside the top ${depth}` : "not in the results") : `#${n}`);

function base(ctx: DiffContext, cur: DiffCheck) {
  return { project: ctx.project, keyword: ctx.keyword, at: cur.checkedAt, day: dayOf(cur.checkedAt), checkId: cur.id, ...(ctx.location ? { location: ctx.location } : {}), ...(ctx.device ? { device: ctx.device } : {}) };
}

/**
 * The changes between two GOOD organic checks of one keyword (`prev` null: the first check, which gives a baseline).
 */
export function diffOrganic(prev: DiffCheck | null, cur: DiffCheck, ctx: DiffContext): ChangeEvent[] {
  const out: ChangeEvent[] = [];
  const b = base(ctx, cur);
  const ev = (kind: ChangeKind, severity: Severity, summary: string, who?: string, detail?: Record<string, unknown>) =>
    out.push({ id: `${cur.id}|${kind}|${who ?? ""}`, ...b, kind, severity, summary, ...(who ? { who } : {}), ...(detail ? { detail } : {}) });
  const own = normalizeDomain(ctx.ownDomain);
  const isOwn = (d: string) => !!own && (d === own || d.endsWith(`.${own}`));
  const curMix = typeMix(cur.items);
  const ownNow = own ? positionOf(cur.items, own) : null;

  if (!prev) {
    ev("baseline", "info", `Tracking starts. Top 10: ${describeMix(curMix)}. ${own ? `You: ${ordinal(ownNow, cur.depth)}.` : ""}`.trim(), undefined, { mix: curMix.counts, dominant: curMix.dominant, ownPosition: ownNow });
    mismatch(null);
    return out;
  }

  const was = orgTop10(prev.items);
  const now = orgTop10(cur.items);
  for (const [d, pos] of now) {
    if (isOwn(d) || was.has(d)) continue;
    const before = positionOf(prev.items, d);
    ev("organic-enter", "normal", `${d} entered the top 10 at #${pos} (${before == null ? "it was not in the results before" : `it was #${before}`}).`, d, { position: pos, before });
  }
  for (const [d, pos] of was) {
    if (isOwn(d) || now.has(d)) continue;
    const after = positionOf(cur.items, d);
    ev("organic-leave", "normal", `${d} left the top 10 (was #${pos}, now ${ordinal(after, cur.depth)}).`, d, { position: pos, after });
  }
  for (const [d, pos] of now) {
    const p = was.get(d);
    if (p == null || isOwn(d) || Math.abs(p - pos) < MOVE_MIN) continue;
    ev("organic-move", "normal", `${d} ${pos < p ? "rose" : "fell"} from #${p} to #${pos}.`, d, { before: p, after: pos });
  }
  if (own) {
    // Only what BOTH checks read can have moved: #34 in a top-100 read against "not in the top 20" is two depths, not a ranking move.
    const shared = Math.min(prev.depth ?? Infinity, cur.depth ?? Infinity);
    const within = (p: number | null) => (p != null && p > shared ? null : p);
    const ownBefore = within(positionOf(prev.items, own));
    const ownNow = within(positionOf(cur.items, own));
    if (ownBefore !== ownNow) {
      const summary = ownBefore == null ? `You entered the results at ${ordinal(ownNow)}.` : ownNow == null ? `You dropped out of the results (was #${ownBefore}, now ${ordinal(null, cur.depth)}).` : `You ${ownNow < ownBefore ? "rose" : "fell"} from #${ownBefore} to #${ownNow}.`;
      ev("own-move", ownBefore == null || ownNow == null || Math.abs((ownBefore ?? 0) - (ownNow ?? 0)) >= MOVE_MIN ? "high" : "normal", summary, own, { before: ownBefore, after: ownNow });
    }
  }

  // SERP features: what Google shows besides the ten blue links.
  const had = new Set(prev.itemTypes ?? []);
  const has = new Set(cur.itemTypes ?? []);
  if ((prev.itemTypes?.length ?? 0) > 0 && (cur.itemTypes?.length ?? 0) > 0) {
    for (const t of Object.keys(FEATURES)) {
      if (has.has(t) && !had.has(t)) ev("feature-appear", "normal", `Google now shows ${FEATURES[t]} for this keyword.`, t);
      if (had.has(t) && !has.has(t)) ev("feature-gone", "normal", `Google no longer shows ${FEATURES[t]} for this keyword.`, t);
    }
  }

  // The consensus: what kind of page ranks.
  const prevMix = typeMix(prev.items);
  if (prevMix.total >= 5 && curMix.total >= 5 && prevMix.dominant !== curMix.dominant) {
    const label = (m: typeof curMix) => (m.dominant === "mixed" ? "a mix with no clear majority" : `mostly ${PAGE_TYPE_LABEL[m.dominant].toLowerCase()} (${m.counts[m.dominant as PageType]})`);
    ev("page-type-change", "high", `The top 10 changed from ${label(prevMix)} to ${label(curMix)}. ${curMix.dominant === "mixed" ? "" : "Check that the target page is built the way the top 10 now is."}`.trim(), undefined, {
      from: prevMix.dominant,
      to: curMix.dominant,
      before: prevMix.counts,
      after: curMix.counts,
    });
  }
  mismatch(prevMix.total >= 5 ? prevMix.dominant : null);
  return out;

  /** The dominant type against the target page's type: noted when it starts (or on the first look), not every day. */
  function mismatch(prevDominant: Dominant | null) {
    const t = ctx.targetType;
    if (!t || curMix.total < 5 || curMix.dominant === "mixed" || curMix.dominant === t) return;
    if (prevDominant && prevDominant !== "mixed" && prevDominant !== t) return; // it already did not match, and was noted then
    ev(
      "page-type-mismatch",
      "high",
      `Google ranks mostly ${PAGE_TYPE_LABEL[curMix.dominant].toLowerCase()} here (${curMix.counts[curMix.dominant]} of ${curMix.total}), but the target page${ctx.targetUrl ? ` (${ctx.targetUrl})` : ""} is built as ${PAGE_TYPE_BUILT_AS[t]}. Matching the SERP's consensus comes first: consider changing the page's layout or type.`,
      undefined,
      { dominant: curMix.dominant, target: t, targetUrl: ctx.targetUrl ?? null },
    );
  }
}

/** The changes between two GOOD map checks of one keyword (the map pack's top 10). */
export function diffMaps(prev: DiffCheck | null, cur: DiffCheck, ctx: DiffContext): ChangeEvent[] {
  const out: ChangeEvent[] = [];
  if (!prev) return out;
  const b = base(ctx, cur);
  const own = normalizeDomain(ctx.ownDomain);
  const isOwn = (k: string, name: string) => (!!own && (k === own || k.endsWith(`.${own}`))) || (!!own && !k.includes(".") && brandMatch(name, own)) || (!k.includes(".") && (ctx.ownNames ?? []).some((n) => n && n.toLowerCase() === name.toLowerCase()));
  const ev = (kind: ChangeKind, severity: Severity, summary: string, who: string, detail?: Record<string, unknown>) =>
    out.push({ id: `${cur.id}|${kind}|${who}`, ...b, kind, severity, summary, who, ...(detail ? { detail } : {}) });
  const was = mapsTop10(prev.items);
  const now = mapsTop10(cur.items);
  const posAny = (items: readonly RankedItem[], k: string) => {
    for (const it of items) if (it.type === "maps" && it.rankGroup != null && lowerKey(it as never) === k) return it.rankGroup;
    return null;
  };
  let ownBefore: number | null = null;
  let ownNow: number | null = null;
  for (const [k, v] of was) if (isOwn(k, v.name)) ownBefore = v.pos;
  for (const [k, v] of now) if (isOwn(k, v.name)) ownNow = v.pos;
  for (const [k, v] of now) {
    if (isOwn(k, v.name)) continue;
    const p = was.get(k)?.pos;
    if (p == null) {
      const before = posAny(prev.items, k);
      ev("maps-enter", "normal", `${v.name} entered Google Maps' top 10 at #${v.pos} (${before == null ? "it was not listed before" : `it was #${before}`}).`, v.name, { position: v.pos, before });
    } else if (Math.abs(p - v.pos) >= MOVE_MIN) {
      ev("maps-move", "normal", `${v.name} ${v.pos < p ? "rose" : "fell"} on Google Maps from #${p} to #${v.pos}.`, v.name, { before: p, after: v.pos });
    }
  }
  for (const [k, v] of was) {
    if (isOwn(k, v.name) || now.has(k)) continue;
    ev("maps-leave", "normal", `${v.name} left Google Maps' top 10 (was #${v.pos}, now ${ordinal(posAny(cur.items, k), cur.depth)}).`, v.name, { position: v.pos });
  }
  if (own && ownBefore !== ownNow) {
    const summary = ownBefore == null ? `You entered Google Maps' top 10 at #${ownNow}.` : ownNow == null ? `You dropped out of Google Maps' top 10 (was #${ownBefore}).` : `You ${ownNow < ownBefore ? "rose" : "fell"} on Google Maps from #${ownBefore} to #${ownNow}.`;
    ev("own-maps-move", ownBefore == null || ownNow == null || Math.abs(ownBefore - ownNow) >= MOVE_MIN ? "high" : "normal", summary, own, { before: ownBefore, after: ownNow });
  }
  return out;
}

export interface DayGroup {
  /** The note id for the day: `day|<project>|<yyyy-mm-dd>`. */
  id: string;
  day: string;
  events: ChangeEvent[];
  keywordsChanged: number;
  keywordsChecked: number;
  /** Many keywords moved on the same day: this looks like a Google update. */
  probableUpdate: boolean;
}

const MARKET_KINDS = new Set<ChangeKind>(["organic-enter", "organic-leave", "organic-move", "maps-enter", "maps-leave", "maps-move", "page-type-change"]);
/** At least this many keywords, and this share of those checked that day, moving together looks like a Google update. */
export const UPDATE_MIN_KEYWORDS = 3;
export const UPDATE_MIN_SHARE = 0.5;

/** Group events by day, newest first, and mark the days that look like a Google update. `checkedByDay`: keywords checked each day. */
export function groupByDay(events: readonly ChangeEvent[], checkedByDay: ReadonlyMap<string, number>): DayGroup[] {
  const by = new Map<string, ChangeEvent[]>();
  for (const e of events) {
    if (!by.has(e.day)) by.set(e.day, []);
    by.get(e.day)!.push(e);
  }
  return [...by.entries()]
    .map(([day, list]) => {
      const changed = new Set(list.filter((e) => MARKET_KINDS.has(e.kind)).map((e) => e.keyword)).size;
      const checked = Math.max(checkedByDay.get(day) ?? 0, new Set(list.filter((e) => !e.kind.startsWith("gbp_")).map((e) => e.keyword)).size);
      const sev = (s: Severity) => (s === "high" ? 0 : s === "normal" ? 1 : 2);
      return {
        id: `day|${list[0].project}|${day}`,
        day,
        events: [...list].sort((a, b) => sev(a.severity) - sev(b.severity) || a.keyword.localeCompare(b.keyword) || a.at - b.at),
        keywordsChanged: changed,
        keywordsChecked: checked,
        probableUpdate: changed >= UPDATE_MIN_KEYWORDS && checked > 0 && changed / checked >= UPDATE_MIN_SHARE,
      };
    })
    .sort((a, b) => b.day.localeCompare(a.day));
}
