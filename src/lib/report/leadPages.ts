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

/**
 * The page rows never add up to more than the total they are part of (FIX 17: Next Level showed 21 leads on its pages and 20 in total; 808 Shine 1,339 visits on pages
 * and 1,176 in all). The total is the number that counts: the leads of the page rows are cut back to it (the last row takes what is left, rows after it go), and when the
 * page visits add up to more than the visits from Google they are not printed at all. `note` says so in the owner's words for the page.
 */
export function fitToTotals(rows: readonly LeadSourceRow[], totals: { leads: number | null | undefined; visits: number | null | undefined }): { rows: LeadSourceRow[]; showVisits: boolean; note: string } {
  let out = rows.map((r) => ({ ...r }));
  const notes: string[] = [];
  if (totals.leads != null && out.reduce((n, r) => n + r.leads, 0) > totals.leads) {
    let left = totals.leads;
    out = out.map((r) => { const take = Math.max(0, Math.min(r.leads, left)); left -= take; return { ...r, leads: take }; }).filter((r) => r.leads > 0);
    notes.push("Pages are counted by the page each visit started on, so they can differ by a lead from the total above; the total above is the one that counts.");
  }
  // FIX 18 R14: rows that add up to LESS than the total are made whole: the rest of the leads came to pages not listed (SoFlo: rows 10, tile 11)
  if (totals.leads != null) {
    const sum = out.reduce((n, r) => n + r.leads, 0);
    if (sum < totals.leads && out.length) out.push({ page: "", visits: null, leads: totals.leads - sum, label: "Other pages" });
  }
  if (out.some((r) => r.visits != null && r.leads > r.visits)) notes.push("A visit can bring more than one lead (a call and a form), so a page can show more leads than visits.");
  const pageVisits = out.reduce((n, r) => n + (r.visits ?? 0), 0);
  const showVisits = !(totals.visits != null && pageVisits > totals.visits);
  if (!showVisits) notes.push("Visits per page are left out: they add up to more than your visits from Google.");
  return { rows: out, showVisits, note: notes.join(" ") };
}
