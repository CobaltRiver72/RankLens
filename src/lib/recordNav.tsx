// ---------------------------------------------------------------------------
// "Open this record": from a row in the Claude activity log (or anywhere that
// names a record by table and key) to the screen that shows it, with the row
// itself highlighted and scrolled into view.
//
// The target view reads the key from the navigation payload's focusValue
// through useFocusRecord(), highlights the matching row for a few seconds, and
// opens its detail where it has one.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useAppState, type ViewKey } from "@/store/appState";

/** Which screen shows a record of each table. */
export const VIEW_FOR_TABLE: Record<string, ViewKey> = {
  workItem: "workplan",
  issue: "issues",
  gamePlanItem: "gameplan",
  trackedKeyword: "ranktracker",
  serpCheck: "serp",
  linkPlanItem: "linkplan",
  linkBudget: "linkplan",
  prRelease: "pr",
  syndication: "pr",
  playbook: "campaigns",
  annotation: "today",
  linkVendor: "marketplace",
  project: "client",
};

export const TABLE_LABEL: Record<string, string> = {
  workItem: "Work item",
  issue: "Issue",
  gamePlanItem: "Game Plan",
  trackedKeyword: "Tracked keyword",
  serpCheck: "SERP check",
  linkPlanItem: "Planned link",
  linkBudget: "Link budget",
  prRelease: "Press release",
  syndication: "PR placement",
  playbook: "Playbook",
  annotation: "Annotation",
  linkVendor: "Vendor",
  project: "Client",
};

export interface RecordRef {
  table: string;
  key: string;
  projectId?: string | null;
}

/** A function that switches to the record's client and screen, and focuses the record. */
export function useOpenRecord(): (r: RecordRef) => void {
  const { setProjectId, setView, projectId } = useAppState();
  return React.useCallback(
    (r: RecordRef) => {
      const view = VIEW_FOR_TABLE[r.table];
      if (!view) return;
      if (r.projectId && r.projectId !== projectId) setProjectId(r.projectId);
      setView(view, { focusValue: r.key });
    },
    [setProjectId, setView, projectId],
  );
}

/**
 * The record a deep link asked this view to show, taken once on arrival.
 * `isFocus(id)` is true for a few seconds so the row can be highlighted, and
 * `focusRef(id)` scrolls that row into view when it renders.
 */
export function useFocusRecord(): {
  focusId: string | null;
  /** A month the deep link asked for, if any. */
  month: string | null;
  isFocus: (id: string) => boolean;
  focusRef: (id: string) => ((el: HTMLElement | null) => void) | undefined;
} {
  const { consumeNavPayload } = useAppState();
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [month, setMonth] = React.useState<string | null>(null);
  const scrolled = React.useRef(false);
  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.month) setMonth(p.month);
    if (!p?.focusValue) return;
    setFocusId(p.focusValue);
    scrolled.current = false;
    const t = setTimeout(() => setFocusId(null), 6000);
    return () => clearTimeout(t);
  }, [consumeNavPayload]);
  const isFocus = React.useCallback((id: string) => focusId === id, [focusId]);
  const focusRef = React.useCallback(
    (id: string) =>
      focusId === id
        ? (el: HTMLElement | null) => {
            if (el && !scrolled.current) {
              scrolled.current = true;
              el.scrollIntoView({ block: "center", behavior: "smooth" });
            }
          }
        : undefined,
    [focusId],
  );
  return { focusId, month, isFocus, focusRef };
}

/** The highlight a focused row wears. */
export const FOCUS_RING = "ring-2 ring-primary ring-offset-2 ring-offset-background";
