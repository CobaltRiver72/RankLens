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
  // An answer that isn't the timeline's (no JSON: the server is restarting, or a sign-in page) says so plainly, never "HTTP 200".
  if (!res.ok || !body?.ok) throw new Error(body?.message || (res.ok ? "The timeline isn't answering right now. Try again in a minute." : `The timeline: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`));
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

export interface KeywordOutcomeOut {
  day: string;
  today: string;
  scope: import("./events").NoteScope;
  event?: { id: string; day: string; source: string; kind: string; title: string; detail?: string; url?: string; keywords?: string[] };
  windows: number[];
  beforeDays: number;
  rows: import("../work/beforeAfter").KeywordRow[];
  summary: import("../work/beforeAfter").Summary[];
  control: { keywords: number; appliesTo: string; why?: string };
  overlaps: TimelineEvent[];
  label: "indicative-not-proof" | "no-overlap-found";
  truncated: number;
  notes: string[];
}

/** "What changed after": a note, change or event by its id, or a scope and a day (server/learnData.mjs outcomeByKeyword). */
export const learnKeywordOutcome = (projectId: string, o: { event?: string; day?: string; scope?: import("./events").NoteScope; keywords?: string[] }) => {
  const q = [`client=${encodeURIComponent(projectId)}`];
  if (o.event) q.push(`event=${encodeURIComponent(o.event)}`);
  if (o.scope && o.day) {
    q.push(`day=${o.day}`, `kind=${o.scope.kind}`);
    if (o.scope.kind === "page" || o.scope.kind === "keyword") q.push(`value=${encodeURIComponent(o.scope.value)}`);
    if (o.scope.kind === "keywords") q.push(`keywords=${encodeURIComponent(o.scope.values.join("|"))}`);
    if (o.scope.kind === "page" && o.keywords?.length) q.push(`keywords=${encodeURIComponent(o.keywords.join("|"))}`);
  }
  return get<KeywordOutcomeOut>(`keyword-outcome?${q.join("&")}`);
};
