import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { aiBoxKeywords, type BoxCheck } from "@/lib/rank/aiBox";

/**
 * The keywords whose computer checks also ask for Google's AI Overview text (+$0.0006 a check; lib/rank/aiBox.ts), read from the client's stored
 * checks, for the cost totals on the Tracking setup screen. Null while the checks are being read: the cost is shown without the extra until then.
 * Only the few fields the rule reads are kept from each check, so a long list of checks is never held whole.
 */
export function useAiBoxKeys(projectId: string | undefined, keywords: readonly { query: string; location?: string }[] | undefined): ReadonlySet<string> | null {
  const checks = useLiveQuery(async () => {
    if (!projectId) return [] as BoxCheck[];
    const out: BoxCheck[] = [];
    await db.serpCheck.where("projectId").equals(projectId).each((c) => {
      if (c.error || c.device === "mobile") return;
      out.push({ keyword: c.keyword, locationName: c.locationName, device: c.device, checkedAt: c.checkedAt, itemTypes: c.itemTypes, suspect: (c as { suspect?: unknown }).suspect });
    });
    return out;
  }, [projectId]);
  return React.useMemo(() => (checks && keywords ? aiBoxKeywords(keywords, checks) : null), [checks, keywords]);
}
