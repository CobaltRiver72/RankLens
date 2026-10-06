// ---------------------------------------------------------------------------
// The map pack's top 10 on a schedule (handoff item B): a client's own switch,
// OFF until someone turns it on, with the monthly cost shown first.
//
// Google Maps results come from DataForSEO's Maps SERP endpoint (the organic
// SERP only carries the 3-result local pack). It follows the client's rank
// schedule: a keyword's map check is due as often as its Google check, so the
// client's Google checks must be on. One map check costs $0.0006 (standard
// queue; src/lib/serp/depth.ts), so SFSC's 16 keywords daily are about $0.29 a
// month.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { DEFAULT_MAPS_DEPTH, mapsCheckCost } from "../serp/depth.ts";
import { effectiveSchedule, unschedulable, type KeywordSchedule, type RankSchedule } from "./schedule.ts";

export interface MapsSchedule {
  on: boolean;
  /** Businesses read per check, 10–100 (default 20: one Google Maps page). */
  depth?: number;
}

export const MAPS_TOP = 10;

/** A map schedule as typed, made safe. */
export function normalizeMapsSchedule(s: Partial<MapsSchedule> | null | undefined): MapsSchedule {
  const d = Math.round(Number(s?.depth ?? DEFAULT_MAPS_DEPTH));
  return { on: !!s?.on, depth: Math.min(100, Math.max(10, Number.isFinite(d) ? Math.ceil(d / 10) * 10 : DEFAULT_MAPS_DEPTH)) };
}

/** What a keyword's map check gets: its Google check's cadence and device, the map depth. Null = no map checks for it. */
export function effectiveMapsSchedule(
  client: { rankSchedule?: RankSchedule | null; mapsSchedule?: MapsSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string },
): { everyDays: number; depth: number; device: "desktop" | "mobile" } | null {
  if (!client.mapsSchedule?.on) return null;
  const e = effectiveSchedule(client, kw);
  if (!e) return null;
  return { everyDays: e.everyDays, depth: normalizeMapsSchedule(client.mapsSchedule).depth ?? DEFAULT_MAPS_DEPTH, device: e.device };
}

/** The cost of a client's map checks over 30 days, for the editor and the MCP. */
export function mapsMonthlyCost(
  client: { rankSchedule?: RankSchedule | null; mapsSchedule?: MapsSchedule | null },
  keywords: readonly { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string; location?: string }[],
): { usd: number; checks: number; keywords: number; skipped: number; perCheck: number } {
  let usd = 0;
  let checks = 0;
  let counted = 0;
  let skipped = 0;
  const depth = normalizeMapsSchedule(client.mapsSchedule).depth ?? DEFAULT_MAPS_DEPTH;
  for (const k of keywords) {
    const e = effectiveMapsSchedule(client, k);
    if (!e) continue;
    if (unschedulable(k)) {
      skipped++;
      continue;
    }
    const n = 30 / e.everyDays;
    checks += n;
    usd += n * mapsCheckCost(e.depth);
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped, perCheck: mapsCheckCost(depth) };
}
