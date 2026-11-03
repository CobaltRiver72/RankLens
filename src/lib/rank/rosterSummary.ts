// ---------------------------------------------------------------------------
// A client's keyword roster in a few lines (list_tracked_keywords summary: true): how many are filed, tracking and retired, by tier,
// by service, by cadence, device and depth, and what the tracking costs a month. A client with 200 keywords reads as 40 lines, not 200 rows.
//
// The cost is trackingMonthlyCost: the function the Tracking setup screen's total comes from, so the figures match the screen to the cent.
// "ifFiledWereTracked" is the same total with every FILED keyword switched on at the settings it already has (its own cadence, device and
// depth, or the client's): what "track everything filed" would add.
//
// Pure: the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { keywordState, type KeywordState } from "./keywordState.ts";
import { DEFAULT_RANK_SCHEDULE, DEVICE_LABEL, deviceChoiceOf, scheduleText, unschedulable, type DeviceChoice, type KeywordSchedule, type RankSchedule } from "./schedule.ts";
import { trackingMonthlyCost, type TrackingSetup } from "./trackingCost.ts";
import { rosterKey } from "./types.ts";
import { pageKey } from "./trackedPositions.ts";
import { normalizeSerpDepth } from "../serp/depth.ts";

export interface SummaryKeyword {
  query: string;
  status?: string;
  stoppedAt?: number | null;
  tier?: string;
  pageUrl?: string;
  location?: string;
  device?: DeviceChoice;
  schedule?: KeywordSchedule | null;
  depth?: number | null;
  tags?: string[];
}

const bump = (m: Record<string, number>, k: string) => {
  m[k] = (m[k] ?? 0) + 1;
};
const sortKeys = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));

export function rosterSummary(
  project: TrackingSetup & { rankSchedule?: RankSchedule | null },
  roster: readonly SummaryKeyword[],
  services: readonly { name: string; page?: string | null }[],
  /** Keywords (rosterKey) with a scheduled check stored: a stop that predates `stoppedAt` reads "retired" from it. */
  scheduled: ReadonlySet<string> = new Set(),
  /** The keywords whose computer checks also ask for the Google AI Overview (aiBoxKeywords, lib/rank/aiBox.ts): priced into the Google line. Absent = no extra. */
  aiBox: ReadonlySet<string> | null = null,
) {
  const states: Record<KeywordState, number> = { filed: 0, tracking: 0, retired: 0 };
  const tier: Record<string, number> = {};
  const byService = new Map<string, Record<KeywordState, number>>();
  const cadence: Record<"tracking" | "filed", Record<string, number>> = { tracking: {}, filed: {} };
  const devices: Record<"tracking" | "filed", Record<string, number>> = { tracking: {}, filed: {} };
  const depth: Record<"tracking" | "filed", Record<string, number>> = { tracking: {}, filed: {} };
  const clientCadence = project.rankSchedule && project.rankSchedule.cadence !== "off" ? scheduleText(project.rankSchedule) : null;
  const clientDepth = normalizeSerpDepth(project.rankSchedule?.depth ?? DEFAULT_RANK_SCHEDULE.depth);
  const serviceOfPage = new Map(services.filter((s) => s.page).map((s) => [pageKey(s.page as string), s.name]));
  const serviceOfTag = new Map(services.map((s) => [s.name.trim().toLowerCase(), s.name]));
  let noLocation = 0;

  const stateOf = (k: SummaryKeyword) => keywordState(k, scheduled.has(rosterKey(k.query)));
  for (const k of roster) {
    const state = stateOf(k);
    states[state]++;
    bump(tier, k.tier ?? "unclassified");
    const svc = (k.pageUrl && serviceOfPage.get(pageKey(k.pageUrl))) || (k.tags ?? []).map((t) => serviceOfTag.get(String(t).trim().toLowerCase())).find(Boolean) || "(no service)";
    const row = byService.get(svc) ?? { filed: 0, tracking: 0, retired: 0 };
    row[state]++;
    byService.set(svc, row);
    if (state === "retired") continue;
    const side = state === "tracking" ? "tracking" : "filed";
    bump(cadence[side], k.schedule ? `${scheduleText(k.schedule)} (its own)` : clientCadence ? `${clientCadence} (the client's)` : "client's checks are off");
    bump(devices[side], DEVICE_LABEL[deviceChoiceOf(project, k)]);
    bump(depth[side], `top ${normalizeSerpDepth(k.depth ?? clientDepth)}`);
    if (state === "tracking" && unschedulable({ location: k.location })) noLocation++;
  }

  const now = trackingMonthlyCost(project, roster, { aiBox });
  const ifFiled = trackingMonthlyCost(project, roster.map((k) => ({ ...k, status: stateOf(k) === "filed" ? "active" : k.status })), { aiBox });
  return {
    total: roster.length,
    states,
    tier,
    byService: [...byService.entries()].map(([service, c]) => ({ service, ...c, total: c.filed + c.tracking + c.retired })).sort((a, b) => b.total - a.total || a.service.localeCompare(b.service)),
    cadence: { tracking: sortKeys(cadence.tracking), filed: sortKeys(cadence.filed) },
    devices: { tracking: sortKeys(devices.tracking), filed: sortKeys(devices.filed) },
    depth: { tracking: sortKeys(depth.tracking), filed: sortKeys(depth.filed) },
    ...(noLocation ? { trackingWithoutLocation: noLocation } : {}),
    cost: {
      over30Days: now.usd,
      lines: Object.fromEntries(Object.entries(now.lines).filter(([, v]) => v > 0)),
      ifFiledWereTracked: { over30Days: ifFiled.usd, added: +(ifFiled.usd - now.usd).toFixed(4) },
      note: "Dollars over 30 days from the same functions as the Tracking setup screen. Retired and filed keywords cost nothing today.",
    },
  };
}
