// The "Clicks but no leads" issue kind (docs/GA4-PLAN.md F12): a page that gets visits from Google and brings no calls, forms or bookings.
//
// Never made by itself: only a button press in Today's Focus, or Claude after the owner's yes. The id comes from the page (a dedupe key), so
// pressing the button twice, or Claude and the owner both doing it, lands on the same issue. Pure, shared by the app and the MCP.

import { buildIssue, type Issue, type IssueSeverity } from "./model.ts";
import { pageJoinKey } from "../ga4/pageKey.ts";

export const NO_LEADS_PREFIX = "ga4-no-leads|";
export const NO_LEADS_SUBJECT = "Visits from Google, no leads";

export interface NoLeadsPage {
  /** The page's join key (host/path) or its URL. */
  page: string;
  visits: number;
}

export interface NoLeadsPeriod {
  start: string;
  end: string;
}

/** How loud: a page with a lot of visits and no lead is more worth fixing. */
export function noLeadsSeverity(visits: number): IssueSeverity {
  return visits >= 300 ? "high" : visits >= 100 ? "medium" : "low";
}

/** Is this issue one of this kind? */
export const isNoLeadsIssue = (i: Pick<Issue, "dedupeKey">): boolean => !!i.dedupeKey?.startsWith(NO_LEADS_PREFIX);

/** The issue for one page. `leadEvents` is what counted as a lead when it was found (in the evidence, so the owner can check it). */
export function noLeadsIssue(
  projectId: string,
  page: NoLeadsPage,
  o: { period: NoLeadsPeriod; leadEvents: string[]; now: number; today: string; random: () => string; createdBy?: string },
): Issue {
  const key = pageJoinKey(page.page);
  const path = key.includes("/") ? key.slice(key.indexOf("/")) : "/";
  const visits = Math.round(page.visits);
  return buildIssue(
    {
      projectId,
      title: `${path} gets visits from Google but no leads`,
      category: "content",
      severity: noLeadsSeverity(visits),
      url: /^https?:\/\//i.test(page.page) ? page.page : `https://${key}`,
      subject: NO_LEADS_SUBJECT,
      sourceTool: "manual",
      evidence: `${visits} visits from Google search between ${o.period.start} and ${o.period.end}, and none of them called, sent a form or booked (leads counted: ${o.leadEvents.join(", ") || "none chosen"}). Source: Google Analytics.`,
      clientLine: `This page is found on Google and people visit it, but none of them get in touch. Making the next step easier to see (the phone number, the quote form) should turn some of those visits into customers.`,
      dedupeKey: `${NO_LEADS_PREFIX}${key}`,
      createdBy: o.createdBy,
    },
    { now: o.now, today: o.today, random: o.random },
  );
}
