// ---------------------------------------------------------------------------
// The map pack's top 10 on a schedule (handoff item B): a client's own switch,
// OFF until someone turns it on, with the monthly cost shown first.
//
// Google Maps results come from DataForSEO's Maps SERP endpoint (the organic
// SERP only carries the 3-result local pack). By default it follows the
// client's rank schedule: a keyword's map check is due as often as its Google
// check, so the client's SERP checks must be on. With a cadence of its own
// (daily / weekly / every 2 weeks / monthly) it runs that often instead, Google
// checks on or not (schedule.ts, followSchedule). One map check costs $0.0006 (standard
// queue; src/lib/serp/depth.ts), so SFSC's 16 keywords daily are about $0.29 a
// month.
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { DEFAULT_MAPS_DEPTH, mapsCheckCost } from "../serp/depth.ts";
import { followSchedule, isOwnCadence, unschedulable, type CheckDevice, type DeviceChoice, type KeywordSchedule, type OwnCadence, type RankSchedule } from "./schedule.ts";

export interface MapsSchedule {
  on: boolean;
  /** Businesses read per check, 10–100 (default 100: one SERP is billed per 100, so 100 costs the same as 20). */
  depth?: number;
  /** Maps zoom for a check from a point, 3–21 (default 12: serp/point.ts DEFAULT_MAPS_ZOOM; a stored 14 is the old default). */
  zoom?: number;
  /** false = send `search_places: false` ("near me" and service searches: Google's place search may interfere). Default: not sent. */
  searchPlaces?: boolean;
  /** How often, when not the same as the SERP checks. Absent = the same as the SERP checks (and off when they are off). */
  cadence?: OwnCadence;
}

export const MAPS_TOP = 10;

/** A map schedule as typed, made safe. */
export function normalizeMapsSchedule(s: Partial<MapsSchedule> | null | undefined): MapsSchedule {
  const d = Math.round(Number(s?.depth ?? DEFAULT_MAPS_DEPTH));
  const cad = s?.cadence;
  const z = Math.round(Number(s?.zoom));
  return {
    on: !!s?.on,
    depth: Math.min(100, Math.max(10, Number.isFinite(d) ? Math.ceil(d / 10) * 10 : DEFAULT_MAPS_DEPTH)),
    ...(Number.isFinite(z) && z >= 3 && z <= 21 && z !== 14 ? { zoom: z } : {}),
    ...(s?.searchPlaces === false ? { searchPlaces: false } : {}),
    ...(isOwnCadence(cad) ? { cadence: cad } : {}),
  };
}

/** What a keyword's map check gets: its own cadence or its SERP check's, the device, the map depth. Null = no map checks for it. */
export function effectiveMapsSchedule(
  client: { rankSchedule?: RankSchedule | null; mapsSchedule?: MapsSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string },
): { everyDays: number; depth: number; device: CheckDevice; devices: CheckDevice[] } | null {
  if (!client.mapsSchedule?.on) return null;
  const m = normalizeMapsSchedule(client.mapsSchedule);
  const e = followSchedule(client, kw, m.cadence);
  if (!e) return null;
  return { everyDays: e.everyDays, depth: Math.max(DEFAULT_MAPS_DEPTH, m.depth ?? DEFAULT_MAPS_DEPTH), device: e.device, devices: e.devices };
}

/** The cost of a client's map checks over 30 days, for the editor and the MCP. */
export function mapsMonthlyCost(
  client: { rankSchedule?: RankSchedule | null; mapsSchedule?: MapsSchedule | null },
  keywords: readonly { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string; location?: string }[],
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
    const n = (30 / e.everyDays) * e.devices.length; // both devices: two checks a due day
    checks += n;
    usd += n * mapsCheckCost(e.depth);
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped, perCheck: mapsCheckCost(depth) };
}
