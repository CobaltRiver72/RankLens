import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { Chip } from "@/components/ui/chip";
import { KEYWORD_STATE_HINT, KEYWORD_STATE_LABEL, SCHEDULED_CHECK_PREFIX, type KeywordState } from "@/lib/rank/keywordState";

// ---------------------------------------------------------------------------
// A keyword is in one of three states, said the same way everywhere (lib/rank/keywordState.ts): Tracking, Filed (on the list, never
// tracked) or Retired (tracking stopped, history kept). A row with the same chip on every line is not information (design system §5):
// a list where most keywords are in one state names it once above the list and chips only the others.
// ---------------------------------------------------------------------------

const VARIANT = { tracking: "good", filed: "neutral", retired: "tag" } as const;

export function KeywordStateChip({ state }: { state: KeywordState }) {
  return (
    <Chip variant={VARIANT[state]} title={KEYWORD_STATE_HINT[state]}>
      {KEYWORD_STATE_LABEL[state]}
    </Chip>
  );
}

/**
 * The keywords (rosterKey) of a client with a scheduled check stored: they were tracked once, so a stopped one reads "Retired" even when
 * it was stopped before `stoppedAt` was written. Read from the check ids only (no check is loaded).
 */
export function useScheduledKeys(projectId: string | undefined): ReadonlySet<string> {
  const keys = useLiveQuery(async () => {
    if (!projectId) return [];
    const prefix = `${SCHEDULED_CHECK_PREFIX}${projectId}|`;
    const ids = await db.serpCheck.where("projectId").equals(projectId).primaryKeys();
    return ids.filter((id): id is string => typeof id === "string" && id.startsWith(prefix)).map((id) => id.slice(prefix.length).split("|")[0]);
  }, [projectId]);
  return React.useMemo(() => new Set(keys ?? []), [keys]);
}

/** Provided once above a long list of keyword rows, so each row reads the set without a query of its own. */
export const ScheduledKeysContext = React.createContext<ReadonlySet<string>>(new Set());
