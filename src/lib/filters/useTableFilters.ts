// ---------------------------------------------------------------------------
// Filter state for one table: live value, persistence, and the trust boundary.
//
// Storage tier, deliberately: this rides appState.filters, which lands in the
// Dexie `viewState` row — and `viewState` is in vault.ts's UNSYNCED_TABLES, so it
// is per-browser and NOT part of the recoverable snapshot. That is the right tier
// for a cursor: which filters you happen to have open is not client data, and
// syncing it would let one browser yank the table out from under another. Named,
// shareable saved views would need a real table; they are not this.
// ---------------------------------------------------------------------------

import * as React from "react";
import {
  applyFilters,
  buildMasks,
  MODEL_VERSION,
  parseFilterState,
  type FieldRegistry,
  type FilterState,
  type FilterValue,
  type Masks,
} from "@/lib/filters/model";
import { useAppState } from "@/store/appState";

interface StoredShape {
  modelVersion?: unknown;
  filterState?: unknown;
  /** Pre-filter-bar: a single preset chip key. Migrated once, then dropped. */
  preset?: unknown;
}

export interface TableFilters<T> {
  state: FilterState;
  /** Rows after every active clause. */
  filtered: T[];
  masks: Masks;
  setClause: (fieldId: string, v: FilterValue | null) => void;
  clearAll: () => void;
  applyState: (next: FilterState) => void;
  dropped: { label: string; why: string }[];
  storedRefused: boolean;
}

/**
 * @param viewKey  appState.filters key for this table.
 * @param views    built-in views, used once to translate a legacy `preset` key.
 * @param cursor   the view's own per-table cursor fields (`search`,
 *                 `linkGrouping`, …). This hook is the SOLE writer of the
 *                 storage key and merges them on every write — two components
 *                 writing the same key with setFilter's replace-the-whole-value
 *                 semantics would silently drop each other's fields.
 */
export function useTableFilters<T>(
  reg: FieldRegistry<T>,
  viewKey: string,
  rows: readonly T[],
  views: { key: string; state: FilterState }[],
  cursor: Record<string, unknown> = {},
): TableFilters<T> {
  const { filters, setFilter } = useAppState();
  const stored = (filters[viewKey] as StoredShape | undefined) ?? {};

  // Parse ONCE per mount, not per render: parseFilterState is the trust
  // boundary, and re-running it against our own writes would let a value we
  // just set be re-validated into something else mid-session.
  const [{ state, dropped, storedRefused }, setLocal] = React.useState(() => {
    const parsed = parseFilterState(stored.filterState, stored.modelVersion, reg);
    if (parsed.state.length > 0 || parsed.refused) {
      return { state: parsed.state, dropped: parsed.dropped, storedRefused: !!parsed.refused };
    }
    // Legacy: a stored preset chip key becomes its View's clauses. An unknown
    // key yields no filters rather than an empty table — the failure mode of
    // "stale key silently selects nothing" is a bug this repo has had before.
    if (typeof stored.preset === "string") {
      const v = views.find((x) => x.key === stored.preset);
      if (v) return { state: v.state, dropped: parsed.dropped, storedRefused: false };
    }
    return { state: parsed.state, dropped: parsed.dropped, storedRefused: false };
  });

  // `cursor` changes identity every render (it is an inline object), so compare
  // by value — depending on the object itself would write on every render.
  const cursorKey = JSON.stringify(cursor);

  const persist = React.useCallback(
    (next: FilterState) => {
      // `preset` is deliberately NOT carried forward: it has been translated
      // into clauses, and leaving it would re-apply it on the next mount.
      setFilter(viewKey, { ...JSON.parse(cursorKey), modelVersion: MODEL_VERSION, filterState: next });
    },
    [viewKey, setFilter, cursorKey],
  );

  const commit = React.useCallback(
    (next: FilterState) => {
      // Any deliberate change clears the stale-state notes: they described what
      // was loaded, and this is no longer that.
      setLocal({ state: next, dropped: [], storedRefused: false });
      persist(next);
    },
    [persist],
  );

  // Cursor-only edits (typing in the search box, switching grouping) still have
  // to reach storage, and they must carry the filter state with them.
  const firstRun = React.useRef(true);
  React.useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return; // don't rewrite storage just for mounting
    }
    persist(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursorKey]);

  const setClause = React.useCallback(
    (fieldId: string, v: FilterValue | null) => {
      const without = state.filter((c) => c.fieldId !== fieldId);
      commit(v === null ? without : [...without, { fieldId, v }]);
    },
    [state, commit],
  );

  const clearAll = React.useCallback(() => commit([]), [commit]);

  const masks = React.useMemo(() => buildMasks(reg, state, rows), [reg, state, rows]);
  const filtered = React.useMemo(() => applyFilters(reg, state, rows), [reg, state, rows]);

  return { state, filtered, masks, setClause, clearAll, applyState: commit, dropped, storedRefused };
}
