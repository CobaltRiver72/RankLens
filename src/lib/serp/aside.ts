// ---------------------------------------------------------------------------
// A Google check SET ASIDE (FIX 21): kept in the store with who and why, left out of every number. The one place that says what "set aside" means for
// a stored check, the way grid scans do (`setAside` on a scan). Every reader of stored Google checks drops them through here:
//
//   server    : SQL `aside_at IS NULL` (src/lib/serp/aside.ts SET_ASIDE_SQL, written once in server/marketStore.mjs) so the store never returns one
//               unless asked (includeSetAside), and the report, the tiles, positions_table, rank_history and list_serp_checks all read the store.
//   anywhere  : `isSetAside(check)` / `dropSetAside(checks, includeSetAside)` for a list that is already in memory (a vault row, an /api/v1 row).
//
// Shape on a check as the store and the MCP give it:  asideAt (ms, absent or null = in use), asideReason (short sentence), asideBy ("you" | "claude" | "auto").
// A check the SCHEDULER set aside as suspect (`suspect`) is a different, older flag with the same effect on the numbers: `isUnusable` covers both.
//
// Pure: the app, the server, the MCP and the tests load it.
// ---------------------------------------------------------------------------

export interface AsideFields {
  /** When it was set aside (ms). Absent or null: in use. */
  asideAt?: number | null;
  asideReason?: string | null;
  /** "you" (the owner, in the app), "claude" (an MCP tool), "auto" (the broken-check detector). */
  asideBy?: string | null;
}

/** The SQL that keeps a check in use (the column is on `serp_check`). Prefix with an alias where the query has one. */
export const SET_ASIDE_SQL = "aside_at IS NULL";

/** Has this check been set aside (by a person, Claude or the broken-check detector)? */
export const isSetAside = (c: AsideFields | null | undefined): boolean => c?.asideAt != null;

/** Set aside here, or flagged `suspect` by the scheduler: either way it counts for nothing. */
export const isUnusable = (c: (AsideFields & { suspect?: unknown; error?: unknown }) | null | undefined): boolean => !!c && (c.asideAt != null || !!c.suspect || !!c.error);

/** The checks that count: set-aside ones dropped, unless `includeSetAside` asks for them. */
export function dropSetAside<T extends AsideFields>(checks: readonly T[], includeSetAside = false): T[] {
  return includeSetAside ? [...checks] : checks.filter((c) => c.asideAt == null);
}

/** "2 set aside were left out", for an answer that dropped some and was not asked to show them. */
export function asideNote(left: number, includeSetAside: boolean): { setAsideLeftOut: number; setAsideNote: string } | Record<string, never> {
  if (includeSetAside || !(left > 0)) return {};
  return { setAsideLeftOut: left, setAsideNote: `${left} of this client's Google check${left === 1 ? " was" : "s were"} set aside (counted over all its keywords and dates, not only this read) and left out of these numbers. Pass includeSetAside: true to read ${left === 1 ? "it" : "them"}.` };
}
