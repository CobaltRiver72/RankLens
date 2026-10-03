// ---------------------------------------------------------------------------
// Which days of a client's Search Console history can be READ AS FACT.
//
// The user's rule: numbers only for clients being synced, and never invented.
// A client that isn't connected, was stopped (its stored days end where it
// stopped), or is still downloading its 16 months would otherwise show false
// drops ("clicks fell 100%" on days that were simply never fetched), false
// rises (a half-stored previous month), and draft plans full of "refresh"
// items for pages that lost nothing.
//
// usableRange() is the one rule. Every comparison — "did it work?", the plan
// draft, the monthly report — reads only inside [from, to], and says why when
// it can't. The server reports what it holds (/api/gsc/clients: tracked,
// history.complete, history.from, history.through).
//
// Pure. Shared by the app, the MCP and the tests.
// ---------------------------------------------------------------------------

export interface ClientHistoryInfo {
  gscProperty?: string | null;
  tracked?: boolean;
  history?: { complete: boolean; from: string; through: string | null } | null;
}

/** Search Console reports with a lag; the last ~3 days aren't settled. */
export const SETTLED_LAG_DAYS = 3;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type UsableRange = { ok: true; from: string; to: string } | { ok: false; reason: string };

export function usableRange(c: ClientHistoryInfo | null | undefined, today: string): UsableRange {
  if (!c?.gscProperty) return { ok: false, reason: "This client isn't connected to Search Console (the user connects it on Imports)." };
  if (!c.tracked) return { ok: false, reason: "This client's Search Console isn't being synced, so its stored numbers aren't current." };
  if (!c.history) return { ok: false, reason: "The server didn't say how much Search Console history is stored for this client." };
  if (!c.history.complete) return { ok: false, reason: "This client's Search Console history is still downloading; numbers would be incomplete until it finishes." };
  if (!c.history.through) return { ok: false, reason: "No Search Console days are stored for this client yet." };
  const settled = addDays(today, -SETTLED_LAG_DAYS);
  const to = c.history.through < settled ? c.history.through : settled;
  if (to < c.history.from) return { ok: false, reason: "No settled Search Console days are stored for this client." };
  return { ok: true, from: c.history.from, to };
}

/** Whether [start, end] lies wholly inside a usable range. */
export const covers = (r: UsableRange, start: string, end: string): boolean => r.ok && start >= r.from && end <= r.to;
