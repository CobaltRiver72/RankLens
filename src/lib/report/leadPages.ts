// "Pages that brought the leads" (Kalraj, Fix 14 item 8). A lead is credited to the page the visit STARTED on (Google Analytics' landing page for the
// Google visit), never to the page where the lead event fired. A form's "thank you" page is where the event fires, so it is never a source:
//   - a thank-you / confirmation / success page as the landing page, and a visit whose landing page Analytics does not know ("(not set)"), put their leads
//     under "Form sent";
//   - addresses of one page (www, http/https, trailing slash, query string, fragment) are one row.
// Pure. The server stores each lead against its landing page (server/ga4Ingest.mjs); this reads them for the report.

import { canonicalPage } from "./pageUrl.ts";

/** One row as the stored read gives it. */
export interface LeadPageRow {
  page: string;
  visits: number;
  leads: number;
}
/** One row of the report's table. `page` is empty for the "Form sent" row, whose visits are not a page's own. */
export interface LeadSourceRow {
  page: string;
  /** Null for "Form sent": those leads have no page whose visits can be counted. */
  visits: number | null;
  leads: number;
  label?: string;
}

/** The label of the row that holds leads with no real landing page. */
export const FORM_SENT = "Form sent";

const CONFIRMATION_SEGMENTS = new Set([
  "thanks", "thankyou", "thank-you", "thank_you", "thank-you-page", "confirmation", "confirmation-page", "confirm", "confirmed", "success", "successful", "success-page",
  "submitted", "sent", "form-sent", "form-submitted", "message-sent", "request-received", "request-sent", "order-received", "order-complete", "order-completed",
  "booking-confirmed", "appointment-confirmed", "quote-received", "quote-submitted", "quote-sent", "contact-success", "thanks-page",
]);

/** True for an address whose last words are a thank-you, confirmation or success page ("/contact/thank-you/", "/thanks", "/form-sent.html"). */
export function isConfirmationPage(address: string | null | undefined): boolean {
  const key = canonicalPage(address);
  const path = key.replace(/^[^/]*/, "");
  return path
    .split("/")
    .filter(Boolean)
    .some((seg) => {
      const s = seg.replace(/\.[a-z0-9]+$/i, "");
      return CONFIRMATION_SEGMENTS.has(s) || /^thank[-_]?you[-_]/.test(s) || /^thanks[-_]for/.test(s);
    });
}

/** True when Analytics did not know the landing page ("x.com/(not set)"). */
export const isUnknownLanding = (address: string | null | undefined): boolean => !String(address ?? "").trim() || /\(not set\)/i.test(String(address));

/**
 * The report's lead-source table: pages merged, confirmation and unknown landing pages folded into "Form sent", pages with leads only, most leads first
 * (then most visits), at most `max` pages; the "Form sent" row, when it has leads, comes last.
 */
export function leadSources(rows: readonly LeadPageRow[], max = 5): LeadSourceRow[] {
  const by = new Map<string, { best: LeadPageRow; visits: number; leads: number }>();
  let formSent = 0;
  for (const r of rows) {
    if (!(r.leads > 0)) continue;
    if (isUnknownLanding(r.page) || isConfirmationPage(r.page)) {
      formSent += r.leads;
      continue;
    }
    const key = canonicalPage(r.page) || r.page;
    const cur = by.get(key);
    if (!cur) by.set(key, { best: r, visits: r.visits, leads: r.leads });
    else {
      cur.visits += r.visits;
      cur.leads += r.leads;
      if (r.leads > cur.best.leads) cur.best = r;
    }
  }
  const pages: LeadSourceRow[] = [...by.values()]
    .map((v) => ({ page: v.best.page, visits: v.visits, leads: v.leads }))
    .sort((a, b) => b.leads - a.leads || (b.visits ?? 0) - (a.visits ?? 0))
    .slice(0, max);
  return formSent > 0 ? [...pages, { page: "", visits: null, leads: formSent, label: FORM_SENT }] : pages;
}
