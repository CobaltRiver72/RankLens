// Where other screens send you in Backlinks → Competitors: `setView("backlinks", { tab: competitorsPlace("links", "acme.com") })`.
// The place is the screen's tab string (src/lib/backlinks/nav.ts); the competitor rides in it as `&competitor=` in the address.

import { placeFor } from "@/lib/backlinks/nav";

export type CompetitorsTabId = "overview" | "links" | "gap" | "spam" | "imports";

/** The tab string for a Competitors tab, set to one competitor (a bare domain) or, with none, to all of them. */
export function competitorsPlace(tab: CompetitorsTabId, competitor?: string | null): string {
  const c = competitor?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  return placeFor("competitors", tab, { competitor: c && c !== "all" ? c : undefined });
}
