// ---------------------------------------------------------------------------
// The operator's console handle for the one-shot marketplace backfills.
//
// Why a console handle and not a button: both backfills rewrite up to 14,643
// rows in one go, are meant to be run ONCE ever, and have no undo. A button is
// something a user clicks by accident on the way to something else; a devtools
// call is not. The requirement was explicitly "invoked once, explicitly, by the
// operator" — this is the smallest surface that satisfies it, and it has zero
// presence in the shipped UI.
//
// DEV-ONLY, gated at the call site in main.tsx on import.meta.env.DEV, so a
// production bundle carries no path to either function at all.
//
// Usage, in the browser console:
//   await __ranklens.backfillTag("PPF")
//   await __ranklens.backfillLinkDetectiveCheckedFromSource()
//   await __ranklens.backfillMetricsHosts()
// ---------------------------------------------------------------------------

import { backfillTag, backfillLinkDetectiveCheckedFromSource } from "@/lib/marketplace/tags";
import { findResumableRun, discardRun, pruneFinishedRuns } from "@/lib/marketplace/importRun";
import { getObservedQuota } from "@/lib/marketplace/linkDetective";
import { backfillMetricsHosts } from "@/lib/metricsCache";

export function registerMarketplaceDevConsole(): void {
  if (typeof window === "undefined") return;
  (window as unknown as Record<string, unknown>).__ranklens = {
    backfillTag,
    backfillLinkDetectiveCheckedFromSource,
    /**
     * Stamps `host` + `source: "live"` onto the domainMetricsResult rows that
     * predate the shared cache, and seeds cache rows from vendors that already
     * carry a live-checked DR/traffic. Fills missing fields only, never
     * replaces a value, never deletes a row, idempotent — a second call reports
     * 0 stamped and 0 seeded. Same operator-invoked rule as the two above: no
     * boot path, no Dexie upgrade hook, no useEffect.
     */
    backfillMetricsHosts,
    // Read-only inspection helpers, so diagnosing a stuck run doesn't require
    // hand-writing Dexie queries in the console.
    findResumableRun,
    discardRun,
    pruneFinishedRuns,
    getObservedQuota,
  };
}
