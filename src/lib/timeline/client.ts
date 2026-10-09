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
