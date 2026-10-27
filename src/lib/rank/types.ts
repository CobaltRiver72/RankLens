// ---------------------------------------------------------------------------
// SERP Tracker — per-day, per-keyword position history.
//
// Why this exists as its own table rather than another column on queryRow:
// queryRow is stored PER SNAPSHOT and aggregated over that snapshot's whole
// date range, so it can tell you "position 4.2 over these 28 days" and can
// never tell you "position 8.6 on the 12th, 3.1 on the 19th". Proving a
// ranking MOVED needs the second shape, and no amount of re-aggregating the
// first produces it.
//
// The source is Search Console's `["date","query"]` dimension pair, which this
// app had never requested. Verified against the live account on 2026-08-20: a
// date+query pull reconciles exactly against N single-day `["query"]` pulls
// (226 rows both ways, zero position delta, zero impression delta), so the
// extra dimension is lossless rather than an approximation. It is also
// RETROACTIVE — Google serves it back to a per-property floor measured between
// 124 and 500 days — which is the only reason a baseline nobody recorded at the
// time can still be recovered.
//
// rankFact is deliberately NOT vault-synced (see UNSYNCED_TABLES in vault.ts).
// One client backfilled a year is ~50k rows; eighteen of them is over a
// million, and the vault is a whole-database JSON snapshot pushed over one
// HTTP PUT with a 64 MiB compressed ceiling. Every row here is re-fetchable
// from Google for free, so it is a cache, not a record of judgement. What DOES
// sync is trackedKeyword: small, hand-made, and irreplaceable.
// ---------------------------------------------------------------------------

import type { KeywordCompetitor } from "./competitors.ts";
import type { KeywordMapCompetitor } from "./mapCompetitors.ts";
import type { DeviceChoice, KeywordSchedule } from "./schedule.ts";
import type { CheckFrom } from "../serp/point.ts";
import type { Provenance } from "../provenance.ts";
import type { DepthAuto } from "./adaptiveDepth.ts";

/** One keyword's Search Console metrics for one single day. */
export interface RankFact {
  /**
   * `${projectId}|${date}|${query}` — deterministic, never a uuid.
   *
   * A re-backfill of an overlapping window must overwrite rather than
   * duplicate, and bulkPut on a deterministic key gives that for free. The
   * date segment is fixed-width, so the join is unambiguous even for a query
   * containing the separator.
   */
  id: string;
  projectId: string;
  /** yyyy-mm-dd, in Search Console's Pacific-time reporting day. */
  date: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/**
 * A keyword the operator has chosen to watch.
 *
 * Distinct from "every query GSC returned": the roster is the small curated
 * set worth paid SERP calls and worth alerting on. Retired rather than
 * deleted, so a keyword dropped from the roster keeps its history and can be
 * defended later.
 */
export interface TrackedKeyword extends Provenance {
  /** `${projectId}|${query}` — one row per keyword per project, idempotent. */
  id: string;
  projectId: string;
  query: string;
  addedAt: number;
  status: "active" | "retired";
  /**
   * Which keywords actually earn money.
   *
   * A flag here rather than a fourth keyword list: queryRow, gamePlanItem and
   * this table already hold three, and "money keyword" is a property OF a
   * tracked keyword, not a separate population. Undefined means unclassified,
   * so every existing row keeps exactly the meaning it had.
   */
  tier?: "money" | "supporting";
  /** The service page this keyword is meant to win, when there is one. */
  pageUrl?: string;
  /**
   * Where and how it is tracked. Free-form location (a city, a zip, or
   * "lat,long"), matching what a SERP check is run for; undefined means
   * "wherever Search Console sees it", i.e. no fixed location.
   */
  location?: string;
  /** A computer, a phone, or "both" (two checks a due day, one per device); absent = the client's (RankSchedule.device), else a computer. */
  device?: DeviceChoice;
  /**
   * Where this keyword is checked from, when not the default (lib/serp/point.ts): the shop, a placed point, or another
   * city's point. Absent = the shop for "near me" and the client's own city, otherwise the city's location code.
   */
  checkFrom?: CheckFrom;
  priority?: "low" | "medium" | "high";
  tags?: string[];
  /** The competitors chosen for this keyword by the user or Claude (lib/rank/competitors.ts). */
  competitors?: KeywordCompetitor[];
  /** The map-pack businesses chosen for this keyword (lib/rank/mapCompetitors.ts), at most 10: what GBP tracking reads first and the profile gap compares. */
  mapCompetitors?: KeywordMapCompetitor[];
  /** This keyword's own check cadence, over its client's (lib/rank/schedule.ts). */
  schedule?: KeywordSchedule;
  /**
   * How many Google results this keyword's tracked checks read (10–100 in tens), over its client's depth: a keyword found at #34
   * when the client reads the top 20 is tracked at 40 or 50, the others stay at 20. Absent = the client's.
   */
  depth?: number;
  /**
   * The last automatic change of the depth above (lib/rank/adaptiveDepth.ts): { from, to, at, reason }. A `depth` it matches was put there
   * by the app; any other `depth` was set by hand and is never changed automatically. A person setting a depth removes this note.
   */
  depthAuto?: DepthAuto;
  /**
   * When tracking was stopped (the app's untrack, the MCP's untrack_keywords). A "retired" row without it was never tracked: it is
   * FILED (lib/rank/keywordState.ts). History and checks stay either way.
   */
  stoppedAt?: number;
  updatedAt?: number;
}

export function rankFactId(projectId: string, date: string, query: string): string {
  return `${projectId}|${date}|${query}`;
}

export function trackedKeywordId(projectId: string, query: string): string {
  return `${projectId}|${query}`;
}

/**
 * The one spelling of a keyword the roster keys on.
 *
 * Search Console reports queries lower-cased, but the Services tab tracks
 * keywords as they were typed. Keyed on the raw string, "Window Tint Riverton"
 * tracked as a money keyword never lit its star in SERP Tracker, and starring
 * it there made a second, tierless row beside it.
 */
export function rosterKey(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}
