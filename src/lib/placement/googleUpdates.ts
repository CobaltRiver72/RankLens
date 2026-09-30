// ---------------------------------------------------------------------------
// Google's ranking updates, fleet-wide — for "what else happened in the same
// window" next to every before/after (round 7 §4.2, Session E).
//
// Never guessed: every entry is one of Google's own incidents on the Search
// Status Dashboard (status.search.google.com), with its start and end as
// Google reported them (US/Pacific dates). The built-in list below was read
// from the dashboard's ranking history on 2026-09-30, and the two end dates
// the page summaries disagreed on were checked on their incident pages.
// "Ranking is experiencing an ongoing issue" incidents are left out: they are
// outages, not updates.
//
// Updates Google announces later are added to the `googleUpdate` table (MCP
// add_google_update, source required); allGoogleUpdates() reads both.
//
// Pure. Shared by the app, the MCP and the server.
// ---------------------------------------------------------------------------

import type { GoogleUpdate } from "./types.ts";

type Seed = Pick<GoogleUpdate, "id" | "date" | "endDate" | "name" | "sourceUrl">;

const I = "https://status.search.google.com/incidents/";

/** Google Search Status Dashboard, ranking history, 2024 onwards (the stored GSC history reaches 16 months back). */
export const GOOGLE_UPDATES_BUILT_IN: readonly Seed[] = [
  { id: "gu-2026-09-spam", date: "2026-09-24", name: "September 2026 spam update", sourceUrl: `${I}XhUDXP7A67iHCD2kmbVu` },
  { id: "gu-2026-08-spam", date: "2026-08-18", endDate: "2026-08-21", name: "August 2026 spam update", sourceUrl: `${I}LEubPCm2octf2uMqCFKE` },
  { id: "gu-2026-06-spam", date: "2026-06-24", endDate: "2026-06-26", name: "June 2026 spam update", sourceUrl: `${I}YUX1peHev5a4fkxLDiUQ` },
  { id: "gu-2026-05-core", date: "2026-05-21", endDate: "2026-06-02", name: "May 2026 core update", sourceUrl: `${I}wdAXJk6LRRihEjpzEeWE` },
  { id: "gu-2026-03-core", date: "2026-03-27", endDate: "2026-04-08", name: "March 2026 core update", sourceUrl: `${I}7eTbAa2jWdToLkraZj5y` },
  { id: "gu-2026-03-spam", date: "2026-03-24", endDate: "2026-03-25", name: "March 2026 spam update", sourceUrl: `${I}VbnSXAH4SmEcxPtx4YSD` },
  { id: "gu-2026-02-discover", date: "2026-02-05", endDate: "2026-02-27", name: "February 2026 Discover update", sourceUrl: `${I}mYbNTqV1ytDc2fA8hUz4` },
  { id: "gu-2025-12-core", date: "2025-12-11", endDate: "2025-12-29", name: "December 2025 core update", sourceUrl: `${I}DsirqJ1gpPRgVQeccPRv` },
  { id: "gu-2025-08-spam", date: "2025-08-26", endDate: "2025-09-22", name: "August 2025 spam update", sourceUrl: `${I}a7Aainy6E9rZsmfq82xt` },
  { id: "gu-2025-06-core", date: "2025-06-30", endDate: "2025-07-17", name: "June 2025 core update", sourceUrl: `${I}riq1AuqETW46NfBCe5NT` },
  { id: "gu-2025-03-core", date: "2025-03-13", endDate: "2025-03-27", name: "March 2025 core update", sourceUrl: `${I}zpmwuSwifjDjfrVdaZUx` },
  { id: "gu-2024-12-spam", date: "2024-12-19", endDate: "2024-12-26", name: "December 2024 spam update", sourceUrl: `${I}UUq2WSouY7PhSm8zvtD1` },
  { id: "gu-2024-12-core", date: "2024-12-12", endDate: "2024-12-18", name: "December 2024 core update", sourceUrl: `${I}V9nDKuo6nWKh2ThBALgA` },
  { id: "gu-2024-11-core", date: "2024-11-11", endDate: "2024-12-05", name: "November 2024 core update", sourceUrl: `${I}G7rp11wqTaTGn6JjiPF3` },
  { id: "gu-2024-08-core", date: "2024-08-15", endDate: "2024-09-03", name: "August 2024 core update", sourceUrl: `${I}gVx6b2o78zke7GrMidGy` },
  { id: "gu-2024-06-spam", date: "2024-06-20", endDate: "2024-06-27", name: "June 2024 spam update", sourceUrl: `${I}QdUeCQx3LRVbzQ3E7FiD` },
  { id: "gu-2024-03-spam", date: "2024-03-05", endDate: "2024-03-20", name: "March 2024 spam update", sourceUrl: `${I}iXz2PJfodvyjaVUeqxZE` },
  { id: "gu-2024-03-core", date: "2024-03-05", endDate: "2024-04-19", name: "March 2024 core update", sourceUrl: `${I}1jW2F89qC2NxJBWGiKxE` },
];

/** Where an update may be sourced from: Google's own dashboard or its Search Central blog/docs. */
export const GOOGLE_UPDATE_SOURCE_RE = /^https:\/\/(status\.search\.google\.com|developers\.google\.com\/search)\//;

export interface GoogleUpdateView {
  id: string;
  date: string;
  endDate: string | null;
  name: string;
  sourceUrl: string;
  /** "built-in" (read from the dashboard, shipped with RankLens) or "table" (added later). */
  origin: "built-in" | "table";
}

const nameKey = (n: string) => n.trim().toLowerCase().replace(/\s+/g, " ");

/** The built-in list plus the table's rows, one per update name, newest first. A table row with the same name wins (a corrected end date). */
export function allGoogleUpdates(tableRows: readonly Partial<GoogleUpdate>[] = []): GoogleUpdateView[] {
  const byName = new Map<string, GoogleUpdateView>();
  for (const s of GOOGLE_UPDATES_BUILT_IN) byName.set(nameKey(s.name), { id: s.id, date: s.date, endDate: s.endDate ?? null, name: s.name, sourceUrl: s.sourceUrl, origin: "built-in" });
  for (const r of tableRows) {
    if (!r?.name || !r.date || !r.sourceUrl) continue;
    byName.set(nameKey(r.name), { id: String(r.id), date: r.date, endDate: r.endDate ?? null, name: r.name, sourceUrl: r.sourceUrl, origin: "table" });
  }
  return [...byName.values()].sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

/**
 * Updates whose rollout overlaps [start, end] (yyyy-mm-dd, inclusive). One
 * still rolling out (no end date) is taken to run to `today`.
 */
export function googleUpdatesInRange(updates: readonly GoogleUpdateView[], start: string, end: string, today = new Date().toISOString().slice(0, 10)): GoogleUpdateView[] {
  return updates.filter((u) => u.date <= end && (u.endDate ?? today) >= start);
}
