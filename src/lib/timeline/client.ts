// The app's reads of the timeline routes (server/learnApi.mjs). Read-only.

import type { Scope, TimelineEvent } from "./events";

export interface Point {
  day: string;
  value: number | null;
  n: number;
}
export interface SeriesOut {
  metric: string;
  scope: Scope;
  label: string;
  unit: string;
  better: "higher" | "lower";
  source: string;
  points: Point[];
  note?: string;
  keywords?: number;
  from: string;
  to: string;
}
export interface EventsOut {
  events: TimelineEvent[];
  startedOn: string | null;
  keywordPages: { keyword: string; page: string }[];
}

async function get<T>(q: string): Promise<T> {
  const res = await fetch(`/api/learn/${q}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `The timeline: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

export const learnEvents = (projectId: string) => get<EventsOut>(`events?client=${encodeURIComponent(projectId)}`);

export const learnSeries = (projectId: string, metric: string, scope: Scope, from?: string, to?: string) =>
  get<SeriesOut>(`series?client=${encodeURIComponent(projectId)}&metric=${metric}&kind=${scope.kind}${scope.kind === "site" ? "" : `&value=${encodeURIComponent(scope.value)}`}${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}`);

export interface OutcomeResult {
  measure: "rank" | "coverage" | "ai" | "gsc-position";
  source: string | null;
  note?: string;
  outcome: import("../work/outcomes").Outcome;
}
export interface OutcomeOut {
  day: string;
  scope: Scope;
  subjectKeywords: string[];
  controlKeywords: number;
  results: OutcomeResult[];
  overlaps: TimelineEvent[];
}

/** What a change did to the daily ranks, the map grid and AI Visibility (server/learnData.mjs outcome). */
export const learnOutcome = (projectId: string, o: { kind: "site" | "page" | "keyword"; value?: string; day: string; eventId?: string }) =>
  get<OutcomeOut>(`outcome?client=${encodeURIComponent(projectId)}&kind=${o.kind}${o.kind === "site" ? "" : `&value=${encodeURIComponent(o.value ?? "")}`}&day=${o.day}${o.eventId ? `&event=${encodeURIComponent(o.eventId)}` : ""}`);

export interface PlaybookOut {
  today: string;
  clients: number;
  changes: number;
  rows: import("../work/playbookTable").PlaybookRow[];
  note: string;
}
export const learnPlaybook = (client: string) => get<PlaybookOut>(`playbook?client=${encodeURIComponent(client)}`);

export interface LinksOut {
  table: import("../links/dose").DoseTable;
  page?: ReturnType<typeof import("../links/dose").pageView>;
}
export const learnLinks = (client: string, page?: string) => get<LinksOut>(`links?client=${encodeURIComponent(client)}${page ? `&page=${encodeURIComponent(page)}` : ""}`);
