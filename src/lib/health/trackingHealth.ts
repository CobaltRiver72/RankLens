// ---------------------------------------------------------------------------
// Tracking health: what QUIETLY stopped measuring, flagged per client (2026-11-03, after 2026-11-02 found three silent failures at once:
// nine keywords with no Maps check for three days that only read "queued", the scheduler held for over an hour by one slow queue, and grid
// keywords that gave up after two failed scans with no screen saying so).
//
// This file is the RULES only. It takes plain facts (what the stores hold, what the schedulers last did) and says what is wrong in plain
// sentences; server/trackingHealth.mjs gathers the facts and nothing here reads a store, calls an API or spends. Pure: the server, the
// MCP and the tests load it.
//
// Only tracked (active) keywords count: a retired or filed keyword is not supposed to be measured. A keyword whose check is switched
// off (the client's switch, its own "off") is not a failure either: nothing is flagged that someone turned off on purpose.
// ---------------------------------------------------------------------------

import { rosterKey } from "../rank/types.ts";
import { effectiveSchedule, unschedulable, type DeviceChoice, type KeywordSchedule, type RankSchedule } from "../rank/schedule.ts";
import { effectiveMapsSchedule, type MapsSchedule } from "../rank/mapsSchedule.ts";
import { effectiveFinderSchedule, type FinderSchedule } from "../rank/finderSchedule.ts";
import { toSerpLocation } from "../serp/location.ts";
import { GRID_MAX_FAILS_IN_A_ROW } from "../grid/schedule.ts";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A scheduler that has not finished a run in longer than this is held up (the rank pass runs every 15 minutes, the AI tick every 5). */
export const SCHEDULER_SILENT_MS = HOUR;
/** A keyword tracked less than this long with no check yet is "new": its first check is on its way. */
export const NEW_KEYWORD_MS = DAY;
/** A Business Profile read that failed this long ago and was never tried again has been dropped from the list: it is not a standing problem. */
export const GBP_FAIL_FRESH_MS = 7 * DAY;
/** The same word the scheduler uses: after this many failures in a row a check waits a week, not a day (server/rankScheduler.mjs). */
export const LIST_FAILS_BEFORE_WEEK = 3;

export type CheckKind = "organic" | "maps" | "finder";
export type HealthRule = "stale" | "failing" | "scheduler" | "grid-gave-up" | "pass-failing";
export type HealthSeverity = "warn" | "bad";
export type HealthLevel = "ok" | "warn" | "bad";

export const KIND_LABEL: Record<CheckKind, string> = { organic: "Google", maps: "Google Maps", finder: "Local Finder" };

/**
 * How old a good result may get before it counts as missing: the cadence plus slack. The slack is a day for a daily keyword (a check that
 * runs a little late is not a failure), and twice the cadence for weekly and slower ones (a weekly check that slips a week is still a
 * weekly check). So daily = 2 days, weekly = 21 days, monthly = 90 days. One place to change if that is too lax.
 */
export function staleAfterMs(everyDays: number): number {
  const slackDays = everyDays >= 7 ? 2 * everyDays : 1;
  return (everyDays + slackDays) * DAY;
}

export interface HealthKeyword {
  query: string;
  location?: string;
  status?: string;
  schedule?: KeywordSchedule | null;
  device?: DeviceChoice;
  depth?: number | null;
  addedAt?: number;
  updatedAt?: number;
  stoppedAt?: number;
}

/** One failed-check entry as the market store's failedChecks returns it (the newest failure, and how many in a row). */
export interface FailedCheck {
  at: number;
  n: number;
  keyword?: string;
  location?: string;
  device?: string;
  error?: string | null;
}

/** A scheduler's state as its status() reports it, plus when this server started (a restart is not a silence). */
export interface SchedulerFacts {
  on: boolean;
  /** When the last FINISHED run began (rank: lastRunAt) or ticked (AI: lastTickAt). */
  lastAt: number | null;
  startedAt?: number | null;
  /** A run is in progress now. */
  running?: boolean;
  /** The rank scheduler's last run, for the passes that failed inside it (googleError, mapsError, ...). */
  lastRun?: Record<string, unknown> | null;
}
/** Both schedulers; null = not on this server (switched off by the environment), which is a choice, not a failure. */
export interface FleetFacts {
  rank: SchedulerFacts | null;
  ai: SchedulerFacts | null;
}

export interface ClientFacts {
  client: string;
  name: string;
  now: number;
  project: {
    rankSchedule?: RankSchedule | null;
    mapsSchedule?: MapsSchedule | null;
    finderSchedule?: FinderSchedule | null;
    gbpTracking?: { on?: boolean } | null;
    keywordVolumes?: { on?: boolean } | null;
  };
  keywords: readonly HealthKeyword[];
  /** The good checks (market store lastChecked), keyed `${rosterKey(keyword)}|${location lowercased}|${device}`. */
  lastChecked: Partial<Record<CheckKind, ReadonlyMap<string, { at: number }>>>;
  /** The failed checks since the last good one (market store failedChecks), the same keys. */
  failed: Partial<Record<CheckKind, ReadonlyMap<string, FailedCheck>>>;
  /** Scheduled map grid keywords whose scans stopped after two failures in a row (server/gridScanner.mjs gaveUpOf). */
  gridGaveUp: readonly { keyword: string; error?: string | null; at?: number | null }[];
  /** Business Profile reads as the market store keeps them (gbpRuns), one per business and kind. */
  gbpRuns: readonly { cid: string; kind: string; okAt?: number | null; failAt?: number | null; failReason?: string | null }[];
  /** How many of the newest search-volume passes failed in a row (server/volumes.mjs failedPasses), and when the last one ran. */
  volumes: { failStreak: number; lastAt?: number | null; error?: string | null };
  /** AI answers that cannot be posted, per platform (server/aiScheduler.mjs failing). */
  aiFailing: readonly { label: string; runs: number; error?: string | null; since?: number | null }[];
  /** How many keywords the client has on the map grid's schedule: the grid pass failing means nothing for a client with none. */
  gridScheduled?: number;
  fleet: FleetFacts;
}

export interface HealthItem {
  rule: HealthRule;
  severity: HealthSeverity;
  /** One plain sentence: what stopped, how many, for how long. */
  summary: string;
  keywords?: string[];
  /** When it began, as far as is known (ms). */
  since?: number;
  detail?: string;
  /** Which check: "organic", "maps", "finder" (stale, failing), or what else ("location", "gbp", "volumes", "ai", ...). */
  kind?: string;
  /** "fleet" for what belongs to the whole server (a scheduler that is silent), shown on every client. */
  scope?: "client" | "fleet";
  count?: number;
}

export interface ClientHealth {
  client: string;
  name: string;
  ok: boolean;
  level: HealthLevel;
  items: HealthItem[];
  checkedAt: number;
}

// --- words ----------------------------------------------------------------------------------------------------

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "a, b, c and 4 more". */
function listOf(names: readonly string[], max = 5): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
const days = (ms: number) => Math.max(1, Math.floor(ms / DAY));
const hours = (ms: number) => Math.round(ms / HOUR);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const clip = (s: string | null | undefined, n = 160) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const KEYWORD_CAP = 100;

/** The key a check is stored under (the market store's lastChecked / failedChecks): keyword, place and device. */
export const healthKey = (keyword: string, locationName: string, device: string) => `${rosterKey(keyword)}|${locationName.toLowerCase()}|${device}`;

type Sched = { everyDays: number; devices: readonly ("desktop" | "mobile")[] } | null;
function scheduleFor(kind: CheckKind, project: ClientFacts["project"], k: HealthKeyword): Sched {
  if (kind === "organic") return effectiveSchedule(project, k);
  if (kind === "maps") return effectiveMapsSchedule(project, k);
  return effectiveFinderSchedule(project, k);
}
/** "ppf fresno", or "ppf fresno (phone)" for a phone check: a keyword on both devices can be stale on one. */
const nameOf = (k: HealthKeyword, device: string) => (device === "mobile" ? `${k.query} (phone)` : k.query);
const sinceTracked = (k: HealthKeyword) => Math.max(k.addedAt ?? 0, k.updatedAt ?? 0);

// --- the rules ------------------------------------------------------------------------------------------------

/** Rule (b): the same entries the scheduler preview lists as failing. A stopped keyword's older failures are not held against it. */
function failingItems(f: ClientFacts, active: readonly HealthKeyword[], flagged: Map<CheckKind, Set<string>>): HealthItem[] {
  const out: HealthItem[] = [];
  for (const kind of ["organic", "maps", "finder"] as CheckKind[]) {
    const bad = f.failed[kind];
    if (!bad?.size) continue;
    // Only keywords tracked now, at the place they are checked at now, on a check that is switched on.
    const live = new Map<string, HealthKeyword>();
    for (const k of active) {
      const s = scheduleFor(kind, f.project, k);
      const loc = toSerpLocation(k.location);
      if (!s || !loc) continue;
      for (const device of s.devices) live.set(healthKey(k.query, loc.locationName, device), k);
    }
    const rows: { name: string; b: FailedCheck }[] = [];
    for (const [key, b] of bad) {
      const k = live.get(key);
      if (!k) continue;
      // A keyword stopped and started again starts clean: failures from before the stop are not its failures (rankScheduler failureStands).
      if (k.stoppedAt && !(b.at > k.stoppedAt)) continue;
      rows.push({ name: nameOf(k, b.device ?? "desktop"), b });
      (flagged.get(kind) ?? flagged.set(kind, new Set()).get(kind)!).add(key);
    }
    if (!rows.length) continue;
    rows.sort((a, b) => b.b.at - a.b.at);
    const names = rows.map((r) => r.name);
    const held = rows.filter((r) => r.b.n >= LIST_FAILS_BEFORE_WEEK).length;
    const newest = rows[0].b;
    out.push({
      rule: "failing",
      severity: held ? "bad" : "warn",
      kind,
      scope: "client",
      count: rows.length,
      summary: `${plural(rows.length, "keyword")} ${rows.length === 1 ? "keeps" : "keep"} failing their ${KIND_LABEL[kind]} check: ${listOf(names)}.`,
      keywords: names.slice(0, KEYWORD_CAP),
      since: Math.min(...rows.map((r) => r.b.at)),
      detail: `${held ? `${plural(held, "keyword")} failed ${LIST_FAILS_BEFORE_WEEK} or more times in a row and ${held === 1 ? "waits" : "wait"} a week before the next try. ` : "A failed check is tried again the next day. "}Last error (${day(newest.at)}): ${clip(newest.error) || "none recorded"}`,
    });
  }
  return out;
}

/** Rule (a): a tracked keyword with no good result newer than its cadence plus slack. */
function staleItems(f: ClientFacts, active: readonly HealthKeyword[], flagged: Map<CheckKind, Set<string>>): HealthItem[] {
  const out: HealthItem[] = [];
  const noLocation = new Map<string, HealthKeyword>();
  for (const kind of ["organic", "maps", "finder"] as CheckKind[]) {
    const last = f.lastChecked[kind];
    const rows: { name: string; ref: number; never: boolean }[] = [];
    let checkable = 0;
    for (const k of active) {
      const s = scheduleFor(kind, f.project, k);
      if (!s) continue; // switched off (the client's switch, or the keyword's own "off"): not a failure
      if (unschedulable(k)) {
        noLocation.set(rosterKey(k.query), k);
        continue;
      }
      const loc = toSerpLocation(k.location)!;
      for (const device of s.devices) {
        checkable++;
        const key = healthKey(k.query, loc.locationName, device);
        if (flagged.get(kind)?.has(key)) continue; // already said, with its error, under "failing"
        const at = last?.get(key)?.at ?? null;
        if (at === null) {
          const since = sinceTracked(k);
          // Tracked less than a day and never checked: its first check is on its way.
          if (f.now - since < NEW_KEYWORD_MS) continue;
          rows.push({ name: nameOf(k, device), ref: since, never: true });
        } else if (f.now - at > staleAfterMs(s.everyDays)) rows.push({ name: nameOf(k, device), ref: at, never: false });
      }
    }
    if (!rows.length) continue;
    // "in N days": the keyword that went quiet most recently, so every one listed has been quiet at least that long.
    const newestRef = Math.max(...rows.map((r) => r.ref));
    const oldestRef = Math.min(...rows.map((r) => r.ref));
    const never = rows.filter((r) => r.never).length;
    const names = rows.map((r) => r.name);
    out.push({
      rule: "stale",
      // One or two quiet keywords are amber; five, or half of the client's checks (from three up), are red.
      severity: rows.length >= 5 || (rows.length >= 3 && rows.length / checkable >= 0.5) ? "bad" : "warn",
      kind,
      scope: "client",
      count: rows.length,
      summary: `${plural(rows.length, "keyword")} ${rows.length === 1 ? "has" : "have"} no ${KIND_LABEL[kind]} result in ${plural(days(f.now - newestRef), "day")}: ${listOf(names)}.`,
      keywords: names.slice(0, KEYWORD_CAP),
      since: oldestRef,
      detail: `${never ? `${never} of them never had a result. ` : ""}The oldest has been quiet since ${day(oldestRef)}. A result counts as missing once it is older than the keyword's cadence plus slack (a day, or twice the cadence for weekly and slower).`,
    });
  }
  if (noLocation.size) {
    const names = [...noLocation.values()].map((k) => k.query);
    out.push({
      rule: "stale",
      severity: "warn",
      kind: "location",
      scope: "client",
      count: names.length,
      summary: `${plural(names.length, "keyword")} ${names.length === 1 ? "has" : "have"} no readable location, so nothing can check ${names.length === 1 ? "it" : "them"}: ${listOf(names)}.`,
      keywords: names.slice(0, KEYWORD_CAP),
      detail: "Set a city, a state or \"City, ST\" on each keyword (Client, Services). Until then it is never checked and nothing is spent on it.",
    });
  }
  return out;
}

/** Rule (c), fleet level: a scheduler that has not finished a run in over an hour. Not per client; every client's banner shows it. */
export function schedulerItems(fleet: FleetFacts, now: number): HealthItem[] {
  const out: HealthItem[] = [];
  const one = (s: SchedulerFacts | null, what: string, every: string, kind: string) => {
    if (!s) return;
    if (!s.on) {
      out.push({ rule: "scheduler", severity: "bad", kind, scope: "fleet", summary: `The ${what} is not running, so nothing it measures is being read.`, detail: "It was stopped or never started on this server." });
      return;
    }
    // A restart is not a silence: count from the server's start when that is later than the last run.
    const from = Math.max(s.lastAt ?? 0, s.startedAt ?? 0);
    if (now - from <= SCHEDULER_SILENT_MS) return;
    out.push({
      rule: "scheduler",
      severity: "bad",
      kind,
      scope: "fleet",
      since: from || undefined,
      summary: s.lastAt ? `The ${what} has not finished a run in ${plural(hours(now - from), "hour")} (it runs ${every}).` : `The ${what} has not finished a run since this server started ${plural(hours(now - from), "hour")} ago (it runs ${every}).`,
      detail: `${s.running ? "A run is in progress now and is holding the next one back. " : ""}${s.lastAt ? `The last finished run began ${day(s.lastAt)}.` : "No finished run is recorded."}`,
    });
  };
  one(fleet.rank, "rank scheduler", "every 15 minutes", "rank");
  one(fleet.ai, "AI scheduler", "every 5 minutes", "ai");
  return out;
}

/** Rule (d): scheduled grid keywords that gave up. */
function gridItems(f: ClientFacts): HealthItem[] {
  if (!f.gridGaveUp.length) return [];
  const names = f.gridGaveUp.map((g) => g.keyword);
  const at = f.gridGaveUp.map((g) => g.at).filter((x): x is number => typeof x === "number");
  const err = f.gridGaveUp.find((g) => g.error)?.error;
  return [
    {
      rule: "grid-gave-up",
      severity: "warn",
      kind: "grid",
      scope: "client",
      count: names.length,
      summary: `${plural(names.length, "map grid keyword")} gave up after ${GRID_MAX_FAILS_IN_A_ROW} failed scans in a row and ${names.length === 1 ? "is" : "are"} not scanned any more: ${listOf(names)}.`,
      keywords: names.slice(0, KEYWORD_CAP),
      ...(at.length ? { since: Math.min(...at) } : {}),
      detail: `Scan by hand to start it again (Map grid).${err ? ` Last error: ${clip(err)}` : ""}`,
    },
  ];
}

/** The passes of the last rank run that failed whole, for the clients that have that pass switched on. */
function runErrorItems(f: ClientFacts): HealthItem[] {
  const run = f.fleet.rank?.lastRun;
  if (!run) return [];
  const p = f.project;
  const out: HealthItem[] = [];
  const at = f.fleet.rank?.lastAt ?? undefined;
  const add = (kind: string, label: string, error: unknown) => {
    const msg = clip(typeof error === "string" ? error : "");
    if (!msg) return;
    out.push({ rule: "pass-failing", severity: "warn", kind, scope: "client", ...(at ? { since: at } : {}), summary: `The last scheduled ${label} pass failed: ${msg}`, detail: "Shown while the newest run is the one that failed; the next run tries again." });
  };
  if (p.rankSchedule && p.rankSchedule.cadence !== "off") add("organic", "Google check", run.googleError);
  if (p.mapsSchedule?.on) add("maps", "Google Maps check", run.mapsError);
  if (p.finderSchedule?.on) add("finder", "Local Finder check", run.finderError);
  if (p.gbpTracking?.on) add("gbp", "Business Profile read", run.gbpError);
  if (p.keywordVolumes?.on) add("volumes", "search volume", run.volumesError);
  if ((f.gridScheduled ?? 0) > 0) add("grid", "map grid scan", run.gridError);
  return out;
}

/** Rule (e): Business Profile reads, search volumes and AI answers that keep failing for this client. */
function passItems(f: ClientFacts): HealthItem[] {
  const out: HealthItem[] = [...runErrorItems(f)];
  if (f.project.gbpTracking?.on) {
    const bad = f.gbpRuns.filter((r) => r.failAt && r.failAt > (r.okAt ?? 0) && f.now - r.failAt <= GBP_FAIL_FRESH_MS);
    if (bad.length) {
      const businesses = new Set(bad.map((r) => r.cid)).size;
      const newest = bad.reduce((a, b) => ((b.failAt ?? 0) > (a.failAt ?? 0) ? b : a));
      out.push({
        rule: "pass-failing",
        severity: "warn",
        kind: "gbp",
        scope: "client",
        count: bad.length,
        since: Math.min(...bad.map((r) => r.failAt ?? f.now)),
        summary: `Business Profile reads are failing for ${plural(businesses, "business", "businesses")} (${plural(bad.length, "read")} failed since the last good one).`,
        detail: `Last error (${day(newest.failAt ?? f.now)}): ${clip(newest.failReason) || "none recorded"}`,
      });
    }
  }
  if (f.project.keywordVolumes?.on && f.volumes.failStreak >= 2) {
    out.push({
      rule: "pass-failing",
      severity: "warn",
      kind: "volumes",
      scope: "client",
      ...(f.volumes.lastAt ? { since: f.volumes.lastAt } : {}),
      summary: `Search volumes gave up after ${f.volumes.failStreak} failed passes in a row and are not read any more.`,
      detail: `Run the volume pull by hand to start again.${f.volumes.error ? ` Last error: ${clip(f.volumes.error)}` : ""}`,
    });
  }
  for (const a of f.aiFailing) {
    if (!(a.runs > 0)) continue;
    out.push({
      rule: "pass-failing",
      severity: "warn",
      kind: "ai",
      scope: "client",
      count: a.runs,
      ...(a.since ? { since: a.since } : {}),
      summary: `${plural(a.runs, "AI answer")} could not be posted to ${a.label} and ${a.runs === 1 ? "is" : "are"} waiting to be tried again.`,
      detail: a.error ? `Last error: ${clip(a.error)}` : undefined,
    });
  }
  return out;
}

const RULE_ORDER: HealthRule[] = ["scheduler", "stale", "failing", "grid-gave-up", "pass-failing"];

/** The level of a list of items: the worst severity, "ok" when there are none. */
export const levelOf = (items: readonly Pick<HealthItem, "severity">[]): HealthLevel => (items.some((i) => i.severity === "bad") ? "bad" : items.length ? "warn" : "ok");

/** One client's tracking health from plain facts. Only active tracked keywords are looked at. */
export function trackingHealth(f: ClientFacts): ClientHealth {
  const active = f.keywords.filter((k) => k.status === "active");
  const flagged = new Map<CheckKind, Set<string>>();
  // Failing first: those keywords are then left out of "stale", which would only repeat them without the error.
  const failing = failingItems(f, active, flagged);
  const items = [...schedulerItems(f.fleet, f.now), ...staleItems(f, active, flagged), ...failing, ...gridItems(f), ...passItems(f)];
  items.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "bad" ? -1 : 1) || RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
  const level = levelOf(items);
  return { client: f.client, name: f.name, ok: level === "ok", level, items, checkedAt: f.now };
}

/** "No problems", or "3 problems: 9 keywords have ...": a client's health in one line (the MCP's headline, a tooltip). */
export function healthHeadline(h: Pick<ClientHealth, "items" | "ok">): string {
  if (h.ok) return "No problems: every tracked keyword is being measured on its schedule.";
  return `${plural(h.items.length, "problem")}: ${h.items.map((i) => i.summary).join(" ")}`;
}

/** How many clients are ok, amber and red. */
export function fleetCounts(list: readonly Pick<ClientHealth, "level">[]): { ok: number; warn: number; bad: number } {
  const n = { ok: 0, warn: 0, bad: 0 };
  for (const c of list) n[c.level]++;
  return n;
}
