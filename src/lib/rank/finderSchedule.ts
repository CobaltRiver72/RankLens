// ---------------------------------------------------------------------------
// The Local Finder rank on a schedule (phase R): "More places", the list behind the 3-pack, whose order differs from
// both the pack and Google Maps. A client's own switch, OFF until someone turns it on, with the monthly cost shown.
//
// By default it follows the client's rank schedule like the map checks do (a keyword's Finder check is due as often as its
// SERP check), so the client's SERP checks must be on. With a cadence of its own it runs that often instead (schedule.ts,
// followSchedule). One check at 20 results is two pages of 10, $0.0012 on the standard
// queue (whether 20 is one charge or two is unconfirmed, so two is what is shown). SFSC's 16 keywords daily: about $0.58 a month.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { localFinderCost } from "../dataforseo/prices.ts";
import { followSchedule, isOwnCadence, unschedulable, type CheckDevice, type DeviceChoice, type KeywordSchedule, type OwnCadence, type RankSchedule } from "./schedule.ts";

export interface FinderSchedule {
  on: boolean;
  /** Businesses read per check, 10–100 (default 20). */
  depth?: number;
  /** How often, when not the same as the SERP checks. Absent = the same as the SERP checks (and off when they are off). */
  cadence?: OwnCadence;
}

export const DEFAULT_FINDER_DEPTH = 20;

/** A Local Finder schedule as typed, made safe. */
export function normalizeFinderSchedule(s: Partial<FinderSchedule> | null | undefined): FinderSchedule {
  const d = Math.round(Number(s?.depth ?? DEFAULT_FINDER_DEPTH));
  const cad = s?.cadence;
  return {
    on: !!s?.on,
    depth: Math.min(100, Math.max(10, Number.isFinite(d) ? Math.ceil(d / 10) * 10 : DEFAULT_FINDER_DEPTH)),
    ...(isOwnCadence(cad) ? { cadence: cad } : {}),
  };
}

/** What a keyword's Finder check gets: its own cadence or its SERP check's, the device, the Finder depth. Null = no Finder checks for it. */
export function effectiveFinderSchedule(
  client: { rankSchedule?: RankSchedule | null; finderSchedule?: FinderSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string },
): { everyDays: number; depth: number; device: CheckDevice; devices: CheckDevice[] } | null {
  if (!client.finderSchedule?.on) return null;
  const f = normalizeFinderSchedule(client.finderSchedule);
  const e = followSchedule(client, kw, f.cadence);
  if (!e) return null;
  return { everyDays: e.everyDays, depth: f.depth ?? DEFAULT_FINDER_DEPTH, device: e.device, devices: e.devices };
}

/** The cost of a client's Local Finder checks over 30 days, for the editor and the MCP. */
export function finderMonthlyCost(
  client: { rankSchedule?: RankSchedule | null; finderSchedule?: FinderSchedule | null },
  keywords: readonly { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string; location?: string }[],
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
    const n = (30 / e.everyDays) * e.devices.length; // both devices: two checks a due day
    checks += n;
    usd += n * localFinderCost(e.depth);
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped, perCheck: localFinderCost(depth) };
}
