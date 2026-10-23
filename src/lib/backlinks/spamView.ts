// The one "Show spam (N)" rule for every list of your own links (docs/BACKLINKS-PLAN.md §3.1). Off by default: spam rows are left
// out and counted; on, they stay in the list, each marked with why (a "Spam" chip). Pure, so the tabs and the tests share it.

import type { QuarantineReason } from "./quarantine";

/** The saved screen filter that holds the switch (one for every tab: spam shown on Links is shown on Anchors and Pages too). */
export const SHOW_SPAM_FILTER = "backlinksShowSpam";

/**
 * The rows to draw, and how many are spam. `reasonOf` says why a row is spam (null = not). With `show` off the spam rows are left
 * out; with it on every row stays. The count is of the whole list either way, so the control can say what it would add.
 */
export function splitSpam<T>(rows: readonly T[], reasonOf: (row: T) => QuarantineReason | undefined, show: boolean): { rows: T[]; spam: number } {
  let spam = 0;
  const kept: T[] = [];
  for (const r of rows) {
    if (reasonOf(r)) {
      spam++;
      if (show) kept.push(r);
    } else kept.push(r);
  }
  return { rows: kept, spam };
}

/** The label: "Show spam (12)". */
export const showSpamLabel = (n: number) => `Show spam (${n.toLocaleString("en-US")})`;

/** The review prompt on Your links → Spam: "12 look like spam — review". */
export const reviewLabel = (n: number) => `${n.toLocaleString("en-US")} look like spam — review`;
