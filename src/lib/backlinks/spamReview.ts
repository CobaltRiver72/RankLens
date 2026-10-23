// ---------------------------------------------------------------------------
// Your answer to a "Looks like spam" suggestion (src/lib/spam/own.ts, docs/BACKLINKS-PLAN.md §3.1). The suggestions themselves are derived
// from the rules each time and never stored; what is stored is what you decided, apart from the confirmed marks (domainFlag):
//
//   Confirm spam  → your mark (domainFlag "spam": hidden like any other spam, every client), the way Mark as spam always did;
//   Not spam      → a spamReview row "dismissed": the site is never suggested again. It does NOT write a global "not spam" mark, so
//                   the API's flag and your own judgement on the site are untouched.
//
// Global and keyed by domainKey, like domainFlag: "this site is fine" is true for every client. Nothing is deleted: undoing writes
// the row back as "open".
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { setDomainFlag } from "@/lib/backlinks/quarantine";
import type { StrictReason } from "@/lib/spam/engine";

export interface SpamReview {
  /** The domainKey itself (lower case): one answer per site. */
  id: string;
  /** "dismissed" = Not spam. "open" = the answer was taken back, the site can be suggested again. */
  status: "dismissed" | "open";
  /** Why it had been suggested when you answered. */
  reason?: StrictReason;
  setAt: number;
}

/** Confirm spam: the suggestion becomes your mark. */
export async function confirmSuggestion(domainKey: string, reason?: StrictReason): Promise<void> {
  await setDomainFlag(domainKey, "spam", reason ? `confirmed from Looks like spam (${reason})` : "confirmed from Looks like spam");
}

/** Not spam: dismissed, never suggested again. */
export async function dismissSuggestion(domainKey: string, reason?: StrictReason): Promise<void> {
  await db.spamReview.put({ id: domainKey.toLowerCase(), status: "dismissed", reason, setAt: Date.now() });
}

/** Take a Not spam back: the site can be suggested again. */
export async function reopenSuggestion(domainKey: string): Promise<void> {
  await db.spamReview.put({ id: domainKey.toLowerCase(), status: "open", setAt: Date.now() });
}

/** The sites you answered Not spam. */
export async function dismissedSet(): Promise<Set<string>> {
  const rows = await db.spamReview.toArray();
  return new Set(rows.filter((r) => r.status === "dismissed").map((r) => r.id));
}
