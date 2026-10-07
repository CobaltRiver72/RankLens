// ---------------------------------------------------------------------------
// The watch list and observations (docs/LINKMAP-API-CONTRACT.md §11): approved work LinkMap's crawl can confirm, and what its crawl saw.
//
// Pure rules shared by the server and the tests. A work item is marked done by evidence ONLY when LinkMap says `live` AND every check it was
// asked about passed; a bad scan never undoes work: `reverted` is a warning for the owner (RankLens never reopens an item), and `partial`,
// `not_yet`, `cannot_check` are kept and shown with no state change. Redirects are not part of this: RankLens's own "Verify redirects" owns them.
// ---------------------------------------------------------------------------

import { foldKey } from "../gsc/pageWindows.ts";
import { NEEDS_TARGET, type SitePlanCard } from "./plan.ts";

export const OBSERVED_STATES = ["live", "partial", "not_yet", "reverted", "cannot_check"] as const;
export type ObservedState = (typeof OBSERVED_STATES)[number];
export const CHECK_KINDS = ["link_present", "link_absent", "field"] as const;
export const CHECK_RESULTS = ["pass", "fail", "cannot_check"] as const;
export const MAX_OBSERVED = 300;
export const MAX_ITEMS_PER_POST = 200;

export type WatchCheck =
  | { check: "link_present"; from: string; to: string; anchor?: string }
  | { check: "link_absent"; from: string; to: string }
  | { check: "field"; url: string; field: "title" | "h1" | "meta_description" | "heading"; expect: "equals" | "contains"; value: string };

export interface WatchItem {
  workItemId: string;
  kind: string;
  checks: WatchCheck[];
  approvedAt: number;
  lastState?: ObservedState;
}

/** The checks a crawl can test for an approved site plan page: for each internal link to change, the old link gone and the new one there. */
export function checksOf(card: Pick<SitePlanCard, "action" | "url" | "inlinksToFix">): WatchCheck[] {
  if (!NEEDS_TARGET.has(card.action)) return [];
  const out: WatchCheck[] = [];
  for (const l of card.inlinksToFix) {
    if (!l.from || !l.newTarget) continue;
    out.push({ check: "link_absent", from: l.from, to: card.url });
    out.push({ check: "link_present", from: l.from, to: l.newTarget, ...(l.anchor ? { anchor: l.anchor } : {}) });
  }
  return out;
}

export interface PostedCheck {
  check: string;
  result: string;
  observed?: string;
}

/** Why a `live` claim can't be accepted, or null: every check on the watch list must be answered, in order, and pass. */
export function liveProblem(watch: readonly WatchCheck[], posted: readonly PostedCheck[]): string | null {
  if (!posted.length) return "live needs the result of every check; none was sent";
  if (posted.length !== watch.length) return `live needs all ${watch.length} checks answered; ${posted.length} were sent`;
  for (let i = 0; i < watch.length; i++) {
    if (posted[i].check !== watch[i].check) return `check ${i + 1} should be a ${watch[i].check}, not a ${posted[i].check}`;
    if (posted[i].result !== "pass") return `check ${i + 1} (${watch[i].check}) did not pass (${posted[i].result})`;
  }
  return null;
}

export interface ObservationRow {
  workItemId: string;
  snapshotId: string;
  crawledAt: number;
  engine: string | null;
  state: ObservedState;
  checks: { check: string; result: string; observed?: string }[];
  pageUrl: string | null;
}

/**
 * The newest observation of an item and whether to warn the owner: `reverted` after an earlier `live` is a warning (the item stays as it is).
 * A `reverted` with no earlier `live` has nothing to revert and warns nothing.
 */
export function latestOf(rows: readonly ObservationRow[]): { latest: ObservationRow; warning: boolean; everLive: boolean } | null {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => a.crawledAt - b.crawledAt);
  const latest = sorted[sorted.length - 1];
  const everLive = sorted.slice(0, -1).some((r) => r.state === "live");
  return { latest, warning: latest.state === "reverted" && everLive, everLive: everLive || latest.state === "live" };
}

/** A capped, single-line value: only the checked field or anchor, never a page. */
export const capObserved = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_OBSERVED);

/** The yyyy-mm-dd of a crawl time (UTC). */
export const crawlDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const sameCheckKey = (a: string, b: string) => foldKey(a) === foldKey(b);
