// ---------------------------------------------------------------------------
// The app's side of /api/ga4 (server/ga4Api.mjs): typed fetchers, and useGa4(projectId) for every screen that shows Analytics numbers.
// The appendix of docs/GA4-PLAN.md is the contract; the types here are that contract in code.
//
// Rules a screen follows (docs/GA4-PLAN.md §9): absent, not empty (a client with no GA4 renders exactly as before: useGa4().connected is
// false and the reads answer { connected: false }); the same period as the rest of the screen; "approx." where a day is flagged; one
// request per screen, never one per row.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { Channel } from "./channels.ts";
import type { Ga4Link } from "../db";

/** A failure the way the server words it (code + message, plain words). */
export class Ga4Error extends Error {
  code: string;
  status: number;
  constructor(message: string, code = "error", status = 0) {
    super(message);
    this.name = "Ga4Error";
    this.code = code;
    this.status = status;
  }
}

export interface Ga4Totals {
  sessions: number;
  engaged: number;
  engSeconds: number;
  keyEvents: number;
  leads: number;
  stayed: number;
  leadRate: number;
  avgSeconds: number;
  days?: number;
}

export interface Ga4Range {
  start: string;
  end: string;
  storedFrom: string | null;
  storedThrough: string | null;
  /** Analytics starts after the period starts: show "Analytics from <date>", never a fake zero. */
  startsLater: string | null;
  /** Analytics stops before the period ends. */
  endsEarlier: string | null;
}

export interface Ga4ApproxDay {
  day: string;
  reasons: Array<"other-row" | "sampled" | "thresholded">;
}

/** What every per-client read answers with. */
export interface Ga4Envelope {
  ok: true;
  client: string;
  connected: true;
  range: Ga4Range;
  timeZone: string | null;
  approx: Ga4ApproxDay[];
  leadEvents: string[];
  leadSource: "owner" | "key-events";
}
export interface Ga4NotConnected {
  ok: true;
  client: string;
  connected: false;
}
export type Ga4Read<T> = (Ga4Envelope & T) | Ga4NotConnected;

export interface Ga4PageRow extends Ga4Totals {
  /** The join key: host/path, lowercase, no www, no trailing slash (src/lib/ga4/pageKey.ts). */
  page: string;
  host: string;
  path: string;
}
export interface Ga4ChannelRow extends Ga4Totals {
  channel: Channel;
  label: string;
  share: number;
}
export interface Ga4SourceRow extends Ga4Totals {
  source: string;
  medium: string;
  channel: Channel;
}
export interface Ga4EventRow {
  event: string;
  count: number;
  isLead: boolean;
  isKeyEvent: boolean;
}
export interface Ga4CityRow extends Ga4Totals {
  city: string;
  region: string;
  country: string;
}
export interface Ga4SeriesRow extends Ga4Totals {
  period: string;
}
export interface Ga4Alert {
  id?: string;
  client: string;
  clientName: string;
  propertyId: string;
  kind: "tracking-stopped" | "leads-stopped" | "new-host" | "permission-lost" | "sync-failing";
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;
  since?: string | null;
  data?: Record<string, unknown>;
}
export type Ga4Project = Ga4Link;
export interface Ga4Query {
  client: string;
  start?: string;
  end?: string;
  channel?: Channel | "all";
  compare?: boolean;
}
export interface Ga4StatusClient {
  client: string;
  name: string;
  domain: string | null;
  ga4: Ga4Project | null;
  connected: boolean;
  tracked?: boolean;
  timeZone?: string | null;
  hosts?: string[];
  keyEvents?: string[];
  leadEvents?: string[];
  leadSource?: "owner" | "key-events";
  stored?: { firstDay: string | null; lastDay: string | null; fetchedFrom: string | null; fetchedThrough: string | null; daysFetched: number; daysWithData: number; finalThrough: string | null; daysFlagged: number };
  daysMissing?: number | null;
  lastPass?: { at: number; ok: boolean; error: string | null; code: string | null; daysWritten: number; quotaStop: boolean; lastOkAt: number | null } | null;
  quota?: { day: string; tokensUsed: number; tokensLeft: number } | null;
  syncing?: boolean;
}
export interface Ga4GoogleStatus {
  connected: boolean;
  needsReconnect?: boolean;
  scopes?: string[];
  analytics: { granted: boolean };
  reason?: string | null;
}
export interface Ga4Status {
  ok: true;
  available: boolean;
  google: Ga4GoogleStatus;
  ingest: { running: boolean; blocked: string | null } | null;
  clients: Ga4StatusClient[];
}
export interface Ga4PropertyRow {
  propertyId: string;
  name: string;
  account: string;
  accountName: string;
  hosts: string[];
  matchedClient: { client: string; name: string } | null;
  matchedBy: "domain" | null;
  usedBy: { client: string; name: string } | null;
}
export interface Ga4ConnectPreview {
  ok: boolean;
  client: string;
  clientName: string;
  domain: string | null;
  current: Ga4Project | null;
  property: { propertyId: string; name?: string; timeZone?: string; currency?: string; createdAt?: string | null };
  hosts?: string[];
  hostsMatchDomain?: boolean;
  keyEvents?: string[];
  willFetch?: string;
  warnings?: string[];
  problem?: { code: string; message: string };
  changed?: false;
}
export interface Ga4KeyEvents {
  ok: true;
  client: string;
  connected: true;
  live: boolean;
  propertyKeyEvents: Array<{ eventName: string; custom: boolean | null }>;
  candidates: Array<{ event: string; count: number; isKeyEvent: boolean; looksLikeLead: boolean }>;
  leadEvents: string[] | null;
  resolved: string[];
  from: "owner" | "key-events";
  days: number;
}

function qs(o: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, v === true ? "1" : String(v));
  return p.toString();
}

/** One call to /api/ga4/<route>. Throws Ga4Error with the server's plain-words message. */
export async function ga4Call<T>(route: string, params: Record<string, string | number | boolean | undefined | null> = {}, init?: { method?: "GET" | "POST"; body?: unknown }): Promise<T> {
  const method = init?.method ?? "GET";
  const url = `/api/ga4/${route}${method === "GET" && Object.keys(params).length ? `?${qs(params)}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, { method, cache: "no-store", ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify(init?.body ?? params) } : {}) });
  } catch (e) {
    throw new Ga4Error(`Could not reach the server (${(e as Error)?.message || e}).`, "network");
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new Ga4Error(res.ok ? "The server answered something that is not JSON." : `The server answered ${res.status}.`, "not-json", res.status);
  }
  // A preview that says "cannot connect" is an answer (ok:false with a problem), not a failure of the call.
  if (!res.ok && !(json && json.problem)) throw new Ga4Error(json?.message || `The server answered ${res.status}.`, json?.code || "error", res.status);
  return json as T;
}

const read = <T,>(route: string, q: Ga4Query, extra: Record<string, string | number | boolean | undefined> = {}) => ga4Call<Ga4Read<T>>(route, { client: q.client, start: q.start, end: q.end, channel: q.channel && q.channel !== "all" ? q.channel : undefined, compare: q.compare, ...extra });

/** The fetchers. Every per-client read answers { connected: false } for a client with no GA4: render exactly what you rendered before. */
export const ga4 = {
  status: (client?: string) => ga4Call<Ga4Status>("status", { client }),
  properties: (fresh = false) => ga4Call<{ ok: true; google: Ga4GoogleStatus; properties: Ga4PropertyRow[]; problem?: string }>("properties", { fresh }),
  connectPreview: (client: string, property: string) => ga4Call<Ga4ConnectPreview>("connect", { client, property }),
  /** Only after the owner said yes. Answers the `ga4` object for the CALLER to write into the project (setGa4Property). */
  connect: (client: string, property: string, by: "operator" | "claude-after-yes" = "operator") => ga4Call<{ ok: true; ga4: Ga4Project }>("connect", {}, { method: "POST", body: { client, property, confirm: true, by } }),
  keyEvents: (client: string) => ga4Call<Ga4Key | Ga4NotConnected>("key-events", { client }),
  leadEventsEffect: (client: string, leadEvents: string[] | null) => ga4Call<{ ok: true; leadEvents: string[] | null; resolved: string[]; changed: boolean; effect: { range: { start: string; end: string }; leadsBefore: number; leadsAfter: number; visits: number } | null; warnings: string[] }>("lead-events", {}, { method: "POST", body: { client, leadEvents } }),
  summary: (q: Ga4Query) => read<{ channel: string; totals: Ga4Totals; previous?: { range: { start: string; end: string }; startsLater: string | null; totals: Ga4Totals }; change?: { sessions: number | null; leads: number | null } }>("summary", q),
  pages: (q: Ga4Query, o: { order?: "sessions" | "leads"; limit?: number; offset?: number; search?: string; page?: string } = {}) => read<{ channel: string; total: number; rows: Ga4PageRow[]; events?: Array<{ event: string; count: number }> }>("pages", q, o),
  channels: (q: Ga4Query, o: { detail?: boolean; limit?: number } = {}) => read<{ rows: Ga4ChannelRow[]; sources?: Ga4SourceRow[]; labels: Record<Channel, string>; previous?: { range: { start: string; end: string }; rows: Ga4ChannelRow[] } }>("channels", q, o),
  events: (q: Ga4Query, o: { page?: string } = {}) => read<{ channel: string; rows: Ga4EventRow[] }>("events", q, o),
  cities: (q: Ga4Query, o: { limit?: number; offset?: number } = {}) => read<{ channel: string; leadsMeans: "keyEvents"; total: number; rows: Ga4CityRow[] }>("cities", q, o),
  series: (q: Ga4Query, o: { by?: "day" | "week" | "month"; page?: string } = {}) => read<{ channel: string; by: string; rows: Ga4SeriesRow[] }>("series", q, o),
  fleet: (q: { start?: string; end?: string; channel?: Channel | "all"; compare?: boolean } = {}) => ga4Call<{ ok: true; rows: Array<{ client: string; name: string; propertyId: string; timeZone?: string | null; range?: Ga4Range; stored: { firstDay: string | null; lastDay: string | null } | null; totals: Ga4Totals | null; leadEvents?: string[]; lastPassOk?: boolean | null; previous?: { range: { start: string; end: string }; totals: Ga4Totals; startsLater: string | null }; change?: { sessions: number | null; leads: number | null } }> }>("fleet", { start: q.start, end: q.end, channel: q.channel && q.channel !== "all" ? q.channel : undefined, compare: q.compare }),
  alerts: (client?: string, fresh = false) => ga4Call<{ ok: true; at: string; alerts: Ga4Alert[] }>("alerts", { client, fresh }),
  refresh: (client: string) => ga4Call<{ ok: true; started: boolean }>("refresh", {}, { method: "POST", body: { client } }),
};
type Ga4Key = Ga4KeyEvents;

// --- useGa4(projectId) -----------------------------------------------------------------------------------------------------------
export interface UseGa4 {
  /** The first answer has not come yet. */
  loading: boolean;
  /** The client has a GA4 property connected. False while loading and on any failure: a screen then shows what it showed before. */
  connected: boolean;
  /** What is stored: first and last day with visits. */
  range: { from: string | null; through: string | null } | null;
  /** Days whose numbers are approximate (Google folded, sampled or withheld some rows). */
  approxDays: number;
  timeZone: string | null;
  /** The event names that count as leads for this client right now. */
  leadEvents: string[];
  /** The whole status row (null until known). */
  status: Ga4StatusClient | null;
  error: string | null;
  refresh: () => void;
}

type Entry = { at: number; value: Ga4StatusClient | null; google: Ga4GoogleStatus | null; inflight?: Promise<void> };
const cache = new Map<string, Entry>();
const TTL_MS = 60_000;

function load(projectId: string, force: boolean): Promise<void> {
  const hit = cache.get(projectId);
  if (!force && hit && (hit.inflight || Date.now() - hit.at < TTL_MS)) return hit.inflight ?? Promise.resolve();
  const entry: Entry = { at: hit?.at ?? 0, value: hit?.value ?? null, google: hit?.google ?? null };
  entry.inflight = ga4
    .status(projectId)
    .then((s) => {
      entry.value = s.clients.find((c) => c.client === projectId) ?? null;
      entry.google = s.google;
      entry.at = Date.now();
    })
    .finally(() => {
      entry.inflight = undefined;
    });
  cache.set(projectId, entry);
  return entry.inflight;
}

/** Drop what useGa4 remembers (after connecting a property, or changing the lead events). */
export function forgetGa4(projectId?: string): void {
  if (projectId) cache.delete(projectId);
  else cache.clear();
}

/** Is this client connected to Analytics, over what range, and are some days approximate. One request per client per minute, shared by every caller. */
export function useGa4(projectId: string | null | undefined): UseGa4 {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(!!projectId && !cache.get(projectId)?.at);
  React.useEffect(() => {
    let live = true;
    setError(null);
    if (!projectId) {
      setLoading(false);
      return;
    }
    setLoading(!cache.get(projectId)?.at);
    load(projectId, false)
      .catch((e) => live && setError(String(e?.message || e)))
      .finally(() => {
        if (!live) return;
        setLoading(false);
        bump();
      });
    return () => {
      live = false;
    };
  }, [projectId]);
  const refresh = React.useCallback(() => {
    if (!projectId) return;
    forgetGa4(projectId);
    setLoading(true);
    load(projectId, true)
      .catch((e) => setError(String(e?.message || e)))
      .finally(() => {
        setLoading(false);
        bump();
      });
  }, [projectId]);
  // Read for THIS project only: switching clients mid-load never shows the previous client's answer.
  const value = projectId ? cache.get(projectId)?.value ?? null : null;
  const connected = !!value?.connected;
  return {
    loading,
    connected,
    range: connected && value?.stored ? { from: value.stored.firstDay, through: value.stored.lastDay } : null,
    approxDays: connected ? value?.stored?.daysFlagged ?? 0 : 0,
    timeZone: connected ? value?.timeZone ?? null : null,
    leadEvents: connected ? value?.leadEvents ?? [] : [],
    status: value,
    error,
    refresh,
  };
}
