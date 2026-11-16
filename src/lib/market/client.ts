// The app's reads of the server's market store and rank schedule (server/marketApi.mjs).
// docs/COMPETITOR-PLAN.md, Phase 1.

import { rosterKey } from "@/lib/rank/types";
import type { RankedItem } from "@/lib/rank/competitors";
import type { SerpCheck, SerpCheckedFrom } from "@/lib/serp/types";

export interface MarketCheck {
  id: string;
  keyword: string;
  location: string;
  device: "desktop" | "mobile";
  depth: number;
  checkedAt: number;
  source: "schedule" | "manual" | "claude";
  items: RankedItem[];
  previous: Omit<MarketCheck, "previous"> | null;
  /** A newer check that looked broken and was set aside (kept, flagged): this good check still answers. */
  setAside?: { id: string; checkedAt: number; suspect?: string };
  /** Why a check was flagged (history only) and whether a later good check followed it. */
  suspect?: string;
  rechecked?: boolean;
  note?: string;
  /** Set aside by a person, Claude or the broken-check rule (src/lib/serp/aside.ts): kept, left out of every number. Absent: in use. */
  asideAt?: number;
  asideReason?: string | null;
  asideBy?: string | null;
  /** The proof of how it was run (L0): DataForSEO's Google link for the same search, what was asked, where it ran. */
  checkUrl?: string;
  checkedFrom?: SerpCheckedFrom;
  askedLocation?: SerpCheck["askedLocation"];
  usedLocation?: SerpCheck["usedLocation"];
  seDomain?: string;
  resultsCount?: number;
}

export interface ScheduleStatus {
  on: boolean;
  lastRunAt: number | null;
  lastRun: { ranAt: number; due: number; checked: number; failed: number; costUsd: number; mapsChecked?: number; stopped?: string; error?: string } | null;
  lastError: { at: number; message: string } | null;
  dataforseo: boolean;
}

async function get<T>(q: string): Promise<T> {
  const res = await fetch(`/api/market/${q}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Market store: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

/**
 * The latest check of every tracked search, with every result it read (up to 100). It was 20: a keyword tracked deeper (a client at #34
 * in a top-50 check) then read "Not in top …" in SERP Tracker and the keyword sheet, because its own row was past the 20 sent.
 */
export const latestChecks = (projectId: string) => get<{ checks: MarketCheck[] }>(`latest?client=${encodeURIComponent(projectId)}&items=100`).then((b) => b.checks);

/** The latest map pack check per keyword: Google Maps' businesses in order (kind "maps"). */
export const latestMapsChecks = (projectId: string, items = 20) => get<{ checks: MarketCheck[] }>(`latest?client=${encodeURIComponent(projectId)}&items=${items}&kind=maps`).then((b) => b.checks);

/** The latest Local Finder check per keyword ("More places"; kind "finder"). */
export const latestFinderChecks = (projectId: string, items = 20) => get<{ checks: MarketCheck[] }>(`latest?client=${encodeURIComponent(projectId)}&items=${items}&kind=finder`).then((b) => b.checks);

/** One keyword's stored checks, newest last, flagged ones included (`suspect`, `rechecked`). */
export const keywordHistory = (projectId: string, keyword: string, days = 60, location?: string) =>
  get<{ checks: Omit<MarketCheck, "previous">[] }>(
    `history?client=${encodeURIComponent(projectId)}&keyword=${encodeURIComponent(rosterKey(keyword))}&days=${days}${location ? `&location=${encodeURIComponent(location)}` : ""}`,
  ).then((b) => b.checks);

/** Each domain's position in one keyword's stored checks. `device` keeps one device's checks only (a computer and a phone are two lines). */
export const competitorPositions = (projectId: string, keyword: string, domains: string[], days = 90, device?: "desktop" | "mobile") =>
  get<{ points: { checkedAt: number; depth: number; location: string; device: string; positions: Record<string, number | null> }[] }>(
    `positions?client=${encodeURIComponent(projectId)}&keyword=${encodeURIComponent(rosterKey(keyword))}&domains=${encodeURIComponent(domains.join(","))}&days=${days}${device ? `&device=${device}` : ""}`,
  ).then((b) => b.points);

export const scheduleStatus = () => get<ScheduleStatus>("status");

export const duePreview = (projectId: string) => get<{ due: number; costUsd: number; mapsDue?: number; finderDue?: number }>(`preview?client=${encodeURIComponent(projectId)}`);

/** How this client's Google checks are going in the run on the server: due, posted (paid), answered (stored), failed, done. */
export interface RunProgress {
  running: boolean;
  client?: string;
  total?: number;
  posted?: number;
  answered?: number;
  failed?: number;
  startedAt?: number;
  done?: boolean;
}

/**
 * Check this client's due keywords now (force: every scheduled one). Spends. The server runs it in the BACKGROUND and answers at once
 * (a long request was cut off by the proxy: "HTTP 504" while the checks were running); follow it with runProgress.
 */
export async function runChecksNow(projectId: string, force = false): Promise<{ started: boolean; progress?: RunProgress; run?: ScheduleStatus["lastRun"] }> {
  const res = await fetch(`/api/market/run?client=${encodeURIComponent(projectId)}${force ? "&force=1" : ""}`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; started?: boolean; progress?: RunProgress; run?: ScheduleStatus["lastRun"]; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
  return { started: !!body.started, progress: body.progress, run: body.run };
}

export const runProgress = (projectId: string) => get<{ progress: RunProgress }>(`run/progress?client=${encodeURIComponent(projectId)}`).then((b) => b.progress);

/**
 * The check that answers for a tracked keyword (its own location and device, else the newest; "both" reads the computer's), and one
 * device's check alone (`checkOnDevice`: never the other device's). One copy with the MCP's list_tracked_keywords: lib/rank/deviceCheck.ts.
 */
export { checkFor, checkOnDevice } from "@/lib/rank/deviceCheck";

/** A stored good check with its results (organic, or maps when `kind` is "maps"), for the Competitors page. */
export interface StoredCheck {
  id: string;
  keyword: string;
  location: string;
  device: "desktop" | "mobile";
  depth: number;
  checkedAt: number;
  items: RankedItem[];
  itemTypes?: string[];
}
export const checksSince = (projectId: string, kind: "organic" | "maps", days = 30, keyword?: string, items = 20) =>
  get<{ checks: StoredCheck[] }>(`checks?client=${encodeURIComponent(projectId)}&kind=${kind}&days=${days}&items=${items}${keyword ? `&keyword=${encodeURIComponent(rosterKey(keyword))}` : ""}`).then((b) => b.checks);

/** What a person did with a change (or a day of changes). */
export interface ChangeReview {
  note: string | null;
  reviewedAt: number | null;
  action: string | null;
  annotationId: string | null;
  updatedAt: number;
  updatedBy: string | null;
}
export interface ChangeEventRow {
  id: string;
  keyword: string;
  kind: string;
  severity: "high" | "normal" | "info";
  at: number;
  day: string;
  summary: string;
  who?: string;
  review?: ChangeReview;
}
export interface ChangeDay {
  id: string;
  day: string;
  events: ChangeEventRow[];
  keywordsChanged: number;
  keywordsChecked: number;
  probableUpdate: boolean;
  review?: ChangeReview;
}
export const changeLog = (projectId: string, keyword?: string) =>
  get<{ days: ChangeDay[]; firstCheckAt: number | null }>(`changes?client=${encodeURIComponent(projectId)}${keyword ? `&keyword=${encodeURIComponent(rosterKey(keyword))}` : ""}`);

/** Save a note / reviewed / action on a change or a day. Only the fields given change. */
export async function saveChangeNote(projectId: string, id: string, patch: { note?: string | null; reviewed?: boolean; action?: string | null; annotationId?: string | null }): Promise<ChangeReview> {
  const res = await fetch(`/api/market/changes/note?client=${encodeURIComponent(projectId)}&id=${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...patch, by: "app" }) });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; review?: ChangeReview; message?: string } | null;
  if (!res.ok || !body?.ok || !body.review) throw new Error(body?.message || `HTTP ${res.status}`);
  return body.review;
}


/** A business in the stored map checks, with its pin: where the client's own listing is. */
export interface OwnListing {
  cid: string | null;
  placeId: string | null;
  title: string;
  address: string | null;
  lat: number;
  lng: number;
  rating: number | null;
  votes: number | null;
  category: string | null;
  domain: string | null;
  matchedBy: "website" | "name";
  lastSeen: number;
  seenIn: number;
}

const listingQuery = (projectId: string, who: { domain?: string; names?: string[] }) =>
  [`client=${encodeURIComponent(projectId)}`, ...(who.domain ? [`domain=${encodeURIComponent(who.domain)}`] : []), ...(who.names ?? []).filter(Boolean).map((n) => `name=${encodeURIComponent(n)}`)].join("&");

/** The client's own Google listing in the map checks already stored (free). */
export const ownListings = (projectId: string, who: { domain?: string; names?: string[] }) => get<{ listings: OwnListing[] }>(`listings?${listingQuery(projectId, who)}`).then((b) => b.listings);

/** The cost of looking for the listing with one map check (live queue). Spends nothing. */
export async function findListingEstimate(projectId: string, who: { domain?: string; names?: string[] }, query: string, location: string) {
  const res = await fetch(`/api/market/find-listing?${listingQuery(projectId, who)}&query=${encodeURIComponent(query)}&location=${encodeURIComponent(location)}`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; costUsd?: number; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
  return body.costUsd ?? 0;
}

/** Look for the listing with one map check. SPENDS (about $0.002): call only after the second click. */
export async function findListing(projectId: string, who: { domain?: string; names?: string[] }, query: string, location: string) {
  const res = await fetch(`/api/market/find-listing?${listingQuery(projectId, who)}&query=${encodeURIComponent(query)}&location=${encodeURIComponent(location)}&confirm=1`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; costUsd?: number; businesses?: number; listings?: OwnListing[]; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
  return { costUsd: body.costUsd ?? 0, businesses: body.businesses ?? 0, listings: body.listings ?? [] };
}

/** A place name → points (OpenStreetMap), best first. */
export const geocode = (q: string) => get<{ results: { lat: number; lng: number; label: string }[] }>(`geocode?q=${encodeURIComponent(q)}`).then((b) => b.results);

/**
 * After the app's own Google checks: the server copies them into its store and lets each keyword's depth follow its ranking
 * (server/depthAdapter.mjs). Best effort, never throws: the scheduler's next pass does the same when this fails.
 */
export async function adaptDepths(): Promise<void> {
  try {
    await fetch("/api/market/adapt-depth", { method: "POST" });
  } catch {
    /* the scheduler's own pass picks it up */
  }
}
