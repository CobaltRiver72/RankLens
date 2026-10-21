// ---------------------------------------------------------------------------
// What counts as a lead, per client. Leads are COMPUTED ON READ from the stored event counts, never stored as a total, so changing the
// chosen events changes every past number the same way.
//
// `project.ga4.leadEvents` is the owner's list of GA4 event names (click_call, generate_lead, ...). `null` (or missing) means "the property's
// own key events" (what GA4 calls conversions). A lead is an EVENT, not a person: a visit that sends a form and clicks the phone number
// is two leads.
// ---------------------------------------------------------------------------

export interface ProjectGa4Lead {
  ga4?: { leadEvents?: string[] | null } | null;
}

/** The event names that count as leads for a client: the owner's list, or the property's key events when none is chosen. */
export function leadEventsOf(project: ProjectGa4Lead | null | undefined, propertyKeyEvents: string[] = []): string[] {
  const chosen = project?.ga4?.leadEvents;
  return Array.isArray(chosen) ? chosen.slice() : propertyKeyEvents.slice();
}

// Event names that look like a lead even when the property has not marked them as a key event: shown in "What counts as a lead" as
// candidates, never counted unless the owner ticks them.
const LEAD_WORDS = /(call|phone|tel|form|submit|quote|book|appointment|lead|contact|whatsapp|sms|text_us|directions|schedule|estimate|reserve|inquiry|enquiry)/i;
// GA4's own automatic events that merely contain one of those words.
const NOT_LEADS = new Set(["page_view", "scroll", "click", "user_engagement", "session_start", "first_visit", "form_start", "file_download", "view_search_results", "video_start", "video_progress", "video_complete"]);

/** True when a GA4 event name looks like a lead (calls, forms, quotes, bookings, directions): offered to the owner as a candidate. */
export function isLeadCandidate(eventName: string | null | undefined): boolean {
  const n = String(eventName ?? "").trim();
  if (!n || NOT_LEADS.has(n.toLowerCase())) return false;
  return LEAD_WORDS.test(n);
}

export interface EventCountRow {
  event: string;
  count: number;
}

/** The number of lead events in stored event rows: the rows whose event is in `leadEvents`. */
export function leadsFrom(rows: EventCountRow[], leadEvents: string[]): number {
  if (!leadEvents.length) return 0;
  const set = new Set(leadEvents);
  let n = 0;
  for (const r of rows) if (set.has(r.event)) n += Number(r.count) || 0;
  return n;
}
