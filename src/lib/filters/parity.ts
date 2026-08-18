// ---------------------------------------------------------------------------
// Built-in Views ↔ old preset predicates: a row-for-row equality oracle.
//
// The 11 preset chips were replaced by Views expressed in the filter model. That
// is a rewrite of eleven predicates into a declarative shape, and two of them
// are genuinely easy to get wrong:
//
//   "Lost"          ORs three tool flags (274 rows). The obvious translation,
//                   linkLive === "lost", is 199 — every covering tool must agree.
//   "Nofollow/UGC"  is nofollow OR ugc OR sponsored, so it must include the 5
//                   UGC and 2 mixed rows a precedence-based Rel would drop.
//
// A silently wrong translation gives a plausible number, which is exactly the
// failure that survives eyeballing. So the old predicates are KEPT (see
// presets.tsx) purely as the oracle, and this compares id sets, not counts —
// two sets of 274 can still be different sets.
// ---------------------------------------------------------------------------

import { applyFilters, type FieldRegistry, type FilterState } from "@/lib/filters/model";

export interface ParityCase<T> {
  key: string;
  label: string;
  state: FilterState;
  predicate: (row: T) => boolean;
}

export interface ParityResult {
  key: string;
  label: string;
  ok: boolean;
  viewCount: number;
  predicateCount: number;
  /** In the View but not the predicate — the filter is too wide. */
  extra: string[];
  /** In the predicate but not the View — the filter is too narrow. */
  missing: string[];
}

/**
 * Compare each View's clause set against the predicate it replaced.
 *
 * Returns one row per case; `ok` is true only when the id sets are identical.
 * Sample ids are capped at 5 per side — enough to find the row and diagnose it,
 * short enough to read in a console.
 */
export function assertViewParity<T>(
  reg: FieldRegistry<T>,
  rows: readonly T[],
  cases: readonly ParityCase<T>[],
  idOf: (row: T) => string,
): ParityResult[] {
  return cases.map((c) => {
    const viewIds = new Set(applyFilters(reg, c.state, rows).map(idOf));
    const predIds = new Set(rows.filter(c.predicate).map(idOf));
    const extra: string[] = [];
    const missing: string[] = [];
    for (const id of viewIds) if (!predIds.has(id)) extra.push(id);
    for (const id of predIds) if (!viewIds.has(id)) missing.push(id);
    return {
      key: c.key,
      label: c.label,
      ok: extra.length === 0 && missing.length === 0,
      viewCount: viewIds.size,
      predicateCount: predIds.size,
      extra: extra.slice(0, 5),
      missing: missing.slice(0, 5),
    };
  });
}
