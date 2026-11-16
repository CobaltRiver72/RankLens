// ---------------------------------------------------------------------------
// Which keywords' scheduled computer checks also ask for Google's AI Overview text (2026-11-03).
//
// Google loads its AI Overview late, so an ordinary check often sees only that a box was shown ("unread"). DataForSEO can wait for it
// (`load_async_ai_overview`, +$0.0006 a check), but asking on every check of every keyword would pay for a box most searches never show.
// So the scheduler asks only where a box is likely: a COMPUTER check of a keyword whose last stored computer check (same keyword, same place)
// showed an AI Overview (read or not), or that has no stored computer check yet (its first one finds out). A phone check never asks, and a
// keyword whose last computer check showed no box is checked exactly as before.
//
// One rule, three readers: the scheduler (server/rankScheduler.mjs, from the market store), and the cost estimates (the Tracking setup
// screen, the MCP) from the checks they can see. Pure: the server, the MCP and the app load it directly.
// ---------------------------------------------------------------------------

import { OVERVIEW_KEPT_FROM } from "../ai/keywords.ts";
import { aiBoxKey } from "./schedule.ts";

/** What a keyword's last good computer check says about the AI Overview. */
export interface LastBox {
  checkedAt: number;
  /** The check kept an `ai_overview` item (a box was shown, read or not). */
  box: boolean;
}

/**
 * Whether the next computer check of a keyword asks for the AI Overview, given its last good computer check (or none).
 * A check from before RankLens kept the box (OVERVIEW_KEPT_FROM) has no `ai_overview` item whether or not Google showed one, so it says
 * nothing: it counts as "no check yet", and the next check asks once and finds out.
 */
export function asksAiOverview(last: LastBox | null | undefined): boolean {
  if (!last) return true;
  if (last.checkedAt < OVERVIEW_KEPT_FROM) return true;
  return last.box;
}

/** A stored check, as far as this reads it (the vault's rows and the market store's both fit). */
export interface BoxCheck {
  keyword: string;
  locationName?: string;
  device?: string;
  checkedAt: number;
  itemTypes?: readonly string[];
  items?: readonly { type?: string }[];
  error?: string;
  suspect?: unknown;
}

const hasBox = (c: BoxCheck): boolean => !!c.itemTypes?.includes("ai_overview") || !!c.items?.some((it) => it?.type === "ai_overview");

/**
 * The keywords (aiBoxKey) whose computer checks ask for the AI Overview, from the checks stored for one client: the schedule's cost
 * functions take this set (monthlyCost, trackingMonthlyCost, switchCosts). A check with an error or set aside as wrong is not a reading.
 */
export function aiBoxKeywords(keywords: readonly { query: string; location?: string }[], checks: readonly BoxCheck[]): Set<string> {
  const last = new Map<string, BoxCheck>();
  for (const c of checks) {
    if (!c || c.error || c.suspect || (c as { asideAt?: unknown }).asideAt != null || (c.device && c.device !== "desktop")) continue;
    const key = aiBoxKey({ query: c.keyword, location: c.locationName });
    const have = last.get(key);
    if (!have || c.checkedAt > have.checkedAt) last.set(key, c);
  }
  const out = new Set<string>();
  for (const k of keywords) {
    const key = aiBoxKey(k);
    const c = last.get(key);
    if (asksAiOverview(c ? { checkedAt: c.checkedAt, box: hasBox(c) } : null)) out.add(key);
  }
  return out;
}

/**
 * The same set, from what the server's market store knows (store.lastDesktopBoxes: `keyword|place` → the last computer check and whether it
 * kept a box), for the server's cost totals that do not read the vault's checks.
 */
export function aiBoxFromLast(keywords: readonly { query: string; location?: string }[], last: ReadonlyMap<string, LastBox>): Set<string> {
  const out = new Set<string>();
  for (const k of keywords) {
    const key = aiBoxKey(k);
    if (asksAiOverview(last.get(key))) out.add(key);
  }
  return out;
}
