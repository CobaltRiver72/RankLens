// ---------------------------------------------------------------------------
// Source Library — React hooks (dexie-react-hooks live queries).
//
// Mirrors the useBacklinks.ts style: each hook wraps useLiveQuery so the UI
// re-renders whenever the underlying tables change. The gap hooks touch
// sourceLibrary / domainEntity / linkAction / project inside computeGap, so
// liveQuery automatically re-runs them when any of those tables mutate.
// ---------------------------------------------------------------------------

import { useLiveQuery } from "dexie-react-hooks";
import * as React from "react";
import { db } from "@/lib/db";
import { computeGap, isCriticalPriority, portfolioSuggestions } from "@/lib/backlinks/sources";
import type {
  LinkAction,
  PortfolioSuggestion,
  SourceGapRow,
  SourceLibraryEntry,
} from "@/lib/backlinks/types";

/** Every source in the global library, sorted by category then name. */
export function useSourceLibrary(): SourceLibraryEntry[] {
  const rows = useLiveQuery(() => db.sourceLibrary.toArray(), []) ?? [];
  return [...rows].sort(
    (a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );
}

/** The per-client gap checklist (library entries × this project's reconciled data). */
export function useSourceGap(projectId: string | null): SourceGapRow[] {
  return (
    useLiveQuery(() => (projectId ? computeGap(projectId) : Promise.resolve([])), [projectId]) ?? []
  );
}

export interface SourceGapStats {
  total: number;
  present: number;
  missing: number;
  coveragePct: number; // 0..100
  missingCore: number;
  byCategory: Record<string, { present: number; total: number }>;
}

/** Derived counts for gap rows the caller already has. */
export function sourceGapStats(rows: readonly SourceGapRow[]): SourceGapStats {
  let present = 0;
  let missingCore = 0;
  const byCategory: Record<string, { present: number; total: number }> = {};

  for (const r of rows) {
    if (r.present) present++;
    if (!r.present && isCriticalPriority(r.entry.priority)) missingCore++;

    const cat = r.entry.category;
    const bucket = byCategory[cat] ?? (byCategory[cat] = { present: 0, total: 0 });
    bucket.total++;
    if (r.present) bucket.present++;
  }

  const total = rows.length;
  const missing = total - present;
  return {
    total,
    present,
    missing,
    coveragePct: total > 0 ? Math.round((present / total) * 100) : 0,
    missingCore,
    byCategory,
  };
}

/**
 * Derived counts for the gap (memoized over the live-queried rows). A view that
 * also renders the rows should call sourceGapStats(rows) instead: this runs its
 * own computeGap, a second read of every link and domain in the project.
 */
export function useSourceGapStats(projectId: string | null): SourceGapStats {
  const rows = useSourceGap(projectId);
  return React.useMemo(() => sourceGapStats(rows), [rows]);
}

/**
 * Portfolio-wide referring domains worth adding to the library. `enabled` false
 * skips the read entirely — it touches every project's domains.
 */
export function usePortfolioSuggestions(enabled = true): PortfolioSuggestion[] {
  return useLiveQuery(() => (enabled ? portfolioSuggestions() : Promise.resolve([])), [enabled]) ?? [];
}

/** The project's industry tags (empty until set). */
export function useProjectIndustry(projectId: string | null): string[] {
  return (
    useLiveQuery(
      () =>
        projectId
          ? db.project.get(projectId).then((p) => p?.industry ?? [])
          : Promise.resolve<string[]>([]),
      [projectId],
    ) ?? []
  );
}

/** This project's "citation" link actions (for status display in the gap UI). */
export function useCitationActions(projectId: string | null): LinkAction[] {
  return (
    useLiveQuery(
      () =>
        projectId
          ? db.linkAction
              .where("projectId")
              .equals(projectId)
              // "dismissed" is how the MCP takes a citation off the plan (it never deletes): left out here like a removed one.
              .filter((a) => a.kind === "citation" && a.status !== "dismissed")
              .toArray()
          : Promise.resolve<LinkAction[]>([]),
      [projectId],
    ) ?? []
  );
}
