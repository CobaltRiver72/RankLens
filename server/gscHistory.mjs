// How complete a property's stored Search Console history is (the same reading /api/gsc/clients gives; src/lib/gsc/coverage.ts turns it into
// the usable range). Complete: every day Google still has, up to the last final day, is stored. `from` is the first day that guarantee covers;
// `through` the last day stored at all.
import { toDay, fromDay } from "./gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "./gscIngest.mjs";

export function historyOf(store, site, nowMs = Date.now()) {
  const today = Math.floor(nowMs / 86_400_000);
  const from = earliestAvailableDay(nowMs);
  const complete = store.daysToFetch(site, from, today - FINAL_AFTER_DAYS - 1).length === 0;
  return { complete, from: fromDay(from), through: store.coverage(site).fetchedThrough };
}
export { toDay };
