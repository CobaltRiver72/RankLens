// The top bar's activity circle (components/layout/ActivityIndicator.tsx): what is running (server/activityApi.mjs), what Claude just
// changed, and how often each automatic check runs for the client. The schedule lines are pure, for the test.

import type { Project } from "@/lib/db";
import { CADENCE_LABEL, scheduleText } from "../rank/schedule.ts";
import { normalizeMapsSchedule } from "../rank/mapsSchedule.ts";
import { GRID_CADENCE_LABEL, GRID_CADENCES, gridSchedule } from "../grid/schedule.ts";

export interface RunningItem {
  kind: "rank" | "run" | "check";
  client: string | null;
  clientName: string | null;
  label: string;
  source?: string;
  startedAt: number;
  progress?: { done: number; total: number };
  checks?: number;
  charged?: number;
  /** kind "check": a Google check the server holds (Check now / again / deeper), by keyword. */
  jobId?: string;
  keywords?: string[];
  keywordCount?: number;
  place?: string;
  device?: string;
  depth?: number;
}
export interface ActivityNow {
  ok: boolean;
  now: number;
  running: RunningItem[];
  claude: { count: number; lastAt: number | null; items: { at: number; title: string; kind: string; count?: number }[] };
}

export async function fetchActivity(projectId: string | null, signal?: AbortSignal): Promise<ActivityNow> {
  const res = await fetch(`/api/activity/now${projectId ? `?client=${encodeURIComponent(projectId)}` : ""}`, { cache: "no-store", signal });
  const body = (await res.json().catch(() => null)) as ActivityNow | null;
  if (!res.ok || !body?.ok) throw new Error(`Activity: HTTP ${res.status}`);
  return body;
}

/** Claude counts as working when it changed something in the last 3 minutes. */
export const CLAUDE_BUSY_MS = 3 * 60_000;
export const isBusy = (a: ActivityNow | null, now = Date.now()) => !!a && (a.running.length > 0 || (a.claude.lastAt != null && now - a.claude.lastAt < CLAUDE_BUSY_MS));

/** The Market cards ("What is measured") a running item belongs to, from its kind and label (most runs carry no feature). */
export type ActivityPlace = "organic" | "mapPack" | "grid" | "ai" | "aiKeyword" | "aiOverview" | "demand";
export function placesOf(r: Pick<RunningItem, "kind" | "label">): ActivityPlace[] {
  if (r.kind === "rank" || r.kind === "check") return ["organic"];
  const l = r.label.toLowerCase();
  if (/^map grid/.test(l)) return ["grid"];
  if (/^(scheduled rank checks|rank checks|check now|check deeper|claude check|google checks)/.test(l)) return ["organic"];
  if (/\bmaps?\b/.test(l)) return ["mapPack"];
  if (/^ai /.test(l) || /\bai (visibility|run|pass|keyword)/.test(l)) return ["ai", "aiKeyword"];
  if (/^keyword volumes/.test(l)) return ["demand"];
  return [];
}

export const WHO_LABEL: Record<string, string> = { person: "You", "claude-mcp": "Claude", schedule: "Schedule", "linkmap-request": "LinkMap", "linkmap-reported": "LinkMap" };

export interface ScheduleLine {
  label: string;
  value: string;
  on: boolean;
}

/** How often each automatic check runs for this client, in words ("Weekly", "Off", "3 keywords: 2 weekly, 1 monthly"). */
export function scheduleLines(p: Pick<Project, "rankSchedule" | "mapsSchedule" | "mapGrid" | "aiTracking" | "gbpTracking">, trackedCount: number): ScheduleLine[] {
  const rank = scheduleText(p.rankSchedule ?? null);
  const rankOn = rank !== "Off";
  const maps = normalizeMapsSchedule(p.mapsSchedule);
  const mapsValue = !maps.on ? "Off" : maps.cadence ? CADENCE_LABEL[maps.cadence] : rankOn ? `${rank}, with Google results` : "Off (follows Google results)";
  const grid = gridSchedule(p.mapGrid);
  const byCadence = GRID_CADENCES.map((c) => [c, grid.filter((g) => g.cadence === c).length] as const).filter(([, n]) => n > 0);
  const gridValue = grid.length ? `${grid.length} keyword${grid.length === 1 ? "" : "s"}: ${byCadence.map(([c, n]) => `${n} ${GRID_CADENCE_LABEL[c].toLowerCase()}`).join(", ")}` : "Off";
  const ai = p.aiTracking?.on ? (p.aiTracking.cadence === "monthly" ? "Monthly" : "Weekly") : "Off";
  return [
    { label: "Google results", value: rankOn ? `${rank} · ${trackedCount} keyword${trackedCount === 1 ? "" : "s"}` : "Off", on: rankOn },
    { label: "Google Maps", value: mapsValue, on: mapsValue !== "Off" && !mapsValue.startsWith("Off") },
    { label: "Map grid", value: gridValue, on: grid.length > 0 },
    { label: "AI answers", value: ai, on: ai !== "Off" },
    { label: "Business Profiles", value: p.gbpTracking?.on ? "Daily" : "Off", on: !!p.gbpTracking?.on },
  ];
}
