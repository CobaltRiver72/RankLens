// ---------------------------------------------------------------------------
// The Local Finder rank on a schedule (phase R): "More places", the list behind the 3-pack, whose order differs from
// both the pack and Google Maps. A client's own switch, OFF until someone turns it on, with the monthly cost shown.
//
// It follows the client's rank schedule like the map checks do (a keyword's Finder check is due as often as its Google
// check), so the client's Google checks must be on. One check at 20 results is two pages of 10, $0.0012 on the standard
// queue (whether 20 is one charge or two is unconfirmed, so two is what is shown). SFSC's 16 keywords daily: about $0.58 a month.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { localFinderCost } from "../dataforseo/prices.ts";
import { effectiveSchedule, unschedulable, type KeywordSchedule, type RankSchedule } from "./schedule.ts";

export interface FinderSchedule {
  on: boolean;
  /** Businesses read per check, 10–100 (default 20). */
  depth?: number;
}

export const DEFAULT_FINDER_DEPTH = 20;

/** A Local Finder schedule as typed, made safe. */
export function normalizeFinderSchedule(s: Partial<FinderSchedule> | null | undefined): FinderSchedule {
  const d = Math.round(Number(s?.depth ?? DEFAULT_FINDER_DEPTH));
  return { on: !!s?.on, depth: Math.min(100, Math.max(10, Number.isFinite(d) ? Math.ceil(d / 10) * 10 : DEFAULT_FINDER_DEPTH)) };
}

/** What a keyword's Finder check gets: its Google check's cadence and device, the Finder depth. Null = no Finder checks for it. */
export function effectiveFinderSchedule(
  client: { rankSchedule?: RankSchedule | null; finderSchedule?: FinderSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string },
): { everyDays: number; depth: number; device: "desktop" | "mobile" } | null {
  if (!client.finderSchedule?.on) return null;
  const e = effectiveSchedule(client, kw);
  if (!e) return null;
  return { everyDays: e.everyDays, depth: normalizeFinderSchedule(client.finderSchedule).depth ?? DEFAULT_FINDER_DEPTH, device: e.device };
}

/** The cost of a client's Local Finder checks over 30 days, for the editor and the MCP. */
export function finderMonthlyCost(
  client: { rankSchedule?: RankSchedule | null; finderSchedule?: FinderSchedule | null },
  keywords: readonly { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string; location?: string }[],
): { usd: number; checks: number; keywords: number; skipped: number; perCheck: number } {
  let usd = 0;
  let checks = 0;
  let counted = 0;
  let skipped = 0;
  const depth = normalizeFinderSchedule(client.finderSchedule).depth ?? DEFAULT_FINDER_DEPTH;
  for (const k of keywords) {
    const e = effectiveFinderSchedule(client, k);
    if (!e) continue;
    if (unschedulable(k)) {
      skipped++;
      continue;
    }
    const n = 30 / e.everyDays;
    checks += n;
    usd += n * localFinderCost(e.depth);
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped, perCheck: localFinderCost(depth) };
}
