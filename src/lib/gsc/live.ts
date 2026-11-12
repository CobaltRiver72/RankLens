import { identityClassifier, IDENTITY_VERSION } from "../identity/classifier.ts";
// ---------------------------------------------------------------------------
// Search Console data read LIVE from the server's lifetime store, by date range.
//
// WHY. The app used to turn every date range into a stored snapshot: a full
// copy of the client's keywords and keyword×page rows for that window. The
// rolling "last 28 days" moved daily, so each day added another near-identical
// copy, for every client — 1.45M rows in one browser by 2026-09-24, too big to
// save, and never more than Google's 16 months.
//
// The server now keeps every day once (server/gscStore.mjs) and sums any range
// on request. So a date range here is not data, it is a QUESTION: which client,
// which days. It lives in the app's selection as a range id instead of a
// snapshot id, and the rows it returns live in memory for a few minutes and are
// then dropped. Picking a range, comparing two, switching back: none of it
// writes anything, in this browser or on the server.
//
// Range ids are relative where that matters: "last 28 days" is stored as
// `range:<project>:last:28`, so a range picked yesterday still means the last
// 28 days today instead of freezing on yesterday's dates. "all" is every day
// stored, which keeps growing past Google's 16 months.
//
// Every row comes back in the same shape as the stored snapshot rows, with the
// range id in snapshotId, so the views and engines that already consume those
// rows work unchanged. rowsFor() is the one reader for both.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type QueryRow, type PageRow, type DateRow, type QueryPageRow, type DeviceRow, type CountryRow } from "@/lib/db";
import { rulesFor } from "@/lib/rules";
import { enrichQuery } from "@/lib/engine/enrich";
import { gscToday } from "./range";
import { SETTLED_LAG_DAYS } from "./coverage";

export const RANGE_PREFIX = "range:";

/** How a range is written into the selection. */
export type RangeSpec = { kind: "last"; days: number } | { kind: "all" } | { kind: "fixed"; start: string; end: string };

export function rangeId(projectId: string, spec: RangeSpec): string {
  if (spec.kind === "last") return `${RANGE_PREFIX}${projectId}:last:${spec.days}`;
  if (spec.kind === "all") return `${RANGE_PREFIX}${projectId}:all`;
  return `${RANGE_PREFIX}${projectId}:${spec.start}:${spec.end}`;
}

export function isRangeId(id: string | null | undefined): id is string {
  return !!id && id.startsWith(RANGE_PREFIX);
}

export interface ResolvedRange {
  projectId: string;
  spec: RangeSpec;
  start: string;
  end: string;
}

/** yyyy-mm-dd from local calendar fields (Search Console days are calendar days). */
function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoLocal(d);
}

export function daysInRange(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * Concrete dates for a range id, as of now. `firstDay` is the earliest stored
 * day for the client (needed for "all"); unknown resolves "all" to 16 months.
 */
export function resolveRange(id: string, firstDay?: string | null): ResolvedRange | null {
  if (!isRangeId(id)) return null;
  const parts = id.slice(RANGE_PREFIX.length).split(":");
  const projectId = parts[0];
  // A range that runs to "now" ends at the last day Google has SETTLED, not at today. Search Console has not finished
  // reporting the last ~3 days: counting them put two or three half-empty days at the end of "Last 28 days" against a
  // fully settled period before it, so a steady client read as falling (about -10% on 28 days, -40% on 7) in the KPIs,
  // Decaying and every delta column — and disagreed with the reports, which already end at today minus 3. Pacific time,
  // because that is the day Google counts.
  const today = gscToday();
  const settled = addDays(today, -SETTLED_LAG_DAYS);
  if (parts[1] === "last") {
    const days = Math.max(1, Number(parts[2]) || 28);
    return { projectId, spec: { kind: "last", days }, start: addDays(settled, -(days - 1)), end: settled };
  }
  if (parts[1] === "all") {
    return { projectId, spec: { kind: "all" }, start: firstDay ?? addDays(settled, -485), end: settled };
  }
  if (parts.length === 3) return { projectId, spec: { kind: "fixed", start: parts[1], end: parts[2] }, start: parts[1], end: parts[2] };
  return null;
}

/** The period just before a range, of the same length. */
export function previousPeriod(r: { start: string; end: string }): { start: string; end: string } {
  const n = daysInRange(r.start, r.end);
  return { start: addDays(r.start, -n), end: addDays(r.start, -1) };
}

/** The same dates one year earlier. */
export function sameLastYear(r: { start: string; end: string }): { start: string; end: string } {
  return { start: addDays(r.start, -364), end: addDays(r.end, -364) };
}

/** Human label for a range id. */
export function rangeLabel(id: string, firstDay?: string | null): string {
  const r = resolveRange(id, firstDay);
  if (!r) return "";
  if (r.spec.kind === "last") return `Last ${r.spec.days} days`;
  if (r.spec.kind === "all") return "All stored history";
  return `${r.start} → ${r.end}`;
}

// --- what the server holds ---------------------------------------------------

export interface StoredCoverage {
  firstDay: string | null;
  lastDay: string | null;
  daysFetched: number;
  daysWithData: number;
  lastFetchAt: number | null;
}

export interface LiveClient {
  clientId: string;
  projectId: string;
  name: string;
  gscProperty: string | null;
  tracked: boolean;
  stored: StoredCoverage | null;
  /** How much of the history is stored (server/gscApi.mjs historyOf; lib/gsc/coverage.ts). */
  history?: { complete: boolean; from: string; through: string | null } | null;
}

interface LiveStatus {
  available: boolean;
  byProject: Map<string, LiveClient>;
  at: number;
}

let status: LiveStatus | null = null;
let statusInflight: Promise<LiveStatus> | null = null;
const statusListeners = new Set<() => void>();
const STATUS_TTL_MS = 60_000;

/**
 * Whether the lifetime store is reachable, and what it holds per client.
 * Unavailable — a local dev server with no /api/gsc, an older deploy — means
 * the app keeps using stored snapshots exactly as before.
 */
export async function liveStatus(force = false): Promise<LiveStatus> {
  if (!force && status && Date.now() - status.at < STATUS_TTL_MS) return status;
  if (statusInflight) return statusInflight;
  statusInflight = (async () => {
    try {
      const res = await fetch("/api/gsc/clients", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { clients: LiveClient[] };
      status = { available: true, byProject: new Map(body.clients.map((c) => [c.projectId, c])), at: Date.now() };
    } catch {
      status = { available: false, byProject: new Map(), at: Date.now() };
    }
    for (const l of statusListeners) l();
    return status;
  })().finally(() => (statusInflight = null));
  return statusInflight;
}

export type LiveMode = "loading" | "live" | "legacy";

/**
 * "live" when the store is up and the project has a Search Console property
 * (its range views then come from the server); "legacy" otherwise.
 */
export function useLiveGsc(projectId: string | null): { mode: LiveMode; client: LiveClient | null } {
  const [, force] = React.useState(0);
  React.useEffect(() => {
    const l = () => force((n) => n + 1);
    statusListeners.add(l);
    void liveStatus();
    return () => void statusListeners.delete(l);
  }, []);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  if (!projectId || !status || project === undefined) return { mode: "loading", client: null };
  if (!status.available || !project?.gscProperty) return { mode: "legacy", client: null };
  return { mode: "live", client: status.byProject.get(projectId) ?? null };
}

/** Every client's live info, for places that show all of them at once. */
export function useLiveStatusAll(): LiveStatus | null {
  const [, force] = React.useState(0);
  React.useEffect(() => {
    const l = () => force((n) => n + 1);
    statusListeners.add(l);
    void liveStatus();
    return () => void statusListeners.delete(l);
  }, []);
  return status;
}

// --- fetching a range ----------------------------------------------------------

export type RangeKind = "queries" | "pages" | "dates" | "queryPages" | "devices" | "countries";

interface KindRow {
  queries: QueryRow;
  pages: PageRow;
  dates: DateRow;
  queryPages: QueryPageRow;
  devices: DeviceRow;
  countries: CountryRow;
}

/**
 * Narrow a read. For "queryPages", the join rows of one keyword and/or one
 * page. For "queries" (`query`) and "pages" (`pageExact`), that one row — how
 * the detail drawer and a page's keyword list find the row they show.
 */
export interface RowFilter {
  query?: string;
  pageExact?: string;
}

// Short-lived and in memory only: the answers are cheap to ask for again, and
// keeping them anywhere durable is exactly the copying this replaces.
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 60;
const cache = new Map<string, { at: number; promise: Promise<unknown[]> }>();
let cacheVersion = 0;
const cacheListeners = new Set<() => void>();

/** Drop cached answers (all, or one client's) so the next read asks again. */
export function invalidateLive(projectId?: string): void {
  for (const k of [...cache.keys()]) if (!projectId || k.includes(`|${projectId}|`)) cache.delete(k);
  cacheVersion++;
  for (const l of cacheListeners) l();
}

// A range read that failed (the server store starting, a network drop, a timeout), by range id. A failed read used to
// come back as an EMPTY list, which every view then showed as "no data" — or, for the compare period, as "nothing is
// decaying". The rows still come back empty (callers keep their shape); this is how a view finds out it must say so.
const readErrors = new Map<string, string>();
const errorListeners = new Set<() => void>();
function setReadError(id: string, message: string | null): void {
  if (message === null ? !readErrors.delete(id) : readErrors.get(id) === message) return;
  if (message !== null) readErrors.set(id, message);
  for (const l of errorListeners) l();
}
const subscribeErrors = (l: () => void) => {
  errorListeners.add(l);
  return () => void errorListeners.delete(l);
};

/** The reason a read of this range failed (after one automatic retry), or null. Pair with invalidateLive() for a Retry button. */
export function useGscReadError(...ids: (string | null | undefined)[]): string | null {
  return React.useSyncExternalStore(subscribeErrors, () => {
    for (const id of ids) {
      const m = id ? readErrors.get(id) : undefined;
      if (m) return m;
    }
    return null;
  });
}

type ServerRow = { clicks: number; impressions: number; ctr: number; position: number } & Record<string, string | number>;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
  return body as T;
}

async function fetchKind(client: LiveClient, kind: RangeKind, start: string, end: string, f: RowFilter): Promise<ServerRow[]> {
  const q = new URLSearchParams({ client: client.clientId, start, end });
  let path: string;
  switch (kind) {
    case "queries":
      q.set("limit", "500000");
      path = "queries";
      break;
    case "pages":
      q.set("limit", "500000");
      path = "pages";
      break;
    case "dates":
      path = "series";
      break;
    case "queryPages":
      if (f.query !== undefined) q.set("query", f.query);
      if (f.pageExact !== undefined) q.set("page_exact", f.pageExact);
      q.set("limit", "1000000");
      path = "query-pages";
      break;
    case "devices":
      path = "devices";
      break;
    case "countries":
      path = "countries";
      break;
  }
  const body = await getJson<{ rows: ServerRow[] }>(`/api/gsc/${path}?${q}`);
  return body.rows;
}

function shape<K extends RangeKind>(kind: K, id: string, projectId: string, r: ServerRow): KindRow[K] {
  const base = { snapshotId: id, projectId, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position };
  switch (kind) {
    case "queries":
      return { ...base, id: `${id}|q|${r.query}`, query: String(r.query), branded: false, intent: "unknown" } as KindRow[K];
    case "pages":
      return { ...base, id: `${id}|p|${r.page}`, page: String(r.page) } as KindRow[K];
    case "dates":
      return { ...base, id: `${id}|d|${r.date}`, date: String(r.date) } as KindRow[K];
    case "queryPages":
      return { ...base, id: `${id}|qp|${r.query}|${r.page}`, query: String(r.query), page: String(r.page) } as KindRow[K];
    case "devices":
      return { ...base, id: `${id}|dev|${r.device}`, device: String(r.device) } as KindRow[K];
    default:
      return { ...base, id: `${id}|c|${r.country}`, country: String(r.country) } as KindRow[K];
  }
}

/** Classify keywords with the client's current rules, as a sync used to at import time. */
// Classifying every keyword is a pass over the whole list (100k+ rows for a big client), and it used to run on EVERY read:
// each list mount, the compare period, and each detail-drawer open (which loads the full list to pick out one keyword).
// The cached fetch hands back the same array while it is fresh, so the classified copy is kept against that array, for as
// long as the client's rules are unchanged.
const enrichedFor = new WeakMap<object, { fingerprint: string; out: QueryRow[] }>();

async function enrich(projectId: string, rows: QueryRow[]): Promise<QueryRow[]> {
  const project = await db.project.get(projectId);
  const rules = rulesFor(project);
  const fingerprint = JSON.stringify([IDENTITY_VERSION,project?.aiAliases,project?.identityExclusions,project?.identityNonBrand,rules.brandTerms, rules.cities, rules.services]);
  const kept = enrichedFor.get(rows);
  if (kept && kept.fingerprint === fingerprint) return kept.out;
  const classify=identityClassifier({...project,brandTerms:rules.brandTerms});
  const isBranded=(q:string)=>classify(q)==="brand";
  const out = rows.map((r) => {
    const e = enrichQuery(r.query, isBranded(r.query), { cities: rules.cities, services: rules.services });
    return { ...r, brandClass:classify(r.query), branded: e.branded, intent: e.intent, geo: e.geo, modifier: e.modifier };
  });
  enrichedFor.set(rows, { fingerprint, out });
  return out;
}

async function fetchRange<K extends RangeKind>(kind: K, id: string, f: RowFilter = {}): Promise<KindRow[K][]> {
  const st = await liveStatus();
  const parsed = resolveRange(id);
  if (!parsed) return [];
  const client = st.byProject.get(parsed.projectId);
  if (!st.available || !client?.gscProperty) return [];
  const r = resolveRange(id, client.stored?.firstDay)!;
  const key = `${kind}|${parsed.projectId}|${r.start}|${r.end}|${f.query ?? ""}|${f.pageExact ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise as Promise<KindRow[K][]>;
  const promise = fetchKind(client, kind, r.start, r.end, f).then((rows) => rows.map((row) => shape(kind, id, parsed.projectId, row)));
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return promise;
}

const TABLE: Record<RangeKind, "queryRow" | "pageRow" | "dateRow" | "queryPageRow" | "deviceRow" | "countryRow"> = {
  queries: "queryRow",
  pages: "pageRow",
  dates: "dateRow",
  queryPages: "queryPageRow",
  devices: "deviceRow",
  countries: "countryRow",
};

/**
 * THE reader for GSC rows: a stored snapshot's rows from IndexedDB, or a range's
 * rows from the server. Keywords from a range are classified on the way out.
 */
export async function rowsFor<K extends RangeKind>(kind: K, id: string | null, f: RowFilter = {}): Promise<KindRow[K][]> {
  if (!id) return [];
  if (isRangeId(id)) {
    // One keyword's or one page's row: the server has no exact filter for
    // these, so it is picked out of the full (cached) list, which is what the
    // view that asked has already fetched anyway.
    if (kind === "queries" && f.query !== undefined) {
      const q = f.query;
      return (await rowsFor("queries", id)).filter((r) => r.query === q) as KindRow[K][];
    }
    if (kind === "pages" && f.pageExact !== undefined) {
      const pg = f.pageExact;
      return (await rowsFor("pages", id)).filter((r) => r.page === pg) as KindRow[K][];
    }
    const rows = await fetchRange(kind, id, f);
    if (kind !== "queries") return rows;
    return (await enrich(resolveRange(id)!.projectId, rows as QueryRow[])) as KindRow[K][];
  }
  // A filtered join read goes through the `query` / `page` index. Loading the
  // snapshot's whole keyword × page table and filtering it in JavaScript was a
  // full scan — hundreds of thousands of rows — on every detail-drawer open.
  if (kind === "queryPages" && f.query !== undefined) {
    let rows = (await db.queryPageRow.where("query").equals(f.query).filter((r) => r.snapshotId === id).toArray()) as KindRow[K][];
    if (f.pageExact !== undefined) rows = rows.filter((r) => (r as QueryPageRow).page === f.pageExact);
    return rows;
  }
  if (kind === "queryPages" && f.pageExact !== undefined) {
    return (await db.queryPageRow.where("page").equals(f.pageExact).filter((r) => r.snapshotId === id).toArray()) as KindRow[K][];
  }
  // The same for one keyword's or one page's own row: through the index, not
  // the whole snapshot.
  if (kind === "queries" && f.query !== undefined) {
    return (await db.queryRow.where("query").equals(f.query).filter((r) => r.snapshotId === id).toArray()) as KindRow[K][];
  }
  if (kind === "pages" && f.pageExact !== undefined) {
    return (await db.pageRow.where("page").equals(f.pageExact).filter((r) => r.snapshotId === id).toArray()) as KindRow[K][];
  }
  return (await db.table(TABLE[kind]).where("snapshotId").equals(id).toArray()) as KindRow[K][];
}

// One shared empty answer for "no id": a fresh [] per render gave every memo
// keyed on the rows (scoring, momentum, exclusion) a new input on every render
// — with nothing to compare against, on every keystroke. Frozen, so a caller
// that tries to mutate it fails loudly instead of corrupting the next caller.
const NO_ROWS: readonly never[] = Object.freeze([]);

/**
 * rowsFor as a hook. undefined while loading, like useLiveQuery. Stored
 * snapshots stay live (Dexie re-renders on change); ranges re-ask after a sync.
 */
export function useRows<K extends RangeKind>(kind: K, id: string | null, f: RowFilter = {}): KindRow[K][] | undefined {
  const range = isRangeId(id);
  const fq = f.query;
  const fp = f.pageExact;
  const stored = useLiveQuery(
    () => (id && !range ? rowsFor(kind, id, { query: fq, pageExact: fp }) : Promise.resolve([] as KindRow[K][])),
    [kind, id, range, fq, fp],
  );
  const [live, setLive] = React.useState<{ key: string; rows: KindRow[K][] } | null>(null);
  const [version, setVersion] = React.useState(cacheVersion);
  React.useEffect(() => {
    const l = () => setVersion(cacheVersion);
    cacheListeners.add(l);
    return () => void cacheListeners.delete(l);
  }, []);
  const key = `${kind}|${id}|${fq ?? ""}|${fp ?? ""}|${version}`;
  // One automatic second try for a read that failed, a couple of seconds later: most failures are a store that was still
  // starting or a dropped connection. Only then is the failure reported (useGscReadError).
  const [retry, setRetry] = React.useState<{ key: string; n: number }>({ key: "", n: 0 });
  const attempt = retry.key === key ? retry.n : 0;
  React.useEffect(() => {
    if (!range || !id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    rowsFor(kind, id, { query: fq, pageExact: fp })
      .then((rows) => {
        if (cancelled) return;
        setReadError(id, null);
        setLive({ key, rows });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (attempt === 0) {
          timer = setTimeout(() => !cancelled && setRetry({ key, n: 1 }), 2000);
          return;
        }
        setReadError(id, e instanceof Error && e.message ? e.message : "The Search Console data could not be loaded.");
        setLive({ key, rows: [] });
      });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, range, kind, id, fq, fp, attempt]);
  if (!id) return NO_ROWS as unknown as KindRow[K][];
  if (!range) return stored;
  return live?.key === key ? live.rows : undefined;
}

// --- syncing -------------------------------------------------------------------

/**
 * Ask the server to fetch this client's missing and still-changing days, and
 * wait until it has. Starts syncing the client if it was not yet. Existing days
 * are replaced in place; nothing is ever added alongside what is there.
 */
export async function syncClient(projectId: string, onProgress?: (msg: string) => void): Promise<StoredCoverage | null> {
  const st = await liveStatus(true);
  const client = st.byProject.get(projectId);
  if (!st.available) throw new Error("The Search Console store isn't reachable on this server.");
  if (!client) throw new Error("This client isn't registered on the server yet — reload RankLens once and try again.");
  if (!client.gscProperty) throw new Error("This client has no Search Console property set.");
  type FetcherSite = { running?: boolean; lastRunAt?: number; lastError?: string | null };
  type StatusBody = { fetcher: { sites: Record<string, FetcherSite> } | null; properties: Record<string, { stored: StoredCoverage }> };
  // Finished means the server's OWN last-run time moved: comparing it with this
  // browser's clock would break on any clock skew between the two.
  const before = (await getJson<StatusBody>("/api/gsc/status")).fetcher?.sites?.[client.gscProperty]?.lastRunAt ?? null;
  const res = await fetch(`/api/gsc/refresh?client=${encodeURIComponent(client.clientId)}`, { method: "POST" });
  if (!res.ok) {
    const b = await res.json().catch(() => null);
    throw new Error(b?.message || b?.error || `Sync failed (HTTP ${res.status})`);
  }
  const started = Date.now();
  // The first sync of a client backfills 16 months (a couple of minutes);
  // afterwards a sync is a few requests for the last days.
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = await getJson<StatusBody>("/api/gsc/status");
    const f = s.fetcher?.sites?.[client.gscProperty];
    const stored = s.properties?.[client.gscProperty]?.stored ?? null;
    if (stored) onProgress?.(`${stored.daysFetched} days stored…`);
    if (f && !f.running && (f.lastRunAt ?? null) !== before) {
      if (f.lastError) throw new Error(f.lastError);
      invalidateLive(projectId);
      await liveStatus(true);
      return stored;
    }
    if (Date.now() - started > 15 * 60_000) throw new Error("The sync is taking longer than expected; it continues on the server.");
  }
}

// --- one keyword's daily history, for the SERP Tracker ---------------------------

export interface KeywordHistory {
  series: { date: string; position: number; clicks: number; impressions: number }[];
  days: { date: string; pages: { page: string; clicks: number; impressions: number; position: number }[] }[];
}

const historyCache = new Map<string, { at: number; promise: Promise<KeywordHistory> }>();

/**
 * A keyword's day-by-day position and the pages that ranked for it each day,
 * from the lifetime store — the same two reads the MCP's rank_history makes,
 * so the SERP Tracker and Claude always agree. Cached in memory for ten minutes.
 */
export function keywordHistory(client: LiveClient, query: string, start: string, end: string): Promise<KeywordHistory> {
  const k = `${client.clientId}|${query}|${start}|${end}`;
  const hit = historyCache.get(k);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const q = (extra: Record<string, string>) => new URLSearchParams({ client: client.clientId, start, end, ...extra });
  const promise = Promise.all([
    getJson<{ rows: KeywordHistory["series"] }>(`/api/gsc/series?${q({ query })}`),
    getJson<{ days: KeywordHistory["days"] }>(`/api/gsc/query-urls?${q({ query })}`).catch(() => ({ days: [] })),
  ]).then(([s, u]) => ({ series: s.rows ?? [], days: u.days ?? [] }));
  historyCache.set(k, { at: Date.now(), promise });
  promise.catch(() => historyCache.delete(k));
  return promise;
}
